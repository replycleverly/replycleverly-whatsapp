import "server-only";

/**
 * Thin wrapper over Supabase GoTrue's admin SSO REST API.
 *
 * The supabase-js SDK does not expose typed methods for SSO provider CRUD, so we
 * call the REST endpoints directly with the service-role key (the same env vars
 * `createAdminClient()` reads). These endpoints require the Supabase project to
 * have SAML enabled at the GoTrue level (GOTRUE_SAML_ENABLED=true) — otherwise
 * they return 4xx/5xx and the thrown error is surfaced to the caller.
 *
 * Base: ${NEXT_PUBLIC_S_URL || NEXT_PUBLIC_SUPABASE_URL_1 || NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/sso/providers
 */

export type SamlProviderInput = {
  /** Exactly one of metadataUrl / metadataXml must be set. */
  metadataUrl?: string | null;
  metadataXml?: string | null;
  /** Lowercased email domains that map to this provider. */
  domains: string[];
  /** Optional SAML attribute mapping (GoTrue `attribute_mapping`). */
  attributeMapping?: Record<string, unknown> | null;
};

export type SamlProviderResponse = {
  id: string;
  /** Normalized from GoTrue's `[{ domain }]` shape to bare strings. */
  domains: string[];
  entityId: string | null;
  metadataUrl: string | null;
  createdAt: string;
  updatedAt: string | null;
};

type GoTrueDomain = { domain?: string | null } | string;

type GoTrueProvider = {
  id: string;
  created_at?: string | null;
  updated_at?: string | null;
  domains?: GoTrueDomain[] | null;
  saml?: {
    entity_id?: string | null;
    metadata_url?: string | null;
  } | null;
};

function adminSsoConfig(): { baseUrl: string; serviceRoleKey: string } {
  // TEMPORARY: we are moving off Supabase services entirely. NEXT_PUBLIC_S_URL (preferred)
  // and NEXT_PUBLIC_SUPABASE_URL_1 are the non-proxied service; fall back to the old var
  // for the time being.
  const url =
    process.env.NEXT_PUBLIC_S_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL_1 ||
    process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_S_URL (or NEXT_PUBLIC_SUPABASE_URL_1 / NEXT_PUBLIC_SUPABASE_URL) or SUPABASE_SERVICE_ROLE_KEY",
    );
  }

  return {
    baseUrl: `${url.replace(/\/+$/, "")}/auth/v1/admin/sso/providers`,
    serviceRoleKey,
  };
}

function normalizeDomains(domains: string[]): string[] {
  return Array.from(
    new Set(
      domains
        .map((domain) => domain.trim().toLowerCase())
        .filter((domain) => domain.length > 0),
    ),
  );
}

/** Build the GoTrue request body from our input, validating url/xml exclusivity. */
function buildBody(input: SamlProviderInput): Record<string, unknown> {
  const metadataUrl = input.metadataUrl?.trim() || null;
  const metadataXml = input.metadataXml?.trim() || null;

  if (metadataUrl && metadataXml) {
    throw new Error(
      "Provide either a metadata URL or metadata XML, not both.",
    );
  }
  if (!metadataUrl && !metadataXml) {
    throw new Error("A metadata URL or metadata XML is required.");
  }

  const domains = normalizeDomains(input.domains);
  if (domains.length === 0) {
    throw new Error("At least one email domain is required.");
  }

  const body: Record<string, unknown> = { type: "saml", domains };
  if (metadataUrl) {
    body.metadata_url = metadataUrl;
  } else {
    body.metadata_xml = metadataXml;
  }
  if (input.attributeMapping) {
    body.attribute_mapping = input.attributeMapping;
  }
  return body;
}

/** Turn a non-2xx GoTrue response into a friendly Error. */
async function toError(response: Response): Promise<Error> {
  let message = `SSO provider request failed (${response.status}).`;
  try {
    const data = (await response.json()) as {
      error?: string;
      error_description?: string;
      msg?: string;
      message?: string;
    };
    message =
      data.error_description ||
      data.msg ||
      data.message ||
      data.error ||
      message;
  } catch {
    /* keep the default message */
  }
  return new Error(message);
}

function mapProvider(data: GoTrueProvider): SamlProviderResponse {
  const domains = Array.isArray(data.domains)
    ? data.domains
        .map((entry) =>
          typeof entry === "string" ? entry : (entry?.domain ?? ""),
        )
        .filter((domain) => domain.length > 0)
    : [];

  return {
    id: data.id,
    domains,
    entityId: data.saml?.entity_id ?? null,
    metadataUrl: data.saml?.metadata_url ?? null,
    createdAt: data.created_at ?? new Date().toISOString(),
    updatedAt: data.updated_at ?? null,
  };
}

async function ssoFetch(
  path: string,
  init: RequestInit,
): Promise<Response> {
  const { baseUrl, serviceRoleKey } = adminSsoConfig();
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${serviceRoleKey}`,
      apikey: serviceRoleKey,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
}

export async function createSamlProvider(
  input: SamlProviderInput,
): Promise<SamlProviderResponse> {
  const response = await ssoFetch("", {
    method: "POST",
    body: JSON.stringify(buildBody(input)),
  });
  if (!response.ok) {
    throw await toError(response);
  }
  return mapProvider((await response.json()) as GoTrueProvider);
}

export async function updateSamlProvider(
  id: string,
  input: SamlProviderInput,
): Promise<SamlProviderResponse> {
  const response = await ssoFetch(`/${id}`, {
    method: "PUT",
    body: JSON.stringify(buildBody(input)),
  });
  if (!response.ok) {
    throw await toError(response);
  }
  return mapProvider((await response.json()) as GoTrueProvider);
}

export async function deleteSamlProvider(id: string): Promise<void> {
  const response = await ssoFetch(`/${id}`, { method: "DELETE" });
  // A 404 means the provider is already gone at GoTrue — treat as success so the
  // caller can still clear the local columns.
  if (!response.ok && response.status !== 404) {
    throw await toError(response);
  }
}

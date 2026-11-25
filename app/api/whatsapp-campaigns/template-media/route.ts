import { NextResponse } from "next/server";

import { resolveWhatsAppConnection } from "@/lib/whatsapp-campaigns/connection";
import { requireWaAccess } from "@/lib/whatsapp-campaigns/guard";
import {
  isAllowedSampleType,
  SAMPLE_MAX_BYTES,
  templateErrorMessage,
  uploadTemplateSample,
} from "@/lib/whatsapp-campaigns/meta-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Upload an EXAMPLE image / video / PDF for a template header and return Meta's
 * `header_handle`. Meta requires a sample for any media header. The file is sent
 * straight to Meta with the business's own token (read server-side) and is not
 * stored by ReplyCleverly.
 */
export async function POST(req: Request): Promise<Response> {
  const g = await requireWaAccess("manage");
  if ("error" in g) return NextResponse.json({ error: g.error }, { status: 403 });

  const appId = process.env.META_APP_ID?.trim();
  if (!appId) {
    return NextResponse.json(
      { error: "Media samples aren't set up yet: META_APP_ID is missing on the server." },
      { status: 503 },
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Couldn't read the upload." }, { status: 400 });
  }
  const file = form.get("file");
  const connectionId = form.get("connectionId");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
  }
  if (!isAllowedSampleType(file.type)) {
    return NextResponse.json(
      { error: "Use a JPG or PNG image, an MP4 video, or a PDF." },
      { status: 400 },
    );
  }
  if (file.size > SAMPLE_MAX_BYTES) {
    return NextResponse.json(
      { error: "The sample must be 4 MB or smaller. It's only an example - a small file is fine." },
      { status: 400 },
    );
  }

  const resolved = await resolveWhatsAppConnection(
    g.ctx.teamId,
    typeof connectionId === "string" ? connectionId : null,
  );
  if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: 400 });

  try {
    const handle = await uploadTemplateSample(resolved.connection.auth, appId, {
      name: file.name.replace(/[^\w.\-]+/g, "_").slice(0, 100) || "sample",
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    return NextResponse.json({ handle });
  } catch (e) {
    return NextResponse.json({ error: templateErrorMessage(e) }, { status: 502 });
  }
}

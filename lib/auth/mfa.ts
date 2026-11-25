import "server-only";

import { cache } from "react";

import { getAuthUser } from "@/lib/auth/user";
import { createClient } from "@/lib/supabase/server";

export type MfaSessionState = {
  /** The user finished TOTP enrolment, so Supabase expects an aal2 session. */
  hasVerifiedFactor: boolean;
  /** This session has already cleared the second factor. */
  isAal2: boolean;
  /** Verified factor + aal1 session — send the user to the step-up page. */
  needsChallenge: boolean;
  /** The factor to challenge (the first verified one). */
  factorId: string | null;
};

const NO_MFA: MfaSessionState = {
  hasVerifiedFactor: false,
  isAal2: false,
  needsChallenge: false,
  factorId: null,
};

/**
 * Whether the current session still owes its second factor.
 *
 * Mirrors what `supabase.auth.mfa.getAuthenticatorAssuranceLevel()` computes on
 * the client — verified factors from the Auth API, `aal` from the access token
 * — but server-side, so layouts can gate a render before it starts. Request
 * deduplicated: `getAuthUser()` is already cached, and the layout, the step-up
 * page and any page guard all ask the same question on one render.
 */
export const getMfaSessionState = cache(
  async function getMfaSessionState(): Promise<MfaSessionState> {
    const user = await getAuthUser();

    if (!user) {
      return NO_MFA;
    }

    // getUser() carries the factor list straight from the Auth API, so no
    // extra round trip: an enrolment that is still awaiting its first code
    // (status !== 'verified') never raises the required level.
    const verifiedFactor = (user.factors ?? []).find(
      (factor) => factor.status === "verified",
    );

    if (!verifiedFactor) {
      return NO_MFA;
    }

    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();

    if (error || !data?.claims) {
      // The AAL claim is unreadable (expired/rotated token, transient Auth
      // error). Do NOT force the step-up here: a session in that state is
      // about to be bounced to /auth/login by the proxy anyway, and
      // redirecting on an unknown level risks a loop between the dashboard
      // gate and a step-up page that can't read the level either.
      return {
        hasVerifiedFactor: true,
        isAal2: false,
        needsChallenge: false,
        factorId: verifiedFactor.id,
      };
    }

    const isAal2 = data.claims.aal === "aal2";

    return {
      hasVerifiedFactor: true,
      isAal2,
      needsChallenge: !isAal2,
      factorId: verifiedFactor.id,
    };
  },
);

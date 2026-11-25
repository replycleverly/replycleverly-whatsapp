import { updateSession } from "@/lib/supabase/proxy";
import { type NextRequest } from "next/server";

/**
 * Edge proxy (Next's renamed middleware). One job: refresh the Supabase auth
 * session on every request.
 *
 * It used to have a second — host-based routing that rewrote the admin host
 * into an `/admin` route segment for the super-admin console. That console is
 * now a separate application and this app has no `/admin` segment left for the
 * rewrite to reach, so the routing was pointing a live hostname at a 404. Both
 * halves are gone: the rewrite, and the redirect that kept `/admin` off the
 * customer hosts (nothing to keep off — the path doesn't exist here any more).
 */
export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - images - .svg, .png, .jpg, .jpeg, .gif, .webp
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};

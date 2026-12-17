import { scaleModelAccess, scaleModelChallenge, scaleModelPrivateHeaders } from "../../../../../lib/scale-model/access";
import { openScaleModelDraft } from "../../../../../lib/scale-model/drafts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  ...scaleModelPrivateHeaders,
  Vary: "Authorization",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const access = scaleModelAccess(request.headers.get("Authorization"));
  if (access.status === 401) {
    return new Response("Sign in with the Lucid Dot scale model password.", {
      status: 401, headers: { ...headers, "WWW-Authenticate": scaleModelChallenge },
    });
  }
  if (access.status === 404) return new Response("Draft not found.", { status: 404, headers });

  const html = openScaleModelDraft((await params).slug);
  if (html === null) return new Response("Draft not found.", { status: 404, headers });
  return new Response(html, { headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
}

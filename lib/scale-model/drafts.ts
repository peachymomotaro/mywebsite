import { gunzipSync } from "node:zlib";

type DraftLink = { slug: string; title: string };
type Draft = DraftLink & { htmlGzip: string };

function privateDrafts(): Draft[] {
  // Gzipped HTML is provisioned through a private server-side deployment
  // setting. The repository and client-side page props carry no draft body.
  let catalog: unknown;
  try {
    catalog = JSON.parse(process.env.SCALE_MODEL_DRAFTS_JSON ?? "null");
  } catch {
    return [];
  }
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) return [];
  return Object.entries(catalog).flatMap(([slug, draft]) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !draft || typeof draft !== "object") return [];
    const { title, htmlGzip } = draft as Record<string, unknown>;
    if (typeof title !== "string" || !title.trim() || title.length > 160 ||
      typeof htmlGzip !== "string" || !htmlGzip || htmlGzip.length > 48_000) return [];
    return [{ slug, title, htmlGzip }];
  });
}

export function scaleModelDraftLinks(): DraftLink[] {
  return privateDrafts().map(({ slug, title }) => ({ slug, title }));
}

export function openScaleModelDraft(slug: string) {
  const draft = privateDrafts().find(entry => entry.slug === slug);
  if (!draft) return null;
  try {
    return gunzipSync(Buffer.from(draft.htmlGzip, "base64"), { maxOutputLength: 100_000 }).toString("utf8");
  } catch {
    return null;
  }
}

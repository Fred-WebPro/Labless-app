/**
 * The Labless article library, published by the site at /catalog.json.
 * The interpretation picks an article for each finding from this list, so it can only
 * link to articles that exist.
 */
const CATALOG_URL = process.env.LABLESS_CATALOG_URL ?? "https://labless.dilami.pro/catalog.json";
const TTL_MS = 60 * 60 * 1000;

export type CatalogArticle = { slug: string; title: string; description: string; url: string; topics: string[] };

let cached: { at: number; articles: CatalogArticle[] } | null = null;

/** The article library, cached for an hour. An unreachable site gives the last copy or an empty list. */
export async function loadArticles(): Promise<CatalogArticle[]> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.articles;
  try {
    const res = await fetch(CATALOG_URL, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`catalog ${res.status}`);
    const data = (await res.json()) as { articles?: CatalogArticle[] };
    cached = { at: Date.now(), articles: Array.isArray(data.articles) ? data.articles : [] };
  } catch (err) {
    console.warn("article catalog unavailable", err);
    if (!cached) return [];
  }
  return cached.articles;
}

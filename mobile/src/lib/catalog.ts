import { useQuery } from "@tanstack/react-query";
import * as WebBrowser from "expo-web-browser";
import { SITE } from "@/lib/legal";

/**
 * One explainer on the Labless site, with the hidden tests and indices it explains.
 * `urls` and `titles` hold the same article in each language it is translated into.
 */
export type CatalogArticle = {
  slug: string;
  title: string;
  description: string;
  url: string;
  topics: string[];
  urls?: Partial<Record<string, string>>;
  titles?: Partial<Record<string, string>>;
};

/** The article's link and title in the reader's language, or in English until it is translated. */
export const localized = (article: CatalogArticle, locale: string) => ({
  url: article.urls?.[locale] ?? article.url,
  title: article.titles?.[locale] ?? article.title,
});

/** What the site publishes at /catalog.json: the explainers and the published source of every index. */
export type Catalog = {
  articles: CatalogArticle[];
  indices: Record<string, { source: string; url: string }>;
  methods: string;
};

/** The site's catalog, refreshed a few times a day. Links simply don't show while it's unavailable. */
export function useCatalog() {
  return useQuery({
    queryKey: ["catalog"],
    queryFn: async (): Promise<Catalog> => {
      const res = await fetch(`${SITE}/catalog.json`);
      if (!res.ok) throw new Error(`catalog ${res.status}`);
      return res.json();
    },
    staleTime: 6 * 60 * 60 * 1000,
    retry: 1,
  });
}

/** The explainer the analysis picked for a finding. */
export const articleBySlug = (catalog: Catalog | undefined, slug: string | undefined) =>
  slug ? catalog?.articles.find((a) => a.slug === slug) : undefined;

/** The first explainer that covers a hidden test id or an index key. */
export const articleForTopic = (catalog: Catalog | undefined, topic: string) =>
  catalog?.articles.find((a) => a.topics.includes(topic));

/** Opens a source or an explainer in the in-app browser sheet. */
export function openSource(url: string) {
  WebBrowser.openBrowserAsync(url).catch(() => {});
}

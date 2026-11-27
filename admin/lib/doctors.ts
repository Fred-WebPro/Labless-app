// Doctor verification and article moderation: lookups the panel and its actions share. Server only.

export const SITE_URL = "https://labless.dilami.pro";

export type Doctor = {
  id: string;
  full_name: string;
  credentials: string | null;
  specialty: string;
  workplace: string | null;
  country: string;
  city: string | null;
  license_number: string | null;
  npi: string | null;
  bio: string | null;
  website: string | null;
  document_path: string | null;
  /** Public profile photo in the doctor-photos bucket. */
  photo_path: string | null;
  agreed_at: string;
  status: string;
  review_note: string | null;
  verified_at: string | null;
  verified_by: string | null;
  created_at: string;
  updated_at: string;
};

export type Source = { text: string; href: string };

/** The post's sources as stored in jsonb, keeping only entries that say something. */
export function sourceList(v: unknown): Source[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((s) => ({ text: String((s as Source)?.text ?? "").trim(), href: String((s as Source)?.href ?? "").trim() }))
    .filter((s) => s.text || s.href);
}

/** Slugs of the site's own static articles. Null when the catalog can't be fetched (treated as a warning, not a blocker). */
export async function siteSlugs(): Promise<Set<string> | null> {
  try {
    const res = await fetch(`${SITE_URL}/catalog.json`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = (await res.json()) as { articles?: { slug?: unknown }[] };
    if (!Array.isArray(data.articles)) return null;
    return new Set(data.articles.map((a) => String(a.slug ?? "")).filter(Boolean));
  } catch {
    return null;
  }
}

export type NpiResult =
  | { ok: true; name: string; credential: string | null; taxonomy: string | null; license: string | null; state: string | null; active: boolean; nameMatch: "yes" | "partial" | "no" }
  | { ok: false; error: string };

type NppesResponse = {
  result_count?: number;
  Errors?: { description?: string }[];
  results?: {
    enumeration_type?: string;
    basic?: { first_name?: string; last_name?: string; middle_name?: string; credential?: string; organization_name?: string; status?: string };
    addresses?: { address_purpose?: string; state?: string }[];
    taxonomies?: { desc?: string; primary?: boolean; state?: string; license?: string }[];
  }[];
};

const words = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1);

/** Looks the NPI up in the public NPPES registry (no key) and compares the registered name with the application. */
export async function lookupNpi(npi: string, fullName: string): Promise<NpiResult> {
  let data: NppesResponse;
  try {
    const res = await fetch(`https://npiregistry.cms.hhs.gov/api/?version=2.1&number=${encodeURIComponent(npi)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ok: false, error: `Реестр ответил ошибкой ${res.status}` };
    data = (await res.json()) as NppesResponse;
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return { ok: false, error: timeout ? "Реестр не ответил за 5 секунд" : "Не удалось связаться с реестром" };
  }
  if (data.Errors?.length) return { ok: false, error: data.Errors.map((e) => e.description).filter(Boolean).join("; ") || "Реестр вернул ошибку" };
  const r = data.results?.[0];
  if (!r) return { ok: false, error: "NPI в реестре не найден" };

  const b = r.basic ?? {};
  // NPI-2 is an organisation, not a person: an individual doctor should have NPI-1.
  const person = r.enumeration_type !== "NPI-2";
  const name = person ? [b.first_name, b.middle_name, b.last_name].filter(Boolean).join(" ") : b.organization_name ?? "";
  const primary = r.taxonomies?.find((t) => t.primary) ?? r.taxonomies?.[0];
  const location = r.addresses?.find((a) => a.address_purpose === "LOCATION") ?? r.addresses?.[0];

  const applied = new Set(words(fullName));
  const first = words(b.first_name ?? "");
  const last = words(b.last_name ?? "");
  const has = (list: string[]) => list.length > 0 && list.every((w) => applied.has(w));
  const nameMatch = person && has(first) && has(last) ? "yes" : person && has(last) ? "partial" : "no";

  return {
    ok: true,
    name: name || "—",
    credential: b.credential || null,
    taxonomy: primary?.desc || null,
    license: primary?.license ? `${primary.license}${primary.state ? ` (${primary.state})` : ""}` : null,
    state: location?.state || primary?.state || null,
    active: (b.status ?? "A") === "A",
    nameMatch,
  };
}

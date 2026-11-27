import Link from "next/link";
import { adminDb } from "@/lib/supabase";
import { LOCALE_LABEL, POST_STATUS_LABEL, fmtDate, fmtNum, postPill } from "@/lib/format";

type Props = { searchParams: Promise<{ status?: string }> };

type Row = {
  id: string;
  author_id: string;
  title: string;
  slug: string;
  locale: string;
  status: string;
  submitted_at: string | null;
  published_at: string | null;
  updated_at: string;
  doctors: { full_name: string; status: string } | null;
};

// The queue: what waits for a moderator first, drafts only on request.
const ORDER: Record<string, number> = { submitted: 0, changes_requested: 1, published: 2, rejected: 3, draft: 4 };

export default async function Posts({ searchParams }: Props) {
  const { status = "" } = await searchParams;
  const db = adminDb();
  const { data } = await db
    .from("posts")
    .select("id, author_id, title, slug, locale, status, submitted_at, published_at, updated_at, doctors(full_name, status)")
    .order("updated_at", { ascending: false })
    .limit(1000);
  const all = (data ?? []) as unknown as Row[];
  const counts = new Map<string, number>();
  for (const p of all) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
  const posts = (status ? all.filter((p) => p.status === status) : all.filter((p) => p.status !== "draft")).sort(
    (a, b) =>
      (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) ||
      // Within the queue the longest-waiting article comes first.
      (a.status === "submitted" ? (a.submitted_at ?? "").localeCompare(b.submitted_at ?? "") : 0),
  );

  return (
    <>
      <div className="head">
        <div>
          <h1>Статьи врачей</h1>
          <p>
            Модерация перед публикацией на сайте · {fmtNum(counts.get("submitted") ?? 0)} ждут проверки
          </p>
        </div>
      </div>
      <div className="filters">
        {["", "submitted", "changes_requested", "published", "rejected", "draft"].map((s) => (
          <Link key={s || "all"} href={s ? `/posts?status=${s}` : "/posts"} className={`btn ${status === s ? "btn--ink" : ""}`}>
            {s ? POST_STATUS_LABEL[s] : "Все, кроме черновиков"}{" "}
            <span className="muted">{fmtNum(s ? counts.get(s) ?? 0 : all.length - (counts.get("draft") ?? 0))}</span>
          </Link>
        ))}
      </div>
      <section className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Заголовок</th>
                <th>Автор</th>
                <th>Язык</th>
                <th>Статус</th>
                <th>На модерации с</th>
                <th>Опубликована</th>
              </tr>
            </thead>
            <tbody>
              {posts.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/posts/${p.id}`}>{p.title}</Link>
                    <div className="muted mono">{p.slug}</div>
                  </td>
                  <td>
                    <Link href={`/doctors/${p.author_id}`} style={{ fontWeight: 400 }}>
                      {p.doctors?.full_name ?? p.author_id.slice(0, 8)}
                    </Link>
                    {p.doctors && p.doctors.status !== "verified" ? <div className="err" style={{ fontSize: 12 }}>врач не подтверждён</div> : null}
                  </td>
                  <td className="muted">{LOCALE_LABEL[p.locale] ?? p.locale}</td>
                  <td>
                    <span className={postPill(p.status)}>{POST_STATUS_LABEL[p.status] ?? p.status}</span>
                  </td>
                  <td className="muted">{fmtDate(p.submitted_at)}</td>
                  <td className="muted">{fmtDate(p.published_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!posts.length && <p className="empty">Статей нет</p>}
        </div>
      </section>
    </>
  );
}

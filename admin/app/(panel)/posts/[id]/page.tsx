import Link from "next/link";
import { notFound } from "next/navigation";
import { Markdown } from "@/components/Markdown";
import { PostActions } from "@/components/ModerationActions";
import { siteSlugs, sourceList } from "@/lib/doctors";
import { adminDb } from "@/lib/supabase";
import { DOCTOR_STATUS_LABEL, LOCALE_LABEL, POST_STATUS_LABEL, doctorPill, fmtDateTime, fmtNum, postPill } from "@/lib/format";

export default async function PostDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = adminDb();
  const { data: post } = await db.from("posts").select("*").eq("id", id).maybeSingle();
  if (!post) notFound();

  const moderating = post.status === "submitted" || post.status === "changes_requested";
  const [{ data: author }, { data: account }, { data: reviewer }, slugs] = await Promise.all([
    db.from("doctors").select("full_name, credentials, specialty, status").eq("id", post.author_id).maybeSingle(),
    db.from("profiles").select("email").eq("id", post.author_id).maybeSingle(),
    post.reviewed_by ? db.from("profiles").select("email").eq("id", post.reviewed_by).maybeSingle() : Promise.resolve({ data: null }),
    // The catalog matters only while the article can still be published.
    moderating ? siteSlugs() : Promise.resolve(null),
  ]);
  const sources = sourceList(post.sources);
  const topics = (post.topics ?? []) as string[];
  const body = String(post.body ?? "");
  const verified = author?.status === "verified";
  const slugTaken = !!slugs?.has(post.slug);

  return (
    <>
      <div className="head">
        <div>
          <p className="muted" style={{ margin: 0 }}>
            <Link href="/posts">← Статьи врачей</Link>
          </p>
          <h1>{post.title}</h1>
          <p>
            <Link href={`/doctors/${post.author_id}`}>{author?.full_name ?? "Автор"}</Link>
            {author?.credentials ? `, ${author.credentials}` : ""} · {LOCALE_LABEL[post.locale] ?? post.locale} ·{" "}
            <span className={postPill(post.status)}>{POST_STATUS_LABEL[post.status] ?? post.status}</span>
          </p>
          {post.review_note ? (
            <p className="err" style={{ margin: "6px 0 0" }}>
              Комментарий модератора: {post.review_note}
            </p>
          ) : null}
        </div>
      </div>

      <section className="card" style={{ marginBottom: 14 }}>
        {moderating ? (
          <div className="row" style={{ marginBottom: 14 }}>
            <Check ok={verified} text={verified ? "Автор подтверждён" : `Автор: ${DOCTOR_STATUS_LABEL[author?.status ?? ""] ?? "нет заявки врача"}`} />
            <Check ok={sources.length > 0} text={sources.length ? `Источников: ${sources.length}` : "Нет источников"} />
            {slugs ? (
              <Check ok={!slugTaken} text={slugTaken ? "Адрес занят статьёй сайта" : "Адрес свободен"} />
            ) : (
              <span className="pill pill--warn">Каталог сайта недоступен, адрес не проверен</span>
            )}
          </div>
        ) : null}
        <PostActions postId={id} status={post.status} canPublish={verified && sources.length > 0 && !slugTaken} />
      </section>

      <div className="grid grid--2">
        <section className="card">
          <h2>Данные статьи</h2>
          <dl className="kv">
            <dt>Описание</dt>
            <dd>{post.description}</dd>
            <dt>Адрес (slug)</dt>
            <dd className="mono">{post.slug}</dd>
            <dt>Язык</dt>
            <dd>{LOCALE_LABEL[post.locale] ?? post.locale}</dd>
            <dt>Автор</dt>
            <dd>
              <Link href={`/doctors/${post.author_id}`}>{author?.full_name ?? "—"}</Link>{" "}
              {author ? <span className={doctorPill(author.status)}>{DOCTOR_STATUS_LABEL[author.status] ?? author.status}</span> : null}
              <div className="muted">
                {author?.specialty ?? ""} · <Link href={`/users/${post.author_id}`}>{account?.email ?? "карточка пользователя"}</Link>
              </div>
            </dd>
            <dt>Статус</dt>
            <dd>
              <span className={postPill(post.status)}>{POST_STATUS_LABEL[post.status] ?? post.status}</span>
            </dd>
            <dt>Отправлена</dt>
            <dd>{fmtDateTime(post.submitted_at)}</dd>
            <dt>Опубликована</dt>
            <dd>{fmtDateTime(post.published_at)}</dd>
            <dt>Модератор</dt>
            <dd>{reviewer?.email ?? "—"}</dd>
            <dt>Создана</dt>
            <dd>{fmtDateTime(post.created_at)}</dd>
            <dt>Изменена</dt>
            <dd>{fmtDateTime(post.updated_at)}</dd>
            <dt>Объём</dt>
            <dd>{fmtNum(body.length)} знаков</dd>
            <dt>Комментарий</dt>
            <dd>{post.review_note || "—"}</dd>
            <dt>ID</dt>
            <dd className="mono">{post.id}</dd>
          </dl>
          <h2 style={{ marginTop: 18 }}>Темы</h2>
          <div className="row">
            {topics.map((t) => (
              <span key={t} className="pill">
                {t}
              </span>
            ))}
            {!topics.length && <span className="muted">Не указаны</span>}
          </div>
        </section>
        <section className="card">
          <h2>Источники</h2>
          {sources.length ? (
            <ol style={{ margin: 0, paddingLeft: 20 }}>
              {sources.map((s, i) => (
                <li key={i} style={{ marginBottom: 6, overflowWrap: "anywhere" }}>
                  {/^https?:\/\//i.test(s.href) ? (
                    <a href={s.href} target="_blank" rel="noreferrer noopener">
                      {s.text || s.href}
                    </a>
                  ) : (
                    s.text
                  )}
                  {s.href && !/^https?:\/\//i.test(s.href) ? <span className="muted mono"> {s.href}</span> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="empty">Источников нет</p>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: 14 }}>
        <h2>Текст статьи</h2>
        <Markdown source={body} />
      </section>
    </>
  );
}

function Check({ ok, text }: { ok: boolean; text: string }) {
  return <span className={ok ? "pill pill--good" : "pill pill--bad"}>{ok ? "✓" : "✕"} {text}</span>;
}

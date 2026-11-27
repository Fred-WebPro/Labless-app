import Link from "next/link";
import { notFound } from "next/navigation";
import { DoctorActions, RemovePhoto } from "@/components/ModerationActions";
import { logAdmin } from "@/lib/audit";
import { countryFromCode } from "@/lib/country";
import { lookupNpi, type Doctor, type NpiResult } from "@/lib/doctors";
import { requireAdmin } from "@/lib/session";
import { adminDb } from "@/lib/supabase";
import { DOCTOR_STATUS_LABEL, LOCALE_LABEL, POST_STATUS_LABEL, doctorPill, fmtDate, fmtDateTime, postPill } from "@/lib/format";

export default async function DoctorDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = adminDb();
  const { data } = await db.from("doctors").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const doctor = data as Doctor;
  // Licence documents are personal data: opening the application is logged like opening a report.
  await logAdmin((await requireAdmin()).id, id, "view_doctor");

  const usNpi = doctor.country === "US" && doctor.npi ? doctor.npi : null;
  const [{ data: profile }, { data: verifier }, { data: posts }, doc, npi] = await Promise.all([
    db.from("profiles").select("email, full_name").eq("id", id).maybeSingle(),
    doctor.verified_by ? db.from("profiles").select("email").eq("id", doctor.verified_by).maybeSingle() : Promise.resolve({ data: null }),
    db.from("posts").select("id, title, slug, locale, status, submitted_at, published_at, updated_at").eq("author_id", id).order("updated_at", { ascending: false }),
    doctor.document_path ? db.storage.from("doctor-docs").createSignedUrl(doctor.document_path, 600) : Promise.resolve(null),
    usNpi ? lookupNpi(usNpi, doctor.full_name) : Promise.resolve(null),
  ]);
  const docUrl = doc?.data?.signedUrl ?? null;
  const photo = doctor.photo_path ? db.storage.from("doctor-photos").getPublicUrl(doctor.photo_path).data.publicUrl : null;
  const postIds = (posts ?? []).map((p) => p.id);
  const { data: viewRows } = postIds.length
    ? await db.from("post_views").select("post_id, views").in("post_id", postIds).limit(10000)
    : { data: [] as { post_id: string; views: number }[] };
  const views = new Map<string, number>();
  for (const r of viewRows ?? []) views.set(r.post_id, (views.get(r.post_id) ?? 0) + r.views);
  const country = countryFromCode(doctor.country);
  const website = doctor.website && /^https?:\/\//i.test(doctor.website) ? doctor.website : null;

  return (
    <>
      <div className="head">
        <div>
          <p className="muted" style={{ margin: 0 }}>
            <Link href="/doctors">← Врачи</Link>
          </p>
          <h1>
            {doctor.full_name}
            {doctor.credentials ? `, ${doctor.credentials}` : ""} <span className={doctorPill(doctor.status)}>{DOCTOR_STATUS_LABEL[doctor.status] ?? doctor.status}</span>
          </h1>
          <p>
            {doctor.specialty} · <Link href={`/users/${id}`}>{profile?.email ?? "карточка пользователя"}</Link>
          </p>
          {doctor.review_note ? (
            <p className="err" style={{ margin: "6px 0 0" }}>
              Комментарий модератора: {doctor.review_note}
            </p>
          ) : null}
        </div>
      </div>

      <section className="card" style={{ marginBottom: 14 }}>
        <DoctorActions doctorId={id} status={doctor.status} />
      </section>

      <div className="grid grid--2">
        <section className="card">
          <h2>Заявка</h2>
          <dl className="kv">
            <dt>ФИО</dt>
            <dd>{doctor.full_name}</dd>
            <dt>Регалии</dt>
            <dd>{doctor.credentials || "—"}</dd>
            <dt>Специальность</dt>
            <dd>{doctor.specialty}</dd>
            <dt>Место работы</dt>
            <dd>{doctor.workplace || "—"}</dd>
            <dt>Страна</dt>
            <dd>
              {country?.name ?? doctor.country} <span className="muted mono">{doctor.country}</span>
            </dd>
            <dt>Город</dt>
            <dd>{doctor.city || "—"}</dd>
            <dt>Номер лицензии</dt>
            <dd className="mono">{doctor.license_number || "—"}</dd>
            <dt>NPI</dt>
            <dd className="mono">{doctor.npi || "—"}</dd>
            <dt>Сайт</dt>
            <dd>
              {website ? (
                <a href={website} target="_blank" rel="noreferrer noopener">
                  {doctor.website}
                </a>
              ) : (
                doctor.website || "—"
              )}
            </dd>
            <dt>Фото</dt>
            <dd>
              {photo ? (
                <div className="row" style={{ alignItems: "center" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo} alt="" width={72} height={72} style={{ borderRadius: "50%", objectFit: "cover" }} />
                  <RemovePhoto doctorId={id} />
                </div>
              ) : (
                "не загружено"
              )}
            </dd>
            <dt>Документ</dt>
            <dd>
              {docUrl ? (
                <a className="btn" href={docUrl} target="_blank" rel="noreferrer">
                  Открыть документ
                </a>
              ) : doctor.document_path ? (
                <span className="err">Не удалось получить ссылку на файл</span>
              ) : (
                "не загружен"
              )}
              {docUrl ? <div className="muted" style={{ fontSize: 12 }}>ссылка действует 10 минут</div> : null}
            </dd>
            <dt>Согласие с условиями</dt>
            <dd>{fmtDateTime(doctor.agreed_at)}</dd>
            <dt>Заявка подана</dt>
            <dd>{fmtDateTime(doctor.created_at)}</dd>
            <dt>Изменена</dt>
            <dd>{fmtDateTime(doctor.updated_at)}</dd>
            <dt>Статус</dt>
            <dd>
              <span className={doctorPill(doctor.status)}>{DOCTOR_STATUS_LABEL[doctor.status] ?? doctor.status}</span>
            </dd>
            <dt>Подтверждён</dt>
            <dd>{doctor.verified_at ? `${fmtDateTime(doctor.verified_at)}${verifier?.email ? ` · ${verifier.email}` : ""}` : "—"}</dd>
            <dt>Комментарий</dt>
            <dd>{doctor.review_note || "—"}</dd>
            <dt>ID</dt>
            <dd className="mono">{doctor.id}</dd>
          </dl>
          <h2 style={{ marginTop: 18 }}>О себе</h2>
          {doctor.bio ? <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{doctor.bio}</p> : <p className="muted">Не заполнено</p>}
        </section>

        <section className="card">
          <h2>Проверка</h2>
          {npi ? <NpiCheck npi={usNpi!} r={npi} /> : <ManualCheck us={doctor.country === "US"} />}
        </section>
      </div>

      <section className="card" style={{ marginTop: 14 }}>
        <h2>Статьи</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Заголовок</th>
                <th>Язык</th>
                <th>Статус</th>
                <th>На модерации с</th>
                <th>Опубликована</th>
                <th>Изменена</th>
                <th>Просмотры</th>
              </tr>
            </thead>
            <tbody>
              {(posts ?? []).map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/posts/${p.id}`}>{p.title}</Link>
                    <div className="muted mono">{p.slug}</div>
                  </td>
                  <td className="muted">{LOCALE_LABEL[p.locale] ?? p.locale}</td>
                  <td>
                    <span className={postPill(p.status)}>{POST_STATUS_LABEL[p.status] ?? p.status}</span>
                  </td>
                  <td className="muted">{fmtDate(p.submitted_at)}</td>
                  <td className="muted">{fmtDate(p.published_at)}</td>
                  <td className="muted">{fmtDateTime(p.updated_at)}</td>
                  <td className="muted">{p.status === "published" ? (views.get(p.id) ?? 0) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!posts?.length && <p className="empty">Статей пока нет</p>}
        </div>
      </section>
    </>
  );
}

const MATCH: Record<string, [string, string]> = {
  yes: ["pill pill--good", "совпадает"],
  partial: ["pill pill--warn", "совпадает только фамилия"],
  no: ["pill pill--bad", "не совпадает"],
};

function NpiCheck({ npi, r }: { npi: string; r: NpiResult }) {
  const link = `https://npiregistry.cms.hhs.gov/provider-view/${npi}`;
  if (!r.ok) {
    return (
      <div className="stack">
        <p className="err" style={{ margin: 0 }}>
          Реестр NPPES: {r.error}
        </p>
        <p className="muted" style={{ margin: 0 }}>
          Проверьте вручную:{" "}
          <a href={link} target="_blank" rel="noreferrer noopener">
            карточка NPI {npi}
          </a>
        </p>
      </div>
    );
  }
  const [pill, text] = MATCH[r.nameMatch];
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>
        Данные публичного реестра NPPES (США) по NPI {npi}
      </p>
      <dl className="kv">
        <dt>Имя в реестре</dt>
        <dd>
          {r.name} <span className={pill}>{text}</span>
        </dd>
        <dt>Регалии</dt>
        <dd>{r.credential ?? "—"}</dd>
        <dt>Основная специальность</dt>
        <dd>{r.taxonomy ?? "—"}</dd>
        <dt>Лицензия</dt>
        <dd className="mono">{r.license ?? "—"}</dd>
        <dt>Штат</dt>
        <dd>{r.state ?? "—"}</dd>
        <dt>Статус NPI</dt>
        <dd>{r.active ? <span className="pill pill--good">активен</span> : <span className="pill pill--bad">деактивирован</span>}</dd>
      </dl>
      <p style={{ marginBottom: 0 }}>
        <a href={link} target="_blank" rel="noreferrer noopener">
          Открыть в реестре →
        </a>
      </p>
    </>
  );
}

function ManualCheck({ us }: { us: boolean }) {
  return (
    <div className="stack">
      <p style={{ margin: 0 }}>
        {us
          ? "NPI не указан, автоматически проверить по реестру США нельзя."
          : "Для этой страны автоматической проверки нет, проверка ручная."}
      </p>
      <p className="muted" style={{ margin: 0 }}>
        Сверьте номер лицензии и ФИО с загруженным документом, затем найдите врача в национальном реестре медработников страны (реестр
        минздрава или медицинской палаты). Подтверждайте, только если имя, специальность и номер совпадают.
      </p>
    </div>
  );
}

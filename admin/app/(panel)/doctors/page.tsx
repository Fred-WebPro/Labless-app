import Link from "next/link";
import { adminDb } from "@/lib/supabase";
import { countryFromCode } from "@/lib/country";
import { DOCTOR_STATUS_LABEL, doctorPill, fmtDate, fmtNum } from "@/lib/format";
import type { Doctor } from "@/lib/doctors";

type Props = { searchParams: Promise<{ status?: string }> };

// Applications waiting for a decision come first, then the rest by date.
const ORDER: Record<string, number> = { pending: 0, rejected: 1, verified: 2 };

export default async function Doctors({ searchParams }: Props) {
  const { status = "" } = await searchParams;
  const db = adminDb();
  const { data } = await db
    .from("doctors")
    .select("id, full_name, credentials, specialty, country, city, status, created_at")
    .order("created_at", { ascending: false })
    .limit(1000);
  const all = (data ?? []) as Pick<Doctor, "id" | "full_name" | "credentials" | "specialty" | "country" | "city" | "status" | "created_at">[];
  const counts = new Map<string, number>();
  for (const d of all) counts.set(d.status, (counts.get(d.status) ?? 0) + 1);
  const doctors = (status ? all.filter((d) => d.status === status) : all).sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));

  const ids = doctors.map((d) => d.id);
  const { data: owners } = ids.length ? await db.from("profiles").select("id, email").in("id", ids) : { data: [] };
  const emailOf = new Map((owners ?? []).map((o) => [o.id, o.email]));

  return (
    <>
      <div className="head">
        <div>
          <h1>Врачи</h1>
          <p>
            Заявки врачей на публикацию статей · {fmtNum(counts.get("pending") ?? 0)} ждут проверки
          </p>
        </div>
      </div>
      <div className="filters">
        {["", "pending", "verified", "rejected"].map((s) => (
          <Link key={s || "all"} href={s ? `/doctors?status=${s}` : "/doctors"} className={`btn ${status === s ? "btn--ink" : ""}`}>
            {s ? DOCTOR_STATUS_LABEL[s] : "Все"} <span className="muted">{fmtNum(s ? counts.get(s) ?? 0 : all.length)}</span>
          </Link>
        ))}
      </div>
      <section className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Врач</th>
                <th>Регалии</th>
                <th>Специальность</th>
                <th>Где</th>
                <th>Аккаунт</th>
                <th>Статус</th>
                <th>Заявка</th>
              </tr>
            </thead>
            <tbody>
              {doctors.map((d) => (
                <tr key={d.id}>
                  <td>
                    <Link href={`/doctors/${d.id}`}>{d.full_name}</Link>
                  </td>
                  <td className="muted">{d.credentials || "—"}</td>
                  <td>{d.specialty}</td>
                  <td className="muted">{[countryFromCode(d.country)?.name ?? d.country, d.city].filter(Boolean).join(", ")}</td>
                  <td>
                    <Link href={`/users/${d.id}`} className="mono" style={{ fontWeight: 400 }}>
                      {emailOf.get(d.id) ?? d.id.slice(0, 8)}
                    </Link>
                  </td>
                  <td>
                    <span className={doctorPill(d.status)}>{DOCTOR_STATUS_LABEL[d.status] ?? d.status}</span>
                  </td>
                  <td className="muted">{fmtDate(d.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!doctors.length && <p className="empty">Заявок нет</p>}
        </div>
      </section>
    </>
  );
}

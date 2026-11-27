"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { runAnalysis } from "@/lib/analysis/pipeline";
import { logAdmin as log } from "@/lib/audit";
import { siteSlugs, sourceList } from "@/lib/doctors";
import { requireAdmin } from "@/lib/session";
import { adminDb, adminEmails } from "@/lib/supabase";

export type ActionResult = { ok: boolean; message: string };

async function guardTarget(adminId: string, userId: string): Promise<string | null> {
  if (userId === adminId) return "Нельзя применить это к своему аккаунту.";
  const { data } = await adminDb().auth.admin.getUserById(userId);
  const email = data?.user?.email?.toLowerCase();
  if (email && adminEmails().includes(email)) return "Это главный администратор, его нельзя блокировать или удалять.";
  return null;
}

export async function banUser(userId: string, reason: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const blocked = await guardTarget(admin.id, userId);
  if (blocked) return { ok: false, message: blocked };
  const db = adminDb();
  const { error } = await db.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
  if (error) return { ok: false, message: error.message };
  await db.from("profiles").update({ banned_at: new Date().toISOString(), ban_reason: reason.trim().slice(0, 300) || null }).eq("id", userId);
  await db.from("push_tokens").update({ disabled: true }).eq("user_id", userId);
  await log(admin.id, userId, "ban", { reason });
  revalidatePath(`/users/${userId}`);
  revalidatePath("/users");
  return { ok: true, message: "Пользователь заблокирован. Войти и загружать анализы он больше не сможет." };
}

export async function unbanUser(userId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const db = adminDb();
  const { error } = await db.auth.admin.updateUserById(userId, { ban_duration: "none" });
  if (error) return { ok: false, message: error.message };
  await db.from("profiles").update({ banned_at: null, ban_reason: null }).eq("id", userId);
  await log(admin.id, userId, "unban");
  revalidatePath(`/users/${userId}`);
  revalidatePath("/users");
  return { ok: true, message: "Блокировка снята." };
}

export async function setRole(userId: string, role: "user" | "admin"): Promise<ActionResult> {
  const admin = await requireAdmin();
  if (userId === admin.id) return { ok: false, message: "Нельзя менять роль своему аккаунту." };
  const { error } = await adminDb().from("profiles").update({ role }).eq("id", userId);
  if (error) return { ok: false, message: error.message };
  await log(admin.id, userId, role === "admin" ? "grant_admin" : "revoke_admin");
  revalidatePath(`/users/${userId}`);
  return { ok: true, message: role === "admin" ? "Теперь у пользователя есть доступ к админке." : "Доступ к админке убран." };
}

export async function saveNote(userId: string, note: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const { error } = await adminDb().from("profiles").update({ admin_note: note.trim().slice(0, 4000) || null }).eq("id", userId);
  if (error) return { ok: false, message: error.message };
  await log(admin.id, userId, "note");
  revalidatePath(`/users/${userId}`);
  return { ok: true, message: "Заметка сохранена." };
}

export async function deleteUser(userId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const blocked = await guardTarget(admin.id, userId);
  if (blocked) return { ok: false, message: blocked };
  const db = adminDb();
  const { data: reports } = await db.from("reports").select("files").eq("owner_id", userId);
  const paths = (reports ?? []).flatMap((r) => ((r.files ?? []) as { path: string }[]).map((f) => f.path));
  for (let i = 0; i < paths.length; i += 100) await db.storage.from("reports").remove(paths.slice(i, i + 100));
  const { error } = await db.auth.admin.deleteUser(userId);
  if (error) return { ok: false, message: error.message };
  await log(admin.id, userId, "delete_user");
  revalidatePath("/users");
  return { ok: true, message: "Аккаунт и все его данные удалены." };
}

export async function rerunReport(reportId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const db = adminDb();
  const { data: report } = await db.from("reports").select("owner_id, status").eq("id", reportId).maybeSingle();
  if (!report) return { ok: false, message: "Анализ не найден." };
  if (report.status === "processing") return { ok: false, message: "Разбор уже идёт." };
  await db.from("reports").update({ status: "processing", stage: "queued", error: null }).eq("id", reportId);
  await log(admin.id, report.owner_id, "rerun_report", { report_id: reportId });
  after(() => runAnalysis(reportId));
  revalidatePath(`/reports/${reportId}`);
  revalidatePath(`/users/${report.owner_id}`);
  return { ok: true, message: "Разбор запущен заново. Обновите страницу через минуту." };
}

// ---------- Doctors ----------

function revalidateDoctor(doctorId: string) {
  revalidatePath("/doctors");
  revalidatePath(`/doctors/${doctorId}`);
  revalidatePath(`/users/${doctorId}`);
}

export async function verifyDoctor(doctorId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const db = adminDb();
  const { data: doctor } = await db.from("doctors").select("full_name, status").eq("id", doctorId).maybeSingle();
  if (!doctor) return { ok: false, message: "Заявка не найдена." };
  if (doctor.status === "verified") return { ok: false, message: "Врач уже подтверждён." };
  const { error } = await db
    .from("doctors")
    .update({ status: "verified", verified_at: new Date().toISOString(), verified_by: admin.id, review_note: null })
    .eq("id", doctorId);
  if (error) return { ok: false, message: error.message };
  await log(admin.id, doctorId, "doctor_verify", { name: doctor.full_name });
  revalidateDoctor(doctorId);
  return { ok: true, message: "Врач подтверждён. Теперь он может писать статьи." };
}

export async function rejectDoctor(doctorId: string, reason: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const note = reason.trim().slice(0, 1000);
  if (!note) return { ok: false, message: "Укажите причину: врач увидит её в своём профиле." };
  const db = adminDb();
  const { data: doctor } = await db.from("doctors").select("full_name").eq("id", doctorId).maybeSingle();
  if (!doctor) return { ok: false, message: "Заявка не найдена." };
  const { error } = await db.from("doctors").update({ status: "rejected", review_note: note, verified_at: null, verified_by: null }).eq("id", doctorId);
  if (error) return { ok: false, message: error.message };
  await log(admin.id, doctorId, "doctor_reject", { name: doctor.full_name, reason: note });
  revalidateDoctor(doctorId);
  return { ok: true, message: "Заявка отклонена." };
}

/** Takes down a profile photo that doesn't belong on a medical profile; the doctor can upload another. */
export async function removeDoctorPhoto(doctorId: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const db = adminDb();
  const { data: doctor } = await db.from("doctors").select("full_name, photo_path").eq("id", doctorId).maybeSingle();
  if (!doctor) return { ok: false, message: "Врач не найден." };
  if (!doctor.photo_path) return { ok: false, message: "Фото уже нет." };
  const { error } = await db.from("doctors").update({ photo_path: null }).eq("id", doctorId);
  if (error) return { ok: false, message: error.message };
  await db.storage.from("doctor-photos").remove([doctor.photo_path]);
  await log(admin.id, doctorId, "doctor_photo_remove", { name: doctor.full_name });
  revalidateDoctor(doctorId);
  return { ok: true, message: "Фото удалено. На сайте оно пропадёт в течение пяти минут." };
}

// ---------- Posts ----------

type PostDecision = "publish" | "changes" | "reject" | "unpublish";

// From which statuses each decision is allowed, the new status and the audit action.
const DECISIONS: Record<PostDecision, { from: string[]; to: string; action: string; done: string }> = {
  publish: { from: ["submitted", "changes_requested"], to: "published", action: "post_publish", done: "Статья опубликована." },
  changes: { from: ["submitted", "rejected"], to: "changes_requested", action: "post_changes", done: "Статья возвращена автору на доработку." },
  reject: { from: ["submitted", "changes_requested"], to: "rejected", action: "post_reject", done: "Статья отклонена." },
  unpublish: { from: ["published"], to: "changes_requested", action: "post_unpublish", done: "Статья снята с публикации и возвращена на доработку." },
};

export async function moderatePost(postId: string, decision: PostDecision, note: string): Promise<ActionResult> {
  const admin = await requireAdmin();
  const d = DECISIONS[decision];
  if (!d) return { ok: false, message: "Неизвестное действие." };
  const text = note.trim().slice(0, 2000);
  if (decision !== "publish" && !text) return { ok: false, message: "Напишите комментарий: автор увидит, что исправить или почему статья не подходит." };

  const db = adminDb();
  const { data: post } = await db.from("posts").select("id, author_id, title, slug, status, sources").eq("id", postId).maybeSingle();
  if (!post) return { ok: false, message: "Статья не найдена." };
  if (!d.from.includes(post.status)) return { ok: false, message: "Статус статьи уже изменился. Обновите страницу." };

  let warning = "";
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status: d.to, reviewed_by: admin.id };
  if (decision === "publish") {
    const { data: author } = await db.from("doctors").select("status").eq("id", post.author_id).maybeSingle();
    if (author?.status !== "verified") return { ok: false, message: "Автор не подтверждён как врач. Сначала проверьте его заявку." };
    if (!sourceList(post.sources).length) return { ok: false, message: "Нужен хотя бы один источник." };
    const slugs = await siteSlugs();
    if (slugs?.has(post.slug)) return { ok: false, message: `Адрес «${post.slug}» уже занят статьёй сайта. Попросите автора сменить его.` };
    if (!slugs) warning = " Каталог сайта недоступен, совпадение адреса со статьями сайта не проверено.";
    patch.published_at = now;
    patch.review_note = null;
  } else {
    patch.review_note = text;
  }

  // The status filter guards against two admins deciding on the same post at once.
  const { data: updated, error } = await db.from("posts").update(patch).eq("id", postId).eq("status", post.status).select("id");
  if (error) return { ok: false, message: error.message };
  if (!updated?.length) return { ok: false, message: "Статус статьи уже изменился. Обновите страницу." };
  await log(admin.id, post.author_id, d.action, { post_id: post.id, title: post.title, ...(text ? { reason: text } : {}) });
  revalidatePath("/posts");
  revalidatePath(`/posts/${postId}`);
  revalidatePath(`/doctors/${post.author_id}`);
  return { ok: true, message: d.done + warning };
}

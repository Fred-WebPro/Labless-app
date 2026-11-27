"use client";

import { useState } from "react";
import { moderatePost, rejectDoctor, removeDoctorPhoto, verifyDoctor } from "@/lib/actions";
import { useAction } from "@/components/UserActions";

export function DoctorActions({ doctorId, status }: { doctorId: string; status: string }) {
  const { pending, result, run } = useAction();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  return (
    <div className="stack">
      <div className="row">
        {status !== "verified" ? (
          <button className="btn btn--ink" disabled={pending} onClick={() => run(() => verifyDoctor(doctorId))}>
            {pending && !rejecting ? "Подтверждаем…" : "Подтвердить"}
          </button>
        ) : null}
        {status !== "rejected" ? (
          <button className="btn" style={{ color: "var(--pen)" }} disabled={pending} onClick={() => setRejecting(!rejecting)}>
            Отклонить
          </button>
        ) : null}
      </div>

      {rejecting && status !== "rejected" ? (
        <div className="card stack" style={{ background: "var(--pen-soft)" }}>
          <label className="field">
            Причина (врач увидит её в своём профиле)
            <textarea
              className="input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Не читается документ, номер лицензии не совпадает с реестром, специальность не медицинская…"
            />
          </label>
          <div className="row">
            <button className="btn btn--pen" disabled={pending || !reason.trim()} onClick={() => run(() => rejectDoctor(doctorId, reason), (r) => r.ok && setRejecting(false))}>
              {pending ? "Отклоняем…" : "Отклонить заявку"}
            </button>
            <button className="btn" onClick={() => setRejecting(false)}>
              Отмена
            </button>
          </div>
        </div>
      ) : null}

      {result ? <p className={result.ok ? "ok" : "err"}>{result.message}</p> : null}
    </div>
  );
}

export function RemovePhoto({ doctorId }: { doctorId: string }) {
  const { pending, result, run } = useAction();
  return (
    <div className="stack">
      <button
        className="btn"
        style={{ color: "var(--pen)" }}
        disabled={pending}
        onClick={() => window.confirm("Удалить фото профиля? Врач сможет загрузить новое.") && run(() => removeDoctorPhoto(doctorId))}
      >
        {pending ? "Удаляем…" : "Удалить фото"}
      </button>
      {result ? <p className={result.ok ? "ok" : "err"}>{result.message}</p> : null}
    </div>
  );
}

type Decision = "publish" | "changes" | "reject" | "unpublish";

export function PostActions({ postId, status, canPublish }: { postId: string; status: string; canPublish: boolean }) {
  const { pending, result, run } = useAction();
  const [note, setNote] = useState("");
  const decide = (d: Decision) => run(() => moderatePost(postId, d, note), (r) => r.ok && setNote(""));
  const needNote = !note.trim();
  // Same transitions the server allows; the buttons only hide what would be refused anyway.
  const can = {
    publish: status === "submitted" || status === "changes_requested",
    changes: status === "submitted" || status === "rejected",
    reject: status === "submitted" || status === "changes_requested",
    unpublish: status === "published",
  };

  if (!can.publish && !can.changes && !can.reject && !can.unpublish) {
    return <p className="muted" style={{ margin: 0 }}>Черновик: автор ещё не отправил статью на модерацию.</p>;
  }

  return (
    <div className="stack">
      <label className="field">
        Комментарий автору
        <textarea
          className="input"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Что исправить, каких источников не хватает, почему статья не подходит. Обязателен для всех действий, кроме публикации."
        />
      </label>
      <div className="row">
        {can.publish ? (
          <button className="btn btn--ink" disabled={pending || !canPublish} onClick={() => decide("publish")}>
            Опубликовать
          </button>
        ) : null}
        {can.changes ? (
          <button className="btn" disabled={pending || needNote} onClick={() => decide("changes")}>
            Вернуть на доработку
          </button>
        ) : null}
        {can.reject ? (
          <button className="btn" style={{ color: "var(--pen)" }} disabled={pending || needNote} onClick={() => decide("reject")}>
            Отклонить
          </button>
        ) : null}
        {can.unpublish ? (
          <button className="btn btn--pen" disabled={pending || needNote} onClick={() => decide("unpublish")}>
            Снять с публикации
          </button>
        ) : null}
        {pending ? <span className="muted">Сохраняем…</span> : null}
      </div>
      {result ? <p className={result.ok ? "ok" : "err"} style={{ margin: 0 }}>{result.message}</p> : null}
    </div>
  );
}

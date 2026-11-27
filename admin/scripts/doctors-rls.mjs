// Checks the access rules for doctors, posts and licence documents against the live database
// with a throwaway account, then deletes it. Usage: node scripts/doctors-rls.mjs
import fs from "node:fs";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "")]));
const URL = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const svc = createClient(URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(URL, ANON, { auth: { persistSession: false } });
let fails = 0; const ok = (c, l, x = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${l}${x ? "  (" + x + ")" : ""}`); if (!c) fails++; };
const email = `qa+doc${crypto.randomBytes(4).toString("hex")}@labless.test`, password = crypto.randomBytes(12).toString("base64url");
const { data: cu, error: ce } = await svc.auth.admin.createUser({ email, password, email_confirm: true });
if (ce) throw ce;
const uid = cu.user.id;
try {
  const c = createClient(URL, ANON, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email, password });
  const { error: e1 } = await c.from("doctors").insert({ id: uid, full_name: "Test Doctor", specialty: "Endocrinology", country: "US", npi: "1234567890", license_number: "X1" });
  ok(!e1, "doctor can apply", e1?.message);
  const { error: e2 } = await c.from("doctors").update({ status: "verified" }).eq("id", uid);
  ok(!!e2, "doctor can't verify themselves", e2?.message?.slice(0, 50));
  const { error: e3 } = await c.from("posts").insert({ author_id: uid, slug: "qa-test-post", title: "A test post title here", description: "A test description long enough to pass.", body: "## Hi\nText", status: "draft" });
  ok(!!e3, "unverified doctor can't write", e3?.message?.slice(0, 50));
  const up = await c.storage.from("doctor-docs").upload(`${uid}/license-1.pdf`, new Blob(["%PDF-1.4 test"], { type: "application/pdf" }), { contentType: "application/pdf" });
  ok(!up.error, "doctor uploads own document", up.error?.message);
  const up2 = await c.storage.from("doctor-docs").upload(`someone-else/license.pdf`, new Blob(["x"], { type: "application/pdf" }), { contentType: "application/pdf" });
  ok(!!up2.error, "can't upload into another folder");
  const { data: v0 } = await anon.from("doctor_profiles").select("id").eq("id", uid);
  ok((v0 ?? []).length === 0, "pending doctor is not public");
  await svc.from("doctors").update({ status: "verified", verified_at: new Date().toISOString() }).eq("id", uid);
  const { data: v1, error: ve } = await anon.from("doctor_profiles").select("id, full_name").eq("id", uid);
  ok((v1 ?? []).length === 1, "verified doctor is public", ve?.message);
  const { data: priv } = await anon.from("doctors").select("license_number").eq("id", uid);
  ok((priv ?? []).length === 0, "licence data not readable anonymously");
  const { data: p, error: e4 } = await c.from("posts").insert({ author_id: uid, slug: "qa-test-post", title: "A test post title here", description: "A test description long enough to pass.", body: "## Hi\nText", status: "submitted" }).select("id, submitted_at").single();
  ok(!e4 && !!p?.submitted_at, "verified doctor submits a post", e4?.message);
  const { error: e5 } = await c.from("posts").update({ status: "published" }).eq("id", p.id);
  ok(!!e5, "author can't publish", e5?.message?.slice(0, 50));
  const { data: a0 } = await anon.from("posts").select("id").eq("id", p.id);
  ok((a0 ?? []).length === 0, "submitted post is not public");
  await svc.from("posts").update({ status: "published", published_at: new Date().toISOString() }).eq("id", p.id);
  const { data: a1 } = await anon.from("posts").select("id").eq("id", p.id);
  ok((a1 ?? []).length === 1, "published post is public");
  const { error: e6 } = await c.from("posts").update({ title: "Changed title of the post" }).eq("id", p.id).select("id").single();
  ok(!!e6, "published post is read-only for author");
  await c.from("doctors").update({ license_number: "X2" }).eq("id", uid);
  const { data: back } = await svc.from("doctors").select("status").eq("id", uid).single();
  ok(back.status === "pending", "licence change sends profile back to review", back.status);
} finally {
  await svc.storage.from("doctor-docs").remove([`${uid}/license-1.pdf`]);
  await svc.auth.admin.deleteUser(uid);
  const { data: left } = await svc.from("posts").select("id").eq("author_id", uid);
  console.log("cleanup: posts left", (left ?? []).length);
}
console.log(fails ? `${fails} FAILED` : "ALL PASSED");

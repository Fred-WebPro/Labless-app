// Checks profile photos and view statistics (migration 013) against the live database with
// two throwaway accounts, then deletes them. Usage: node scripts/doctor-photos-views-rls.mjs
import fs from "node:fs";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "")]));
const URL = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const svc = createClient(URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const anon = createClient(URL, ANON, { auth: { persistSession: false } });
let fails = 0; const ok = (c, l, x = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${l}${x ? "  (" + x + ")" : ""}`); if (!c) fails++; };

async function account() {
  const email = `qa+doc${crypto.randomBytes(4).toString("hex")}@labless.test`, password = crypto.randomBytes(12).toString("base64url");
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const c = createClient(URL, ANON, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email, password });
  return { uid: data.user.id, c };
}

// A 1x1 JPEG.
const jpeg = new Blob([Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64")], { type: "image/jpeg" });
const slug = `qa-views-${crypto.randomBytes(3).toString("hex")}`;
const a = await account(), b = await account();
const photo = `${a.uid}/photo-1.jpg`;
try {
  await a.c.from("doctors").insert({ id: a.uid, full_name: "Test Doctor", specialty: "Endocrinology", country: "US" });
  await b.c.from("doctors").insert({ id: b.uid, full_name: "Other Doctor", specialty: "Cardiology", country: "US" });

  const up = await a.c.storage.from("doctor-photos").upload(photo, jpeg, { contentType: "image/jpeg" });
  ok(!up.error, "doctor uploads own photo", up.error?.message);
  const up2 = await a.c.storage.from("doctor-photos").upload(`${b.uid}/photo-1.jpg`, jpeg, { contentType: "image/jpeg" });
  ok(!!up2.error, "can't upload into another doctor's folder");
  const up3 = await a.c.storage.from("doctor-photos").upload(`${a.uid}/x.pdf`, new Blob(["%PDF"], { type: "application/pdf" }), { contentType: "application/pdf" });
  ok(!!up3.error, "photos bucket refuses non-images");
  const { error: pe } = await a.c.from("doctors").update({ photo_path: photo }).eq("id", a.uid);
  ok(!pe, "doctor sets photo_path", pe?.message);
  const { error: pe2 } = await a.c.from("doctors").update({ photo_path: "../etc/passwd" }).eq("id", a.uid);
  ok(!!pe2, "malformed photo_path refused");
  const { data: st } = await svc.from("doctors").select("status").eq("id", a.uid).single();
  ok(st.status === "pending", "photo change alone doesn't change status", st.status);

  await svc.from("doctors").update({ status: "verified", verified_at: new Date().toISOString() }).eq("id", a.uid);
  const { data: prof } = await anon.from("doctor_profiles").select("photo_path").eq("id", a.uid).single();
  ok(prof?.photo_path === photo, "photo is on the public profile");
  const pub = await fetch(`${URL}/storage/v1/object/public/doctor-photos/${photo}`);
  ok(pub.status === 200, "photo is publicly served", String(pub.status));

  const { data: post } = await a.c.from("posts").insert({ author_id: a.uid, slug, title: "A test post title here", description: "A test description long enough to pass.", body: "## Hi\nText", status: "submitted" }).select("id").single();
  await anon.rpc("record_post_view", { p_slug: slug });
  let { data: rows } = await svc.from("post_views").select("views").eq("post_id", post.id);
  ok((rows ?? []).length === 0, "unpublished post isn't counted");
  await svc.from("posts").update({ status: "published", published_at: new Date().toISOString() }).eq("id", post.id);
  const r1 = await anon.rpc("record_post_view", { p_slug: slug });
  await anon.rpc("record_post_view", { p_slug: slug });
  await b.c.rpc("record_post_view", { p_slug: slug });
  await a.c.rpc("record_post_view", { p_slug: slug });
  ({ data: rows } = await svc.from("post_views").select("views").eq("post_id", post.id));
  ok(!r1.error && rows?.[0]?.views === 3, "readers counted, author's own view not", `${r1.error?.message ?? ""} views=${rows?.[0]?.views}`);

  const { data: anonRows } = await anon.from("post_views").select("views");
  ok((anonRows ?? []).length === 0, "anonymous can't read view counts");
  const { error: ins } = await anon.from("post_views").insert({ post_id: post.id, views: 1000 });
  ok(!!ins, "anonymous can't write view counts directly");
  const { error: ins2 } = await a.c.from("post_views").update({ views: 1000 }).eq("post_id", post.id);
  const { data: same } = await svc.from("post_views").select("views").eq("post_id", post.id);
  ok(same?.[0]?.views === 3, "author can't edit view counts", ins2?.message?.slice(0, 40));
  const { data: bRows } = await b.c.from("post_views").select("views").eq("post_id", post.id);
  ok((bRows ?? []).length === 0, "another doctor can't read these counts");

  await anon.rpc("record_profile_view", { p_doctor: a.uid });
  await a.c.rpc("record_profile_view", { p_doctor: a.uid });
  await anon.rpc("record_profile_view", { p_doctor: b.uid });
  const { data: pv } = await svc.from("profile_views").select("doctor_id, views").in("doctor_id", [a.uid, b.uid]);
  ok(pv?.length === 1 && pv[0].doctor_id === a.uid && pv[0].views === 1, "profile views: verified only, own visits not counted", JSON.stringify(pv));

  const { data: sa, error: se } = await a.c.rpc("my_view_stats");
  ok(!se && sa.posts.length === 1 && sa.posts[0].total === 3 && sa.posts[0].last30 === 3 && sa.profile.last30 === 1 && sa.daily.length === 30 && sa.daily.at(-1).posts === 3,
    "author's stats", se?.message ?? JSON.stringify({ posts: sa?.posts, profile: sa?.profile, days: sa?.daily?.length }));
  const { data: sb } = await b.c.rpc("my_view_stats");
  ok(sb?.posts.length === 0 && sb.profile.total === 0, "another doctor's stats don't include them");
  const { error: sx } = await anon.rpc("my_view_stats");
  ok(!!sx, "anonymous can't call my_view_stats");

  const del = await a.c.storage.from("doctor-photos").remove([photo]);
  const after = await fetch(`${URL}/storage/v1/object/public/doctor-photos/${photo}?t=${Date.now()}`);
  ok(!del.error && del.data?.length === 1 && after.status !== 200, "doctor deletes own photo", `${del.error?.message ?? ""} ${after.status}`);
} finally {
  await svc.storage.from("doctor-photos").remove([photo]);
  await svc.auth.admin.deleteUser(a.uid);
  await svc.auth.admin.deleteUser(b.uid);
  const { data: left } = await svc.from("posts").select("id").eq("slug", slug);
  console.log("cleanup: posts left", (left ?? []).length);
}
console.log(fails ? `${fails} FAILED` : "ALL PASSED");

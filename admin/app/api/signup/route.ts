import { recordGeo } from "@/lib/geo";
import { adminDb, json as plainJson } from "@/lib/supabase";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// The public site creates doctor accounts from the browser. Only its origins get CORS;
// the mobile app sends no Origin header and is answered exactly as before.
const ALLOWED_ORIGINS = ["https://labless.dilami.pro", "http://localhost:3000"];

function withCors(req: Request, res: Response): Response {
  const origin = req.headers.get("origin");
  if (origin && ALLOWED_ORIGINS.includes(origin)) res.headers.set("access-control-allow-origin", origin);
  res.headers.set("access-control-allow-methods", "POST, OPTIONS");
  res.headers.set("access-control-allow-headers", "content-type");
  res.headers.set("vary", "Origin");
  return res;
}

export function OPTIONS(req: Request) {
  return withCors(req, new Response(null, { status: 204, headers: { "access-control-max-age": "86400" } }));
}

/**
 * Creates a confirmed account so people can start right away without an email round trip.
 * The app signs in with the same credentials right after this call.
 */
export async function POST(req: Request) {
  const json = (body: unknown, status = 200) => withCors(req, plainJson(body, status));
  let body: { email?: string; password?: string; name?: string; locale?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  const name = (body.name ?? "").trim().slice(0, 60);
  const locale = ["en", "es", "ru"].includes(body.locale ?? "") ? body.locale! : "en";

  if (!EMAIL.test(email)) return json({ error: "invalid_email" }, 400);
  if (password.length < 8) return json({ error: "weak_password" }, 400);

  const { data, error } = await adminDb().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name, locale },
  });
  if (error) {
    const exists = /already|registered|exists/i.test(error.message);
    return json({ error: exists ? "email_taken" : "signup_failed", message: error.message }, exists ? 409 : 400);
  }
  if (data.user) await recordGeo(req, data.user.id).catch(() => {});
  return json({ ok: true });
}

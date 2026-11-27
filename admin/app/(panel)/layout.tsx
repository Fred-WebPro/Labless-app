import type { ReactNode } from "react";
import { Nav } from "@/components/Nav";
import { requireAdmin } from "@/lib/session";
import { adminDb } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export default async function PanelLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  // Two head-only counts for the nav badges; zero if the tables aren't there yet.
  const db = adminDb();
  const [{ count: doctors }, { count: posts }] = await Promise.all([
    db.from("doctors").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("posts").select("id", { count: "exact", head: true }).eq("status", "submitted"),
  ]);
  return (
    <div className="shell">
      <Nav email={admin.email} badges={{ doctors: doctors ?? 0, posts: posts ?? 0 }} />
      <main className="main">{children}</main>
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { browserClient } from "@/lib/browser";

const LINKS = [
  { href: "/", label: "Обзор" },
  { href: "/users", label: "Пользователи" },
  { href: "/reports", label: "Анализы" },
  { href: "/health", label: "Здоровье" },
  { href: "/activity", label: "Активность" },
  { href: "/push", label: "Рассылки" },
  { href: "/doctors", label: "Врачи", badge: "doctors" },
  { href: "/posts", label: "Статьи врачей", badge: "posts" },
] as const;

/** What waits for a moderator: doctors to verify, articles to review. */
export type NavBadges = { doctors: number; posts: number };

export function Nav({ email, badges }: { email: string; badges: NavBadges }) {
  const path = usePathname();
  const router = useRouter();
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));

  const signOut = async () => {
    await browserClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  };

  return (
    <aside className="side">
      <Link href="/" className="brand">
        <span>
          <s>Lab</s>less
        </span>
        <small>admin</small>
      </Link>
      <nav className="nav">
        {LINKS.map((l) => {
          const count = "badge" in l ? badges[l.badge] : 0;
          return (
            <Link key={l.href} href={l.href} aria-current={active(l.href) ? "page" : undefined}>
              {l.label}
              {count ? <span className="nav__badge">{count}</span> : null}
            </Link>
          );
        })}
      </nav>
      <div className="side__foot">
        <span className="mono">{email}</span>
        <button className="btn" onClick={signOut}>
          Выйти
        </button>
      </div>
    </aside>
  );
}

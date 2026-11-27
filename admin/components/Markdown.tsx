import type { ReactNode } from "react";
import { SITE_URL } from "@/lib/doctors";

/**
 * Preview of a doctor's Markdown body, the subset the site renders: headings, paragraphs,
 * - and 1. lists, > notes, **bold** and [text](href). Everything is plain React text, so
 * raw HTML in the body shows up as text and never runs. Links go out only to https or the site.
 */
export function Markdown({ source }: { source: string }) {
  type Block = { kind: "h" | "p" | "ul" | "ol" | "note"; level?: number; lines: string[] };
  const blocks: Block[] = [];
  let cur = null as Block | null;
  const push = (kind: Block["kind"], line: string, level?: number) => {
    if (!cur || cur.kind !== kind || kind === "h") {
      cur = { kind, level, lines: [] };
      blocks.push(cur);
    }
    cur.lines.push(line);
  };

  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    let m: RegExpMatchArray | null;
    if (!line) cur = null;
    else if ((m = line.match(/^(#{1,4})\s+(.*)$/))) push("h", m[2], m[1].length);
    else if ((m = line.match(/^[-*]\s+(.*)$/))) push("ul", m[1]);
    else if ((m = line.match(/^\d+[.)]\s+(.*)$/))) push("ol", m[1]);
    else if ((m = line.match(/^>\s?(.*)$/))) push("note", m[1]);
    else if (cur && (cur.kind === "ul" || cur.kind === "ol")) cur.lines[cur.lines.length - 1] += ` ${line}`;
    else push("p", line);
  }

  return (
    <div className="md">
      {blocks.map((b, i) => {
        if (b.kind === "h") return (b.level ?? 2) <= 2 ? <h3 key={i}>{inline(b.lines[0])}</h3> : <h4 key={i}>{inline(b.lines[0])}</h4>;
        if (b.kind === "ul" || b.kind === "ol") {
          const items = b.lines.map((l, j) => <li key={j}>{inline(l)}</li>);
          return b.kind === "ul" ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>;
        }
        if (b.kind === "note") return <blockquote key={i}>{inline(b.lines.join(" "))}</blockquote>;
        return <p key={i}>{inline(b.lines.join(" "))}</p>;
      })}
      {!blocks.length && <p className="empty">Текст пустой</p>}
    </div>
  );
}

/** Where a link in the body may point: an https URL or a path on the site. Null for anything else. */
function safeHref(href: string): string | null {
  if (/^https:\/\/[^\s/]+/i.test(href)) return href;
  if (/^\/(?!\/)/.test(href)) return SITE_URL + href;
  return null;
}

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(<b key={m.index}>{m[1]}</b>);
    else {
      const href = safeHref(m[3]);
      out.push(
        href ? (
          <a key={m.index} href={href} target="_blank" rel="noreferrer noopener">
            {m[2]}
          </a>
        ) : (
          // An unsafe or relative-looking link: keep the words, flag the target.
          <span key={m.index} title={m[3]}>
            {m[2]} <span className="pill pill--bad">ссылка не https: {m[3].slice(0, 60)}</span>
          </span>
        ),
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

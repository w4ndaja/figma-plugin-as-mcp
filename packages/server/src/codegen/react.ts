import type { El } from "./mappers";

// FR-301: JSX + Tailwind. Common layout props map to Tailwind classes; the rest become inline style.
const TAILWIND: Record<string, (v: string) => string | null> = {
  display: (v) => (v === "flex" ? "flex" : null),
  "flex-direction": (v) => (v === "row" ? "flex-row" : v === "column" ? "flex-col" : null),
  "justify-content": (v) =>
    ({ "flex-start": "justify-start", center: "justify-center", "flex-end": "justify-end", "space-between": "justify-between" })[v] ?? null,
  "align-items": (v) =>
    ({ "flex-start": "items-start", center: "items-center", "flex-end": "items-end", baseline: "items-baseline" })[v] ?? null,
  gap: (v) => `gap-[${v}]`,
  padding: (v) => `p-[${v.replace(/ /g, "_")}]`,
  "font-size": (v) => `text-[${v}]`,
  "font-weight": (v) => `font-[${v}]`,
  "line-height": (v) => `leading-[${v}]`,
  "text-align": (v) =>
    v === "center" ? "text-center" : v === "right" ? "text-right" : v === "justify" ? "text-justify" : null,
  background: (v) => `bg-[${v}]`,
  color: (v) => `text-[${v}]`,
};

const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function tailwind(style: Record<string, string>): { className: string; rest: Record<string, string> } {
  const classes: string[] = [];
  const rest: Record<string, string> = {};
  for (const [k, v] of Object.entries(style)) {
    const mapped = TAILWIND[k]?.(v);
    if (mapped) classes.push(mapped);
    else rest[k] = v;
  }
  return { className: classes.join(" "), rest };
}

function render(el: El, includeStyles: boolean): string {
  const { className, rest } = tailwind(el.style);
  const cls = includeStyles && className ? ` className="${className}"` : "";
  const style =
    includeStyles && Object.keys(rest).length
      ? ` style={{ ${Object.entries(rest)
          .map(([k, v]) => `${camel(k)}: ${JSON.stringify(v)}`)
          .join(", ")} }}`
      : "";
  if (el.text != null) return `<p${cls}${style}>{${JSON.stringify(el.text)}}</p>`;
  const kids = el.children.map((c) => render(c, includeStyles)).join("\n");
  const body = kids ? `\n${kids.replace(/^/gm, "  ")}\n` : "";
  return `<div${cls}${style}>${body}</div>`;
}

export function toReactRoot(el: El, includeStyles: boolean): string {
  return render(el, includeStyles);
}

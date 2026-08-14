import type { El } from "./mappers";

// FR-303: semantic HTML with inline CSS (kebab-case properties).
function render(el: El): string {
  const style = Object.keys(el.style).length
    ? ` style="${Object.entries(el.style)
        .map(([k, v]) => `${k}: ${v};`)
        .join(" ")}"`
    : "";
  if (el.text != null) return `<p${style}>${escapeHtml(el.text)}</p>`;
  const kids = el.children.map(render).join("\n");
  const body = kids ? `\n${kids.replace(/^/gm, "  ")}\n` : "";
  return `<div${style}>${body}</div>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function toHtmlPage(el: El): string {
  return `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n</head>\n<body>\n${render(el).replace(/^/gm, "  ")}\n</body>\n</html>`;
}

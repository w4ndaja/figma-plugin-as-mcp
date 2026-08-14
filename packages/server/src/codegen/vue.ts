import type { El } from "./mappers";

// FR-302: Vue 3 Composition API SFC. Template uses inline styles (camelCase), so no scoped CSS
// is required; text is inlined per node.
const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

function render(el: El): string {
  const style = Object.keys(el.style).length
    ? ` :style="{ ${Object.entries(el.style)
        .map(([k, v]) => `${camel(k)}: ${JSON.stringify(v)}`)
        .join(", ")} }"`
    : "";
  if (el.text != null) return `<p${style}>{{ ${JSON.stringify(el.text)} }}</p>`;
  const kids = el.children.map(render).join("\n");
  const body = kids ? `\n${kids.replace(/^/gm, "  ")}\n` : "";
  return `<div${style}>${body}</div>`;
}

export function toVueSfc(el: El): string {
  return `<script setup lang="ts">\n</script>\n\n<template>\n${render(el).replace(/^/gm, "  ")}\n</template>`;
}

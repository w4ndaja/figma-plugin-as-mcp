/**
 * Browser-safe contracts entry for the Figma plugin sandbox.
 *
 * The root barrel (`src/index.ts`) additionally re-exports
 * `./bridge-supervisor`, which imports node builtins (`node:fs`, `node:os`,
 * `node:child_process`, ...) and therefore cannot be bundled into the plugin
 * (esbuild, platform "browser"). The plugin compiles against this subpath
 * instead; node-side consumers keep importing the root barrel.
 */
export * from "./messages";
export * from "./tool-schemas";
export * from "./design-context";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts" },
  outDir: "dist",
  format: ["esm"],
  platform: "node",
  target: "node24",
  // One dependency-free file: every runtime dependency is inlined, so a cold `npx` installs nothing.
  noExternal: [/.*/],
  // ws loads these optional native addons in a try/catch and falls back to JS when they are missing.
  external: ["bufferutil", "utf-8-validate"],
  // Bundled CommonJS (ws, parts of the MCP SDK) calls require(), which ESM output lacks.
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __sidecanvasCreateRequire } from 'node:module';\nconst require = __sidecanvasCreateRequire(import.meta.url);",
  },
  clean: true,
  splitting: false,
  sourcemap: true,
  dts: false,
});

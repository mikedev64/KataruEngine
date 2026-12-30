import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { kataruVitePlugin } from "../../packages/tools/vite-plugin-kataru/src/index.ts";

const projectDir = path.dirname(fileURLToPath(import.meta.url));
const monorepoRoot = path.resolve(projectDir, "../..");

const kataruCoreEntry = fileURLToPath(
  new URL("../../packages/engine/core/src/index.ts", import.meta.url),
);
const kataruRendererEntry = fileURLToPath(
  new URL("../../packages/engine/renderer/src/index.ts", import.meta.url),
);

export default defineConfig({
  base: "/",
  plugins: [
    react(),
    kataruVitePlugin({
      scriptsDir: "src/scripts",
      typesOut: "types/kataru.types.d.ts",
      historyDir: "history",
      rootDir: "public",
      entryScene: "intro",
      compilerSourceDir: "../../libraries/kataru-compiler",
    }),
  ],
  resolve: {
    alias: {
      "@kataru/core": kataruCoreEntry,
      "@kataru/renderer": kataruRendererEntry,
    },
  },
  server: {
    fs: {
      allow: [monorepoRoot],
    },
  },
});

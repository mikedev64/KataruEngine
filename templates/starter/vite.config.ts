import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { kataruVitePlugin } from "@kataru/vite-plugin";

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
    }),
  ],
});

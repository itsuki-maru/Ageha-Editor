import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    css: { include: [/\/taskList\.css\?raw$/] },
    include: ["src/test/**/*.test.ts"],
  },
});

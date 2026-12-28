import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
 plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8787", "/runtime.json": "http://127.0.0.1:8787" } },
  build: { chunkSizeWarningLimit: 1600 },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});

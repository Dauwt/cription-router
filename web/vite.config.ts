/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The Go server embeds the build from internal/webui/assets/dist and serves it under /ui/.
// During development, `pnpm dev` proxies API calls to a running router (default :8317).
const routerTarget = process.env.CRIPTION_ROUTER_URL ?? "http://127.0.0.1:8317";

export default defineConfig({
  base: "/ui/",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../internal/webui/assets/dist",
    emptyOutDir: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
  server: {
    proxy: {
      "/v1": { target: routerTarget, changeOrigin: false },
      "/v8": { target: routerTarget, changeOrigin: false },
      "/v0": { target: routerTarget, changeOrigin: false },
    },
  },
});

import solid from "@solidjs/vite-plugin";
import UnoCSS from "@unocss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [UnoCSS(), solid()],
  optimizeDeps: { exclude: ["gifski-wasm"] },
  worker: { format: "es" },
  server: {
    proxy: {
      "/ws": { target: "http://127.0.0.1:3000", ws: true },
      "/api": { target: "http://127.0.0.1:3000" },
    },
  },
});

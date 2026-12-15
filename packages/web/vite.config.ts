import solid from "@solidjs/vite-plugin";
import UnoCSS from "@unocss/vite";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

/** Serves the Tetraim page at /tetraim in development, as the production server does. */
function tetraimRoute(): Plugin {
  return {
    name: "tetraim-route",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === "/tetraim" || req.url?.startsWith("/tetraim?")) req.url = req.url.replace("/tetraim", "/tetraim.html");
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [UnoCSS(), solid(), tetraimRoute()],
  build: {
    rolldownOptions: {
      input: { main: resolve(import.meta.dirname, "index.html"), tetraim: resolve(import.meta.dirname, "tetraim.html") },
    },
  },
  optimizeDeps: { exclude: ["gifski-wasm"] },
  worker: { format: "es" },
  server: {
    proxy: {
      "/ws": { target: "http://127.0.0.1:3000", ws: true },
      "/api": { target: "http://127.0.0.1:3000" },
      // Tetraim's Colyseus endpoints (matchmaking over HTTP, then a WebSocket per room).
      "/colyseus": { target: "http://127.0.0.1:3000", ws: true },
    },
  },
});

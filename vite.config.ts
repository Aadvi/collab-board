import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // The app, plus the rendering benchmark at /bench.html.
      input: { main: "index.html", bench: "bench.html" },
    },
  },
  server: {
    // In development, forward board WebSocket traffic to `wrangler dev`.
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true },
    },
  },
});

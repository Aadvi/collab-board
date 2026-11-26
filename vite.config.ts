import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // In development, forward board WebSocket traffic to `wrangler dev`.
    proxy: {
      "/parties": { target: "http://localhost:8787", ws: true },
    },
  },
});

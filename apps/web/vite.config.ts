import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      "/api": process.env.API_PROXY_TARGET ?? "http://localhost:3000",
      "/socket.io": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:3000",
        ws: true,
      },
    },
  },
});

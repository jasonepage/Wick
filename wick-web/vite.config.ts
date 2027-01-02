import { defineConfig } from "vite";

// base './' so a production build works when hosted under a subpath
// (e.g. GitHub Pages /wick/, keeping links on GitHub Pages per C5).
export default defineConfig({
  base: "./",
  server: {
    port: 5173,
    // Real scores in dev without a Gemini key: open /?server=ws://localhost:5173
    proxy: Object.fromEntries(["/warmth", "/keeper", "/reveal"].map((p) => [p, { target: "https://guesswick.com", changeOrigin: true }])),
  },
});

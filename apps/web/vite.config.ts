import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// GitHub Pages serves the app from /<repo>/, so the base has to match the repo
// name. Local dev and preview keep "/" so links behave the same either way.
const base = process.env.GITHUB_PAGES === "true" ? "/lockviz/" : "/";

export default defineConfig({
  base,
  plugins: [react()],
  build: {
    target: "es2022",
    sourcemap: true,
  },
});

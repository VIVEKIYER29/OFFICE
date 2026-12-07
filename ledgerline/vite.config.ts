import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run build` → normal static site in dist/ (GitHub Pages)
// `npm run build:single` → one self-contained Ledgerline.html in dist-single/ that opens offline by double-click
export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: mode === "single" ? [react(), viteSingleFile()] : [react()],
  build: mode === "single"
    ? { outDir: "dist-single", chunkSizeWarningLimit: 5000, assetsInlineLimit: 100_000_000 }
    : { chunkSizeWarningLimit: 2000 },
  test: { environment: "node" }
} as any));

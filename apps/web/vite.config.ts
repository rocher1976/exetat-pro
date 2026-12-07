import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** Strict CSP for production builds (dev needs Vite's inline HMR preamble). No inline scripts, no eval. */
const CSP = "default-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";
const csp = (): Plugin => ({
  name: "exetat-csp", apply: "build",
  transformIndexHtml: (html) => html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

const STATIC = process.env.VITE_STATIC === "1";

export default defineConfig({
  // Static demo: relative paths, and no CSP meta (the hosting page sets its own policy).
  base: STATIC ? "./" : "/",
  plugins: STATIC ? [react()] : [react(), csp()],
  server: { port: 5173, proxy: { "/api": { target: "http://localhost:3000", rewrite: (p) => p.replace(/^\/api/, "") } } },
  preview: { port: 4173, proxy: { "/api": { target: "http://localhost:3000", rewrite: (p) => p.replace(/^\/api/, "") } } },
  build: STATIC ? { target: "es2019", outDir: "dist-static", sourcemap: false } : { target: "es2019", sourcemap: true },   // older Android WebViews
});

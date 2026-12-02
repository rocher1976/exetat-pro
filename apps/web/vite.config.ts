import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** Strict CSP for production builds (dev needs Vite's inline HMR preamble). No inline scripts, no eval. */
const CSP = "default-src 'self'; script-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";
const csp = (): Plugin => ({
  name: "exetat-csp", apply: "build",
  transformIndexHtml: (html) => html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

export default defineConfig({
  plugins: [react(), csp()],
  server: { port: 5173, proxy: { "/api": { target: "http://localhost:3000", rewrite: (p) => p.replace(/^\/api/, "") } } },
  preview: { port: 4173, proxy: { "/api": { target: "http://localhost:3000", rewrite: (p) => p.replace(/^\/api/, "") } } },
  build: { target: "es2019", sourcemap: true },   // older Android WebViews
});

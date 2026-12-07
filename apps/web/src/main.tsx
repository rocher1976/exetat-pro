import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import "./styles.css";
import { App } from "./App";
import { startOutbox } from "./outbox";
import { getLocale } from "./i18n";

document.documentElement.lang = getLocale();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
if (!import.meta.env.VITE_STATIC) startOutbox();
if ("serviceWorker" in navigator && import.meta.env.PROD && !import.meta.env.VITE_STATIC) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

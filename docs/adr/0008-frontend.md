# 0008 — Student front end

**Decision.**
- A React + Vite PWA targeting ES2019 for older Android WebViews.
- A dependency-free i18n with French first, English, and room for Lingala, Swahili, Kikongo and Tshiluba.
- System fonts only.
- A strict CSP in production builds.
- An app-shell service worker. The API always goes to the network.
- An offline outbox replays answers with their `clientId` (idempotent on the server).

Current bundle: about 79 KB gzipped JS, mostly React. If this becomes the bottleneck, Preact/compat can cut roughly 40 KB.

**Next.** Downloadable practice packs, with secure packs carrying no keys. Authoring and teacher UIs will be separate lazy-loaded chunks.

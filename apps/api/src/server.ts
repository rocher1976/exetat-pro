import { createPool } from "@exetat/db";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const app = await buildApp(config, createPool(config.DATABASE_URL));
await app.listen({ port: config.PORT, host: "0.0.0.0" });

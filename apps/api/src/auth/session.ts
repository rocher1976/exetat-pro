import { createHash, randomBytes } from "node:crypto";

export const SESSION_COOKIE = "exetat_sid";
export const newToken = () => randomBytes(32).toString("base64url");
export const tokenHash = (t: string) => createHash("sha256").update(t).digest();

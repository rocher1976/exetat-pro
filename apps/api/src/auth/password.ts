import { hash, verify } from "@node-rs/argon2";

// OWASP-recommended argon2id baseline (19 MiB, t=2, p=1): fits low-cost servers.
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
// Real hash of a random value, verified when the account doesn't exist so timing doesn't reveal it.
let dummy: Promise<string> | undefined;

export const hashPassword = (pw: string) => hash(pw, OPTS);
export async function verifyPassword(stored: string | null | undefined, pw: string): Promise<boolean> {
  dummy ??= hash(crypto.randomUUID(), OPTS);
  try { return (await verify(stored ?? (await dummy), pw)) && !!stored; } catch { return false; }
}

/** Student PIN/password policy: at least 6 chars; teachers can issue 6-digit PINs. */
export const studentSecretOk = (s: string) => s.length >= 6 && s.length <= 128;
export const staffPasswordOk = (s: string) => s.length >= 10 && s.length <= 128;

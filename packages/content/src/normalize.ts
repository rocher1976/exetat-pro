/** Text and number normalization shared by scorers (French-first). */

export interface TextNormOptions {
  caseSensitive?: boolean;
  accentSensitive?: boolean;
}

/** Lowercase, strip accents (é→e), collapse whitespace, trim, unify apostrophes. */
export function normalizeText(s: string, o: TextNormOptions = {}): string {
  let t = s.normalize("NFKC").replace(/[’ʼ`]/g, "'").replace(/\s+/g, " ").trim();
  if (!o.accentSensitive) t = t.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
  if (!o.caseSensitive) t = t.toLocaleLowerCase("fr");
  return t;
}

/**
 * Parse a student-entered number. Accepts French decimal comma ("3,14"),
 * thin/normal spaces as thousands separators ("1 000,5"), and exponents ("6,02e23",
 * "6,02×10^23"). Returns null when not a number.
 */
export function parseNumber(raw: string): number | null {
  let s = raw.trim().replace(/[\s  ]/g, "");
  s = s.replace(/[×x*]10\^?(-?\d+)$/i, "e$1");
  if (/^-?\d+,\d+(e-?\d+)?$/i.test(s)) s = s.replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Count significant figures in a raw numeric string (as typed by the student). */
export function significantFigures(raw: string): number | null {
  const s = raw.trim().replace(/[\s  ]/g, "").replace(",", ".").replace(/^[-+]/, "").replace(/e.*$/i, "");
  if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") return null;
  const hasDot = s.includes(".");
  const digits = s.replace(".", "").replace(/^0+/, "");
  if (digits === "") return 1;
  return hasDot ? digits.length : digits.replace(/0+$/, "").length || 1;
}

/** Normalize a unit string for comparison: "m·s⁻²", "m/s^2", "m s-2" → "m/s^2"-like canonical (case-sensitive). */
export function normalizeUnit(u: string): string {
  return u
    .trim()
    .replace(/⁻/g, "-").replace(/²/g, "2").replace(/³/g, "3")
    .replace(/[·.*\s]+/g, "*")
    .replace(/\^/g, "");
  // Case is preserved on purpose: "mS" (millisiemens) ≠ "ms" (milliseconds).
}

const NAMES: Record<string, string> = { KR: "South Korea", CN: "China", TW: "Taiwan", HK: "Hong Kong", US: "United States", AU: "Australia" };

/** An ISO country code as an English name, e.g. "TW" → "Taiwan". */
export function countryName(code: string | null | undefined): string | null {
  if (!code) return null;
  if (NAMES[code]) return NAMES[code];
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code; } catch { return code; }
}

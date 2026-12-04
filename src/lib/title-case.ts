// VIN decoders return makes in capitals (HONDA, MERCEDES-BENZ); people write
// Honda and Mercedes-Benz. Short all-caps names (BMW, GMC, KIA) stay as is,
// and anything already mixed-case is left alone.
export function titleCase(s: string | null | undefined): string {
  if (!s) return "";
  if (s !== s.toUpperCase()) return s;
  return s.replace(/[A-Z]+/g, (w) =>
    w.length <= 3 ? w : w.charAt(0) + w.slice(1).toLowerCase(),
  );
}

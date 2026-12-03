/**
 * The number people use for a job: RO-1042 (automotive) or JOB-1042. Each
 * shop's ROs count up from 1001. The UUID remains the real key. Old imported
 * estimates that never became an RO have no number and fall back to a short
 * code from their id.
 */
export function jobReference(
  id: string,
  automotive = false,
  number?: number | null,
): string {
  const prefix = automotive ? "RO" : "JOB";
  if (number) return `${prefix}-${number}`;
  const short = id.replaceAll("-", "").slice(0, 6).toUpperCase();
  return `${prefix}-${short}`;
}


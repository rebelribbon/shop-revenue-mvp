/**
 * Immutable display reference for existing jobs while the application stores
 * jobs by UUID. The full UUID remains the authoritative unique identifier.
 * References are not sequential and must not be used as database keys.
 */
export function jobReference(id: string, automotive = false): string {
  // Six characters is enough to tell a shop's jobs apart and short enough to
  // read over the phone.
  const short = id.replaceAll("-", "").slice(0, 6).toUpperCase();
  return `${automotive ? "RO" : "JOB"}-${short}`;
}

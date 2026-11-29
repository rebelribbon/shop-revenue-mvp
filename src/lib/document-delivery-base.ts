export function documentDeliveryBase(env: Record<string, string | undefined>) {
  if (!env.APP_BASE_URL) return null;
  try {
    const url = new URL(env.APP_BASE_URL);
    if (url.username || url.password || url.search || url.hash) return null;
    const local =
      ["local", "test"].includes(env.APP_ENV ?? "") &&
      env.VERCEL_ENV !== "production" &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !local) return null;
    return url.origin;
  } catch {
    return null;
  }
}

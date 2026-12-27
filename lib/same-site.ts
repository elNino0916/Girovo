// Whether a request came from Girovo's own page. Pure and node-test-safe.

/**
 * A request another website's page made: the browser says so itself
 * (Sec-Fetch-Site), or names an origin that is not this server. Girovo's own
 * page never does either, and the routes in the app (mobile/server/fetch.ts)
 * come with neither header. So a page open in the same browser cannot post to
 * a Girovo server on this computer behind the user's back.
 */
export function fromAnotherSite(req: unknown): boolean {
  const headers = req instanceof Request ? req.headers : null;
  if (!headers) return false;
  if (headers.get('sec-fetch-site') === 'cross-site') return true;
  const origin = headers.get('origin');
  if (!origin) return false;
  let from: string;
  try {
    from = new URL(origin).host;
  } catch {
    return true; // "null" (a sandboxed page, a file) or nonsense: not this server's page
  }
  const hosts = [headers.get('host'), headers.get('x-forwarded-host')].filter((h): h is string => !!h);
  return hosts.length > 0 && !hosts.includes(from);
}

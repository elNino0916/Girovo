// The date of the current terms of use, from girovo.de/terms.json
// (girovo-website public/terms.json). Asked by the app's server, not the page:
// on the phone and the desktop only that one reaches other hosts.
//
// Nothing about the user or the device goes along: the name "Girovo" stands in
// for the User-Agent Android would send, with the phone's model in it.

import { json } from '@/lib/api';
import { WEBSITE_URL } from '@/lib/links';
import { readTermsVersion } from '@/lib/terms-version';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const res = await fetch(`${WEBSITE_URL}/terms.json`, {
      headers: { Accept: 'application/json', 'User-Agent': 'Girovo' },
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
    const answer = res.ok ? ((await res.json()) as { version?: unknown } | null) : null;
    return json({ version: readTermsVersion(answer?.version, Date.now()) });
  } catch {
    // Offline, or girovo.de is: the page keeps the date it knows.
    return json({ version: null });
  }
}

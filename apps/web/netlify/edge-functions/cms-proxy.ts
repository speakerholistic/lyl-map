/**
 * CMS proxy — fetches one page of the CMS Nursing Home Provider Information
 * dataset for a state.
 *
 * data.cms.gov's CDN answers 403 to requests from Netlify's serverless
 * functions, but accepts requests from the edge network. The Next.js API
 * (/api/properties) calls this endpoint and does all parsing itself; this
 * function only passes the CMS response through, so it stays well inside
 * edge CPU limits.
 *
 * GET /api/cms-proxy/GA/0   (state / offset)
 *
 * State and offset are path segments, not query parameters: the CDN cache key
 * for function-originated requests did not include the query string, so
 * different states were served the same cached page.
 */
import { cmsPageUrl } from '../../src/lib/cmsFields.ts';

export default async (request: Request) => {
  const [, rawState = '', rawOffset = '0'] =
    new URL(request.url).pathname.match(/^\/api\/cms-proxy\/([^/]+)\/?([^/]*)/) ?? [];
  const state = rawState.toUpperCase();
  const offset = Number(rawOffset || '0');

  if (!/^[A-Z]{2}$/.test(state) || !Number.isInteger(offset) || offset < 0 || offset > 100000) {
    return Response.json({ error: 'Invalid state or offset' }, { status: 400 });
  }

  try {
    const res = await fetch(cmsPageUrl(state, offset), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return Response.json({ error: `CMS ${res.status}` }, { status: 502 });
    }
    return new Response(res.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=0, must-revalidate',
        // CMS refreshes this dataset monthly — cache pages at the CDN for 6h.
        'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=21600, stale-while-revalidate=86400',
        'Netlify-Vary': 'query',
      },
    });
  } catch (err) {
    return Response.json({ error: `CMS unreachable: ${String(err)}` }, { status: 504 });
  }
};

export const config = { path: '/api/cms-proxy/*', cache: 'manual' };

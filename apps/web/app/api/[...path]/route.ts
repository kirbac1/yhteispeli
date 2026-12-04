// Forwards /api/* to the API at request time. One built image works in every environment
// (API_URL is read per request, not baked in at build), and the API needs no public
// address or CORS: the browser only ever talks to this app.
import type { NextRequest } from 'next/server';

const REQUEST_HEADERS = ['accept', 'accept-language', 'authorization', 'content-type', 'if-match', 'traceparent', 'tracestate', 'x-organization-id'];
const RESPONSE_HEADERS = ['content-type', 'etag', 'location', 'retry-after', 'x-total-count', 'x-trace-id'];

async function forward(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const apiBase = (process.env.API_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
  const target = new URL(`${apiBase}/${path.map(encodeURIComponent).join('/')}`);
  target.search = req.nextUrl.search;

  const headers = new Headers();
  for (const name of REQUEST_HEADERS) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();

  let res: Response;
  try {
    res = await fetch(target, {
      method: req.method,
      headers,
      body: body && body.byteLength ? body : undefined,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    // The app always sends its language first, so the first tag is enough here.
    const fi = (req.headers.get('accept-language') ?? '').trim().toLowerCase().startsWith('fi');
    const message = fi
      ? 'Rajapintaan ei saada yhteyttä. Käynnistä se paikallisesti komennolla "npm run dev".'
      : 'The API is not reachable. Locally, start it with "npm run dev".';
    return Response.json({ error: 'unavailable', message }, { status: 502 });
  }

  const out = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = res.headers.get(name);
    if (value) out.set(name, value);
  }
  return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: out });
}

export { forward as DELETE, forward as GET, forward as POST, forward as PUT };

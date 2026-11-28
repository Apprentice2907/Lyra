/* GET /api/music/<path> — LYRA's music source (a Vercel function).

   Answers the same requests as the community jiosaavn-api that LYRA was
   built on (search/songs, playlists, albums, artists/:id/songs, …), by
   calling JioSaavn directly (see _lib/saavn.mjs). Responses use that API's
   envelope, { success, data }, so js/api.js reads them unchanged.

   vercel.json rewrites /api/music/<path> to this function as ?path=<path>;
   the local dev server calls it with the path in the URL. Results are cached
   at Vercel's edge for an hour, so a popular search reaches JioSaavn rarely.
   No CORS headers: other sites' pages can't use it from a browser. */

import { route, MusicError } from './_lib/saavn.mjs';

export const config = { maxDuration: 15 };

function send(res, status, body, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache ? 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400' : 'no-store');
  res.end(JSON.stringify(body));
}

export function createHandler(opts) {
  opts = opts || {};
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return send(res, 405, { success: false, message: 'Use GET' });
    }
    const url = new URL(req.url || '/', 'http://localhost');
    const path = url.searchParams.get('path') || url.pathname.replace(/^\/api\/music\/?/, '');
    url.searchParams.delete('path');
    try {
      const data = await route(path, url.searchParams, opts.fetch);
      return send(res, 200, { success: true, data: data }, true);
    } catch (e) {
      const status = e instanceof MusicError ? e.status : 500;
      return send(res, status, { success: false, message: e instanceof MusicError ? e.message : 'Server error' });
    }
  };
}

export default createHandler();

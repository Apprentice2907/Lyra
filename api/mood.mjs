/* POST /api/mood — LYRA's mood reader (a Vercel function).

   The browser sends the songs of the current session and how each one was
   received; Claude reads the mood and suggests the next songs. The Anthropic
   API key stays here, in the ANTHROPIC_API_KEY environment variable.

   Protection for a public endpoint that spends money:
   - only POST, only from this site's own pages (Origin must match the host,
     or be listed in ALLOWED_ORIGINS, comma separated)
   - small, validated requests (see _lib/mood-core.mjs)
   - a per-visitor limit and a per-instance ceiling (best effort: limits live
     in one warm instance's memory). Set a monthly spend limit in the
     Anthropic Console as the real backstop. */

import { readMood, validateRequest, MoodError } from './_lib/mood-core.mjs';

export const config = { maxDuration: 30 };

const PER_VISITOR = { max: 20, windowMs: 10 * 60e3 };
const PER_INSTANCE = { max: 300, windowMs: 60 * 60e3 };

let sdk = null;
async function loadSdk() {
  if (!sdk) sdk = (await import('@anthropic-ai/sdk')).default;
  return sdk;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function header(req, name) {
  var v = req.headers && req.headers[name];
  return Array.isArray(v) ? v[0] : v || '';
}

function originAllowed(req, allowed) {
  var origin = header(req, 'origin');
  if (!origin) return false;
  if (allowed.indexOf(origin) >= 0) return true;
  var host = header(req, 'x-forwarded-host') || header(req, 'host');
  try { return new URL(origin).host === host; } catch (e) { return false; }
}

function visitor(req) {
  var fwd = header(req, 'x-forwarded-for');
  return (fwd ? fwd.split(',')[0] : (req.socket && req.socket.remoteAddress) || '').trim() || 'unknown';
}

function makeLimiter(rule) {
  var hits = new Map();
  return function (key, now) {
    var list = (hits.get(key) || []).filter(function (t) { return now - t < rule.windowMs; });
    if (list.length >= rule.max) { hits.set(key, list); return false; }
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear();          // never grow without bound
    return true;
  };
}

/* createHandler({ getClient, requireKey, allowedOrigins, now })
   getClient: async () => an Anthropic client (default: the SDK, reading
   ANTHROPIC_API_KEY). Tests and the offline dev server pass a stand-in. */
export function createHandler(opts) {
  opts = opts || {};
  var requireKey = opts.requireKey !== false;
  var allowed = opts.allowedOrigins || String(process.env.ALLOWED_ORIGINS || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  var now = opts.now || Date.now;
  var perVisitor = makeLimiter(PER_VISITOR), perInstance = makeLimiter(PER_INSTANCE);
  var getClient = opts.getClient || (async function () {
    var Anthropic = await loadSdk();
    return new Anthropic();
  });

  return async function handler(req, res) {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'method_not_allowed' }); }
    if (requireKey && !process.env.ANTHROPIC_API_KEY) return send(res, 503, { error: 'not_configured' });
    if (!originAllowed(req, allowed)) return send(res, 403, { error: 'forbidden_origin' });
    var t = now();
    if (!perVisitor(visitor(req), t) || !perInstance('all', t)) return send(res, 429, { error: 'rate_limited' });

    var body = req.body;
    if (typeof body === 'string') {
      if (body.length > 16000) return send(res, 413, { error: 'too_large' });
      try { body = JSON.parse(body); } catch (e) { return send(res, 400, { error: 'bad_request', detail: 'invalid JSON' }); }
    }
    var v = validateRequest(body);
    if (v.error) return send(res, 400, { error: 'bad_request', detail: v.error });

    try {
      var client = await getClient();
      var mood = await readMood(client, v.payload);
      return send(res, 200, mood);
    } catch (e) {
      if (e instanceof MoodError) return send(res, 502, { error: e.code });
      var Anthropic = sdk;
      if (Anthropic) {
        if (e instanceof Anthropic.AuthenticationError) return send(res, 503, { error: 'not_configured' });
        if (e instanceof Anthropic.RateLimitError) return send(res, 429, { error: 'busy' });
        if (e instanceof Anthropic.APIError) return send(res, 502, { error: 'upstream', status: e.status || null });
      }
      if (typeof console !== 'undefined') console.error('[mood]', e && e.message);
      return send(res, 500, { error: 'internal' });
    }
  };
}

export default createHandler();

/* Local server for LYRA: the static app plus the /api/mood and /api/music
   functions, the same code Vercel runs.

     node tools/dev-server.mjs            Claude via ANTHROPIC_API_KEY
     node tools/dev-server.mjs --fake     the offline stand-in (no key, no cost)
     node tools/dev-server.mjs --port 5174

   Only serves on 127.0.0.1, and never serves dot-files or folders (.env.local
   holds a Vercel token), node_modules or the api/ source. */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const fake = args.includes('--fake');
const pi = args.indexOf('--port');
const port = pi >= 0 ? Number(args[pi + 1]) : 5173;

const { createHandler } = await import(pathToFileURL(path.join(root, 'api', 'mood.mjs')).href);
const mood = fake
  ? createHandler({ requireKey: false, getClient: async () => (await import('./fake-claude.mjs')).fakeClient() })
  : createHandler();

const { createHandler: createMusic } = await import(pathToFileURL(path.join(root, 'api', 'music.mjs')).href);
const music = createMusic();

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8'
};

function blocked(rel) {
  var parts = rel.split(/[\\/]+/);
  return parts.some(function (p) { return p.startsWith('.') || p === 'node_modules'; }) || parts[0] === 'api';
}

const server = http.createServer(async function (req, res) {
  var url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/api/music' || url.pathname.startsWith('/api/music/')) {
    music(req, res).catch(function (e) { res.statusCode = 500; res.end(String(e && e.message)); });
    return;
  }
  if (url.pathname === '/api/mood') {
    var chunks = [], size = 0;
    req.on('data', function (c) { size += c.length; if (size <= 16000) chunks.push(c); });
    req.on('end', function () {
      req.body = Buffer.concat(chunks).toString('utf8');
      if (size > 16000) req.body = 'x'.repeat(16001);
      mood(req, res).catch(function (e) { res.statusCode = 500; res.end(String(e && e.message)); });
    });
    return;
  }
  var rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  var file = path.resolve(root, rel);
  if (path.relative(root, file).startsWith('..') || blocked(path.relative(root, file))) { res.statusCode = 404; return res.end('Not found'); }
  try {
    var data = await readFile(file);
    res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  } catch (e) {
    res.statusCode = 404;
    res.end('Not found');
  }
});

server.listen(port, '127.0.0.1', function () {
  console.log('LYRA on http://127.0.0.1:' + port);
  if (fake) console.log('Mood reader: offline stand-in (keyword rules, not Claude).');
  else if (process.env.ANTHROPIC_API_KEY) console.log('Mood reader: Claude (ANTHROPIC_API_KEY is set).');
  else console.log('Mood reader: off, ANTHROPIC_API_KEY is not set. Use --fake to test without a key.');
});

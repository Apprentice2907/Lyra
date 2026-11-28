/* JioSaavn, read directly: LYRA's own music source.

   LYRA was built on the community jiosaavn-api (sumitkolhe/jiosaavn-api,
   MIT). Its hosted copies went away in November 2026 (saavn.dev no longer
   exists; saavn.sumit.co errors and is blocked by some Indian ISPs). This
   module calls JioSaavn's web API itself and returns the same shapes that
   js/api.js reads, for just the calls LYRA makes:

     search/songs     ?query&limit          { total, results: [song] }
     search/playlists ?query&limit          { total, results: [{ id, name, songCount, language, image }] }
     search/artists   ?query&limit          { total, results: [{ id, name, image }] }
     playlists        ?id&limit             { id, name, songCount, image, songs: [song] }
     albums           ?id                   { id, name, year, image, songs: [song] }
     artists/:id                            { id, name, image, similarArtists: [{ id, name }] }
     artists/:id/songs ?page&sortBy&sortOrder { total, songs: [song] }

   song = { id, name, year, duration, language, playCount, explicitContent,
            album: { id, name }, artists: { primary: [{ id, name }] },
            image: [{ quality, url }], downloadUrl: [{ quality, url }] }

   Stream links arrive DES-encrypted (ECB, key "38346591"), the same scheme
   the community API decodes. Node's OpenSSL 3 no longer ships DES, so a
   small DES decoder is included below (checked against the standard FIPS
   test vector in tests/music.test.js). */

const API = 'https://www.jiosaavn.com/api.php';
const COMMON = { _format: 'json', _marker: '0', ctx: 'web6dot0', api_version: '4' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export class MusicError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ───────────── DES (decryption of stream links) ───────────── */

const IP = [58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7];
const FP = [40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31, 38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27, 34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25];
const E = [32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1];
const P = [16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25];
const PC1 = [57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4];
const PC2 = [14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const S = [
  [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
    4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
    0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
    13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
    10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
    4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
    9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
    1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
    7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11]
];

function bits(bytes) { const out = new Array(bytes.length * 8); for (let i = 0; i < out.length; i++) out[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1; return out; }
function bytesOf(b) { const out = new Uint8Array(b.length / 8); for (let i = 0; i < b.length; i++) out[i >> 3] |= b[i] << (7 - (i & 7)); return out; }
function permute(b, table) { return table.map((p) => b[p - 1]); }
function rotl(b, n) { return b.slice(n).concat(b.slice(0, n)); }

function subkeys(key) {
  let cd = permute(bits(key), PC1), c = cd.slice(0, 28), d = cd.slice(28);
  return SHIFTS.map((s) => { c = rotl(c, s); d = rotl(d, s); return permute(c.concat(d), PC2); });
}

function feistel(r, k) {
  const x = permute(r, E).map((v, i) => v ^ k[i]), out = [];
  for (let s = 0; s < 8; s++) {
    const b = x.slice(s * 6, s * 6 + 6), v = S[s][(b[0] * 2 + b[5]) * 16 + (b[1] * 8 + b[2] * 4 + b[3] * 2 + b[4])];
    out.push((v >> 3) & 1, (v >> 2) & 1, (v >> 1) & 1, v & 1);
  }
  return permute(out, P);
}

function block(bytes, keys) {
  const b = permute(bits(bytes), IP);
  let l = b.slice(0, 32), r = b.slice(32);
  for (const k of keys) { const f = feistel(r, k), nl = r; r = l.map((v, i) => v ^ f[i]); l = nl; }
  return bytesOf(permute(r.concat(l), FP));
}

// one DES block (8 bytes) with an 8-byte key; decrypt runs the subkeys backwards
export function desBlock(bytes, key, decrypt) {
  const ks = subkeys(key);
  return block(bytes, decrypt ? ks.slice().reverse() : ks);
}

const LINK_KEY = new TextEncoder().encode('38346591');
const LINK_KEYS = subkeys(LINK_KEY).reverse();

// a stream link as JioSaavn sends it (base64, DES-ECB, PKCS#5 padding) → the URL
export function decryptLink(encrypted) {
  const data = Buffer.from(String(encrypted || ''), 'base64');
  if (!data.length || data.length % 8) return '';
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 8) out.set(block(data.subarray(i, i + 8), LINK_KEYS), i);
  const pad = out[out.length - 1];
  const text = Buffer.from(out.subarray(0, pad >= 1 && pad <= 8 ? out.length - pad : out.length)).toString('utf8');
  return /^https?:\/\/[^\s]+$/.test(text) ? text : '';
}

/* ───────────── shapes ───────────── */

function https(u) { return u ? String(u).replace(/^http:\/\//, 'https://') : ''; }

function images(url) {
  url = https(url);
  if (!url) return [];
  return ['50x50', '150x150', '500x500'].map((q) => ({ quality: q, url: url.replace(/\d+x\d+/, q) }));
}

const BITRATES = [['12kbps', '_12'], ['48kbps', '_48'], ['96kbps', '_96'], ['160kbps', '_160'], ['320kbps', '_320']];

function downloads(mi) {
  const link = https(decryptLink(mi.encrypted_media_url));
  if (!link || link.indexOf('_96') < 0) return [];
  return BITRATES.filter((b) => b[0] !== '320kbps' || String(mi['320kbps']) === 'true')
    .map((b) => ({ quality: b[0], url: link.replace('_96', b[1]) }));
}

function num(v) { const n = Number(v); return isFinite(n) && v !== '' && v != null ? n : null; }

export function song(x) {
  if (!x || !x.id) return null;
  const mi = x.more_info || {}, am = mi.artistMap || {};
  return {
    id: x.id, name: x.title || '', year: x.year || null, duration: num(mi.duration), language: x.language || '',
    playCount: num(x.play_count), explicitContent: String(x.explicit_content) === '1',
    album: { id: mi.album_id || null, name: mi.album || null },
    artists: { primary: (am.primary_artists || []).map((a) => ({ id: a.id, name: a.name })) },
    image: images(x.image), downloadUrl: downloads(mi)
  };
}

function songs(list) { return (list || []).map(song).filter(Boolean); }

/* ───────────── calls ───────────── */

export async function call(params, fetchImpl) {
  const u = new URL(API);
  const all = Object.assign({}, COMMON, params);
  Object.keys(all).forEach((k) => u.searchParams.set(k, String(all[k])));
  let r;
  try {
    r = await (fetchImpl || fetch)(u.href, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  } catch (e) {
    throw new MusicError(502, 'JioSaavn did not answer');
  }
  if (!r.ok) throw new MusicError(502, 'JioSaavn HTTP ' + r.status);
  let j;
  try { j = JSON.parse(await r.text()); } catch (e) { throw new MusicError(502, 'JioSaavn sent something that is not JSON'); }
  if (!j || (Array.isArray(j) && !j.length) || j.error) throw new MusicError(404, 'Not found');
  return j;
}

const ID = /^[A-Za-z0-9_-]{1,40}$/;

function intIn(v, lo, hi, d) { const n = parseInt(v, 10); return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; }
function needId(v) { if (!ID.test(String(v || ''))) throw new MusicError(400, 'Bad id'); return String(v); }
function needQuery(v) {
  const q = String(v || '').trim();
  if (!q || q.length > 100) throw new MusicError(400, 'Bad query');
  return q;
}

/* route('search/songs', URLSearchParams) → data, in the shapes listed at the top */
export async function route(path, q, fetchImpl) {
  const parts = String(path || '').replace(/^\/+|\/+$/g, '').split('/');
  const get = (k) => q.get(k);
  const limit = intIn(get('limit'), 1, 50, 20);

  if (parts[0] === 'search' && parts.length === 2) {
    const query = needQuery(get('query'));
    if (parts[1] === 'songs') {
      const j = await call({ __call: 'search.getResults', q: query, p: 1, n: limit }, fetchImpl);
      return { total: num(j.total), results: songs(j.results) };
    }
    if (parts[1] === 'playlists') {
      const j = await call({ __call: 'search.getPlaylistResults', q: query, p: 1, n: limit }, fetchImpl);
      return {
        total: num(j.total),
        results: (j.results || []).map((p) => ({
          id: p.id, name: p.title || '', songCount: num(p.more_info && p.more_info.song_count),
          language: (p.more_info && p.more_info.language) || '', image: images(p.image)
        }))
      };
    }
    if (parts[1] === 'artists') {
      const j = await call({ __call: 'search.getArtistResults', q: query, p: 1, n: limit }, fetchImpl);
      return { total: num(j.total), results: (j.results || []).map((a) => ({ id: a.id, name: a.name || '', image: images(a.image) })) };
    }
  }
  if (parts[0] === 'playlists' && parts.length === 1) {
    const j = await call({ __call: 'playlist.getDetails', listid: needId(get('id')), p: 1, n: limit }, fetchImpl);
    return { id: j.id, name: j.title || '', songCount: num(j.list_count), image: images(j.image), songs: songs(j.list) };
  }
  if (parts[0] === 'albums' && parts.length === 1) {
    const j = await call({ __call: 'content.getAlbumDetails', albumid: needId(get('id')) }, fetchImpl);
    return { id: j.id, name: j.title || '', year: j.year || null, image: images(j.image), songs: songs(j.list) };
  }
  if (parts[0] === 'artists' && parts.length === 2) {
    const j = await call({ __call: 'artist.getArtistPageDetails', artistId: needId(parts[1]), n_song: 1, n_album: 1 }, fetchImpl);
    return { id: j.artistId || parts[1], name: j.name || '', image: images(j.image),
      similarArtists: (j.similarArtists || []).map((a) => ({ id: a.id, name: a.name })) };
  }
  if (parts[0] === 'artists' && parts.length === 3 && parts[2] === 'songs') {
    const j = await call({
      __call: 'artist.getArtistMoreSong', artistId: needId(parts[1]), page: intIn(get('page'), 0, 50, 0),
      category: get('sortBy') === 'latest' ? 'latest' : get('sortBy') === 'alphabetical' ? 'alphabetical' : 'popularity',
      sort_order: get('sortOrder') === 'asc' ? 'asc' : 'desc'
    }, fetchImpl);
    const t = j.topSongs || {};
    return { total: num(t.total), songs: songs(t.songs) };
  }
  throw new MusicError(404, 'Unknown path');
}

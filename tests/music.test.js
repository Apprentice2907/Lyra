/* LYRA's own music source (api/music.mjs, api/_lib/saavn.mjs), offline: JioSaavn is faked.  node --test tests/ */
'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('path');
var url = require('url');

function load(rel) { return import(url.pathToFileURL(path.join(__dirname, '..', rel)).href); }
function hex(h) { return Uint8Array.from(h.match(/../g).map(function (x) { return parseInt(x, 16); })); }
function toHex(b) { return Buffer.from(b).toString('hex').toUpperCase(); }

// encrypt a link the way JioSaavn does (DES-ECB, key "38346591", PKCS#5, base64)
function encryptLink(S, link) {
  var data = Buffer.from(link, 'utf8'), pad = 8 - (data.length % 8), buf = Buffer.concat([data, Buffer.alloc(pad, pad)]);
  var out = Buffer.alloc(buf.length), key = new TextEncoder().encode('38346591');
  for (var i = 0; i < buf.length; i += 8) Buffer.from(S.desBlock(buf.subarray(i, i + 8), key, false)).copy(out, i);
  return out.toString('base64');
}

function fakeSong(S, id, over) {
  var s = {
    id: id, title: 'Song ' + id, type: 'song', image: 'http://c.saavncdn.com/1/x-150x150.jpg', language: 'hindi', year: '2013',
    play_count: '123', explicit_content: '0',
    more_info: {
      album_id: 'al' + id, album: 'Album ' + id, duration: '211', '320kbps': 'false',
      encrypted_media_url: encryptLink(S, 'http://aac.saavncdn.com/575/abc' + id + '_96.mp4'),
      artistMap: { primary_artists: [{ id: 'a1', name: 'Arijit Singh' }, { id: 'a2', name: 'Mithoon' }] }
    }
  };
  for (var k in over || {}) s[k] = over[k];
  return s;
}

// a stand-in for JioSaavn: answers by __call, records what was asked
function fakeFetch(S, answers, seen) {
  return function (u) {
    var q = new URL(u).searchParams;
    if (seen) seen.push(Object.fromEntries(q));
    var a = answers[q.get('__call')];
    if (a === undefined) return Promise.resolve(new Response('[]', { status: 200 }));
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve(new Response(typeof a === 'string' ? a : JSON.stringify(a), { status: 200 }));
  };
}

test('DES: the FIPS test vector, both ways', async function () {
  var S = await load('api/_lib/saavn.mjs');
  var ct = S.desBlock(hex('0123456789ABCDEF'), hex('133457799BBCDFF1'), false);
  assert.equal(toHex(ct), '85E813540F0AB405');
  assert.equal(toHex(S.desBlock(ct, hex('133457799BBCDFF1'), true)), '0123456789ABCDEF');
});

test('stream links decrypt, and junk gives no link', async function () {
  var S = await load('api/_lib/saavn.mjs');
  var link = 'http://aac.saavncdn.com/575/cf7dbb23a4ba808632752d4f12f93ddb_96.mp4';
  assert.equal(S.decryptLink(encryptLink(S, link)), link);
  assert.equal(S.decryptLink(''), '');
  assert.equal(S.decryptLink('not base64 at all!'), '');
  assert.equal(S.decryptLink(Buffer.from('12345678').toString('base64')), '', 'decrypts to bytes that are not a URL');
});

test('a JioSaavn song maps to the shape js/api.js reads', async function () {
  var S = await load('api/_lib/saavn.mjs');
  var s = S.song(fakeSong(S, 'Vw5lAkVW'));
  assert.equal(s.id, 'Vw5lAkVW');
  assert.equal(s.name, 'Song Vw5lAkVW');
  assert.equal(s.duration, 211);
  assert.equal(s.playCount, 123);
  assert.equal(s.explicitContent, false);
  assert.deepEqual(s.album, { id: 'alVw5lAkVW', name: 'Album Vw5lAkVW' });
  assert.deepEqual(s.artists.primary.map(function (a) { return a.name; }), ['Arijit Singh', 'Mithoon']);
  assert.deepEqual(s.image.map(function (i) { return i.quality; }), ['50x50', '150x150', '500x500']);
  assert.ok(s.image[2].url.startsWith('https://') && s.image[2].url.indexOf('500x500') > 0);
  var q = {};
  s.downloadUrl.forEach(function (d) { q[d.quality] = d.url; });
  assert.equal(q['160kbps'], 'https://aac.saavncdn.com/575/abcVw5lAkVW_160.mp4');
  assert.equal(q['320kbps'], undefined, '320 kbps only when JioSaavn has it');
  assert.equal(S.song({}), null);
});

test('routes: each path calls the right JioSaavn method with checked input', async function () {
  var S = await load('api/_lib/saavn.mjs'), seen = [];
  var f = fakeFetch(S, {
    'search.getResults': { total: 8, results: [fakeSong(S, 's1'), fakeSong(S, 's2')] },
    'playlist.getDetails': { id: '1134548194', title: 'Superhits', list_count: '50', image: 'http://c.saavncdn.com/p-150x150.jpg', list: [fakeSong(S, 's3')] },
    'content.getAlbumDetails': { id: '1141008', title: 'Bhaag Milkha Bhaag', year: '2013', list: [fakeSong(S, 's4')] },
    'artist.getArtistMoreSong': { topSongs: { total: 300, songs: [fakeSong(S, 's5')] } },
    'artist.getArtistPageDetails': { artistId: '459320', name: 'Arijit Singh', similarArtists: [{ id: '1', name: 'Pritam' }] },
    'search.getPlaylistResults': { total: 3, results: [{ id: '9', title: 'Late night', more_info: { song_count: '23', language: 'hindi' } }] },
    'search.getArtistResults': { total: 2, results: [{ id: '459320', name: 'Arijit Singh' }] }
  }, seen);
  var Q = function (s) { return new URLSearchParams(s); };

  var r = await S.route('search/songs', Q('query=zinda&limit=999'), f);
  assert.equal(r.results.length, 2);
  assert.equal(seen[0].n, '50', 'limit is capped at 50');
  assert.equal(seen[0].api_version, '4');
  var p = await S.route('playlists', Q('id=1134548194&limit=40'), f);
  assert.equal(p.name, 'Superhits');
  assert.equal(p.songCount, 50);
  assert.equal(p.songs[0].id, 's3');
  assert.equal((await S.route('albums', Q('id=1141008'), f)).songs[0].id, 's4');
  var as = await S.route('artists/459320/songs', Q('page=0&sortBy=popularity&sortOrder=desc'), f);
  assert.equal(as.songs[0].id, 's5');
  assert.equal(seen[seen.length - 1].category, 'popularity');
  assert.deepEqual((await S.route('artists/459320', Q(''), f)).similarArtists, [{ id: '1', name: 'Pritam' }]);
  var sp = await S.route('search/playlists', Q('query=late night'), f);
  assert.deepEqual([sp.results[0].id, sp.results[0].songCount, sp.results[0].language], ['9', 23, 'hindi']);
  assert.equal((await S.route('search/artists', Q('query=arijit'), f)).results[0].id, '459320');

  await assert.rejects(S.route('playlists', Q('id=../etc'), f), function (e) { return e.status === 400; });
  await assert.rejects(S.route('search/songs', Q('query='), f), function (e) { return e.status === 400; });
  await assert.rejects(S.route('search/songs', Q('query=' + 'x'.repeat(101)), f), function (e) { return e.status === 400; });
  await assert.rejects(S.route('admin', Q(''), f), function (e) { return e.status === 404; });
});

test('JioSaavn failures become clear errors', async function () {
  var S = await load('api/_lib/saavn.mjs'), Q = new URLSearchParams('query=x');
  await assert.rejects(S.route('search/songs', Q, fakeFetch(S, { 'search.getResults': new Error('offline') })), function (e) { return e.status === 502; });
  await assert.rejects(S.route('search/songs', Q, fakeFetch(S, { 'search.getResults': '<html>' })), function (e) { return e.status === 502; });
  await assert.rejects(S.route('albums', new URLSearchParams('id=1'), fakeFetch(S, {})), function (e) { return e.status === 404; }, 'JioSaavn answers [] for unknown ids');
});

// a minimal stand-in for Node's response object
function fakeRes() {
  return { statusCode: 200, headers: {}, body: '', setHeader: function (k, v) { this.headers[k.toLowerCase()] = v; }, end: function (b) { this.body = b || ''; } };
}

test('the HTTP handler: GET only, both path styles, the API envelope, caching', async function () {
  var S = await load('api/_lib/saavn.mjs'), H = await load('api/music.mjs');
  var h = H.createHandler({ fetch: fakeFetch(S, { 'search.getResults': { total: 1, results: [fakeSong(S, 's1')] } }) });
  var res = fakeRes();
  await h({ method: 'POST', url: '/api/music/search/songs?query=x' }, res);
  assert.equal(res.statusCode, 405);
  // Vercel (after the rewrite in vercel.json) and the dev server (path in the URL)
  for (var u of ['/api/music?path=search/songs&query=zinda', '/api/music/search/songs?query=zinda']) {
    res = fakeRes();
    await h({ method: 'GET', url: u }, res);
    var j = JSON.parse(res.body);
    assert.equal(res.statusCode, 200, u);
    assert.equal(j.success, true);
    assert.equal(j.data.results[0].id, 's1');
    assert.match(res.headers['cache-control'], /s-maxage=3600/);
    assert.equal(res.headers['access-control-allow-origin'], undefined, 'no CORS: other sites cannot use it from a browser');
  }
  res = fakeRes();
  await h({ method: 'GET', url: '/api/music/nope' }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(JSON.parse(res.body).success, false);
  assert.equal(res.headers['cache-control'], 'no-store', 'errors are not cached');
});

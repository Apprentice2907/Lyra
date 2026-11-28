/* Encore's mood reader: asks Claude (through LYRA's /api/mood function) what
   mood this listening session is in and which songs fit it next.

   - buildPayload(): the songs of this session with how each one landed
     (finished, looped, skipped early, left midway, playing now), the time of
     day and your top artists and languages. Song names and listening
     outcomes only: nothing else about you is sent.
   - shouldRead(): when a read is worth it. Two songs into a session, then
     after two more songs, sooner when you skip twice in a row (the mood may
     have shifted), and a cap per day.
   - matchPick(): finds Claude's suggestion in JioSaavn search results
     (exact song, not a remix or a different song with a similar name).
   - moodScore(): how strongly a pick fits (Claude's order × confidence),
     a feature for Encore's model, which learns how much to trust it.

   Pure functions are shared with the tests; Reader is the browser part. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root.EncoreProfile || require('./profile.js'));
  else root.EncoreMood = factory(root.EncoreProfile);
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MIN = 60e3;
  var KEYS = { mood: 'encore.mood.v1', budget: 'encore.moodBudget.v1' };
  var DAILY_READS = 40;          // a cost ceiling per device and day
  var SESSION_PLAYS = 7;         // finished plays sent (plus the one playing now)

  function lc(s) { return String(s || '').toLowerCase().trim(); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ───────────── what happened to each song ───────────── */

  function outcome(rec) {
    if ((rec.restarts || 0) > 0 || rec.replay) return 'looped';
    var dur = rec.dur || 0, heard = rec.heard || 0;
    if (rec.end === 'ended' || (dur && heard >= 0.85 * dur)) return 'finished';
    if (rec.end === 'idle' || rec.end === 'close' || rec.end === 'error') return 'stopped listening';
    if (heard < 30) return 'skipped early';
    return 'left midway';
  }

  function sessionPlays(log, sess) {
    return (log || []).filter(function (r) { return r && r.sess === sess && r.tid && !r.demo && r.title; });
  }

  function topTaste(prof) {
    var artists = Object.keys(prof.artists || {}).filter(function (a) { return P.affinity(prof.artists[a]) > 0.2; })
      .sort(function (a, b) { return P.affinity(prof.artists[b]) - P.affinity(prof.artists[a]); }).slice(0, 5);
    var langs = Object.keys(prof.langs || {}).sort(function (a, b) { return (prof.langs[b].n || 0) - (prof.langs[a].n || 0); }).slice(0, 2);
    return { artists: artists, languages: langs };
  }

  /* o: { log, sess, current: { track, heard }, now, prof, isLiked(id) } */
  function buildPayload(o) {
    var isLiked = o.isLiked || function () { return false; };
    var plays = sessionPlays(o.log, o.sess).slice(-SESSION_PLAYS).map(function (r) {
      return {
        title: r.title, artist: r.artist, album: r.album, year: r.year, language: r.lang,
        outcome: outcome(r), heard: Math.round(r.heard || 0), duration: r.dur || null,
        liked: (r.liked || 0) > 0 || isLiked(r.tid)
      };
    });
    var cur = o.current && o.current.track;
    if (cur) {
      plays.push({
        title: cur.title, artist: cur.artist, album: cur.album, year: cur.year, language: cur.language,
        outcome: 'playing now', heard: Math.round(o.current.heard || 0), duration: cur.duration || null, liked: isLiked(cur.id)
      });
    }
    var d = new Date(o.now), ctx = P.context(o.now);
    return {
      plays: plays,
      context: { hour: d.getHours(), minute: d.getMinutes(), day: DAYS[d.getDay()], part: P.BLOCKS[ctx.block] },
      taste: topTaste(o.prof || {})
    };
  }

  /* s: { finished, playing, now, last: { at, n } | null, skipStreak, readsToday }
     → false, or why a read is due ('first' | 'shift' | 'refresh' | 'stale') */
  function shouldRead(s) {
    if (!s.playing) return false;
    if (s.readsToday >= DAILY_READS) return false;
    if (s.finished + 1 < 2) return false;                 // two songs: the one before and this one
    if (!s.last) return 'first';
    if (s.now - s.last.at < MIN) return false;            // never more than once a minute
    var fresh = s.finished - s.last.n;
    if (fresh < 1) return false;
    if (s.skipStreak >= 2) return 'shift';
    if (fresh >= 2) return 'refresh';
    if (s.now - s.last.at > 20 * MIN) return 'stale';
    return false;
  }

  /* ───────────── finding Claude's pick on JioSaavn ───────────── */

  var VERSION_RE = /\b(remix|lo-?fi|reprise|unplugged|slowed|reverb|sped up|mashup|cover|karaoke|instrumental|8d|flip)\b/i;

  function names(s) {
    return lc(s).replace(/&/g, ',').split(/\s*,\s*|\s+and\s+|\s+x\s+|\s*\/\s*/).map(function (n) {
      return n.replace(/[^a-z0-9ऀ-ॿ ]+/g, '').replace(/\s+/g, ' ').trim();
    }).filter(Boolean);
  }

  // pick: { title, artist, film }; results: tracks from searchSongs → best track or null
  function matchPick(pick, results) {
    var want = P.titleKey(pick.title), wantNames = names(pick.artist), film = lc(pick.film);
    var pickIsVersion = VERSION_RE.test(pick.title);
    var best = null, bestScore = 0;
    (results || []).forEach(function (t) {
      if (!t || !t.src) return;
      var key = P.titleKey(t.title), titleScore = 0;
      if (key === want) titleScore = 2;
      else if (Math.min(key.length, want.length) >= 4 && (key.indexOf(want) === 0 || want.indexOf(key) === 0)) titleScore = 1;
      if (!titleScore) return;
      var theirs = names(t.artist);
      var artistScore = wantNames.some(function (n) { return theirs.indexOf(n) >= 0; }) ? 1 : 0;
      var album = lc(t.album);
      var filmScore = film && album && (album.indexOf(film) >= 0 || film.indexOf(album) >= 0) ? 1 : 0;
      if (titleScore === 1 && !artistScore && !filmScore) return;   // a near title alone is not enough
      var score = titleScore * 2 + artistScore * 1.5 + filmScore;
      if (!pickIsVersion && VERSION_RE.test(t.title)) score -= 2;     // prefer the original
      if (score > bestScore) { bestScore = score; best = t; }
    });
    return bestScore >= 3 ? best : null;
  }

  /* 1 when the found track is the song Claude meant (its artist or film
     matches); 0.7 for another version of it (a cover or remake, used when
     the catalogue lacks the original), so it counts for less. */
  function matchQuality(pick, t) {
    var theirs = names(t.artist), film = lc(pick.film), album = lc(t.album);
    if (names(pick.artist).some(function (n) { return theirs.indexOf(n) >= 0; })) return 1;
    if (film && album && (album.indexOf(film) >= 0 || film.indexOf(album) >= 0)) return 1;
    return 0.7;
  }

  // how strongly a pick fits: Claude's order (best first) scaled by its confidence
  function moodScore(rank, n, confidence) {
    var c = clamp(confidence == null ? 0.5 : confidence, 0, 1);
    return round((0.5 + 0.5 * c) * (1 - 0.6 * rank / Math.max(1, n - 1)), 3);
  }
  function round(v, d) { var k = Math.pow(10, d); return Math.round(v * k) / k; }

  /* ───────────── the browser part ───────────── */

  function readJSON(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } }
  function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full or private mode */ } }
  function today() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }

  function slim(t) {
    return { id: t.id, sid: t.sid, title: t.title, artist: t.artist, album: t.album, albumId: t.albumId, duration: t.duration,
      art: t.art, artSmall: t.artSmall, src: t.src, language: t.language, artistIds: t.artistIds, year: t.year, playCount: t.playCount, explicit: t.explicit };
  }

  /* new Reader({ api, endpoint })
     .state      'idle' | 'reading' | 'unavailable' | 'error'
     .reason     why it is unavailable (for the panel)
     .current    the latest mood: { label, feeling, energy, language, era, scene,
                 confidence, shift, why, avoid, at, sess, n, tracks: [{ t, rank, why, score }] }
     .read(payload, meta) → Promise<mood | null> */
  function Reader(opts) {
    this.api = opts.api;
    this.endpoint = opts.endpoint || 'api/mood';
    this.state = 'idle';
    this.reason = '';
    this.current = null;
    this.history = [];
    this.retryAt = 0;
  }

  Reader.prototype.readsToday = function () {
    var b = readJSON(KEYS.budget, null);
    return b && b.day === today() ? b.n : 0;
  };

  Reader.prototype._count = function () {
    writeJSON(KEYS.budget, { day: today(), n: this.readsToday() + 1 });
  };

  // the mood read earlier in this same session survives a reload
  Reader.prototype.restore = function (sess) {
    var m = readJSON(KEYS.mood, null);
    if (m && sess && m.sess === sess && Date.now() - m.at < 45 * MIN && Array.isArray(m.tracks)) this.current = m;
    return this.current;
  };

  Reader.prototype.clear = function () {
    this.current = null;
    this.history = [];
    try { localStorage.removeItem(KEYS.mood); } catch (e) { /* ignore */ }
  };

  Reader.prototype.read = function (payload, meta) {
    var self = this;
    if (this.state === 'unavailable' || this.state === 'reading' || Date.now() < this.retryAt) return Promise.resolve(null);
    this.state = 'reading';
    this._count();
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 30000);
    return fetch(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) { return { status: r.status, body: body }; });
    }).then(function (res) {
      clearTimeout(timer);
      if (res.status === 200) return self._resolve(res.body, meta);
      if (res.status === 404 || res.status === 405 || res.status === 501 || (res.status === 503 && res.body.error === 'not_configured')) {
        self.state = 'unavailable';
        self.reason = res.status === 503 ? 'The mood reader is not set up on this server yet.' : 'The mood reader needs LYRA’s server, which this copy is not running on.';
        return null;
      }
      self.state = 'error';
      self.reason = res.status === 429 ? 'Busy right now; trying again in a few minutes.' : 'Couldn’t read the mood this time.';
      self.retryAt = Date.now() + (res.status === 429 ? 5 : 3) * MIN;
      return null;
    }, function () {
      clearTimeout(timer);
      // file:// pages and dead networks land here; try again later
      self.state = 'error';
      self.reason = 'Couldn’t reach LYRA’s server.';
      self.retryAt = Date.now() + 3 * MIN;
      return null;
    });
  };

  Reader.prototype._resolve = function (body, meta) {
    var self = this, api = this.api;
    var picks = Array.isArray(body.picks) ? body.picks : [];
    function find(p) {
      var first = String(p.artist || '').split(/\s*,\s*/)[0];
      return api.searchSongs(p.title + ' ' + first, 6).then(function (rs) { return matchPick(p, rs); })
        .catch(function () { return null; })
        .then(function (t) {
          if (t || !p.film) return t;
          return api.searchSongs(p.title + ' ' + p.film, 6).then(function (rs) { return matchPick(p, rs); }).catch(function () { return null; });
        });
    }
    return Promise.all(picks.map(find)).then(function (found) {
      var seen = {}, tracks = [];
      found.forEach(function (t, i) {
        if (!t || seen[t.id]) return;
        seen[t.id] = true;
        tracks.push({ t: slim(t), rank: i, why: picks[i].why || '', quality: matchQuality(picks[i], t) });
      });
      var conf = Number(body.confidence) || 0;
      tracks.forEach(function (x) { x.score = round(moodScore(x.rank, picks.length, conf) * x.quality, 3); });
      var m = body.mood || {};
      var mood = {
        label: m.label || 'mixed', feeling: m.feeling || 'mixed', energy: m.energy || 'medium',
        language: m.language || '', era: m.era || '', scene: m.scene || '',
        confidence: conf, shift: !!body.shift, why: body.why || '', avoid: body.avoid || [],
        at: Date.now(), sess: meta && meta.sess, n: meta ? meta.n : 0, why_read: meta && meta.why,
        model: String(body.model || ''),
        picks: picks.length, found: tracks.length, tracks: tracks
      };
      self.current = mood;
      self.history.push({ at: mood.at, label: mood.label, confidence: conf, why: mood.why, why_read: mood.why_read,
        picks: picks.map(function (p) { return p.title + ' — ' + p.artist; }), found: tracks.length });
      if (self.history.length > 30) self.history.shift();
      self.state = 'idle';
      self.reason = '';
      writeJSON(KEYS.mood, mood);
      return mood;
    });
  };

  return {
    outcome: outcome, sessionPlays: sessionPlays, buildPayload: buildPayload, shouldRead: shouldRead,
    matchPick: matchPick, matchQuality: matchQuality, moodScore: moodScore, Reader: Reader, DAILY_READS: DAILY_READS
  };
});

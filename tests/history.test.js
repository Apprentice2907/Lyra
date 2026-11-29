/* Learning from one play, and relearning from a whole history (js/encore/history.js).
   node --test tests/ */
'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var P = require('../js/encore/profile.js');
var M = require('../js/encore/model.js');
var H = require('../js/encore/history.js');

function rng(seed) { return function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

var T0 = new Date(2026, 10, 2, 20, 0, 0).getTime();

// a listener's plays: 6 sessions, mixed picks, Encore picks, skips, loops and likes
function plays(n, seed) {
  var r = rng(seed || 7), out = [];
  for (var i = 0; i < n; i++) {
    var dur = 180 + Math.round(r() * 120), kind = r(), heard = kind < 0.3 ? 3 + r() * 20 : kind < 0.45 ? dur * (0.3 + r() * 0.5) : dur;
    var x = []; for (var j = 0; j < M.D; j++) x.push(Math.round((r() * 2 - 1) * 1e4) / 1e4);
    x[0] = 1;
    x[M.IDX.sameArtist] = r() < 0.25 ? 1 : 0;
    out.push({
      tid: 't' + Math.floor(r() * 25), title: 'Song ' + i, artist: 'Artist ' + (i % 4), artists: ['Artist ' + (i % 4)], artistIds: ['a' + (i % 4)],
      lang: i % 5 ? 'hindi' : 'punjabi', album: 'Album ' + (i % 6), year: String(1995 + (i % 25)), dur: dur, pc: 1000 + i,
      ctx: P.context(T0 + i * 260e3 + Math.floor(i / 12) * 6 * 3600e3),
      how: i % 12 === 0 ? 'pick' : r() < 0.6 ? 'encore' : 'next', src: i % 12 === 0 ? 'search' : 'rec',
      heard: Math.round(heard * 100) / 100, maxPos: Math.round(heard * 100) / 100, end: heard >= dur ? 'ended' : 'next',
      pauses: 0, pauseSec: 0, seekFwd: 0, seekFwdEarly: r() < 0.1 ? 1 : 0, seekBack: r() < 0.1 ? 1 : 0, restarts: r() < 0.05 ? 1 : 0,
      vol0: 0.6, volMin: 0.6, volMax: 0.6, volEnd: 0.6, liked: r() < 0.08 ? 1 : 0, added: false, bgSec: 0,
      replay: false, sess: 's' + Math.floor(i / 12), pos: i % 12, prevSkip: false, x: x
    });
  }
  return out;
}

function feats(seed) {
  var r = rng(seed || 3), out = {};
  for (var i = 0; i < 25; i++) {
    var tb = []; for (var j = 0; j < 9; j++) tb.push(r() * 2 - 1);
    out['t' + i] = { energy: r(), arousal: r(), valence: r(), dance: r(), acoustic: r(), bpm: 70 + r() * 90, tempoConf: r(), key: 'C', camelot: '8B', timbre: tb, intro: 4, hook: 30 };
  }
  return out;
}

// Encore's learning step as it was written inline in encore.js before history.js
function oldLive(prof, model, rec, feat, prevFeat, meta) {
  var rw = P.reward(rec, prof);
  if (rw.neutral) return rw;
  P.update(prof, rec, rw, feat, prevFeat, meta);
  var x = rec.x;
  if (x && x.length === M.D) {
    var w = rec.how === 'pick' ? 0.5 : (rec.how === 'auto' && (rec.src === 'playlist' || rec.src === 'saved')) ? 0.7 : 1;
    M.update(model, x, rw.r, w);
    if (rec.pos > 0 && !rec.replay && (rec.how === 'pick' || rec.how === 'encore')) M.pace(model, x[M.IDX.sameArtist] > 0, rec.how === 'pick');
  }
  return rw;
}

function live(list, F, step) {
  var prof = P.create(list[0].ctx.t), model = M.create(), last = {};
  list.forEach(function (rec) {
    var prev = last[rec.sess];
    var prevFeat = prev && prev.tid !== rec.tid ? F[prev.tid] : null;
    step(prof, model, rec, F[rec.tid] || null, prevFeat || null, null);
    last[rec.sess] = rec;
  });
  return { prof: prof, model: model };
}

function same(a, b, msg) {
  var pa = JSON.parse(JSON.stringify(a.prof)), pb = JSON.parse(JSON.stringify(b.prof));
  delete pa.since; delete pb.since;
  assert.deepEqual(pa, pb, msg + ': profile');
  assert.deepEqual(M.serialize(a.model), M.serialize(b.model), msg + ': model');
}

test('learn() is exactly the step Encore used to take inline', function () {
  var list = plays(80), F = feats();
  var a = live(list, F, oldLive);
  var b = live(list, F, function (prof, model, rec, feat, prevFeat, meta) { H.learn(prof, model, rec, { feat: feat, prevFeat: prevFeat, meta: meta }); });
  same(a, b, 'old vs learn()');
  assert.equal(b.model.n, 80);
  assert.ok(b.model.pace && b.model.pace.recN > 0, 'artist pacing learned too');
});

test('relearning from the history rebuilds the same brain, whatever order or duplicates it is given', function () {
  var list = plays(120, 11), F = feats(5);
  var grown = live(list, F, oldLive);
  function featOf(id) { return F[id] || null; }
  var shuffled = list.slice().reverse().concat(list.slice(0, 40));   // reversed, and 40 plays twice (an overlapping import)
  var rebuilt = H.relearn(shuffled, { featOf: featOf });
  assert.equal(rebuilt.plays, 120);
  assert.equal(rebuilt.learned, 120);
  same(grown, rebuilt, 'grown vs rebuilt');
});

test('what relearning skips, and what it still learns', function () {
  var list = plays(10, 2);
  list[3].end = 'error';                          // could not play: no lesson
  list[5] = Object.assign({}, list[5], { demo: true });      // the offline demo collection is not your taste
  list[7] = Object.assign({}, list[7], { x: list[7].x.slice(0, 43) });   // from before two features were added
  delete list[8].ctx.t;                            // broken record
  var out = H.relearn(list, {});
  assert.equal(out.plays, 8, 'demo and broken records are left out');
  assert.equal(out.learned, 7, 'the error play teaches nothing');
  assert.equal(out.prof.n, 7, 'the profile still learns from the old-format play');
  assert.equal(out.model.n, 6, 'the model only from vectors of the current size');
});

test('keys sort plays by time, and merge keeps each play once', function () {
  var a = plays(5, 4), early = Object.assign({}, a[2], { ctx: P.context(T0 - 1000), tid: 'zz' });
  assert.ok(H.key(early) < H.key(a[0]));
  assert.equal(H.key(a[1]), H.key(JSON.parse(JSON.stringify(a[1]))), 'a copy from an export is the same play');
  var m = H.merge(a, [a[1], a[3], early]);
  assert.equal(m.length, 6);
  assert.equal(m[0].tid, 'zz');
  for (var i = 1; i < m.length; i++) assert.ok(m[i - 1].ctx.t <= m[i].ctx.t);
  assert.equal(H.weight({ how: 'pick' }), 0.5);
  assert.equal(H.weight({ how: 'auto', src: 'playlist' }), 0.7);
  assert.equal(H.weight({ how: 'encore' }), 1);
});

module.exports = { plays: plays };

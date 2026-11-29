/* Encore history: learning from one play, and relearning from a whole history.

   learn() is the one step Encore takes when a song ends (encore.js calls it
   live). relearn() runs that same step over a list of plays in time order,
   so a brain rebuilt from the full history (after Import data, say) is the
   brain that would have grown from living through it.

   Pure (no DOM): the app and the tests use this file.

   key(rec)                 a play's identity: start time + song (sorts by time)
   weight(rec)              how much a play teaches the model (own picks less)
   learn(prof, model, rec, { feat, prevFeat, meta, x })  → the reward
   merge(listA, listB, …)   one list, oldest first, each play once
   relearn(plays, { featOf(tid), metaOf(tid) })  → { prof, model, learned } */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./profile.js'), require('./model.js'));
  else root.EncoreHistory = factory(root.EncoreProfile, root.EncoreModel);
})(typeof self !== 'undefined' ? self : this, function (P, M) {
  'use strict';

  function key(rec) {
    var t = String(Math.max(0, Math.round(rec.ctx.t)));
    while (t.length < 15) t = '0' + t;
    return t + ':' + rec.tid;
  }

  // a finished, real play (not the demo collection) that can be learned from or kept
  function ok(rec) {
    return !!(rec && rec.tid && rec.ctx && typeof rec.ctx.t === 'number' && isFinite(rec.ctx.t) && !rec.demo);
  }

  // explicit picks and playlist order are the listener's choice, not Encore's:
  // they teach the model more gently
  function weight(rec) {
    return rec.how === 'pick' ? 0.5 : (rec.how === 'auto' && (rec.src === 'playlist' || rec.src === 'saved')) ? 0.7 : 1;
  }

  function learn(prof, model, rec, o) {
    o = o || {};
    var rw = P.reward(rec, prof);
    if (rw.neutral) return rw;
    P.update(prof, rec, rw, o.feat || null, o.prevFeat || null, o.meta || null);
    var x = o.x || rec.x;
    if (x && x.length === M.D) {
      M.update(model, x, rw.r, weight(rec));
      // artist pacing: how often this listener stays with an artist, and how often Encore just did
      if (rec.pos > 0 && !rec.replay && (rec.how === 'pick' || rec.how === 'encore')) M.pace(model, x[M.IDX.sameArtist] > 0, rec.how === 'pick');
    }
    return rw;
  }

  function merge() {
    var seen = {}, out = [];
    for (var a = 0; a < arguments.length; a++) {
      (arguments[a] || []).forEach(function (rec) {
        if (!ok(rec)) return;
        var k = key(rec);
        if (!seen[k]) { seen[k] = true; out.push(rec); }
      });
    }
    return out.sort(function (p, q) { return p.ctx.t - q.ctx.t || (p.tid < q.tid ? -1 : p.tid > q.tid ? 1 : 0); });
  }

  function relearn(plays, o) {
    o = o || {};
    var list = merge(plays);
    var prof = P.create(list.length ? list[0].ctx.t : 0), model = M.create(), learned = 0, last = {};
    list.forEach(function (rec) {
      var prev = rec.sess ? last[rec.sess] : null;
      var feat = o.featOf ? o.featOf(rec.tid) : null;
      var prevFeat = prev && prev.tid !== rec.tid && o.featOf ? o.featOf(prev.tid) : null;
      var rw = learn(prof, model, rec, { feat: feat, prevFeat: prevFeat, meta: o.metaOf ? o.metaOf(rec.tid) : null });
      if (!rw.neutral) learned++;
      if (rec.sess) last[rec.sess] = rec;
    });
    return { prof: prof, model: model, learned: learned, plays: list.length };
  }

  return { key: key, ok: ok, weight: weight, learn: learn, merge: merge, relearn: relearn };
});

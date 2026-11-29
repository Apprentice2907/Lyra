/* The full history (js/encore/archive.js) on its in-memory backend; the
   browser uses the same code over IndexedDB.  node --test tests/ */
'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var P = require('../js/encore/profile.js');
var AR = require('../js/encore/archive.js');

var T0 = new Date(2026, 10, 2, 20, 0, 0).getTime();
function play(i, extra) {
  var r = { tid: 't' + i, title: 'Song ' + i, ctx: P.context(T0 + i * 200e3), heard: 30, dur: 200, end: 'next', sess: 's1', pos: i, x: [1, 0.5] };
  for (var k in extra || {}) r[k] = extra[k];
  return r;
}

test('every play is kept once, oldest first, as plain data', async function () {
  var A = AR.create(AR.memory());
  assert.equal(await A.addPlays([play(2), play(0), play(1, { _t: { id: 'live' }, _snap: {} })]), 3);
  assert.equal(await A.addPlays([play(1), play(3)]), 1, 'a play already kept is not added again');
  assert.equal(await A.addPlays([play(4, { demo: true }), { tid: 'x' }, null]), 0, 'demo and broken records are not kept');
  var all = await A.plays();
  assert.deepEqual(all.map(function (r) { return r.tid; }), ['t0', 't1', 't2', 't3']);
  assert.equal(all[1]._t, undefined, 'live-only fields are dropped');
  assert.deepEqual(all[0].x, [1, 0.5], 'feature vectors are kept for every play');
  assert.equal(await A.count(), 4);
  assert.equal(A.known(), 4);
  await A.addPlays([play(9)]);
  assert.equal(A.known(), 5, 'the count follows new plays without another read');
});

test('a stored play is a copy: changing the record later does not change the history', async function () {
  var A = AR.create(AR.memory()), r = play(1);
  await A.addPlays([r]);
  r.heard = 999;
  assert.equal((await A.plays())[0].heard, 30);
});

test('sound analyses are kept per song, first one wins; clear empties both', async function () {
  var A = AR.create(AR.memory());
  assert.equal(await A.addAudio({ a: [1, { bpm: 120 }], b: [2, { bpm: 90 }], bad: 'x', '': [1, {}] }), 2);
  assert.equal(await A.addAudio({ a: [3, { bpm: 60 }] }), 0);
  var au = await A.audio();
  assert.deepEqual(Object.keys(au).sort(), ['a', 'b']);
  assert.equal(au.a[1].bpm, 120);
  await A.addPlays([play(1)]);
  await A.clear();
  assert.equal(await A.count(), 0);
  assert.deepEqual(await A.audio(), {});
});

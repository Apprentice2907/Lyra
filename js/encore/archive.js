/* Encore archive: every play and every song's sound analysis, kept for good.

   The play log in localStorage holds the newest 1,200 plays for the live
   app; the archive (IndexedDB) keeps all of them, with their full feature
   vectors, and the raw audio analysis of every song (the feature cache in
   localStorage drops the least recently used after 900 songs). Export data
   reads from here, Import data merges into here, and Encore can relearn
   from here.

   A play is stored once, under history.key() (start time + song), so
   importing the same file twice, or a file from another device that shares
   some plays, never counts a play twice.

   create(backend?)   backend: idb('lyra') in the browser (the default), memory() in tests
     .addPlays(recs)   → Promise<number of new plays>
     .plays()          → Promise<plays, oldest first>
     .count()          → Promise<number of plays>   .known() → the last count read (or null)
     .addAudio(map)    { songId: [time, raw analysis] } → Promise<number of new songs>
     .audio()          → Promise<{ songId: [time, raw] }>
     .clear()          → Promise */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./history.js'));
  else root.EncoreArchive = factory(root.EncoreHistory);
})(typeof self !== 'undefined' ? self : this, function (H) {
  'use strict';

  var STORES = ['plays', 'audio'];

  /* ───────────── backends: addNew / getAll / count / clear ───────────── */

  function idb(name) {
    var dbp = null;
    function db() {
      if (dbp) return dbp;
      dbp = new Promise(function (resolve, reject) {
        var req = indexedDB.open(name || 'lyra', 1);
        req.onupgradeneeded = function () {
          var d = req.result;
          STORES.forEach(function (s) { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); });
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('IndexedDB is not available')); };
        req.onblocked = function () { reject(new Error('IndexedDB is busy in another tab')); };
      });
      dbp.catch(function () { dbp = null; });     // try again next time
      return dbp;
    }
    function run(store, mode, fn) {
      return db().then(function (d) {
        return new Promise(function (resolve, reject) {
          var tx = d.transaction(store, mode), out = { value: undefined };
          fn(tx.objectStore(store), out);
          tx.oncomplete = function () { resolve(out.value); };
          tx.onerror = function () { reject(tx.error); };
          tx.onabort = function () { reject(tx.error || new Error('aborted')); };
        });
      });
    }
    return {
      // add [key, value] pairs whose key is new; the rest are left as they are
      addNew: function (store, entries) {
        if (!entries.length) return Promise.resolve(0);
        return run(store, 'readwrite', function (s, out) {
          out.value = 0;
          entries.forEach(function (e) {
            var r = s.add(e[1], e[0]);
            r.onsuccess = function () { out.value++; };
            r.onerror = function (ev) { ev.preventDefault(); ev.stopPropagation(); };   // already kept
          });
        });
      },
      getAll: function (store) {
        return run(store, 'readonly', function (s, out) {
          var keys, vals;
          s.getAllKeys().onsuccess = function (ev) { keys = ev.target.result; done(); };
          s.getAll().onsuccess = function (ev) { vals = ev.target.result; done(); };
          function done() { if (keys && vals) out.value = keys.map(function (k, i) { return [k, vals[i]]; }); }
        });
      },
      count: function (store) {
        return run(store, 'readonly', function (s, out) { s.count().onsuccess = function (ev) { out.value = ev.target.result; }; });
      },
      clear: function (store) { return run(store, 'readwrite', function (s) { s.clear(); }); }
    };
  }

  function memory() {
    var data = {};
    STORES.forEach(function (s) { data[s] = {}; });
    function copy(v) { return JSON.parse(JSON.stringify(v)); }      // what IndexedDB's structured clone does for plain data
    return {
      addNew: function (store, entries) {
        var n = 0;
        entries.forEach(function (e) { if (!(e[0] in data[store])) { data[store][e[0]] = copy(e[1]); n++; } });
        return Promise.resolve(n);
      },
      getAll: function (store) {
        return Promise.resolve(Object.keys(data[store]).sort().map(function (k) { return [k, copy(data[store][k])]; }));
      },
      count: function (store) { return Promise.resolve(Object.keys(data[store]).length); },
      clear: function (store) { data[store] = {}; return Promise.resolve(); }
    };
  }

  /* ───────────── the archive ───────────── */

  function clean(rec) {
    var out = {};
    for (var k in rec) if (Object.prototype.hasOwnProperty.call(rec, k) && k.charAt(0) !== '_' && typeof rec[k] !== 'function') out[k] = rec[k];
    return JSON.parse(JSON.stringify(out));
  }

  function isAudio(v) { return Array.isArray(v) && v.length === 2 && v[1] && typeof v[1] === 'object'; }

  function create(backend) {
    var b = backend || (typeof indexedDB !== 'undefined' ? idb('lyra') : memory());
    var known = null;
    return {
      addPlays: function (recs) {
        var seen = {}, entries = [];
        (recs || []).forEach(function (rec) {
          if (!H.ok(rec)) return;
          var k = H.key(rec);
          if (!seen[k]) { seen[k] = true; entries.push([k, clean(rec)]); }
        });
        return b.addNew('plays', entries).then(function (n) { if (known != null) known += n; return n; });
      },
      plays: function () { return b.getAll('plays').then(function (kv) { return kv.map(function (e) { return e[1]; }); }); },
      count: function () { return b.count('plays').then(function (n) { known = n; return n; }); },
      known: function () { return known; },
      addAudio: function (map) {
        var entries = [];
        Object.keys(map || {}).forEach(function (id) { if (id && isAudio(map[id])) entries.push([id, map[id]]); });
        return b.addNew('audio', entries);
      },
      audio: function () {
        return b.getAll('audio').then(function (kv) { var out = {}; kv.forEach(function (e) { out[e[0]] = e[1]; }); return out; });
      },
      clear: function () { return Promise.all(STORES.map(function (s) { return b.clear(s); })).then(function () { known = 0; }); }
    };
  }

  return { create: create, idb: idb, memory: memory };
});

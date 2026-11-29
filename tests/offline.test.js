/* The offline app (sw.js): it must keep every file the page loads.
   node --test tests/ */
'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');

var root = path.join(__dirname, '..');
function read(f) { return fs.readFileSync(path.join(root, f), 'utf8'); }

var sw = read('sw.js');
var shell = JSON.parse('[' + sw.match(/var SHELL = \[([\s\S]*?)\];/)[1].replace(/'/g, '"') + ']');

test('the offline copy covers every local file index.html loads, and the audio worker', function () {
  var html = read('index.html'), wanted = [];
  html.replace(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g, function (_, u) { if (!/^https?:|^\/\//.test(u)) wanted.push(u); });
  var worker = read('js/encore/features.js').match(/new Worker\('([^']+)'\)/)[1];
  wanted.push(worker);
  assert.ok(wanted.length > 20);
  wanted.forEach(function (u) { assert.ok(shell.indexOf(u) >= 0, u + ' is missing from SHELL in sw.js'); });
  JSON.parse(read('manifest.webmanifest')).icons.forEach(function (i) { assert.ok(shell.indexOf(i.src) >= 0, i.src + ' (manifest icon)'); });
});

test('every file in the offline copy exists', function () {
  shell.forEach(function (u) {
    var f = u === './' ? 'index.html' : u;
    assert.ok(fs.existsSync(path.join(root, f)), u + ' does not exist');
  });
});

test('the mood reader and other sites are never served from the offline copy', function () {
  assert.match(sw, /if \(req\.method !== 'GET'/, 'POST (the mood reader) passes straight through');
  assert.match(sw, /pathname\.indexOf\('\/api\/'\) === 0\) return;/, 'other /api/ calls are live only');
  assert.doesNotMatch(sw, /saavncdn/, 'songs are not stored');
});

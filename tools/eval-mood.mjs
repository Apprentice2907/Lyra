/* Checks the mood reader against real Claude on hand-written sessions.

     ANTHROPIC_API_KEY=... node tools/eval-mood.mjs          shows the plan and the cost
     ANTHROPIC_API_KEY=... node tools/eval-mood.mjs --yes    runs it

   Each case is a session (songs + how they landed) with what a good read
   must get right: the feeling, the energy, the language, no song already in
   the session, and at least one of a few songs a person would expect.
   Every run calls the API and costs money (about $0.02 a case on
   Claude Opus 5.5 at low effort). */
import { readMood, validateRequest, MODEL } from '../api/_lib/mood-core.mjs';

const PRICE = { input: 4 / 1e6, output: 20 / 1e6 };   // Claude Opus 5.5, $ per token

function play(title, artist, album, year, outcome, heard, duration, liked) {
  return { title, artist, album, year, language: 'hindi', outcome, heard, duration, liked: !!liked };
}

const CASES = [
  {
    name: 'Sports anthems on a morning run (Bhaag Milkha → Lakshya)',
    body: {
      plays: [
        play('Zinda', 'Siddharth Mahadevan', 'Bhaag Milkha Bhaag', '2013', 'finished', 236, 236),
        play('Lakshya', 'Shankar Mahadevan', 'Lakshya', '2004', 'playing now', 40, 291)
      ],
      context: { hour: 6, minute: 30, day: 'Tuesday', part: 'morning' },
      taste: { artists: ['arijit singh', 'shankar mahadevan'], languages: ['hindi'] }
    },
    feeling: ['motivational', 'intense'], energy: ['high'], language: 'hindi',
    expectAny: ['aarambh hai prachand', 'chak de india', 'sultan', 'dangal', 'kar har maidaan fateh', 'ziddi dil', 'brothers anthem', 'dhaakad', 'jee le zaraa', 'kun faya kun']
  },
  {
    name: 'A romantic evening',
    body: {
      plays: [
        play('Tum Hi Ho', 'Arijit Singh', 'Aashiqui 2', '2013', 'finished', 262, 262),
        play('Raabta', 'Arijit Singh', 'Agent Vinod', '2012', 'finished', 243, 243, true),
        play('Agar Tum Saath Ho', 'Alka Yagnik, Arijit Singh', 'Tamasha', '2015', 'playing now', 60, 341)
      ],
      context: { hour: 22, minute: 10, day: 'Friday', part: 'late evening' },
      taste: { artists: ['arijit singh'], languages: ['hindi'] }
    },
    feeling: ['romantic', 'heartbroken', 'sad'], energy: ['low', 'medium'], language: 'hindi',
    expectAny: ['kesariya', 'raataan lambiyan', 'tera ban jaunga', 'hawayein', 'tum se hi', 'pehli nazar mein', 'janam janam', 'channa mereya', 'ilahi', 'muskurane', 'samjhawan', 'tujhe kitna chahne lage']
  },
  {
    name: 'Romance skipped, party kept: the mood shifts',
    body: {
      plays: [
        play('Tum Hi Ho', 'Arijit Singh', 'Aashiqui 2', '2013', 'finished', 262, 262),
        play('Hawayein', 'Arijit Singh', 'Jab Harry Met Sejal', '2017', 'skipped early', 8, 290),
        play('Kala Chashma', 'Badshah, Neha Kakkar', 'Baar Baar Dekho', '2016', 'finished', 187, 187),
        play('London Thumakda', 'Labh Janjua, Sonu Kakkar', 'Queen', '2014', 'playing now', 30, 229)
      ],
      context: { hour: 21, minute: 30, day: 'Saturday', part: 'evening' },
      taste: { artists: ['arijit singh', 'badshah'], languages: ['hindi'] }
    },
    feeling: ['party', 'happy'], energy: ['high'], language: 'hindi', shift: true,
    expectAny: ['gallan goodiyaan', 'badtameez dil', 'nashe si chadh gayi', 'tareefan', 'proper patola', 'abhi toh party shuru hui hai', 'kar gayi chull', 'the breakup song', 'dilliwaali girlfriend', 'sweetheart', 'genda phool', 'chaiyya chaiyya']
  },
  {
    name: 'Heartbreak at 1 AM',
    body: {
      plays: [
        play('Channa Mereya', 'Arijit Singh', 'Ae Dil Hai Mushkil', '2016', 'looped', 540, 289),
        play('Agar Tum Saath Ho', 'Alka Yagnik, Arijit Singh', 'Tamasha', '2015', 'playing now', 90, 341)
      ],
      context: { hour: 1, minute: 5, day: 'Sunday', part: 'night' },
      taste: { artists: ['arijit singh'], languages: ['hindi'] }
    },
    feeling: ['heartbroken', 'sad'], energy: ['low'], language: 'hindi',
    expectAny: ['phir le aya dil', 'tadap tadap', 'kabira', 'bekhayali', 'tujhe bhula diya', 'hamari adhuri kahani', 'judaai', 'tu jaane na', 'humdard', 'kalank', 'jo bhi main']
  },
  {
    name: 'Punjabi workout',
    body: {
      plays: [
        play('Brown Munde', 'AP Dhillon', 'Brown Munde', '2020', 'finished', 267, 267),
        play('Excuses', 'AP Dhillon', 'Excuses', '2020', 'finished', 176, 176),
        play('Softly', 'Karan Aujla', 'Making Memories', '2023', 'playing now', 45, 155)
      ].map(function (p) { p.language = 'punjabi'; return p; }),
      context: { hour: 7, minute: 15, day: 'Monday', part: 'morning' },
      taste: { artists: ['ap dhillon', 'karan aujla'], languages: ['punjabi'] }
    },
    feeling: ['party', 'motivational', 'intense', 'happy'], energy: ['high', 'medium'], language: 'punjabi',
    expectAny: ['with you', 'insane', 'summer high', 'admirin you', 'chithiyaan', 'tauba tauba', 'players', '52 bars', 'on top', 'elevated', 'wavy', 'qatal', 'dil nu']
  }
];

function key(s) { return String(s).toLowerCase().replace(/\([^)]*\)/g, '').replace(/\s+-\s+.*$/, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(); }

const run = process.argv.includes('--yes');
console.log('Model: ' + MODEL + ' · ' + CASES.length + ' cases · estimated cost about $' + (CASES.length * 0.02).toFixed(2));
if (!run) { console.log('Add --yes to call the API.'); process.exit(0); }
if (!process.env.ANTHROPIC_API_KEY) { console.error('Set ANTHROPIC_API_KEY first.'); process.exit(1); }

const Anthropic = (await import('@anthropic-ai/sdk')).default;
const client = new Anthropic();
let cost = 0, passed = 0;

for (const c of CASES) {
  const v = validateRequest(c.body);
  if (v.error) throw new Error(c.name + ': ' + v.error);
  let out;
  try { out = await readMood(client, v.payload); } catch (e) { console.log('\n✗ ' + c.name + ': ' + (e.code || e.message)); continue; }
  if (out.usage) cost += out.usage.input * PRICE.input + out.usage.output * PRICE.output;
  const session = c.body.plays.map(function (p) { return key(p.title); });
  const titles = out.picks.map(function (p) { return key(p.title); });
  const checks = [
    ['feeling ' + out.mood.feeling, c.feeling.indexOf(out.mood.feeling) >= 0],
    ['energy ' + out.mood.energy, c.energy.indexOf(out.mood.energy) >= 0],
    ['language ' + out.mood.language, out.mood.language === c.language],
    ['nothing from the session', !titles.some(function (t) { return session.indexOf(t) >= 0; })],
    ['at least 8 picks (' + titles.length + ')', titles.length >= 8],
    ['an expected song', titles.some(function (t) { return c.expectAny.some(function (e) { return t.indexOf(e) >= 0; }); })]
  ];
  if (c.shift) checks.push(['notices the shift', out.shift === true]);
  const ok = checks.every(function (x) { return x[1]; });
  if (ok) passed++;
  console.log('\n' + (ok ? '✓ ' : '✗ ') + c.name + ': "' + out.mood.label + '" (' + Math.round(out.confidence * 100) + '% sure)');
  checks.forEach(function (x) { console.log('   ' + (x[1] ? 'ok  ' : 'FAIL') + '  ' + x[0]); });
  console.log('   picks: ' + out.picks.map(function (p) { return p.title; }).join(' · '));
}

console.log('\n' + passed + ' of ' + CASES.length + ' cases passed · actual cost $' + cost.toFixed(3));

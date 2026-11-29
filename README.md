# LYRA

[![tests](https://github.com/Apprentice2907/Lyra/actions/workflows/test.yml/badge.svg)](https://github.com/Apprentice2907/Lyra/actions/workflows/test.yml)

A vinyl-style music player for the web, with **Encore**: a next-song recommender that runs in your browser and learns from every song you play. Its **mood reader** asks Claude what mood your session is in and which songs fit it.

## What's inside

**The player**
- A turntable Now Playing view, with an arc seek bar and a volume knob.
- A rotary Explore wheel, plus Home, Search, Liked songs and playlists.
- Streams from JioSaavn through its own small server function, `/api/music` (`api/music.mjs`), which answers like the community [JioSaavn API](https://github.com/sumitkolhe/jiosaavn-api) it was built on. That API's hosted copies went down in November 2026.
- **Works offline.** Once opened, it opens again without a connection, with the song lists it has loaded (`sw.js`). Songs still need a connection to stream.
- An offline demo collection, synthesised live with the Web Audio API.

**Encore, the next-song recommender** ([full design and verification](docs/ENCORE.md))
- **Hears every song.** Its own signal processing runs on each song's 12 kbps stream in a Web Worker. It measures tempo, pulse, kick-drum rate, percussive share, key and mode, energy, loudness, brightness, intro length and the first chorus.
- **Watches how you listen.** 40 measurements per play: seconds actually heard, skip timing, pauses, seeks, restarts, replays, volume, likes during the song, background listening, time of day and sessions. ([Everything it records, in numbers](docs/ENCORE.md#everything-encore-records-in-numbers).)
- **Calibrates to you.** It builds a listening clock and learns your skip style, your taste for each time of day, whether you stay sad or lift out after a sad song, how much big jumps in sound bother you, and your artists, languages and eras.
- **Picks and learns.** A Bayesian linear model with Thompson sampling weighs 45 interpretable features, starting from research priors. It forgets slowly, explores safely, and logs a propensity with every pick for off-policy evaluation later.
- **Explains itself.** "Up next" shows why each song was picked. The Encore panel shows what it has learned and exactly how the last song was scored.
- **Private by design.** What Encore learns stays in the browser.
- **Keeps every play.** The full history (IndexedDB) holds every play and every song's sound analysis for good. *Export data* saves all of it as JSON. *Import data* merges an export from another device or web address, and Encore relearns from the whole history.

**The mood reader (Claude)** ([how it works](docs/MOOD.md))
- **Reads the mood of the session.** From your second song, Claude Opus 5.5 reads the songs you're playing and how each landed (finished, looped, skipped early, …). It knows the films and scenes behind them, so *Bhaag Milkha Bhaag* and *Lakshya* read as "fired-up motivational, Hindi film anthems".
- **Suggests what fits.** Ten songs for that mood, found on JioSaavn and handed to Encore as a seventh source. Encore learns how much to trust them for you, and explains a pick with "Fits your fired-up motivational mood".
- **Shows it.** "Mood right now" in the Encore panel (with an on/off switch), and a mood card on Home.
- **Sends only song names and how you listened,** through LYRA's own server function, which holds the API key. About $0.02 a read.

On synthetic listeners with hidden tastes (5 seeds × 3 personas, 4 weeks), Encore's listen-through rate reaches **78.9%** by week 4. That compares with 74.3% when its weights are frozen, 50.3% for random picks and 38.2% for the most popular song. Fast skips drop from 22–29% to 8.1%. (The simulator has no mood reader; it measures Encore's own learning.) The simulator shares the model's assumptions; [docs/ENCORE.md](docs/ENCORE.md) explains what that does and doesn't show.

## Run it

```bash
npm install
```

```bash
node tools/dev-server.mjs --fake
```

Then open http://127.0.0.1:5173. `--fake` runs the mood reader on an offline stand-in (keyword rules, not Claude), so you can test without a key. To use Claude locally, set `ANTHROPIC_API_KEY` in your shell and leave out `--fake`. Any static file server also works for everything except the mood reader.

## Deploy it

On Vercel, add the key to the project (you type it at the prompt), set a monthly spend limit in the Anthropic Console, then deploy:

```bash
vercel env add ANTHROPIC_API_KEY production
```

```bash
vercel --prod
```

## Test it

Needs Node 18 or newer:

```bash
node --test tests/
```

There are 83 tests:
- **Audio analysis:** tempo and key on signals with known answers.
- **Reward, profile and model,** including artist pacing.
- **The listening logger,** against a fake player.
- **The full history and the offline app:** relearning from a history rebuilds the same brain; each play is kept once; the offline copy covers every file.
- **End to end,** on simulated listeners, and the synthetic-data tools.
- **The mood reader:** its browser logic, the model features and upgrade, the server function and its protections, with a stand-in for Claude.
- **The music source:** JioSaavn's stream-link decryption, its routes and the server function, against a fake JioSaavn.

To check the mood reader against real Claude on five hand-written sessions (needs your key, about $0.10):

```bash
node tools/eval-mood.mjs --yes
```

```bash
node tools/simulate.js 28 1
```

## Layout

```
index.html, css/, img/     the app shell
sw.js                      the offline app (service worker)
js/                        player, pages, playlists, API client, library
js/encore/                 the recommender (mood.js: the mood reader's browser side)
  dsp.js, dsp-worker.js    audio analysis
  features.js              fetch, decode, analyse, cache
  signals.js               the listening logger
  profile.js               reward and the calibrated listener profile
  model.js                 features and the Bayesian Thompson-sampling ranker
  history.js, archive.js   learning from a play, relearning, the full history
  encore.js, ui.js         candidates, decisions, Up next and the Encore panel
tests/                     node --test
api/music.mjs              the music source (Vercel); api/_lib/saavn.mjs
api/mood.mjs               the mood reader's server function (Vercel); api/_lib/mood-core.mjs
tools/                     simulator, DSP calibration, librosa cross-check,
                           dev server, offline Claude stand-in, mood eval
docs/ENCORE.md             design, verification, limits, next steps
docs/MOOD.md               the mood reader
```

## Note

This is a personal, educational project. Songs and artwork are streamed from JioSaavn and belong to their owners.

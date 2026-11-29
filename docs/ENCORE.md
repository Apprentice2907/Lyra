# Encore — the next-song recommender inside LYRA

Encore picks the song that plays after the one you're hearing, and gets better at it with every song. Its learning runs in the browser, on your device: no account, and the play log, profile and model never leave the phone unless you press **Export data**. Every play is kept for good on the device (the full history, below), and LYRA opens without a connection. The one exception is the optional **mood reader** ([docs/MOOD.md](MOOD.md)), which sends the song names of the current session and how you listened to LYRA's server function so Claude can read the mood. It can be switched off in the Encore panel.

> **In one line:** an on-device contextual bandit (Bayesian linear Thompson sampling with forgetting and safe exploration). It learns from fine-grained implicit feedback: skip timing, loops, scrubbing, pauses, likes and time of day. It hears every song through in-browser audio analysis (tempo, key, energy, drums, mood).

---

## 1. How it works

```mermaid
flowchart LR
  P[Player events] --> S[signals.js<br/>one detailed record per play]
  S -->|play ended| R[profile.js<br/>reward + calibrated profile]
  R --> M[model.js<br/>Bayesian linear model]
  S -->|play started| C[encore.js<br/>candidates from 6 sources]
  C --> K[rank: one Thompson draw,<br/>safe margin 0.1]
  M --> K
  F[features.js + dsp.js<br/>12 kbps audio → tempo, key,<br/>energy, drums, mood] --> K
  K --> U[Up next + why<br/>ui.js]
```

1. **A song starts.** `signals.js` opens a play record. `encore.js` computes the song's feature vector *x* from that moment (previous song, session, time of day, your profile) and queues the song for audio analysis.
2. **About 2.5 s in**, Encore gathers about 40–90 candidates from seven sources and filters them. It ranks them with one random draw from the model's posterior. The winner becomes **Up next**, shown under the artist with its reasons.
3. **In the background**, the top 10 candidates are analysed (about 440 KB each). Each finished analysis re-ranks with the *same* random draw, so the pick only changes when there's new information, never by chance.
4. **The song ends** (finished, skipped, back, picked another, paused for 20 min, or the app closed). The record becomes a reward, the profile updates, and the model updates with (*x*, reward). The very next decision already uses what was learned.

## 2. What it measures about you

Every play stores these fields (see the header of `js/encore/profile.js`):

| Signal | How it's measured | Why it matters |
|---|---|---|
| Seconds heard | Position deltas every 500 ms; buffering and seeks don't count | The core signal: skipping at 4 s means something very different from skipping at 2 minutes |
| How it ended | ended / next / prev / picked another / idle 20 min / app closed / error | A long pause or closing the app is not a skip |
| Restarts (loops) | A jump back to 0 from more than 8 s in, *and you stay ≥ 5 s* | The strongest "I love this" (a Previous double-tap is not a loop) |
| Replays | Going back to a song from earlier in the session, *and staying ≥ 20 s* | Same |
| Scrubbing | Forward in the first 30 s (skipping the intro) / back (hearing a part again) | Intro patience; a part worth hearing twice |
| Pauses | Count and length; a natural end is not a pause | Interruptions vs dislike |
| Volume | Start, min, max, end | Turning it up = into it; near-mute = soft skip |
| Like / playlist add *during* the song | Library changes while it plays | Explicit love, tied to the moment |
| Background seconds | Heard while the app was hidden | Passive vs active listening |
| Context | Local hour, weekday, five time blocks, phone or desktop | "Sad music at 3 AM" |
| Session | New after 30 min of silence; survives reloads | Mood and energy flow within a session |

If the phone kills the app, the open play is saved on `pagehide` and finished as "close" on the next visit.

### Everything Encore records, in numbers

| What | How many | Where |
|---|---|---|
| Measurements per play | **40**: the song (10: id, title, artist, artists, artist ids, language, album, year, length, play count), when (7: time, hour, weekday, weekend, time block, phone or desktop, app hidden at the start), why it started (2: how, from where), how you listened (10: seconds heard, furthest point, how it ended, pauses, pause time, seeks forward, intro skips, seeks back, restarts, background seconds), volume (4), like and playlist add (2), session (5: session, position, after a skip, replay, demo) | `signals.js` |
| Added to each play | the reward it earned (1); the **45** numbers the model learned from (*x*); for Encore's own picks, **7** details of the decision (propensity, rank, candidates, source, expected reward, exploring, artist-pacing λ) | `encore.js` |
| Sound of each song | **26** raw measurements (**72** numbers: length, tempo, pulse, onset and kick rates, loudness, dynamics, brightness, 5 bands, 12-note chroma, key, mode, intro, outro, hook, a 32-point loudness curve, …), described as **12** (energy, intensity, mood, groove, acoustic, BPM, tempo confidence, key, Camelot, 9 timbre numbers, intro, hook) | `dsp.js` |
| Model | **45** inputs per song; it learns **2,070** numbers (45 weights and a 45 × 45 table of how sure it is) plus artist pacing (5) | `model.js` |
| Profile | **110** fixed statistics (24 listening hours, 7 weekdays, 5 time blocks × 8, a 7-bin skip-time histogram, 8 listening rates, sessions, transitions, mood regulation, novelty, repeats, year, length, popularity), plus one for each artist (up to 600), album (600), song (1,500), language and decade | `profile.js` |

### The full history (`archive.js`, `history.js`)

The play log in `localStorage` keeps the newest 1,200 plays for the live app, and the feature vectors of the last 300. The **full history** (IndexedDB) keeps every play, with its feature vector, and every song's raw sound analysis, for good. The browser is asked to keep it even when space runs low.

- **Export data** saves the whole history: all plays, all analysed songs, the profile and the full model.
- **Import data** merges an export from another device, the other address, or a backup. Each play is stored once (start time + song), so importing twice or importing overlapping files never counts a play twice. Encore then **relearns from the whole history, oldest play first**, with the same learning step it takes live (`history.js` `learn()`). The brain you get is the one that would have grown from living through all of it.
- **Reset** forgets the history too.

Each web address (for example `lyra-tunes.vercel.app` and `lyra-sigma-pearl.vercel.app`) and each device keeps its own history, because browsers keep storage per address. Export on one and Import on the other to bring them together.

## 3. The reward

The plan's reward table, made continuous and calibrated to you:

| What happened | Reward |
|---|---|
| Heard ≥ 90% (decided by time *heard*, so scrubbing to the end doesn't count) | +1.0 |
| Skipped under 10 s | −1.0 |
| Skipped at 10–30 s | −1.0 → −0.5 |
| Left after 30 s | −0.2 → +0.7, by how much was heard |
| Each loop/replay (max 2) | +1.5 |
| Liked while playing / un-liked | +2.0 / −1.0 |
| Added to a playlist | +1.0 |
| Went back to hear a part again | +0.3 |
| Skipped the intro, then stayed | +0.2 |
| Turned it up / turned it right down | +0.2 / −0.3 |
| Stopped listening right after a skip | −1.0 (this song ended the session) |

**Calibration:** negative parts are scaled by your skip habits (×0.6 to ×1.4). A skip means less from someone who skips 80% of songs (they're browsing) than from someone who rarely skips.

## 4. What it hears in every song (`dsp.js`)

The app decodes JioSaavn's 12 kbps stream at 11025 Hz. That stream has almost nothing above about 3.8 kHz (measured), so nothing is lost. A Web Worker then computes:

- **Rhythm:** tempo (autocorrelation of a spectral-flux onset envelope at 86 frames/s, with a log-normal prior around 120 BPM, as in librosa); pulse clarity; onset rate; **kick-drum rate** (low-band flux); a second tempo candidate for octave-safe matching.
- **Drums vs harmony:** a percussive share from median-filter HPSS (Fitzgerald 2010) on three 15-s excerpts.
- **Harmony:** a 12-bin chroma, then key and mode (Krumhansl–Schmuckler with Krumhansl–Kessler profiles), key confidence, Camelot code, and harmonic-change rate.
- **Sound:** gated loudness, dynamic range, spectral centroid, roll-off, flatness, brightness, and five band shares (sub-bass, bass, low-mid, mid, high-mid).
- **Structure:** intro length, outro start, the **first strong chorus** ("hook"), silence share, and a 32-point energy curve.
- **0–1 descriptors** (`describe()`): energy, arousal, valence, danceability, acousticness. They are interpretable heuristics from the music-emotion literature (Gabrielsson & Lindström 2010; Eerola 2011), centred with reference stats measured on 48 catalogue songs. They are designed to be replaced by a trained model without touching the recommender.

**Cost:** median 1.5 s of analysis per song on one desktop core (max 5 s), off the main thread. At most 80 analyses a day (about 35 MB), and none on Save-Data or 2G connections. Results are cached in `localStorage` (least recently used dropped first; 900 songs), and every analysis is also kept in the full history.

**Checked against librosa** on the same 46 real songs (`tools/compare_librosa.py`):

| | Agreement with librosa |
|---|---|
| Tempo, within 4% | 70% |
| Tempo, allowing ×½ / ×2 / ×⅓ / ×3 | 80% |
| Key, exact | 50% |
| Key, MIREX-weighted (fifth 0.5, relative 0.3, parallel 0.2) | 0.62 |

Most tempo disagreements are 3:2 ratios (the 6/8-vs-4/4 ambiguity common in Indian grooves). Most key misses are close relatives (E minor vs C major share six of seven notes). librosa is a reference implementation here, not ground truth.

## 5. The calibrated listener profile (`profile.js`)

All statistics fade with a 45-day half-life, so the profile follows you when your taste moves on. It tracks:

- **Listening clock:** your hours, weekdays and chronotype ("a night owl").
- **Skip style:** skip rate, how early you skip, and how harsh a skip is (feeds the reward).
- **Time-of-day taste:** the energy, mood, intensity and tempo you *keep* in each of five blocks (night, morning, afternoon, evening, late evening), weighted by how much you liked them.
- **Mood regulation:** after a sad song, do you stay sad or climb out? It's estimated as a *contrast*: the mood change of songs you kept minus that of songs you skipped. A plain average of kept songs would mostly measure what was offered (selection bias), and the contrast cancels that.
- **Transition sensitivity:** how much more you skip after a big jump in sound than after a small one.
- **Affinities** (shrunk averages, so one play can't outrank months of love): artists, languages, albums, eras, plus a memory of up to 1500 songs (plays, fast skips, loops, a playable copy for "familiar" picks).
- **Other habits:** appetite for new artists, repeat tolerance, and your sweet spots for duration and release year.

`insights()` turns all of this into the sentences in the panel.

## 6. The model (`model.js`)

- **45 interpretable features** of (you, now, the previous song, the candidate). They cover familiarity, artist, language, era, popularity and novelty; audio transitions (tempo, energy, key, mood and timbre gaps, signed steps, smooth flow); fit to your time-of-day taste; a "3 AM" calm prior (Park et al. 2019); session mood; mood lift (learned, or your setting); intro cost; and skip streaks.
- **Bayesian linear regression with Thompson sampling.** Each decision makes one draw from the posterior, so uncertain features get tried and known ones exploited.
- **Research priors (λ = 8):** sensible picks on day one. The data overrules the prior wherever they disagree.
- **Forgetting** (γ = 0.997 per update, pulled back toward the prior): it follows a listener who changes, and the precision matrix stays well-conditioned forever.
- **Safe exploration** (margin 0.1): a random draw can never pick a song more than 0.1 below the best expected reward (in the spirit of conservative bandits, Wu et al. 2016).
- **Missing audio is "typical", not "perfect".** Audio features are centred on their typical value between two random catalogue songs (measured: tempo 0.49, energy 0.49, key 0.58, …). Without this, unanalysed songs beat analysed ones by default; that bug was found in the live app and fixed.
- **Propensity logging:** every Encore pick stores how likely this policy was to choose it (32 extra draws), so exported logs support off-policy evaluation (IPS, doubly robust) later.
- **Explanations:** the features that raised a pick's expected reward the most, in plain words ("Flows smoothly from this song", "Fits your night mood"). Picks made by exploring say so: "Trying something new for you".
- **Learning weights:** Encore's own picks 1.0; songs you chose yourself 0.5, with a `userChosen` feature that absorbs the selection bias; playlist order 0.7.
- **Artist pacing.** The model scores one song at a time, and the next song by the same artist is often a safe bet. Left alone, Encore stayed with the artist a third of the time in simulation. Real listeners do that 17% of the time when choosing for themselves, and Yandex Music's recommender under 1% (see [DATA.md](DATA.md)).
  - How often to stay with an artist is a budget for the long run, not part of the score. The target is how often *you* stay with an artist when you pick songs yourself: 17% to start, kept between 5% and 35%.
  - A penalty on same-artist songs rises while Encore runs above the target and relaxes below it: a Lagrange multiplier updated online, as in constrained bandits (Agrawal & Devanur 2016).
  - A clearly better song by the same artist still wins. When pacing changes the pick, the first reason says "A change of artist". The penalty counts in the logged propensities, and each record stores it (`rec.lam`).

## 7. Where the candidates come from

| Source | What it is |
|---|---|
| artist | This artist's top songs (plus similar artists' songs when the API knows any) |
| album | The rest of the album (for a film: the rest of the soundtrack) |
| taste | Songs by your top three artists |
| familiar | Liked songs, playlist songs and songs you play through (up to 20) |
| context | A playlist that fits the moment: your language + time of day + session mood ("hindi late night songs", "punjabi party songs", …) |
| explore | A popular pool from the app's configured playlists |
| mood | Claude's 10 songs for the mood of this session, found on JioSaavn ([docs/MOOD.md](MOOD.md)); any candidate matching one also gets `moodFit` |

**Filters:** nothing from the last 20 songs of the session, no other version of the same song ("Ishq (Lofi)" counts as "Ishq"), nothing fast-skipped twice in the last week unless you like it, and nothing that failed to play in the last day. At most 12 songs come from one source. API results are cached (30 min to 6 h; failures for 20 min).

## 8. How it fits into the app

- **What plays next.** Your own ordered lists (Liked songs, your playlists) play in order, and Encore takes over when they end. Everything else (Search, Home, Explore, Encore's picks) gets Encore's next song. **Previous** walks back through what you actually heard, and **Next** steps forward again.
- **Before the first pick is ready** (the first ~3 s, or a slow network), Next plays the best unplayed song from the previous decision, or the next song from your last list.
- **Explore** becomes "songs for right now" (ranked by the same model, at most two per artist) once Encore has 5 plays.
- **The panel** (tap *Up next*) shows: why this song; *Not this one* (a clear no that rests the song); *After a sad song*: Learn it / Stay in the mood / Lift me up; what Encore has learned; exactly how the last song was scored; how this song sounds; how many plays are kept; Smart next on/off; Export data; Import data; Reset.
- **Offline** (`sw.js`): the app opens without a connection, with the song lists it has already loaded. Plays are recorded, learned from and kept offline too. Songs themselves still need a connection; they stream from JioSaavn and are never stored.
- **Files:**
  - New: `js/encore/{dsp,dsp-worker,features,signals,profile,model,history,archive,encore,ui}.js`, `sw.js`
  - Changed: `js/app.js` (next/previous/ended, Explore, boot), `js/api.js` (album, playlist search, artist; more song metadata), `js/store.js`, `js/pages.js`, `js/playlists.js`, `index.html`, `css/style.css`
- **Console:** `Encore.instance` exposes `.up`, `.decision`, `.prof`, `.insights()` and `.learnedWeights()`.

## 9. Verification

`node --test tests/` runs **83 tests**. Encore's are below; the mood reader's 12 are listed in [docs/MOOD.md](MOOD.md), and the rest cover the music source (6) and the synthetic-data tools (6).

- **DSP (18):** FFT against a naive DFT; tempo on click tracks at 78–174 BPM; key on I–IV–V–I and i–iv–V–i in all 24 keys; drums vs pads; intro and hook detection; resampling; descriptor ordering.
- **Reward / profile / model (14):** song-version keys; the reward table (including replays you leave at once and scrubbing to the end); skip calibration; time-of-day taste; mood-regulation contrast; half-life fading; pruning; feature ranges; Thompson sampling exploring then settling; forgetting following a change of taste; propensities; stale-model rejection.
- **Signals (9):** against a fake player that behaves like the real one: skip timing with no fake restart on track switch; restarts, seeks and intro skips; a Previous double-tap; a natural end with auto-advance; pauses vs a natural end; likes and volume; sessions and replays; recovery after the app is killed; every logged play handed to the full history after learning.
- **Artist pacing (6):** see §6.
- **History and offline (10):** `learn()` is exactly the step Encore took inline before; relearning from a reversed, partly duplicated history rebuilds the same profile and model; error, demo and old-format plays are handled; the history keeps each play once, oldest first, as a copy; sound analyses are kept per song; the offline copy covers every file the page loads and never stores songs or the mood reader.
- **End to end (2):** the simulation below.

**Synthetic listeners** (`node tools/simulate.js`). Three personas with hidden tastes: a night owl who stays sad at night, a morning runner who lifts out of sad songs, and an evening explorer who hates jarring jumps. Encore's real code plays against them for 4 weeks. Listen-through rate, averaged over 5 seeds × 3 personas, with every policy choosing from the same candidate pools:

| Policy | Week 1 | Week 2 | Week 3 | Week 4 | Fast skips, week 4 |
|---|---|---|---|---|---|
| random | 48.2% | 49.5% | 53.3% | 50.3% | 22.4% |
| most popular | 40.2% | 39.7% | 38.9% | 38.2% | 29.3% |
| same artist | 48.6% | 48.3% | 46.0% | 46.2% | 25.2% |
| Encore, frozen weights (profile still learns) | 68.0% | 72.7% | 73.2% | 74.3% | 10.5% |
| **Encore** | **70.3%** | **77.1%** | **77.8%** | **78.9%** | **8.1%** |

(Re-run after the mood reader's two features were added. The simulator has no mood reader, so those features stay at zero; the numbers moved only because each Thompson draw now takes two more random numbers, which changes the random path. Before: Encore 70.9 / 75.7 / 76.8 / 78.7%, frozen 65.7 / 72.5 / 74.2 / 74.6%.)

The profile also names each persona's mood style correctly in all 5 seeds: the night owl "stays in the mood"; the runner reads as a lifter in at least 4 of 5 seeds.

**Honest scope:** the simulator shares the model's assumptions (time-of-day taste, mood regulation, smooth transitions, familiarity). So these numbers show the machinery *can* learn those patterns from implicit feedback, not that real people behave this way. They also show where the gain comes from: most of it is the calibrated profile plus research priors, and weight learning adds about 4–5 points by week 4.

**Live app (tested in the browser):** the pick shown is the song that plays; an 8 s skip scores −1 with the full record logged (43-d *x*, propensity, source); a Previous double-tap goes back without a fake loop and Next steps forward again; *Not this one* updates the model and re-picks; Explore switches to Encore; the layout holds at 375 × 812.

Bugs the live test found and fixed:
- Skips were read as loops when the player switched tracks before the final reading.
- At a natural song end, the app's auto-advance ran first, so the next song was logged as a 0-second skip.
- Scrubbing to the end counted as a full listen.
- A Previous double-tap counted as a loop.
- Unanalysed songs were favoured over analysed ones (now centred).
- Day-one picks were too random (λ = 8, explore 0.25, safe margin 0.1, all tuned on the simulator).
- "Song Reprise" could follow "Song" (versions now share a title key).
- A broken API endpoint was retried on every song.

## 10. Known limits

- **Audio descriptors are heuristics, not a trained model.** Valence from audio alone is the hardest part of music emotion recognition (r ≈ 0.4–0.5 with human ratings at best).
- **No instrument tags yet.** Guitar, piano and strings need a trained tagger (CNN). Drums are covered by the percussive share and the kick rate.
- **Key detection is profile-based** (0.62 MIREX-weighted agreement with librosa).
- **Learning is per device.** There's no learning across users (no shared server state, by design for now). Each device and web address keeps its own history; Export and Import bring them together by hand. The mood reader's server function keeps nothing between requests.
- **The synthetic results are not real-world results** (see above).

## 11. Next research steps (from the plan)

1. **Real logs.** Use it yourself and with friends, then *Export data*. You get every play with its propensity and feature vector, every song's audio features, the profile and the model, ready for offline evaluation.
2. **Off-policy evaluation:** IPS and doubly robust estimates of new policies on those logs, before shipping them.
3. **Emotion CNN** (DEAM / PMEmo, mel-spectrograms) to replace the heuristic valence/arousal in `describe()`. The interface stays the same.
4. **ListenSim in Python:** calibrate personas to the Spotify MSSD / Last.fm session statistics, then run the cross-simulator robustness study.
5. **Instrument tagger and a CNN key estimator**, offline, written into the same feature cache.

## 12. Run it

```bash
node --test tests/
```

```bash
node tools/simulate.js 28 1
```

```bash
node tools/calibrate-dsp.js <work-dir> 48
```

```bash
python tools/compare_librosa.py <work-dir>
```

(`compare_librosa.py` needs `pip install librosa` and ffmpeg on the PATH. The calibration tool downloads about 20 MB of 12 kbps audio into `<work-dir>`.)

## References

- Agrawal & Goyal (2013), *Thompson Sampling for Contextual Bandits with Linear Payoffs*
- Chapelle & Li (2011), *An Empirical Evaluation of Thompson Sampling*
- Wu, Shariff, Lattimore & Szepesvári (2016), *Conservative Bandits*
- Agrawal & Devanur (2016), *Linear Contextual Bandits with Knapsacks*, NeurIPS (artist pacing)
- Fitzgerald (2010), *Harmonic/Percussive Separation Using Median Filtering*
- Krumhansl (1990), *Cognitive Foundations of Musical Pitch* (key profiles)
- Gabrielsson & Lindström (2010), *The role of structure in the musical expression of emotions*
- Eerola (2011), *Are the emotions expressed in music genre-specific?*
- Park et al. (2019), *Global music streaming data reveal diurnal and seasonal patterns of affective preference*, Nature Human Behaviour
- Heggli et al. (2021), *Diurnal fluctuations in musical preference*, Royal Society Open Science
- Tomasi et al. (2023), *Automatic Music Playlist Generation via Simulation-based Reinforcement Learning*, KDD (Spotify)

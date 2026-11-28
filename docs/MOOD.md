# The mood reader — Claude inside Encore

Encore learns from how you listen and how songs sound. What it can't know on its own is what a song *means*. *Lakshya* and *Bhaag Milkha Bhaag* are fired-up Hindi film anthems, so the next song should be *Chak De India* or *Kar Har Maidaan Fateh*, not a romantic duet from the same soundtrack and not an English gym track with a similar tempo. The mood reader adds that knowledge. Claude reads the mood of your session and suggests songs for it, and Encore decides, and learns, how much to trust those suggestions for you.

## How it works

```mermaid
flowchart LR
  S[Encore's play log<br/>this session] --> B[mood.js<br/>buildPayload]
  B -->|song names + how each landed| F[/api/mood<br/>Vercel function/]
  F -->|Claude Opus 5.5, low effort,<br/>JSON schema| C[(Claude)]
  C -->|mood + 10 songs| F
  F --> R[mood.js<br/>find each song on JioSaavn]
  R -->|new source 'mood',<br/>features srcMood, moodFit| E[Encore's ranking]
  E --> U[Up next: "Fits your<br/>fired-up motivational mood"]
```

1. **When.** From the second song of a session (the one before and the one playing). It reads again after two more songs, sooner after two skips in a row (the mood may have shifted) or when 20 minutes have passed. It never reads more than once a minute, and at most 40 times a day per device.
2. **What it sends.** For up to 8 songs of this session: title, artist, album or film, year, language, and how each landed: *finished*, *looped*, *skipped early* (under 30 s), *left midway*, *stopped listening* (paused or closed the app; not a judgement) or *playing now*, with seconds heard and whether you liked it. It also sends the time of day and your top five artists and two languages. Nothing else: no account, no device data, no other history.
3. **What Claude returns** (structured output, so the shape is guaranteed): the mood (a label like "fired-up motivational", a feeling, energy, language, era, scene), its confidence, whether the mood just shifted, one sentence on why, 10 songs best first (title, artist, film, why), and up to four things to avoid now.
4. **Finding the songs.** Each suggestion is searched on JioSaavn and matched strictly: the same title (versions like "Lofi" or "Reprise" don't count as the original), and a near title only with the right artist or film. When the catalogue lacks the original (it has no *Gulaal* recording of "Aarambh Hai Prachand", only covers), a version by another artist stands in at 0.7 strength.
5. **Into Encore.** The found songs join the candidates as a seventh source, `mood`. Every candidate that is one of them gets `moodFit` = Claude's order (1.0 for the first, 0.4 for the last) × its confidence × the match strength. That includes the same song found through another source. Two model features carry it:
   - `srcMood`, prior 0.1
   - `moodFit`, prior 0.9. It is deliberately strong: after two fired-up anthems, "same soundtrack" must not beat a fired-up anthem from another film.

   Encore's Bayesian model then learns from your plays whether Claude's picks work *for you*. Skip them and the weight falls. A read that arrives after the decision joins it and re-ranks with the same random draw, so the pick only changes for a reason.

## What you see

- **Up next** explains a pick with "Fits your fired-up motivational mood" when that was the biggest reason.
- **The Encore panel → Mood right now**: the mood, energy, language, era, scene, Claude's one-line reason, how sure it is, how many suggestions were found, and a **Mood reader: On/Off** switch. Off removes every mood candidate and feature at once.
- **Home**: a "Your mood right now" card, shown only while a fresh mood is known. **Play** starts the best-matching suggestion, then Encore keeps going.

## The server function (`api/mood.mjs`)

- **Model:** `claude-opus-5-5`, `output_config.effort: "low"`. This is a judgement call, not a long derivation; thinking is on, as it always is on this model. The JSON schema goes in `output_config.format`. The system prompt is cached.
- **Refusals:** a safety classifier can decline a harmless request. With `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`), the API re-runs it on another model inside the same call instead of failing. A refusal of the whole chain returns `502 refused`, and the app simply goes without a mood read.
- **Protection, since the endpoint spends money:**
  - Only `POST`, and only from this site's own pages: the Origin must match the host, or be listed in `ALLOWED_ORIGINS`.
  - Small, validated input: at most 12 songs, strings cut to 120 characters, and no tags (so a song title can't break out of the `<session>` block Claude reads as data).
  - 20 requests per visitor per 10 minutes, and 300 per hour per server instance (best effort, in memory).
  - **The real backstop is a monthly spend limit in the Anthropic Console.**
- **Errors the app understands:**
  - `503 not_configured`: no key. The panel says the mood reader isn't set up.
  - `429`: the app waits 5 minutes.
  - `502` / `500`: the app waits 3 minutes.

## Cost

About **$0.02 per read** on Claude Opus 5.5 ($4 / $20 per million input / output tokens; a read is roughly 1,500 tokens in and 700 out, including thinking). With a read every two songs, that's around **$0.10–0.15 per listener per hour**. Claude Haiku 5.5 would be about 1/40 of that: change `MODEL` in `api/_lib/mood-core.mjs`, and remove `fallbacks` and the beta there, since Haiku has no server-side fallback.

## Set it up

1. Add your Anthropic API key to the Vercel project. You type it at the prompt; it is never in the code:
   ```bash
   vercel env add ANTHROPIC_API_KEY production
   ```
2. Set a monthly spend limit in the Anthropic Console.
3. Deploy (`vercel --prod`). Vercel installs `@anthropic-ai/sdk` from `package.json` for the function.

Locally:

```bash
npm install
```

```bash
node tools/dev-server.mjs --fake
```

`--fake` is an offline stand-in: keyword rules, not Claude, and labelled as such in the panel. Use it to test the plumbing for free. With `ANTHROPIC_API_KEY` set in your shell, `node tools/dev-server.mjs` uses Claude. The dev server never serves dot-files (`.env.local` holds a Vercel token), `node_modules` or the `api/` source.

## Verification

- `node --test tests/` runs 54 tests. Twelve of them are the mood reader's:
  - how songs landed
  - the payload
  - when to read
  - matching picks to the catalogue, and covers standing in
  - the mood score
  - the mood features and the model upgrade (a stored 43-feature model keeps its learned weights exactly)
  - input checks
  - the request to Claude (model, effort, schema, fallback)
  - reading and cleaning the reply, refusals, broken JSON
  - the HTTP handler: method, origin, validation, rate limits, missing key, refusal
- **In the browser, with the stand-in:**
  1. *Zinda* played to its end. At the next song the mood read "fired-up motivational", and all 9 suggestions were found.
  2. Encore's top 6 were all mood picks, and Up next read *Kar Har Maidaan Fateh: Fits your fired-up motivational mood · Stays in Hindi*.
  3. The Home card played it, and Encore continued with *Dangal*.
  4. Turning the reader off removed every mood candidate.
- **Before the prior was raised from 0.45 to 0.9,** the same session's Up next was *Agar Main Kahoon*, a romantic duet from the *Lakshya* soundtrack.
- **Against real Claude:** `node tools/eval-mood.mjs --yes` runs five sessions (sports anthems, romantic evening, a shift from romance to party, heartbreak at 1 AM, a Punjabi workout). It checks the feeling, energy and language, that nothing from the session is repeated, and that at least one expected song appears. It needs your key and costs about $0.10. **It hasn't been run yet:** there was no key in the build environment.

## Limits

- Claude's suggestions are only as good as its knowledge of a song. Very new releases may be unknown to it; Encore's other six sources still cover them.
- The catalogue decides what can play. Missing originals become covers at reduced strength, or are dropped.
- The per-visitor rate limit lives in one server instance's memory. Vercel can run several, so treat it as a brake, not a guarantee. The spend limit is the guarantee.
- The mood reader sends song names to Anthropic through LYRA's server. Encore's learning, profile and play log stay on the device.

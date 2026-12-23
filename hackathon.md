# Hackathon log

- **Project:** First Day
- **Event:** Build Break
- **What it does:** Visits with Dad go quiet, so a cartoon beginner gets a simple job all wrong (planting a sunflower, baking bread, painting a fence, or Dad's own old job, typed in by the family), and Dad's corrections become a film and a card in his words.
- **Live app:** https://wary-mule-300.convex.site
- **Repo:** https://github.com/StephenSook/first-day
- **Frontend:** Convex static hosting (`@convex-dev/static-hosting`), same address as the live app
- **Convex deployment:** https://wary-mule-300.convex.cloud
- **Components:** @convex-dev/static-hosting, @convex-dev/rate-limiter
- **Partner stack:** convex, photon, assemblyai, sentry, hedra, revyl, entire
- **Convex features:** schema, indexes, queries, mutations, actions, internal functions, HTTP actions, crons, scheduled functions, realtime subscriptions, optimistic updates, components
- **Auth:** none
- **AI models:** universal-3-6-pro (AssemblyAI streaming), aai-george (AssemblyAI voice), nano-banana-3 and minimax-h3-max-turbo (Hedra), claude-sonnet-4-6 and claude-haiku-4-5 (AssemblyAI LLM Gateway)
- **Started:** 2026-12-21T20:05:50Z
- **Last updated:** 2026-12-23T23:28:01Z

## Partner evidence

- **Convex:** the visit, his notebook, two screens in step, limits, nightly erase (`convex/schema.ts`, `convex/visits.ts`, `convex/speech.ts`, `convex/limits.ts`, `convex/crons.ts`)
- **Photon:** the film link texted back on Photon's shared iMessage line. The family texts a 4-digit
  code from the last screen, and the reply goes once to that conversation. The backend keeps a keyed
  hash of the number, never the number (`convex/texting/photonSeats.ts`, `convex/texting/photonWebhook.ts`,
  `src/TextFilm.tsx`)
- **AssemblyAI:** words appear while somebody talks, with a token that lasts 15 seconds and opens live transcription only, so the key stays on the server, with room noise such as a television turned down (`convex/speech.ts`, `src/ears.ts`), his recorded voice (`scripts/make-voice.mjs`), the five steps of a job a family types, written by claude-sonnet-4-6 through AssemblyAI's LLM Gateway with a strict JSON schema (`convex/work.ts`, `convex/workSpec.ts`), and claude-haiku-4-5 on it saying if a sentence his word lists miss corrects him (`convex/listen.ts`)
- **Sentry:** errors on the live page, tagged with the build (`src/main.tsx`, `src/report.ts`), and failed calls from the backend to AssemblyAI, Photon and Hedra, sent as the step and the HTTP status only (`convex/report.ts`)
- **Hedra:** all 33 pictures and 30 clips of the three jobs, made ahead of time by a script the app never calls: nano-banana-3 draws each picture, and minimax-h3-max-turbo turns a start and an end picture into a 5-second 768p clip, through `POST /v3/models/{model}/estimate`, `POST /v3/models/{model}` and `GET /v3/jobs/{id}` (`scripts/make_clips.py`, `public/clips/`). Every Hedra job, its model and the cost Hedra reported for it is in `scripts/out/ledger.json`. The `/made` page shows each picture and clip the app uses with its cost, and totals that count the 2 retries too: 65 jobs, $8.18 (`src/ledger.ts`, `src/Made.tsx`). A job a family types is drawn while they wait: the backend sends its 11 pictures and 10 clips to Hedra in turn, each once the pictures it starts from are back, under a dollar cap and a daily limit, and copies each file into Convex storage (`convex/hedra.ts`, `convex/work.ts`)
- **Revyl:** a whole visit on the live site, walked on Revyl's cloud Chrome, iPhone and Android phone (`.revyl/tests/first-day-garden-visit.yaml`, `docs/revyl-runs.md`)
- **Entire:** this repo's Codex review sessions, imported as checkpoints to a private repo (`docs/entire-checkpoints.md`)

## Log

### 2026-12-21 - 5b52161

Built the whole visit: five gardening mistakes, typing, tapping and talking, a notebook that keeps
the person's own words, a film and a card at the end, a second screen that shows the same moment,
and erasing. Convex features: schema, indexes, queries, mutations, an action, a cron and two
components (`convex/schema.ts`, `convex/visits.ts`, `convex/speech.ts`).

### 2026-12-21 - 438cdec

Fixed what an outside review found: the microphone lets go when somebody stops it early, a clip
that won't load becomes a picture, an answer can't land on the next step when two screens are open,
and each tab keeps its own visit. Each fix has a test (`src/ears.test.ts`,
`e2e/trouble.spec.ts`, `tests/convex/visits.test.ts`).

### 2026-12-21 - 9bde713

Put it online: public repo, Convex production deployment `wary-mule-300` with the site on Convex
static hosting, and the AssemblyAI key stored only in Convex. The secret scan now covers every
commit, merges included (`scripts/scan-secrets.sh`). On the live site a whole visit and erase pass
(`e2e-live/smoke.spec.ts`), and in the talking test the first words showed after about 3 seconds
(`e2e-live/talk.spec.ts`).

### 2026-12-21 - 7e1ca57

Three jobs instead of one: planting a sunflower, baking a loaf of bread and painting a fence. The
server keeps each visit on the job it started with and refuses a job it does not know
(`jobs/index.ts`, `convex/visits.ts`, `src/Choose.tsx`). The AssemblyAI token now lasts 15 seconds
and opens live transcription only (`convex/speech.ts`).

### 2026-12-21 - eddc863

The bread and fence word lists were tuned on 180 sentences per job written by Codex, and a tea towel
no longer counts as a cup of tea (`jobs/bread.ts`, `jobs/fence.ts`, `convex/listen.ts`). Gemini
wrote 180 more per job that nothing was tuned on, but for three short sentences. Scored once, he acted on 79 to 88 percent of the
corrections and left 85 to 90 percent of the chat alone. The sets are pinned by hash and the scores
are floors in `tests/convex/listen.test.ts`. All sentences are model-written, not real families.

### 2026-12-21 - a2497b5

A How he was made page at `/made` shows what Hedra charged for each picture and clip, from `scripts/out/ledger.json`. The
totals are 65 jobs and $8.18, pinned in `src/ledger.test.ts`.

### 2026-12-21 - b54c120 to a187f7c

The visit now plays like a game, and each effect has a browser test in
`e2e/`. Buttons are keys that lift and press, each clip fades into the next, and a correction flies
from where it was said into his notebook. The picked job card grows into the scene, and the film
opens on the job's name (`src/entrance.ts`, `src/Film.tsx`). People who ask for less motion get the
same visit without the moving effects.

### 2026-12-21 - 17ee665 to 0cb89cb

On a phone, now the page comes back up to him after an answer, and the notebook opens only into the
room under him and shows the newest note. Browser tests that fail without their fix cover each one.

### 2026-12-21 - 95854d7

For about 400 days after it is erased, a visit can't come back under its old keys. Erasing now keeps a one-way hash
of each key and when, for about 400 days and nothing else (`convex/visits.ts`). Tests: `tests/convex/visits.test.ts` and
`e2e/erased.spec.ts`, which fail without the fix.

### 2026-12-22 - 0ab309b to 75ba350

Sentences about the code in this file, the README and the app's own pages are listed with the code
that backs them (`scripts/claims.json`), and a check fails when a listed sentence or its code changes
(`src/claims.test.ts`). A browser holding the keys of an erased visit now starts a new one before he
says anything (`src/keys.ts`, `src/App.tsx`, `convex/visits.ts`).

### 2026-12-22 - bb4e8e6 to fe6007e

Nine screens, from the job chooser to the film page, are checked against WCAG 2.2 A and AA with axe,
on the laptop and the phone, after their animations settle; the typed-job screens and the texting
form are not (`e2e/a11y.spec.ts`). Added a spending check before the backend
sends a new job to Hedra (`convex/hedra.ts`). Added Sentry reports for errors React catches and those it
doesn't (`src/main.tsx`, `src/report.ts`).

### 2026-12-22 - ee93175 to b7f5c23

A family can have the film link texted to them. Up to three films can wait on one
number, each picked by its own code, so typing someone else's number can't send them a film. A
release that fails is retried by the cron until Photon confirms it (`convex/texting/photonSeats.ts`,
`convex/crons.ts`). When a call to AssemblyAI or Photon fails, the backend tells Sentry the step and
the HTTP status, at most ten at once and then about one every three minutes. Without `SENTRY_DSN` it
sends nothing (`convex/report.ts`).

### 2026-12-22 - 0ed2856 to 1c36f5b

On a real iPhone in Safari on the live site: a whole visit, talking, and a VoiceOver pass, which read the notebook button as one run-together word, now fixed with a
test (`src/Notebook.tsx`, `src/App.test.tsx`). Texting the code brought the film link back in about 5.3 seconds. Codex and Gemini then
reviewed the whole repo: 16 fixes, each with a test.

### 2026-12-22 - 6795349 to 6a15eb9

A Claude agent new to the app walked a whole visit at phone size. Fixed from it, each with a test:
a long typed line no longer runs onto his head in the film (`src/Film.tsx`), and Erase all of it
asks once (`src/EraseAll.tsx`).

### 2026-12-22 - 560a2b2 to 69dc5f8

A family can type their parent's own job, and Hedra draws it while they wait (`src/Teach.tsx`). Only the visit that
typed it can teach it to him (`convex/workStore.ts`). The first live one, fixing a bike chain: all 21
were drawn 4.1 minutes after the first was sent, and Hedra charged $2.77 (`docs/first-typed-job.json`).
Hedra pictures expire in a day, so a job starts from words.

### 2026-12-23 - a16403d to 2438588

A typed job restarts a stopped Hedra step, ends on a repeated answer, and tells Sentry when Hedra
fails (`convex/work.ts`, `convex/hedra.ts`). Revyl ran a whole live visit on three cloud devices (`docs/revyl-runs.md`).
When his word lists miss a sentence, claude-haiku-4-5 on AssemblyAI's LLM Gateway says if it corrects him. Sent: 418 of 420 held-out corrections, against 342 for the lists. Overheard:
414 of 420, and none of 330 chat tests against 24 for the lists (`tests/convex/hearing.test.ts`).

### 2026-12-23 - d68b612 to 14babde

On short phones the short answers sit above the notebook sheet (`src/Tell.tsx`). When the typed-job
box is shut for the day it says when it opens again, and the writer says how the biggest thing in a
typed job stands, so every picture keeps it that way (`convex/work.ts`, `convex/workSpec.ts`).

### 2026-12-23 - cac6eaf to 57fc75b

Fixed from a whole-repo review and three review rounds by Codex, Grok and Claude, each with a test
that fails without it: a screen still on another job changes nothing, a whole tap of the step always
puts him right, a Hedra download is kept only when it is a whole picture or clip of the kind asked
for, the film link carries one line per step, and `/made` keeps counting a made job after the
nightly erase. A typed job is one a day per caller. When the writer turns one down before anything
reaches Hedra, Try another job names a new one in its place (`convex/visits.ts`, `convex/listen.ts`,
`convex/hedra.ts`, `convex/work.ts`).

### 2026-12-23 - live check on d292b03

A second live typed job, fixing a bike chain, on a test visit erased after: all 21 were drawn 3.9
minutes after the first was sent, and Hedra charged $2.77. The bike stands upright in 10 of the 11
pictures; the other is his mistake on step one. axe found no WCAG A or AA problem on four live
screens: the typed job form, practising, the ready card and the finale (`docs/second-typed-job.json`).

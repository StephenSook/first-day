# Hackathon log

- **Project:** First Day
- **Event:** Build Break
- **What it does:** Visits with Dad go quiet, so a cartoon beginner turns up and gets a simple job all wrong: planting a sunflower, baking bread or painting a fence. Dad tells him how it's really done, and at the end the family gets a short film to send and a card to print, in Dad's words.
- **Live app:** https://wary-mule-300.convex.site
- **Repo:** https://github.com/StephenSook/first-day
- **Frontend:** Convex static hosting (`@convex-dev/static-hosting`), same address as the live app
- **Convex deployment:** wary-mule-300 (production)
- **Components:** @convex-dev/static-hosting, @convex-dev/rate-limiter
- **Partner stack:** convex, assemblyai, hedra, sentry, photon
- **Convex features:** schema, indexes, queries, mutations, actions, internal functions, HTTP actions, crons, scheduled functions, realtime subscriptions, optimistic updates, components
- **Auth:** none
- **AI models:** universal-3-6-pro (AssemblyAI streaming), aai-george (AssemblyAI voice), nano-banana-3 and minimax-h3-max-turbo (Hedra)
- **Started:** 2026-12-21T20:05:50Z
- **Last updated:** 2026-12-22T07:56:44Z

## Partner evidence

- **Convex:** the visit, his notebook, two screens in step, limits, nightly erase (`convex/schema.ts`, `convex/visits.ts`, `convex/speech.ts`, `convex/limits.ts`, `convex/crons.ts`)
- **AssemblyAI:** words appear while somebody talks, with a token that lasts 15 seconds and opens live transcription only, so the key stays on the server (`convex/speech.ts`, `src/ears.ts`), and his recorded voice (`scripts/make-voice.mjs`)
- **Hedra:** all 33 pictures and 30 clips of the three jobs, made ahead of time by a script the app never calls: nano-banana-3 draws each picture, and minimax-h3-max-turbo turns a start and an end picture into a 5-second 768p clip, through `POST /v3/models/{model}/estimate`, `POST /v3/models/{model}` and `GET /v3/jobs/{id}` (`scripts/make_clips.py`, `public/clips/`). Every Hedra job, its model and the cost Hedra reported for it is in `scripts/out/ledger.json`. The `/made` page shows each picture and clip the app uses with its cost, and totals that count the 2 retries too: 65 jobs, $8.18 (`src/ledger.ts`, `src/Made.tsx`)
- **Sentry:** errors on the live page, tagged with the build (`src/main.tsx`, `src/report.ts`), and failed calls from the backend to AssemblyAI and Photon, sent as the step and the HTTP status only (`convex/report.ts`)
- **Photon:** the film link texted back on Photon's shared iMessage line. The family texts a 4-digit
  code from the last screen, and the reply goes once to that conversation. The backend keeps a keyed
  hash of the number, never the number (`convex/texting/photonSeats.ts`, `convex/texting/photonWebhook.ts`,
  `src/TextFilm.tsx`)

## Log

Newest first.

### 2026-12-22 - backend sentry

The backend tells Sentry when a call to AssemblyAI or Photon fails: which step and the HTTP
status, nothing else, at most ten at once and then about one every three minutes. Without
`SENTRY_DSN` it sends nothing (`convex/report.ts`).

### 2026-12-22 - photon text

A family can have the film link texted to them. The last screen gives a 4-digit code and Photon's
shared line; they text the code, and the backend replies once with the film in that conversation.
Up to three films can wait on one number, each picked by its own code, so typing someone else's
number can't send them a film. A release that fails is retried by the cron until Photon confirms it
(`convex/texting/photonSeats.ts`, `convex/texting/photonWebhook.ts`, `convex/crons.ts`).

### 2026-12-22 - screen check

The screens a family meets are checked against WCAG 2.2 A and AA with axe, on the laptop and the
phone, after their animations settle (`e2e/a11y.spec.ts`). The texting form is not scanned: it is
off in the test backend.

### 2026-12-22 - hedra backend

Added a spending check before the backend sends a new job to Hedra (`convex/hedra.ts`).
The chooser waits until Convex has every picture and clip for that job (`src/Choose.tsx`).

### 2026-12-22 - sentry

Added Sentry reports for errors React catches and those it doesn't (`src/main.tsx`, `src/report.ts`).

### 2026-12-22 - 0ab309b

Every claim in this file, the README and the app's own pages is listed with the code that backs it
(`scripts/claims.json`, 155 claims), and a check fails when the words or the code change
(`scripts/check-claims.mjs`, run in CI through `src/claims.test.ts`). It found seven lines that said
more than the code does, and they were reworded: a visit also opens in the browser that started it,
a spoken sentence he can't place waits in the box, the notebook keeps the person's own words, callers
from one address can't use up the shared allowance, the media was made ahead of time with 2 retries
counted, and only the end of a visit shows the button that erases it at once.

### 2026-12-22 - a5c8dcd to 7146c3e

A browser that opens with the keys of an erased visit (erased on another screen, or after 30 days)
now asks the server first and starts a new visit before he says anything, instead of offering the
first step and refusing the first answer (`src/App.tsx`, `convex/visits.ts`). A start over after an
erase keeps its new keys in its own tab until a job is picked, so another tab's visit is kept, and
the browser stops keeping the erased keys (`src/keys.ts`). Tests that fail without each fix:
`src/App.test.tsx`, `e2e/erased.spec.ts`, `tests/convex/visits.test.ts`.

### 2026-12-22 - e655f78 to 75ba350

Leaving while the job's name is on screen now stops the film cleanly (`src/Stage.tsx`). On a small
phone, a job picked lower down opens with him in view, and the scene still grows from the card that
was tapped (`src/entrance.ts`). A second screen that joins before the first has started waits for
it, keeps its visit through reloads and refused storage, and starts a visit of its own if the visit
it was waiting for is erased (`src/keys.ts`, `src/App.tsx`, `convex/visits.ts`). Tests that fail
without each fix: `e2e/finale.spec.ts`, `e2e/opening.spec.ts`, `e2e/erased.spec.ts`,
`src/App.test.tsx`, `tests/convex/visits.test.ts`.

### 2026-12-22 - 4f94655

AssemblyAI now cuts out the room before it reads the words, because a family sits back from the
screen, often with a television on (`voice_focus: "far-field"` in `src/ears.ts`). The live talk
test reads AssemblyAI's own record of the settings it applied and fails without it
(`e2e-live/talk.spec.ts`). On the live site the first words appeared after about 3 seconds and the
sentence was written down after about 6.3 seconds.

### 2026-12-21 - 95854d7

For about 400 days after it is erased, a visit can't come back under its old keys. Before, a screen still holding them (the
second screen, or a tab reopened after the 30-day erase) started a new visit under the same keys, so a
film link already sent would show the newer visit. Erasing now keeps a one-way hash of each key and
when, for about 400 days and nothing else, the server refuses those keys, and the screen starts a new visit
(`convex/visits.ts`, `convex/schema.ts`, `src/App.tsx`). Tests: `tests/convex/visits.test.ts` and
`e2e/erased.spec.ts`, which fail without the fix.

### 2026-12-21 - 17ee665 to 0cb89cb

Fixed what two outside reviews of the redesign found. On a phone, answering from under the picture
left him doing it right out of sight; now the page comes back up to him, and the notebook opens only
into the room under him, shuts if the phone turns and leaves too little, and shows the newest note
(`src/App.tsx`, `src/Notebook.tsx`, `src/scene.ts`). While it listens, the notebook's strip has Stop
listening, error messages sit above the notebook, the answer box takes no typing while he is busy, and
nothing moves for people who ask for less motion, even when they ask part way. Browser tests that
fail without their fix cover the notebook's room and newest note, turning the phone, Escape, Stop
listening, error messages, the answer box and less motion. The scroll back is not tested on its own.

### 2026-12-21 - c714651 to c2ea1e7

The text check also fails on words that tell somebody they were not understood, such as "say that
again" or "wrong answer": he is always the clumsy one (`scripts/check-text.mjs`). Four claims were
reworded to match the code: there are three set jobs, the film link lasts as long as the visit, the
button that erases a visit at once is shown only at the end, and the talk timing includes the
sentence itself.

### 2026-12-21 - 30b569c to a187f7c

The job cards land one after another, and the picked card grows into the scene (`src/entrance.ts`).
At the end the film opens on the job's name, the card's lines are stamped on in turn, and the page
comes back up to show the film (`src/Film.tsx`, `e2e/opening.spec.ts`, `e2e/finale.spec.ts`).

### 2026-12-21 - b54c120 to 800ad14

The visit now plays like a game you work with your hands, and each effect has a browser test
(`e2e/keys.spec.ts`, `e2e/seams.spec.ts`, `e2e/idle.spec.ts`, `e2e/answer.spec.ts`,
`e2e/sheet.spec.ts`). Buttons are keys that lift and press. Each clip fades into the next, so he never
blinks out. While he waits to be told, the scene breathes. A correction flies from where it was said
into his notebook, the step gets a stamp and his learned line lands. On a phone the picture is bigger,
the header buttons show their names, and his notebook is a sheet with five stamps that opens while he
writes. People who ask for less motion get the same visit without the moving effects.

### 2026-12-21 - a2497b5

A How he was made page at `/made` shows each picture and clip the app uses: its model, what
Hedra charged and how long it took, from `scripts/out/ledger.json`, which is now in the repo. The
totals are 65 jobs and $8.18, pinned in `src/ledger.test.ts`, which also matches every file in
`public/clips` to its job and checks that each clip starts on the picture before it. The front page
links to it, and the ledger loads only on that page.

### 2026-12-21 - eddc863

The bread and fence word lists were tuned on 180 sentences per job written by Codex, and a tea towel
no longer counts as a cup of tea (`jobs/bread.ts`, `jobs/fence.ts`, `convex/listen.ts`). Gemini
wrote 180 more per job that nothing was tuned on, but for two short fence sentences. Scored once, he acted on 79 to 88 percent of the
corrections and left 85 to 90 percent of the chat alone. The sets are pinned by hash and the scores
are floors in `tests/convex/listen.test.ts`. All sentences are model-written, not real families.

### 2026-12-21 - 7e1ca57

Three jobs instead of one: planting a sunflower, baking a loaf of bread and painting a fence. The
first screen offers all three, garden first, and `?job=bread` skips it. The server keeps each visit
on the job it started with and refuses a job it does not know (`jobs/index.ts`, `convex/visits.ts`,
`src/Choose.tsx`). Each job has its own pictures, clips, voice lines and listening words. In the
kitchen and the field his line sits where he never stands, on a paper card (`src/index.css`). The
AssemblyAI token now lasts 15 seconds and opens live transcription only (`convex/speech.ts`). 111
unit tests and 18 browser tests each on laptop and phone pass.

### 2026-12-21 - 97f9d7b

Words that fail to send now have a test: the browser test refuses one send the way the server would,
then checks the words are back in the box and the next try lands in his notebook
(`e2e/trouble.spec.ts`). The page has a main region, so screen reader users can jump straight to it
(`src/App.tsx`); Lighthouse accessibility was 98 before this, on phone and laptop. Backend tests moved
to `tests/convex`, so `convex/` holds only the app's own functions.

### 2026-12-21 - 9bde713

Put it online: public repo, Convex production deployment `wary-mule-300` with the site on Convex
static hosting, and the AssemblyAI key stored only in Convex. The secret scan now covers every
commit, merges included, and fails if it covers too few (`scripts/scan-secrets.sh`). Checked on the
live site: a whole visit and erase (`e2e-live/smoke.spec.ts`), and talking on laptop and phone sizes
(`e2e-live/talk.spec.ts`): measured from pressing "Yes, start listening", the first words showed
after about 3 seconds and the note was written down after about 6.4 seconds, a time that includes
the recorded sentence itself.

### 2026-12-21 - 438cdec

Fixed what an outside review of the first commit found: the microphone lets go when somebody stops
it early, a clip that won't load becomes a picture so the visit goes on, an answer can't land on the
next step when two screens are open, and each tab keeps its own visit (`src/ears.ts`,
`src/Stage.tsx`, `src/App.tsx`, `convex/visits.ts`). Each fix has a test (`src/ears.test.ts`,
`e2e/trouble.spec.ts`, `tests/convex/visits.test.ts`).

### 2026-12-21 - 2e951df

Tied the microphone to a real, unfinished visit and gave every group of callers its own limits, so
callers from one address can't use up what everybody shares (`convex/speech.ts`, `convex/caller.ts`,
`convex/limits.ts`).
Added automatic checks, a deploy script and a check of the live site (`.github/workflows/ci.yml`,
`scripts/deploy.sh`, `e2e-live/smoke.spec.ts`).

### 2026-12-21 - 5b52161

Built the whole visit: five gardening mistakes, typing, tapping and talking, a notebook that keeps
the person's own words, a film and a card at the end, a second screen that shows the same moment,
and erasing. Convex features: schema, indexes, queries, mutations, an action, a cron and two
components (`convex/schema.ts`, `convex/visits.ts`, `convex/speech.ts`).

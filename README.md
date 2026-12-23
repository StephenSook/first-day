# First Day

[![CI](https://github.com/StephenSook/first-day/actions/workflows/ci.yml/badge.svg)](https://github.com/StephenSook/first-day/actions/workflows/ci.yml)

Visits with Dad go quiet, so a cartoon beginner turns up and gets a simple job all wrong: planting a
sunflower, baking bread or painting a fence. Dad tells him how it's really done. The beginner writes
it down in Dad's words, then does it right. At the end the family gets a short film to send and a
card to print.

Try it: https://wary-mule-300.convex.site

Watch the demo film (1:50):

[![First Day demo film: he gets it wrong, Dad puts him right.](docs/film-thumb.jpg)](https://youtu.be/Z7IODWYkHhM)

![He digs with the handle. Somebody types what is wrong, the words land in his notebook, and he turns the shovel over.](docs/first-visit.gif)

One step of the garden job, recorded from this repo running on a laptop. The answer here was typed;
talking and tapping land the same way.

Pick a job: planting a sunflower, baking a loaf of bread or painting a fence. Each has five steps.
You can talk, type or tap.
There is no login, score or timer.

A first visit, step by step:

1. Open the link and pick a job.
2. He gets the first step wrong. Tell him how it's really done: press Talk and say it, type it and
   press Tell him, or tap one of the short answers.
3. He writes your words in his notebook, then does the step right.
4. To see two screens at once, press Two screens and scan the code with a phone. Both screens show
   the same moment, and either one can answer.
5. After the fifth step his short film plays, and the card lists every fix you gave him.

## Run it

You need Node 22.18 or later on Node 22, or Node 24 or 26. No accounts are needed for typing and
tapping.

```sh
npm ci
npm run dev:backend   # a local Convex backend, first terminal; it writes .env.local
npm run dev           # http://127.0.0.1:5173, second terminal
```

Talking needs an AssemblyAI key: `npx convex env set ASSEMBLYAI_API_KEY`.

### Settings

The backend reads these from its Convex deployment (`npx convex env set NAME`). Every one is
optional: with none set, a visit works by typing and tapping, and the typed-job box stays shut.

| Name                                                                                               | What it turns on                                                                                                   |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `ASSEMBLYAI_API_KEY`                                                                               | Talking to him, and the LLM Gateway for sentences his word lists miss                                              |
| `HEDRA_API_KEY`, `HEDRA_CAP_USD`                                                                   | Hedra drawing a typed job, never past the dollar cap                                                               |
| `HEDRA_MADE_PER_DAY`                                                                               | How many typed jobs Hedra draws a day. Unset or 0 keeps the box shut                                               |
| `HEDRA_MADE_PER_DAY_MORE`                                                                          | A higher number for set days, such as `4 2026-12-28T05:00:00Z 2026-12-30T05:00:00Z`                                |
| `FD_TEXTING`, `PHOTON_API_KEY`, `PHOTON_PROJECT_ID`, `PHOTON_WEBHOOK_SECRET`, `FD_PHOTON_HMAC_KEY` | Texting the film link to a phone on Photon's shared iMessage line. `FD_TEXTING` must be `1` and the other four set |
| `SENTRY_DSN`                                                                                       | Reports of backend steps that fail, with the step and its status only                                              |

The browser reads only `VITE_CONVEX_URL`, which `npm run dev:backend` writes to `.env.local`.
`.env.example` lists the same names with no values.

## Check it

```sh
npm run check                 # format, lint, types, unit tests, build, wording, claims against the code
npx playwright install chromium
npm run e2e                   # a whole visit in a real browser, on a laptop and then a phone
```

Revyl walks a whole visit on the live site on its cloud Chrome, iPhone and Android phone. The test
is `.revyl/tests/first-day-garden-visit.yaml`, and the runs are listed in `docs/revyl-runs.md`.

- `.revyl/` holds that test and the app it runs on.
- `.entire/` and `.codex/hooks.json` let Entire record Codex review sessions as checkpoints in a
  private repo (`docs/entire-checkpoints.md`).

## How it works

| What you see                                             | Where it is                                                                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| The visit, live on every screen that joins it            | `convex/visits.ts`, a Convex query and mutations                                                                                                  |
| Deciding if a sentence is about his mistake              | `convex/listen.ts`, plain rules that run in the browser too, and claude-haiku-4-5 on AssemblyAI's LLM Gateway when they miss (`convex/visits.ts`) |
| Words appearing while somebody talks                     | `src/ears.ts`, AssemblyAI streaming with a 15-second token                                                                                        |
| His voice                                                | `public/voice`, made ahead of time with AssemblyAI text to speech                                                                                 |
| Each job's ten clips of him getting it wrong, then right | `public/clips`, made ahead of time with Hedra. `/made` shows each one and what Hedra charged                                                      |
| A job the family types, like Dad's own                   | `convex/work.ts` asks AssemblyAI's LLM Gateway for five steps; `convex/hedra.ts` has Hedra draw them while they wait                              |
| The film link texted to a phone                          | `convex/texting/photonWebhook.ts`, Photon's shared iMessage line: you text a code, it replies once to each code                                   |

For a job a family types, the backend makes its pictures and clips with Hedra under a spending cap
(`convex/hedra.ts`). The cap counts what each job may cost until Hedra reports the charge, so it
limits what the backend holds back, not Hedra's bill.

## What it keeps

- What he writes in the notebook, for about 30 days after the last change. "Erase all of it", at
  the end of a visit, removes it at once. "Start again" begins a new visit and leaves the old one to
  that 30-day erase, so a second screen on the old visit keeps working.
- The film link works for as long as the visit is kept. The printed card is the copy that lasts.
- Of an erased visit it keeps only a one-way hash of each of its two keys and when it was erased,
  for about 400 days. For that time an old link or an open screen can't start a visit under those
  keys, so a film link sent earlier can't show a newer visit.
- A job you type, with its steps, pictures, clips and the prompts sent to Hedra, goes with the
  visit that used it, or after about 30 days if no visit did. Each Hedra job it sent keeps a row
  with its name (which holds a one-word step name such as `2-chain`), its model, its cost and
  Hedra's ids, so the spending cap still counts it. Hedra keeps its own record of what it drew.
- It never stores sound. The browser sends sound straight to AssemblyAI.
- Sentences said or typed to him can go to AssemblyAI's LLM Gateway, which answers yes or no. The
  backend keeps none of them, except what goes in his notebook.
- To text you the film, it keeps a keyed hash of your phone number, never the number, until Photon
  frees the line. It never keeps what a text says. Photon keeps its own record of the number.
- A visit can be opened only in the browser that started it or with its link. The film link can't
  talk to him or change anything.
- The live page reports errors to Sentry with the address cut at `?` or `#`, never the visit's keys
  or the words anyone types or says. A local copy sends nothing to Sentry.
- When a call to AssemblyAI, Photon or Hedra fails, the backend tells Sentry which step failed and
  the HTTP status, nothing else. A Hedra job it is still waiting on is reported only once it stops
  waiting.

## What it doesn't claim

It is not a treatment, and it has not been tested with people who have dementia. The 540 test
sentences in `tests/convex/sentences.fixture.tsv` were written by two AI models, not by families,
and the garden's words were tuned on them.

Gemini then wrote 180 sentences for each job that no word list was tuned on, apart from three short
ones a tuning set also has ("Wrong way up!", "Not down there!" and "Wrong one!"). Scored once, his word lists acted
on 79 to 88 percent of the corrections and left 85 to 90 percent of the chat alone
(`tests/convex/heldout-*.fixture.tsv`). Without those three, the garden acts on 103 of its 119 corrections and fence on 93 of its 118.
When his word lists miss a sentence, he asks claude-haiku-4-5 on AssemblyAI's LLM Gateway if it
corrects him. It was asked once about each held-out sentence on its step: 750 tests, the faucet job
a family might type included. For a sentence somebody sends, the lists and the gateway together act
on 418 of 420 corrections, against 342 with the lists alone. A sentence the microphone overhears
goes by the gateway alone: it writes down 414 of 420 corrections, and in 330 tests of chat the
gateway took none for a correction, against 24 for the lists (`tests/convex/hearing.test.ts`,
`tests/convex/hearing.fixture.json`). When it doesn't answer within 2.5 seconds, or a limit is
reached, the lists decide, so chat they mistake for a correction can then go in his notebook.
When a sentence sent to him still doesn't seem to correct him, he asks which bit to change, once. A
spoken sentence that isn't taken for a correction waits in the box until somebody sends it.

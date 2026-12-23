# Contributing

First Day is a Build Break Week 2 entry. While it is judged, pull requests from others wait. Open an
issue for a bug or an idea.

## Before you open a pull request

Run what CI runs. Each command must pass on its own.

```sh
npm ci
npm run check                     # format, lint, types, unit tests, build, wording, claims
npx playwright install chromium
npm run e2e                       # a whole visit on a laptop and then a phone
```

## The rules the checks enforce

- No em dashes or en dashes anywhere (`npm run check:text`).
- Words on screen never tell people they were not understood. He is the clumsy one, never them.
- `scripts/claims.json` ties sentences in the README, the write-up and the app to the code that
  makes each one true, and `npm run check:claims` fails when they part. Change a listed sentence
  and its evidence together.
- One logical change per pull request, with a test that fails without it.

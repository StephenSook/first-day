# Revyl runs of the live site

Revyl walks a whole garden visit on the live site, https://wary-mule-300.convex.site, on its cloud
devices: pick the sunflower job, correct all five mistakes with one tap each, see the film and the
card, then start again. Nothing is typed or spoken. Each run leaves the visit it walked, with the
five tapped answers in its notebook, until the nightly erase about 30 days later.

The test is `.revyl/tests/first-day-garden-visit.yaml` (11 steps). It is saved in Revyl as
"First Day garden visit", on the Web app that `.revyl/config.yaml` names.

| Date (UTC) | Live build | Device                                          | How                        | Result                 |
| ---------- | ---------- | ----------------------------------------------- | -------------------------- | ---------------------- |
| 2026-12-23 | 37bc09f    | Revyl cloud Chrome                              | saved test run             | passed, 11 of 11 steps |
| 2026-12-23 | 37bc09f    | Revyl cloud iPhone 18 Pro Max, iOS 27.0, Safari | the same steps, one by one | passed                 |
| 2026-12-23 | 37bc09f    | Revyl cloud Pixel 7, Android 14, Chrome         | the same steps, one by one | passed                 |

The reports are in Revyl's dashboard, which only the team can open: test run
`dd12e651-19f8-5d00-af29-420b76d6783e`, iPhone session `d98c9c13-3a2e-44f7-b9ef-b49b3c23e6ae` and
Android session `a4255c00-d9b8-4a86-955b-96793b70feb0`. The runs use Revyl's free minutes.

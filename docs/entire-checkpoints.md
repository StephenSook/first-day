# Entire checkpoints

Entire keeps the Codex sessions that reviewed this repo as checkpoints. They were imported with
`entire import codex` and sit in a private checkpoint repo (`.entire/settings.json`), because each
transcript also holds the builder's own instructions to Codex. Each session is two checkpoints:
Codex's start-up instructions, then the review. The table lists the review checkpoint of each.

| Session start (UTC) | Checkpoint                 | What Codex reviewed                                  |
| ------------------- | -------------------------- | ---------------------------------------------------- |
| 2026-12-21 20:06    | 01MAD3CYBH3ST33THM48JFZ7YG | The whole repo at 5b52161, before it went public     |
| 2026-12-21 21:06    | 01MAD6TVGGQD5RN52Q24D7N8A3 | 438cdec..fe81e48: the secret scan and the CI checks  |
| 2026-12-21 22:29    | 01MADBJ8N3CNF8T3T1GAAG8XQS | d119d37..multi-job: the bread and fence jobs         |
| 2026-12-22 00:21    | 01MADJ0M4TQ8JV00E4HCTMW5FC | 21bde57..kind: the new look of the screens           |
| 2026-12-22 00:47    | 01MADKFT4RPZAX0YW1A5Q4D34J | 83d1917..17ee665: fixes to the phone screens         |
| 2026-12-22 01:10    | 01MADMSPAF0BCPYHZXV4DAAD4E | 65a69eb..95854d7: refusing the keys of erased visits |
| 2026-12-22 01:20    | 01MADNBZ8W8Y99KGVWPMK4EBGJ | 8a9b56e..aa791f4: the screen after a visit is erased |
| 2026-12-22 05:10    | 01MAE2H9211NF1W11HJVYV99RG | cbc72fb..75ba350: a second screen on erased visits   |
| 2026-12-22 19:25    | 01MAFKEV333M24BZKNV3KMN48R | The whole repo at 0ed2856, before a code freeze      |
| 2026-12-22 19:47    | 01MAFMQM91KQSDTWRFXE5Q5Z0N | 0ed2856..0fcbf31: the fixes from that review         |
| 2026-12-23 00:11    | 01MAG3T14X6E72T10NR63N5KBA | 635e1c9..4da9a03: jobs a family types                |
| 2026-12-23 00:25    | 01MAG4KGKG50AYEW2YE4NFZEQP | 9c23aa3..589f6e5: fixes to typed jobs                |
| 2026-12-23 02:01    | 01MAGA3Y8CS1MKHKV6AAB07ZH5 | made-from-words: a typed job's first picture         |
| 2026-12-23 03:04    | 01MAGDP3EXHH9DGVRQPVH0MA0W | 96e1e15..9b99d97: a typed job's steps at Hedra       |
| 2026-12-23 03:36    | 01MAGFHF7PPZDWRCKFYHA220YB | 65fd17c..a3d4326: round 3 of the same review         |
| 2026-12-23 06:13    | 01MAGRH02G3G5GPXCT8WF2YMPJ | 6e02612: more typed jobs a day on set days           |

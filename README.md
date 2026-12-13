# Token Radar — pre-token protocols ranked by implied value

A radar for protocols whose token does not exist yet. Every row is scored from the protocol's own
record — TVL, seven-day growth and the time it has spent with no token — and paired with a costed
farm plan. The implied value is this board's claim, not a prediction that a token will ship.

[![reward](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)

[![reward](https://make.fun/badge/token-radar-01/u83ukksjhr/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

[![rank](https://make.fun/badge/token-radar-01/u83ukksjhr/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)

## What it does

`main.ts` reads the sealed snapshot at `/input/snapshot.json` (758 protocols, 40 on the house
watchlist), ranks every protocol that records no token, writes `board.json`, and writes the
dashboard's data beside the page. The dashboard is plain HTML, CSS and JavaScript: a sortable,
filterable board, a detail view per protocol with the model's arithmetic broken out, and the farm
plan for each one.

## The value model

    implied = TVL x logMultiple(0.22..1.60) x (1 + clamp(change7d, -50, +150)/300)
                  x ageMultiple(0.60..1.50) x categoryMultiple

- `logMultiple` falls as TVL rises: a $5M protocol carries a far higher multiple than a $10B one.
- the growth term is bounded so a single wild week cannot dominate the board.
- `ageMultiple` rewards a protocol that has survived longer without a token.
- the category term is a sector table, never a list of protocol names.

## Layout

`main.ts` (entrypoint), `lib/model.ts` (the ranking model, pure functions),
`dashboard/` (`index.html`, `app.css`, `app.js`), `vendor/makefun-board.ts` (dossier library),
`screenshots/` (board, detail, filtered).

## License

MIT — see LICENSE.

# Changelog

All notable changes to this project are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.2.0] - 2026-12-20

### Added
- An airdrop flag. If half or more of the top 100 holders got their tokens by transfer instead of buying (a token buy under $1 doesn't count), the safety flags go to BAD and say how many. GMGN's own Phishing number is shown too, and 30% or more is BAD.
- A "volume too thin vs mcap" note. Over a $1M market cap with under $500 in the last 2 minutes, the breakout, higher low and setup light callouts stay off.
- A bundlers exiting warning. The bundler rate is tracked per coin, and a fall of 4 points or more from the 30 minute high shows as "bundlers exiting: 35% → 29% in 6m". A bundler pass that came from a fall is no longer marked OK.
- A cooling-off banner at the top of the panel after you sell, with the number of minutes in Settings (default 20).
- A red row when you add to a position while the market cap is under your average entry or under your plan stop, with a callout and one alert per add.
- A daily loss limit in Settings (off by default). The today line shows realized loss against it, goes red at 75%, and a banner shows at 100%.

### Changed
- Journal trades now record dollars in and tokens bought, so the average entry can be worked out after adds.

## [1.1.0] - 2026-12-19

### Added
- A settings page (open it from the toolbar icon or the extension's details page): sound on or off, desktop notifications on or off, the whale alert threshold in dollars, and how often the panel refreshes.
- Tests for the chart structure, plan math, checklist and holder checks. Run them with `npm test`.
- CI that runs the checks and tests on every push and pull request.
- A release workflow. Pushing a tag like `v1.1.0` builds `gmgn-live-panel.zip` and publishes it as a GitHub release.
- A bug report form, `PRIVACY.md` and this changelog.

### Changed
- `content.js` is now split into a few files under `src/` (shared helpers, analysis, alerts, polling, panel). The analysis code takes data and returns results, which is what makes it testable. The panel behaves the same.

## [1.0.0] - 2026-12-19

First release.

- Floating panel on gmgn.ai Solana token pages with a buy and sell pressure gauge, chart structure, holder flow, early holder tracking, safety flags, a re-entry checklist, a plan box and a trade journal.
- Display only. It never places, fills in or automates a trade.

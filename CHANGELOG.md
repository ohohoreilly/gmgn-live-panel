# Changelog

All notable changes to this project are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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

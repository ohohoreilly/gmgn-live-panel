# GMGN Live Panel

Unofficial, display-only Chrome extension (Manifest V3) for gmgn.ai. Not affiliated with or endorsed by GMGN. Adds a floating panel on gmgn.ai Solana token pages with 1m structure, holder flow, safety flags and a re-entry checklist, early-holder tracking and a stop/target plan box with chart-level chips. It never trades, never reads cookies, tokens or keys, and sends nothing off the page. Plans and panel position are stored in chrome.storage.local.

## Install
1. Open chrome://extensions in the profile that is logged into gmgn.
2. Turn on Developer mode (top right).
3. Clone this repo, click "Load unpacked" and choose the cloned folder.
4. Open or reload a token page, e.g. https://gmgn.ai/sol/token/<mint>. The panel appears bottom right.
5. After editing any file, click the reload arrow on the extension card and reload the gmgn tab.

Desktop notifications also need Chrome allowed to notify in macOS System Settings. The beep needs one click anywhere on the page first (browser audio rule).

## Notes
- Polls every 12 s (holders every 20 s, stats every 60 s), backs off to 60 s on errors/429, pauses in hidden tabs.
- The panel needs the page itself to request its 1m/other candle chart once (it reuses that request's query params), so give a fresh page a few seconds.
- "Up Nx" on sell alerts means value / cost = 1 + profit / buy volume.
- "sold last 10m" on the first poll uses last_active_timestamp for wallets with sells; after that it counts real sell-volume increases.
- Structure is measured since the last break (a drop of 40% or more within 10 min, or a close below the last higher low). "Range held" is minutes since the range last extended (new low, or a high more than 5% above the old one).
- Early holders: wallets that bought over $50 within 10 min of the earliest holder start seen in the top 100 (or the earliest 10), plus the top 10. They are remembered per mint in chrome.storage.local, so a wallet that drops out of the top 100 shows as "left top 100". Any sale of $100 or more by one of them adds a red row.
- Median entry mcap of recent buyers = buy volume / tokens bought x supply. It is marked not reliable when it falls outside the last 30 minutes' price range.
- "last sell" is the time the position line's "Sold $" last increased; it says unknown until one change has been seen. Under 20 min is the cooling-off window.
- The chips under the plan inputs only fill an input with a level read from the chart (click needed); nothing is submitted or placed.

## Panel sections
- Top row: pressure gauge (buy vs sell USD volume over the last 3 min, or the span the page's latest 50 trades cover if that is shorter, from the page's own token_trades_v2 request, polled every 12 s; the bar and ratio animate, and pulse when one side goes from under 55% to over 70% share). When buys plus sells are under $300 or under 5% of liquidity the ratio is grey and marked thin, with no pulse or callout and the setup light (grey 0-1 of 3 re-entry conditions, amber 2, green 3 of 3 plus a best chart-level R:R of 2 or more). Conditions and the light only change after two polls in a row agree.
- Whale flash: an early or top-10 wallet sale of $100 or more flashes the border red, plays a two-tone sound, shows a banner for 10 s and sends a notification.
- Plan box shows a dimmed "No plan" strip until a stop is set and R:R is 2 or more, then a green "Plan set" line.
- Cooling-off ring: 20 min countdown after the position's Sold $ increases, saved per coin.
- Journal: opens, adds and closes are detected from the position line (Bought, Sold, Bal) and saved in chrome.storage.local under "journal". Entry/exit mcap are the mcap when the panel first saw the change. A position already partly sold when first seen is not logged. "copy CSV" copies the whole journal.
- Callouts feed at the bottom (collapsible, 50 per coin, saved per coin): factual one-liners on state changes.
- Position parsing ignores zero-width spaces and accepts "3.14SOL".

## Disclaimer
This is a personal tool that reads data the gmgn.ai page already loads. It shows numbers, not advice, and it never places or prefills a trade. GMGN can change its endpoints at any time, which may break the panel.

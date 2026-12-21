<p align="center">
  <img src="icons/icon128.png" width="88" alt="">
</p>

<h1 align="center">GMGN Live Panel</h1>

<p align="center">
  A floating panel for gmgn.ai token pages that tells you what the chart and the holders are actually doing.<br>
  It reads. It never trades.
</p>

<p align="center">
  <a href="https://github.com/ohohoreilly/gmgn-live-panel/releases/latest"><img src="https://img.shields.io/github/v/release/ohohoreilly/gmgn-live-panel?style=flat-square&color=3fb950" alt="Latest release"></a>
  <a href="https://github.com/ohohoreilly/gmgn-live-panel/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/ohohoreilly/gmgn-live-panel/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/ohohoreilly/gmgn-live-panel?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://github.com/ohohoreilly/gmgn-live-panel/releases/latest"><b>Download</b></a> ·
  <a href="#install">Install</a> ·
  <a href="#whats-in-the-panel">What's in it</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#how-the-numbers-work">How the numbers work</a>
</p>

<p align="center">
  <img src="docs/hero.gif" width="444" alt="The panel updating live on a Solana token page">
</p>

I built this because I kept asking the same questions on every coin. Is the selling slowing down? Did that range hold? Are the launch wallets dumping? Where would my stop even go? GMGN has all the data, it's just spread across five tabs. This puts it in one box next to the chart and refreshes it every 12 seconds by default.

## Install

Takes about a minute. No account, no store, nothing to configure.

1. Grab `gmgn-live-panel.zip` from the [latest release](https://github.com/ohohoreilly/gmgn-live-panel/releases/latest) and unzip it. You get a `gmgn-live-panel` folder.
2. Go to `chrome://extensions` and flip on **Developer mode** (top right).
3. Click **Load unpacked** and pick that `gmgn-live-panel` folder.
4. Open any Solana token on gmgn.ai. The panel shows up on the left.

Chrome will remind you at startup that a developer mode extension is on. That's normal for anything installed this way.

To update, download the new zip, replace the folder, and hit the reload arrow on the extension card. If you cloned the repo instead, `git pull` and reload.

Tested in Chrome. Other Chromium browsers like Brave, Arc and Edge should work too.

## What's in the panel

<table>
<tr>
<td valign="top">

**Pressure gauge.** Buy vs sell dollars over the last few minutes, straight from the trades GMGN is already loading. If there isn't enough volume to mean anything it goes grey and says so.

**Structure.** Swing highs and lows on the 1 minute chart, the last breakout, and whether the trend just broke. After a break it tracks the new range and how long it's held.

**Holder flow.** Who sold in the last 10 minutes, how many recent buyers are underwater, and the average entry of the people who just bought.

**Early holders.** The launch wallets and the top 10, with what each one put in and has taken out. If one of them sells, the border flashes red and you get a notification.

</td>
<td width="300" valign="top"><img src="docs/panel-top.png" width="300" alt="Top half of the panel: gauge, structure, holder flow and early holders"></td>
</tr>
<tr>
<td valign="top">

**Safety flags.** Wallet farms, same-size buy clusters, fresh wallets, tokens that showed up without a buy, bundler share and top 10 concentration. It also flags airdrop coins, where most of the top 100 never bought, and bundlers selling out.

**Re-entry checklist.** Three things worth waiting for after a dump: selling slowing, a range that holds, a higher low. Plus a cooling-off banner after you sell, 20 minutes by default.

**Plan box.** Type an entry, stop and target, or click the levels it pulls off the chart. It shows risk, reward and R:R after GMGN's 2.4% round trip.

**Journal and callouts.** Your opens and closes get logged locally with a CSV export, and a feed at the bottom keeps a short history of what changed and when. If you add to a position below your average entry or your stop, a red row says so. You can also set a daily loss limit and the today line tracks it.

</td>
<td width="300" valign="top"><img src="docs/panel-bottom.png" width="300" alt="Bottom half of the panel: safety flags, re-entry checklist, plan box and callouts"></td>
</tr>
</table>

### Planning a trade

Click a chart level to fill the box, type the rest, and it tells you whether the trade is worth taking before you touch the buy button.

<p align="center">
  <img src="docs/plan.gif" width="444" alt="Filling entry, stop and target from chart levels in the plan box">
</p>

## Settings

Click the toolbar icon to open the settings page. Everything saves as you change it, and open gmgn.ai tabs pick it up on their next refresh.

- **Sound** on or off. Default on.
- **Desktop notifications** on or off. Default on.
- **Whale alert threshold.** How many dollars an early or top 10 wallet has to sell to flash the panel. Default $100.
- **Refresh interval.** 8 to 60 seconds. Default 12.
- **Thin gauge threshold.** The pressure gauge goes grey under this much volume. Default $300.
- **Cooling-off banner.** Minutes the banner shows after you sell. Default 20.
- **Daily loss limit.** Dollars. The today line shows your realized loss against it, turns red at 75%, and a banner shows at 100%. Default off.

## What it doesn't do

It doesn't buy, sell, or fill in anything on GMGN's trade form. It doesn't read your cookies, wallet, or keys. It doesn't send anything anywhere. Every request goes to gmgn.ai, the same requests the page makes on its own, and your plans and journal stay in Chrome's local storage. [PRIVACY.md](PRIVACY.md) lists exactly what gets stored.

The whole thing is about 900 lines of plain JavaScript with no build step and no dependencies. Read the files in `src/` before you trust it.

## How the numbers work

<details>
<summary>The details, if you want them</summary>

<br>

- Polls every 12 s by default (see Settings). Holders every 20 s, token stats every 60 s. Backs off to 60 s on errors or rate limits, and pauses when the tab is hidden.
- The pressure gauge covers the last 3 minutes, or less if GMGN's last 50 trades span less time. Under $300 by default, or under 5% of liquidity, it's marked thin and won't pulse.
- The checklist and the setup light only change after two polls in a row agree, so they don't flicker.
- A structural break is a drop of 40% or more inside 10 minutes, or a close below the last higher low. Range held means minutes since the range last got a new low or a high more than 5% above the old one.
- Early holders are wallets that bought over $50 within 10 minutes of the first holder in the top 100, plus the top 10. They're remembered per coin, so one that drops out of the top 100 shows as "left top 100". Any sale of $100 or more by one of them (the whale threshold in Settings) adds a red row.
- "Up Nx" on a sell alert is value over cost.
- Median entry of recent buyers is buy volume over tokens bought, times supply. It's marked unreliable if it falls outside the last 30 minutes of price.
- The airdrop flag fires when 50% or more of the top 100 holders (the pool left out) have transfers in and no buys. If GMGN's token stats include a phishing or rat trader share, 30% or more is flagged too. I couldn't confirm which stats field carries it, so it only shows when one is there.
- Bundlers exiting means the bundler rate fell 4 points or more from its highest value in the last 30 minutes. The panel keeps those readings per coin.
- Volume is too thin when the market cap is over $1M and the last 2 minute bar is under $500. Breakout, higher low and setup light callouts pause until it picks up.
- The average entry is dollars in over tokens bought, using the market cap when the panel saw each buy. It only covers trades the journal logged.
- The daily loss line adds up trades the journal closed since local midnight. Nothing here blocks or changes anything on GMGN's trade form.
- The panel needs the page to load its own candle chart once, because it reuses that request. Give a fresh page a few seconds.
- The plan chips only fill an input. Nothing gets submitted.
- The journal picks up opens, adds and closes from GMGN's position line. Entry and exit are the market cap when the panel first saw the change. A position that was already partly sold when the panel first saw it isn't logged.
- Desktop notifications need Chrome allowed to notify in your OS settings. The sound needs one click on the page first, since browsers block audio until then.

</details>

## Contributing

Bug reports and pull requests are welcome. There's no build and nothing to install, so to try a change load the repo folder with **Load unpacked** and reload the extension card. The analysis code in `src/analysis.js` takes data and returns results, and the tests cover it. To run them:

```
npm test
npm run check
```

You need Node 20 or newer. `npm run check` syntax-checks every file and the manifest. Notes on what changed in each version are in [CHANGELOG.md](CHANGELOG.md).

## Heads up

This isn't affiliated with GMGN. It depends on their internal endpoints, which can change any day and break things. If the panel goes blank after a GMGN update, that's probably why. Open an issue.

It shows numbers, not calls. Memecoins go to zero all the time. Size accordingly.

## License

[MIT](LICENSE)

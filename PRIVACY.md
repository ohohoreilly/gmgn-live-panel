# Privacy

GMGN Live Panel runs only on gmgn.ai pages and keeps everything on your machine.

## What it reads

It reads the same gmgn.ai data the page already loads: candles, recent trades, the top 100 holders and token stats. The requests go to gmgn.ai, the same ones the page makes, so the browser sends your normal gmgn.ai session with them just like it does for the page. The extension never reads or stores that session. It also reads the position line GMGN shows on the page so it can log your trades in the journal. It doesn't read cookies, wallets or keys, and it never touches the trade form.

## What it stores

Everything is saved in `chrome.storage.local`, which stays in your browser profile:

- Your plan for each coin (entry, stop, target)
- The panel's position and which sections are open
- The trade journal
- The callout feed for each coin and how much of it you've seen
- The early holder list for each coin, so a wallet that leaves the top 100 still shows
- The last sell it saw for each coin, and the cooling-off timer
- Your settings

Removing the extension deletes all of it.

## What it sends

Nothing leaves your machine except the gmgn.ai requests described above. There is no analytics, no tracking, no error reporting and no server of mine involved. Desktop notifications are created locally by the browser.

# whisku.app

The website for [Whisku](https://github.com/whisku-app/whisku), a tiny desktop cat that types along with you.

- Seven languages: English at `/`, and `/zh/` (Simplified Chinese), `/zh-hant/` (Traditional Chinese), `/ja/`, `/ko/`,
  `/fr/`, `/es/`. Each has the home page, `donate/`, `privacy/` and `look/`. A first visit to an English page goes on to the browser's
  language; a choice in the language menu is remembered (localStorage `whisku-lang`).
- **The pages are generated: edit `templates/` and `l10n/`, then run `python3 build.py`** and commit the written
  pages too. `l10n/en.json` is the source text; `python3 build.py --check` reports missing texts and broken markup.
  The live cat's bubble texts (`cat.*`) come from the app: `python3 build.py --sync-app ../Whisku/l10n`.
  Run it after changing `assets/style.css` too: the pages link to `style.css?v=<fingerprint>`, so browsers fetch
  the new styles at once instead of a cached copy.
- `donate/`: the donate page (Ko-fi, WeChat Pay, Alipay). The QR images `media/donate-*.png` are cropped from the owner's own payment codes; to change one, replace the file and check that it still scans.
- `privacy/`: the privacy policy (also the Microsoft Store's privacy URL). It describes what the app reads, saves and
  sends, so when that changes, update it together with the Privacy section of the app's README, and change the date.
- Plain HTML and CSS, served by GitHub Pages: no web fonts, no cookies, no trackers. The only build step is
  `build.py` (Python standard library), run before committing; GitHub Pages serves the files as they are.
- The pictures and the video in `media/` are drawn by the app's own code. The ones with text (`catlink-`, `alerts-`,
  `break-`, `og-`) exist once per language.
- `assets/cat/` is the live cat at the top of the page: Whisku's drawing and movement ported from the app's Swift code to
  the browser's canvas (GPL-3.0, started from KuroCat by chanke17, MIT). Typing, the mouse, scrolling, petting, the
  grumpy tail, the ball of yarn, and demo buttons for the Claude Code bubbles, the break reminder and a pretend
  friend. It sends nothing anywhere. Add `?catTest` to the address to get `window.__catTest(seconds, each)`, which
  fast-forwards it for automated screenshots.
- `look/`: "Make your own cat", the look editor (`assets/look/`). People paint on the resting cat (its head turned in 3D
  with ◀ ▶ ▲ ▼, and lifted off the body unless "Head on the body" is on, so the body behind it can be painted too) and
  on its legs and tail laid out straight; the live cat wears the paint, and Download writes a `.whiskulook` file for Whisku's Settings › Cat › Import…. The paint
  is traced into outline shapes (`trace.js`) within each part's limits; `assets/cat/lookfile.js` reads and checks look
  files exactly as the app does and `assets/cat/lookpaint.js` draws them like the app. The work in progress stays in
  the browser (localStorage `whisku-look`). The format: the app repo's `docs/look-format.md`.
  `node tests/look-check.mjs --fixtures ../Whisku/tests/looks` checks the reader against the app's test files.
- Download buttons use GitHub's `releases/latest/download/…` links, so the site never needs a change when Whisku is released.

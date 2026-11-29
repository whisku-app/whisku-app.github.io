# whisku.app

The website for [Whisku](https://github.com/whisku-app/whisku), a tiny desktop cat that types along with you.

- `index.html` (English) and `zh/index.html` (Chinese), one stylesheet in `assets/`.
- `donate/` and `zh/donate/`: the donate page (Ko-fi, WeChat Pay, Alipay). The QR images `media/donate-*.png` are cropped from the owner's own payment codes; to change one, replace the file and check that it still scans.
- Plain HTML and CSS, served by GitHub Pages. No build step, no web fonts, no cookies, no trackers.
- The pictures and the video in `media/` are drawn by the app's own code.
- `assets/cat/` is the live cat at the top of the page: Whisku's drawing and movement ported from the app's Swift code to
  the browser's canvas (GPL-3.0, started from KuroCat by chanke17, MIT). Typing, the mouse, scrolling, petting, the
  grumpy tail, the ball of yarn, and demo buttons for the Claude Code bubbles, the break reminder and a pretend
  friend. It sends nothing anywhere. Add `?catTest` to the address to get `window.__catTest(seconds, each)`, which
  fast-forwards it for automated screenshots.
- Download buttons use GitHub's `releases/latest/download/…` links, so the site never needs a change when Whisku is released.

// The live cat's words in the page's language. build.py writes them into <script id="cat-text"> from
// l10n/<language>.json (the bubble texts come from the app's own translations); English is the fallback.

const ENGLISH = {
  label: "A little black cat that types along with you",
  friend: "Mia",
  online: "{who} · online",
  done: "✓ {name} done",
  needsYou: "{name} needs you",
  breakTitle: "You've worked for {duration}. Time for a break",
  oneHour: "1 hour",
  ok: "OK",
  later: "Later",
  rested: "I've rested",
  enjoy: "Enjoy your break ☕",
  left: "Left",
  right: "Right",
  wheel: "Wheel",
};

let page = {};
try { page = JSON.parse(document.getElementById("cat-text").textContent); } catch (e) {}
export const T = { ...ENGLISH, ...page };

/** "{name} done" with { name: "my-app" } → "my-app done". */
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (m, key) => (key in values ? values[key] : m));

// Canvas text gets no per-language font choice from CSS, so put the page language's own fonts first:
// Han characters look different in Japanese, Traditional Chinese and Korean.
const lang = (document.documentElement.lang || "en").toLowerCase();
const CJK = lang.startsWith("ja") ? '"Hiragino Sans", "Yu Gothic UI", Meiryo'
  : lang.startsWith("ko") ? '"Apple SD Gothic Neo", "Malgun Gothic"'
  : lang === "zh-hant" ? '"PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei"'
  : '"PingFang SC", "Microsoft YaHei"';
export const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", ${CJK}, sans-serif`;

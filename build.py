#!/usr/bin/env python3
"""Writes whisku.app's pages in every language from templates/ and l10n/ (standard library only).

    python3 build.py           write index.html, donate/, privacy/ and look/ for every language, and 404.html
    python3 build.py --check   only check the texts (missing, extra, changed markup); write nothing
    python3 build.py --sync-app ../Whisku/l10n
                               copy the live cat's bubble texts (cat.*) from the app's translations

Texts live in l10n/<language>.json. en.json is the source; a text missing from another language falls back
to English. A value may contain HTML (links, <span class="ui">, <strong>, <code>): keep those tags when
translating. In the templates, {{key}} is a text and [[name]] is filled in by this script.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SITE = "https://whisku.app"
REPO = "https://github.com/whisku-app/whisku"
README_ZH = REPO + "/blob/main/README.zh-CN.md"

# Every language of the site, in menu order. folder "" is the root (English).
LANGUAGES = [
    {"code": "en", "folder": "", "name": "English", "readme": REPO, "privacy": REPO + "#privacy"},
    {"code": "zh-Hans", "folder": "zh", "name": "简体中文", "readme": README_ZH,
     "privacy": README_ZH + "#%E9%9A%90%E7%A7%81", "china_first": True},
    {"code": "zh-Hant", "folder": "zh-hant", "name": "繁體中文"},
    {"code": "ja", "folder": "ja", "name": "日本語"},
    {"code": "ko", "folder": "ko", "name": "한국어"},
    {"code": "fr", "folder": "fr", "name": "Français"},
    {"code": "es", "folder": "es", "name": "Español"},
]
for _l in LANGUAGES:
    _l.setdefault("readme", REPO)
    _l.setdefault("privacy", REPO + "#privacy")
    _l["prefix"] = "/" + (_l["folder"] + "/" if _l["folder"] else "")
    _l["id"] = _l["folder"] or "en"                                    # saved as the visitor's choice
    _l["media"] = {"en": "en", "zh-Hans": "zh"}.get(_l["code"], _l["folder"])  # media/*-<media>.webp, og-<media>.png
ENGLISH = LANGUAGES[0]

# Pages: template, and the path under each language's folder.
PAGES = [("index.html", ""), ("donate.html", "donate/"), ("privacy.html", "privacy/"), ("look.html", "look/")]

TEXT = re.compile(r"\{\{([\w.]+)\}\}")
CONF = re.compile(r"\[\[(\w+)\]\]")

DONATE_CARDS = {
    "kofi": """        <div class="card give give-row">
          <div>
            <h2>Ko-fi</h2>
            <p>{{donate.kofi.body}}</p>
          </div>
          <a class="btn btn-primary" href="https://ko-fi.com/mmccqq">{{donate.kofi.button}}</a>
        </div>""",
    "china": """        <div class="card give">
          <h2>{{donate.china.title}}</h2>
          <p>{{donate.china.body}}</p>
          <p class="give-phone">{{donate.china.phone}}</p>
          <div class="qr-grid">
            <figure class="qr wechat"><img src="/media/donate-wechat.png" width="480" height="480" alt="{{donate.wechat.alt}}"><figcaption>{{donate.wechat.caption}}</figcaption></figure>
            <figure class="qr alipay"><img src="/media/donate-alipay.png" width="480" height="480" alt="{{donate.alipay.alt}}"><figcaption>{{donate.alipay.caption}}</figcaption></figure>
          </div>
        </div>""",
}


def fill_conf(template, conf):
    return CONF.sub(lambda m: conf[m.group(1)], template)


def asset_version(path):
    """A short fingerprint of a file, added to its link (style.css?v=...) so that browsers fetch it again
    as soon as it changes instead of using an old cached copy."""
    return hashlib.sha256((ROOT / path).read_bytes()).hexdigest()[:10]


def render(template, conf, texts):
    conf = {"css_version": asset_version("assets/style.css"), "look_css_version": asset_version("assets/look/look.css"), **conf}
    page = fill_conf(template, conf)          # first: some filled-in parts contain {{texts}}
    page = TEXT.sub(lambda m: texts[m.group(1)], page)
    return fill_conf(page, conf)              # then: texts may contain [[prefix]]


def cards(lang):
    order = ["china", "kofi"] if lang.get("china_first") else ["kofi", "china"]
    return "\n\n".join(DONATE_CARDS[c] for c in order)


def common_conf(lang, path):
    return {
        "lang": lang["code"],
        "url": SITE + lang["prefix"] + path,
        "prefix": lang["prefix"],
        "media": lang["media"],
        "readme": lang["readme"],
        "readme_privacy": lang["privacy"],
        "cards": cards(lang),
    }


# --- The pages as they were before the template (English and Simplified Chinese only) -----------------

def legacy_conf(lang, path):
    """The parts that differed between the old hand-written English and Chinese pages, exactly as they were."""
    conf = common_conf(lang, path)
    other = LANGUAGES[1] if lang is ENGLISH else ENGLISH
    other_short = "zh" if lang is ENGLISH else "en"
    label = "中文" if lang is ENGLISH else "English"
    store = f"try{{localStorage.setItem('whisku-lang','{other_short}')}}catch(e){{}}"
    href = other["prefix"] + path
    conf["hreflang"] = "\n".join([
        f'  <link rel="alternate" hreflang="en" href="{SITE}/{path}">',
        f'  <link rel="alternate" hreflang="zh-Hans" href="{SITE}/zh/{path}">',
        f'  <link rel="alternate" hreflang="x-default" href="{SITE}/{path}">'])
    conf["redirect"] = "" if lang is not ENGLISH else f"""  <script>
    // A Chinese browser goes to the Chinese page, unless English was chosen before.
    (function () {{
      try {{
        if (!localStorage.getItem("whisku-lang") && /^zh/i.test(navigator.language || "")) location.replace("/zh/{path}");
      }} catch (e) {{}}
    }})();
  </script>
"""
    conf["lang_menu"] = f'        <a class="lang" href="{href}" lang="{other["code"]}" onclick="{store}">{label}</a>'
    conf["footer_langs"] = f'        <a href="{href}" lang="{other["code"]}" onclick="{store}">{label}</a>'
    conf["cat_text"] = ""
    conf["page_script"] = ""
    return conf


# The old Chinese page had its two script comments in Chinese; the template has them in English.
LEGACY_ZH_COMMENTS = {
    "// Windows 上，下载 Windows 版是主按钮。": "// On Windows, the Windows download is the main button.",
    "// 系统设置了「减少动态效果」时，不播放视频。": "// No moving picture for people who asked for less motion.",
}


def extract(template, conf, page, where):
    """The texts in `page`, found by matching it against the template."""
    parts = TEXT.split(fill_conf(template, conf))
    if not page.startswith(parts[0]):
        raise SystemExit(f"{where}: the start doesn't match the template")
    pos, values = len(parts[0]), {}
    for i in range(1, len(parts), 2):
        key, literal = parts[i], parts[i + 1]
        end = page.find(literal, pos) if literal else len(page)
        if end < 0 or not literal:
            line = page.count("\n", 0, pos) + 1
            raise SystemExit(f"{where}: after {{{{{key}}}}} (line {line}) the page doesn't continue like the template:\n"
                             f"  template: {literal[:80]!r}\n  page:     {page[pos:pos + 120]!r}")
        value = page[pos:end]
        if key in values and values[key] != value:
            raise SystemExit(f"{where}: {{{{{key}}}}} appears twice with different text:\n  {values[key]!r}\n  {value!r}")
        values[key] = value
        pos = end + len(literal)
    if pos != len(page):
        raise SystemExit(f"{where}: the page goes on after the template ends")
    return values


def migrate():
    """One-time: read the texts out of the old English and Chinese pages into l10n/en.json and zh-Hans.json,
    and make sure the template gives back exactly the same pages."""
    for lang in LANGUAGES[:2]:
        texts = {}
        for template_name, path in PAGES:
            template = (ROOT / "templates" / template_name).read_text()
            file = ROOT / lang["folder"] / path / "index.html"
            page = file.read_text()
            if lang["code"] == "zh-Hans":
                for zh, en in LEGACY_ZH_COMMENTS.items():
                    page = page.replace(zh, en)
            conf = legacy_conf(lang, path)
            found = extract(template, conf, page, str(file.relative_to(ROOT)))
            if render(template, conf, found) != page:
                raise SystemExit(f"{file}: rebuilt page differs")
            for key, value in found.items():
                value = value.replace(f'href="{lang["prefix"]}donate/"', 'href="[[prefix]]donate/"')
                if key in texts and texts[key] != value:
                    raise SystemExit(f"{lang['code']}: {{{{{key}}}}} differs between pages")
                texts[key] = value
        out = ROOT / "l10n" / f"{lang['code']}.json"
        out.parent.mkdir(exist_ok=True)
        out.write_text(json.dumps(texts, ensure_ascii=False, indent=2) + "\n")
        print(f"{out.relative_to(ROOT)}: {len(texts)} texts; both pages rebuild exactly")


# --- The pages now ------------------------------------------------------------------------------------

# Only the English pages (the root) send a first-time visitor on to their own language; a page in another
# language was reached on purpose. A choice made in the language menu is remembered and wins.
REDIRECT = """  <script>
    // Send a visitor to the page in their language: the one they picked before, or else their browser's.
    (function () {
      var pages = { "zh": "/zh/", "zh-hant": "/zh-hant/", "ja": "/ja/", "ko": "/ko/", "fr": "/fr/", "es": "/es/" };
      try {
        var choice = localStorage.getItem("whisku-lang");
        var langs = choice ? [] : (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""]);
        for (var i = 0; i < langs.length && !choice; i++) {
          var l = String(langs[i]).toLowerCase();
          if (/^zh-(hant|tw|hk|mo)/.test(l)) choice = "zh-hant";
          else if (/^zh/.test(l)) choice = "zh";
          else if (/^(en|ja|ko|fr|es)\\b/.test(l)) choice = l.slice(0, 2);
        }
        if (pages[choice]) location.replace(pages[choice] + location.pathname.slice(1) + location.hash);
      } catch (e) {}
    })();
  </script>
"""

PAGE_SCRIPT = """  <script>
    // Remember a language picked from a menu; close the language menu on a click elsewhere or Escape.
    (function () {
      document.addEventListener("click", function (e) {
        var link = e.target.closest ? e.target.closest("[data-lang]") : null;
        if (link) { try { localStorage.setItem("whisku-lang", link.getAttribute("data-lang")); } catch (x) {} }
        var menu = document.querySelector(".lang-menu[open]");
        if (menu && !menu.contains(e.target)) menu.removeAttribute("open");
      });
      document.addEventListener("keydown", function (e) {
        var menu = document.querySelector(".lang-menu[open]");
        if (e.key === "Escape" && menu) { menu.removeAttribute("open"); menu.querySelector("summary").focus(); }
      });
    })();
  </script>
"""

GLOBE = ('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">'
         '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9M12 3c-2.4 2.6-3.6 5.6-3.6 9s1.2 6.4 3.6 9"/></svg>')


def lang_link(target, current, path, indent):
    mark = ' aria-current="true"' if target is current else ""
    return (f'{indent}<a href="{target["prefix"]}{path}" lang="{target["code"]}" hreflang="{target["code"]}" '
            f'data-lang="{target["id"]}"{mark}>{target["name"]}</a>')


def conf_for(lang, path):
    conf = common_conf(lang, path)
    conf["path"] = path
    conf["hreflang"] = "\n".join(
        [f'  <link rel="alternate" hreflang="{l["code"]}" href="{SITE}{l["prefix"]}{path}">' for l in LANGUAGES]
        + [f'  <link rel="alternate" hreflang="x-default" href="{SITE}/{path}">'])
    conf["redirect"] = REDIRECT if lang is ENGLISH else ""
    items = "\n".join(lang_link(l, lang, path, "            <li>") + "</li>" for l in LANGUAGES)
    conf["lang_menu"] = (f'        <details class="lang-menu">\n'
                         f'          <summary aria-label="{{{{nav.languageMenu}}}}">{GLOBE}<span lang="{lang["code"]}">{lang["name"]}</span></summary>\n'
                         f'          <ul>\n{items}\n          </ul>\n'
                         f'        </details>')
    links = "\n".join(lang_link(l, lang, path, "        ") for l in LANGUAGES)
    conf["footer_langs"] = f'      <nav class="footer-langs" aria-label="{{{{footer.languages}}}}">\n{links}\n      </nav>'
    conf["cat_text"] = ""
    conf["look_text"] = ""
    conf["page_script"] = PAGE_SCRIPT
    return conf


def cat_text(texts):
    """The live cat's words for this page, read by assets/cat/text.js."""
    words = {k[4:]: v for k, v in texts.items() if k.startswith("cat.")}
    data = json.dumps(words, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return f'  <script type="application/json" id="cat-text">{data}</script>'


def look_text(texts):
    """The look editor's words for this page (shown by its script), read by assets/look/editor.js."""
    words = {k[7:]: v for k, v in texts.items() if k.startswith("lookjs.")}
    data = json.dumps(words, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    return f'  <script type="application/json" id="look-text">{data}</script>'


def load(code):
    file = ROOT / "l10n" / f"{code}.json"
    return json.loads(file.read_text()) if file.exists() else {}


# Texts used outside the page templates.
OTHER_KEYS = re.compile(r"^(cat|lookjs|notFound|ogImage)\.")
TAG = re.compile(r"<[^>]+>")
PLACEHOLDER = re.compile(r"\{\w+\}|\[\[\w+\]\]")


def balanced(value):
    stack = []
    for tag in TAG.findall(value):
        name = re.match(r"</?(\w+)", tag).group(1)
        if tag.startswith("</"):
            if not stack or stack.pop() != name:
                return False
        elif not tag.endswith("/>") and name not in ("br", "img", "input"):
            stack.append(name)
    return not stack


def links(value):
    """The link targets, with any page of the Whisku repository counted as the same (the Chinese README is fine)."""
    return sorted("repo" if h.startswith(REPO) and "/issues" not in h else h for h in re.findall(r'href="([^"]*)"', value))


def attribute_keys():
    """Texts that go inside an HTML attribute (alt, title, aria-label, content, placeholder)."""
    found = set()
    for template_name, _ in PAGES + [("404.html", "")]:
        found |= set(re.findall(r'="\{\{([\w.]+)\}\}"', (ROOT / "templates" / template_name).read_text()))
    return found | set(re.findall(r'="\{\{([\w.]+)\}\}"', json.dumps(conf_for(ENGLISH, ""), ensure_ascii=False).replace('\\"', '"')))


def check(english, texts, code):
    """Problems in one language's texts: (errors, how many fall back to English)."""
    errors = [f"{code}: unknown key {k}" for k in texts if k not in english]
    missing = [k for k in english if not texts.get(k)]
    for key, value in texts.items():
        if key not in english or not value:
            continue
        if not balanced(value):
            errors.append(f"{code}: {key}: an HTML tag isn't closed (or is closed twice)")
        if links(value) != links(english[key]):
            errors.append(f"{code}: {key}: the links differ from English (keep every <a href=...>)")
        if sorted(PLACEHOLDER.findall(value)) != sorted(PLACEHOLDER.findall(english[key])):
            errors.append(f"{code}: {key}: the placeholders differ from English")
        if '"' in value and key in ATTRIBUTE_KEYS:
            errors.append(f'{code}: {key}: a " would end the HTML attribute (use “ ” or 「」)')
    return errors, missing


def build(write=True):
    global ATTRIBUTE_KEYS
    ATTRIBUTE_KEYS = attribute_keys()
    english = load("en")
    used = set()
    for template_name, _ in PAGES:
        used |= set(TEXT.findall((ROOT / "templates" / template_name).read_text()))
    used |= set(TEXT.findall(json.dumps(conf_for(ENGLISH, ""))))
    unused = [k for k in english if k not in used and not OTHER_KEYS.match(k)]
    missing_en = sorted(k for k in used if k not in english)
    problems = [f"en: {k} is in no template" for k in unused] + [f"en: no text for {k}" for k in missing_en]
    written = 0
    for lang in LANGUAGES:
        texts = load(lang["code"])
        errors, missing = check(english, texts, lang["code"])
        problems += errors
        if missing and lang is not ENGLISH:
            print(f"{lang['code']}: {len(missing)} of {len(english)} texts fall back to English")
        merged = {**english, **{k: v for k, v in texts.items() if v}}
        for template_name, path in PAGES:
            template = (ROOT / "templates" / template_name).read_text()
            conf = conf_for(lang, path)
            if template_name == "index.html":
                conf["cat_text"] = cat_text(merged)
            if template_name == "look.html":
                conf["look_text"] = look_text(merged)
            page = render(template, conf, merged)
            file = ROOT / lang["folder"] / path / "index.html"
            if write and (not file.exists() or file.read_text() != page):
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(page)
                written += 1
    if write:
        written += build_404()
        print(f"{written} file(s) written")
    for p in problems:
        print("ERROR", p)
    return not problems


def build_404():
    """One 404 page for every language: English in the HTML, the others picked by a small script."""
    texts = {}
    for lang in LANGUAGES:
        merged = {**load("en"), **{k: v for k, v in load(lang["code"]).items() if v}}
        texts[lang["id"]] = {"code": lang["code"], "prefix": lang["prefix"], "title": merged["notFound.title"],
                             "heading": merged["notFound.heading"], "body": merged["notFound.body"],
                             "home": merged["notFound.home"], "alt": merged["details.mosquito.alt"]}
    template = (ROOT / "templates" / "404.html").read_text()
    data = json.dumps(texts, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    page = render(template, {"texts": data}, {**load("en")})
    file = ROOT / "404.html"
    if file.exists() and file.read_text() == page:
        return 0
    file.write_text(page)
    return 1


# The live cat's bubbles use the app's own translations (the app repo's l10n/<language>.json).
CAT_FROM_APP = {
    "cat.online": "friendLabelOnline", "cat.done": "done2", "cat.needsYou": "needsYou",
    "cat.breakTitle": "breakTitle", "cat.oneHour": "durationHours", "cat.ok": "ok2", "cat.later": "later2",
    "cat.rested": "iVeRested", "cat.enjoy": "enjoyYourBreak", "cat.left": "left", "cat.right": "right",
    "cat.wheel": "wheel",
}


def sync_app(app_l10n):
    for lang in LANGUAGES:
        app = json.loads((Path(app_l10n) / f"{lang['code']}.json").read_text())
        file = ROOT / "l10n" / f"{lang['code']}.json"
        texts = load(lang["code"])
        for key, app_key in CAT_FROM_APP.items():
            value = app[app_key]
            if isinstance(value, dict):   # a plural: the form for 1
                value = (value.get("one") or value["other"]).replace("{count}", "1")
            texts[key] = value
        texts.setdefault("cat.friend", "Mia")
        file.write_text(json.dumps(texts, ensure_ascii=False, indent=2) + "\n")
    print(f"cat texts copied from {app_l10n} for {len(LANGUAGES)} languages")


if __name__ == "__main__":
    if "--migrate" in sys.argv:
        migrate()
    elif "--sync-app" in sys.argv:
        sync_app(sys.argv[sys.argv.index("--sync-app") + 1])
    else:
        sys.exit(0 if build(write="--check" not in sys.argv) else 1)

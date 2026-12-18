# whisku.app: guide for coding agents

This repo is the website at https://whisku.app, served by GitHub Pages. **Every file in it is public on the
site, this one included,** so plans and drafts never go here.

The rules for all Whisku agents are in the app repo's
[AGENTS.md](https://github.com/whisku-app/whisku/blob/main/AGENTS.md). They apply here too. What's
different about the website:

- **Pushing `main` publishes the site at once.** Work on your own branch. A change goes into `main` and is
  pushed only when the user says to publish it. Whoever owns the change merges and pushes it.
- **Folders and owners:**

  | Folder (side by side) | Branch | Agent | Owns |
  |---|---|---|---|
  | `whisku-app.github.io/` | `main`, plus a branch per change | Feature agent | the live cat (`assets/cat/`): a short demo, not a copy of the app. New app features go in only when the user asks; its look still matches the app. Also the look editor (`look/`, `assets/look/`) |
  | `whisku-app.github.io-marketing/` | `marketing` | Marketing and product agent | texts, pictures and pages |

  Stay in your own folder.
- **The pages are generated.** Edit `templates/` and `l10n/`, run `python3 build.py`, and commit the written
  pages too. `python3 build.py --check` finds missing texts and broken markup. See `README.md`.
  Run it after changing `assets/style.css` too, so the pages link to the new version.
- **No cookies, trackers or web fonts.** The site promises this on every page.
- **`notes/` is ignored by git.** Keep plans, drafts and helper scripts there.

---
name: whisku-look
description: Make a look for Whisku (the desktop cat that types along with you) from a photo or a description of a cat, as a .whiskulook file the user adds in Whisku › Settings › Cat › Import….
---

# Whisku look skill

Whisku is a desktop cat that types along with you. A **look** paints its coat: patches, spots, stripes, socks and
colors. Your job: make a look of the user's cat, from a photo or a description, as a `.whiskulook` file.

## What to give back

1. **One file** named after the cat, ending in `.whiskulook`, for example `Mochi.whiskulook`. It's JSON (rules below).
2. If you can make files, give it as a **file to download**. If you can't, reply with the whole file in **one code
   block** and tell the user: "Copy this text, open https://whisku.app/look/, and click **Paste it here** under
   *Make it with your own AI*."
3. Tell the user how to add it: **Whisku › Settings › Cat › Import…** (Whisku 1.6.0 or later). They can also open it
   on https://whisku.app/look/ with **Open file…** to see it on the cat in every pose and touch it up.

If the user sends back problems from Whisku or the website, fix exactly those and give the whole file again.

## How to make a look

1. **Pick the base cat** (`base`). Use `"black"` for almost every cat and set `colors.fur` to the cat's main coat
   color: the look is that fur with paint on top. For a cat of several colors, make the one that covers most of the
   body the fur, and paint the others. Other bases: `"siamese"` (cream with dark points, for pointed cats),
   `"blank"` (white with a gray outline), `"shorthair"` and `"orangeWhite"` (Whisku's own tabby coats; their pattern
   comes first, under your paint).
2. **Set the colors** (`colors`): `fur` (main color), `eyes`; if you like, `nose`, `mouth`, `whiskers`, `pads`,
   `outline` (the leg lines) and `bodyOutline` (a line round the cat, for a light cat on a light screen). On the
   black base, colors you don't set stay the black cat's: light gray leg lines and whiskers, brown pads, no nose or
   mouth. On a light fur, set `outline` and `whiskers` a little darker than the fur. Whiskers are drawn over the face:
   on a white muzzle with dark fur, pick a mid gray so they show on both.
3. **Paint the other colors, part by part** (`parts`): a face mask or blaze on the `head`, a white chest on the
   `belly`, socks on the arms (on the Front and the Back of each), a tail tip, ear colors, tabby stripes.
4. **Keep it simple and bold.** The cat is small on screen: a few clear patches per part look best. Use the cat's real
   colors (the fur in shade, not the highlights).

## The file

```json
{
  "whiskuLook": 1,
  "name": "Tuxedo",
  "base": "black",
  "colors": { "eyes": "#D9C24A", "nose": "#E8A0A8" },
  "parts": {
    "head": [ { "fill": "#F4F1EA", "points": [[50,57],[58,61],[61,71],[54,84],[50,89],[46,84],[39,71],[42,61]] } ],
    "belly": [ { "fill": "#F4F1EA", "points": [[40,-20],[60,-20],[68,30],[64,70],[50,88],[36,70],[32,30]] } ],
    "leftArmFront": [ { "fill": "#F4F1EA", "smooth": false, "points": [[74,-15],[115,-15],[115,115],[74,115]] } ],
    "leftArmBack": [ { "fill": "#F4F1EA", "smooth": false, "points": [[74,-15],[115,-15],[115,115],[74,115]] } ],
    "rightArmFront": [ { "fill": "#F4F1EA", "smooth": false, "points": [[74,-15],[115,-15],[115,115],[74,115]] } ],
    "rightArmBack": [ { "fill": "#F4F1EA", "smooth": false, "points": [[74,-15],[115,-15],[115,115],[74,115]] } ],
    "tail": [ { "fill": "#F4F1EA", "smooth": false, "points": [[86,-10],[115,-10],[115,110],[86,110]] } ]
  }
}
```

That's a black cat with a white muzzle, chest, front socks (both sides of each paw) and tail tip.

- `whiskuLook`: always `1`. `name`: 1–40 characters. `base`: `black`, `siamese`, `shorthair`, `orangeWhite` or `blank`.
- Colors are `"#RRGGBB"`. Paint is solid: a fill or line in `"#RRGGBBAA"` is drawn without its see-through part
  (only the cat's own colors in `colors` may be see-through).
- Strict JSON: no comments, no trailing commas. Keys starting with `_` are ignored anywhere (use them for notes).
- Numbers may have decimals (they're counted to 2 places).
- The file may be at most 512 KB; Whisku refuses a bigger one.

## Parts and where things are

`head`, `leftEar`, `rightEar`, `belly`, `back`, `leftArmFront`, `leftArmBack`, `rightArmFront`, `rightArmBack`,
`leftHindFront`, `leftHindBack`, `rightHindFront`, `rightHindBack`, `tail`.

- **Left and right are as you look at the cat.** Front is the fur side of a leg, Back its pad side.
- Every part has its own grid, **0 to 100 each way**, that moves and bends with it. Points may go from −50 to 150;
  paint outside the part is cut off at its outline. Ears and legs are mirrored, so the same numbers paint a pair.
- `back`, `leftHindFront`, `leftHindBack` and `rightHindBack` aren't shown yet (kept for later poses; painting them
  is optional). `rightHindFront` shows when the cat presses a key with its hind foot.
- A leg's Back (pad side) shows only while that paw waves or swats: give it the same socks as the Front.
- The top of a front leg fades in from the chest (about its first third), so paint there shows softly; bands and
  socks lower down show fully.

| Part | u (0 → 100) | v (0 → 100) | Landmarks |
|---|---|---|---|
| `head` | the face map: like a photo of the face from the front, across from left to right (50 = the middle of the face) | down from over the top of the head to under the chin (50 = the middle) | eyes at about u 35 and 65, v 49; nose about u 50, v 61; muzzle and chin u 40–60, v 60–90; under the chin about v 92; within about 42 of (50, 50) is the face as seen from the front, farther out wraps round the sides, the top and under the chin (shows only when the head turns); past about 51 from the middle is taken at that distance |
| `belly` | across the body, left to right | from the chest (0) to the bottom (100) | a chest patch about u 35–65; the cat's sides are its left and right edges (u 0–15, 85–100); v below 0 goes up behind the head (to −50); the tucked hind paws are at u 16–33 and 67–84, v 83–103 |
| `leftEar`, `rightEar` | from the ear's inner base to its outer edge | from the base up past the tip | ears are plain fur; paint an inner ear (pink or darker) at about u 25–75, v 0–60 if you like |
| arms and hind legs | along the leg, from the shoulder or hip to the tip of the paw | across, inner edge (toward the middle) to outer edge | a sock: u 74–115, v −15–115 (the paw is wider than the leg); stripes: thin bands across, like u 40–46 |
| `tail` | from its base to the very tip | from its upper edge to its lower edge | a white tip: u 86–115, v −10–110; rings: thin bands across, like u 48–53 |

A part all in one color: use a rectangle round its whole grid, `"smooth": false, "points": [[0,0],[100,0],[100,100],[0,100]]`
(on the head, a leg or the tail it's drawn as the part's own outline). For a leg in another
color with a white sock, paint the whole leg and then the sock on top of it, from u 74 on.

## Shapes

- `"fill": color` (a filled shape) or `"stroke": color` with `"width"` (a line, more than 0 and at most 12): one of the two.
- `points`: the corners, `[u, v]` pairs: at least 3 for a fill, 2 for a line.
- `holes` (fills only): more rings. A ring inside the shape cuts a hole in it; a ring outside it is filled as one more
  island of the same color (rings are filled even-odd). So one shape can hold all the stripes or spots of a color:
  `{ "fill": "#AE5A1E", "points": [[20,-10],[26,-10],[26,110],[20,110]], "holes": [[[38,-10],[44,-10],[44,110],[38,110]]] }`
  is two bands.
- `smooth` (default `true`): smooth curves through all the shape's rings. `false` keeps straight edges.
- Shapes are drawn in order: later ones cover earlier ones.

## Checking (if you can run commands: Claude Code, Codex)

Whisku can check a look and draw it:

- macOS: `/Applications/Whisku.app/Contents/MacOS/Whisku --look-check Mochi.whiskulook`
- Windows: `Whisku.exe --look-check Mochi.whiskulook`

It prints `OK`, or every problem to fix.
`--look-preview Mochi.whiskulook preview.png` draws the cat in eight poses: look at the picture and fix what you see.
Then save the file in the looks folder, so it shows up in Settings › Cat: `~/Library/Application Support/Whisku/Looks/`
(macOS) or `%APPDATA%\Whisku\Looks\` (Windows).

Keep this skill for next time (in Claude Code: save it as `~/.claude/skills/whisku-look/SKILL.md`).

The full format: https://github.com/whisku-app/whisku/blob/main/docs/look-format.md

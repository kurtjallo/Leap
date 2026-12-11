# Leap brand

**Leap: your friends pick what you finally do.**

## The mark: "Step up"

Two rounded squares, the second one a level higher, like the rungs of a ladder.
Every dare a friend picks for you is one step up from where you were.

- Geometry (120 x 120 grid): lower block at (14, 62), upper block at (62, 14),
  both 44 x 44 with an 11 corner radius. The blocks touch only at one corner point.
- Source of truth: `svg/` files. Never redraw the mark by hand; scale these.

| Use | File |
|---|---|
| On white or off-white | `svg/mark-two-tone-light.svg` (black lower, lime upper) |
| On black | `svg/mark-two-tone-dark.svg` (off-white lower, lime upper) |
| One color, small sizes, print | `svg/mark-black.svg`, `svg/mark-white.svg` |
| On a lime background | `svg/mark-black.svg` |

Below 48px, use a one-color version. Lime on off-white is too faint to read small.

## App icons

| File | Size | Use |
|---|---|---|
| `png/app-icon-1024.png` | 1024 | **App Store icon.** Lime, black mark, no transparency (Apple requires none). Square corners: iOS applies its own mask. |
| `png/app-icon-dark-1024.png` | 1024 | Alternate (black, two-tone). Good for an "alternate app icon" option. |
| `png/apple-touch-icon-180.png` | 180 | Website home-screen icon |
| `png/icon-512.png` | 512 | Web manifest / general |
| `png/android-foreground-1024.png` | 1024 | Android adaptive icon foreground (mark inside the 66% safe zone). Background: `#E4F222`. |
| `svg/favicon.svg`, `png/favicon-32.png`, `png/favicon-16.png` | 16-32 | Browser tab: black mark on off-white |

## Wordmark

"Leap" set in **Geist Bold (700)**, tracking -4.5%. The mark sits to the left,
slightly larger than the cap height. Files: `png/wordmark-on-light.png`,
`png/wordmark-on-dark.png`, `png/wordmark-black.png` (transparent backgrounds).

## Color

| Name | Hex | Use |
|---|---|---|
| Lime | `#E4F222` | The one accent. Actions, "done", live, the upper step. Text on lime is always Ink. |
| Ink | `#0A0A0A` | Primary dark: backgrounds in dark mode, text in light mode |
| Paper | `#F4F4EF` | Primary light: backgrounds in light mode, text in dark mode |
| Stone | `#9B9B94` | Secondary text, labels |
| Hairline (dark) | `#2A2A2A` | Dividers on Ink |

Rule: lime is for meaning (an action, something done or live), never decoration.
One lime element per view is the goal; two is the limit.

## Type

- **Geist** for headlines and UI. Headlines: 600-700, tight tracking (-3% to -5%).
- **Geist Mono** for labels, numbers and data (dates, counts, codes).
- Both are free (SIL Open Font License) from Google Fonts / Vercel.

## Voice

Short, warm, a little cheeky. Friends daring friends, not a productivity coach.

- Yes: "Your friends pick what you finally do." / "You never pick your own." / "Done. Took way less time than the dread did."
- No: "Optimize your habits." / "Unlock your potential."

## Don'ts

- Don't rotate, outline, add shadows to, or recolor the mark beyond the files above.
- Don't put lime text on white or off-white (unreadable).
- Don't use another company's logo shapes or names near the mark.

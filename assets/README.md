# Pixel art and colours

Pictures and colours of the NTHU Food Ordering System, for slides, posters and other things outside the app.
The app does not use these files: it draws the same art with code (`frontend/js/pixel/`).

The full rules are in [`DESIGN.md`](../DESIGN.md) (student pages) and [`DESIGN-vendor.md`](../DESIGN-vendor.md) (vendor and admin pages).
The colour values come from `frontend/css/student.css` and `frontend/css/tokens.css`. If they ever differ from this page, the CSS is right.

## Pictures

Every picture is enlarged 16 times: one pixel of the drawing is a 16×16 block.

| File | What it is | Size (px) | Background |
|---|---|---|---|
| `panda-0-newborn.png` | Newborn in its basket | 960×1056 | transparent |
| `panda-1-baby.png` | Baby | 960×1056 | transparent |
| `panda-2-teen.png` | Teen | 960×1056 | transparent |
| `panda-3-adult.png` | Adult, no hat | 960×1056 | transparent |
| `panda-3-adult-rice.png` | Adult that ate mostly rice | 960×1056 | transparent |
| `panda-3-adult-noodle.png` | Adult that ate mostly noodles | 960×1056 | transparent |
| `panda-3-adult-tea.png` | Adult that drank mostly tea | 960×1056 | transparent |
| `cloud.png` | Cloud, white: put it on Sky | 320×128 | transparent |
| `grass-strip.png` | Ground with a dark top edge, for the bottom of a picture | 2560×384 | solid grass |
| `grass-tufts.png` | Only the tufts, repeats as a tile: put it on Grass | 768×640 | transparent |

- All pandas have the same canvas and their feet at the same height. Give them the same size and bottom edge, and they line up and keep their relative sizes.
- Keep the edges sharp: never stretch, rotate or blur. In HTML use `image-rendering: pixelated`. The sharpest sizes are whole steps of the drawing, for example a panda at 240×264, 300×330 or 480×528.
- The panda is modelled on NTHU's own panda, 清華胖達 (Pun). Ask NTHU CoLaz before using it outside the course.

## Main colours

| Name | Hex | Used for |
|---|---|---|
| Ink | `#17242E` | Text, every edge and line, the fill of a chosen option |
| Paper | `#FFFFFF` | Everything to read is on it |
| Sun | `#FFC93C` | The one accent: main buttons, the current tab, progress |
| Sky | `#9ADCEC` | Scenes, top bars |
| Pale sky | `#D3F1F0` | Large quiet areas, the lower part of the sky |
| Grass | `#A6D86E` | The ground of most student pages |

## Supporting colours

| Name | Hex | Used for |
|---|---|---|
| Soft | `#46575F` | Second lines and hints |
| Rule | `#C7D3D8` | Thin lines inside a paper |
| Sun light | `#FFD666` | Hover of yellow things |
| Sun shade | `#DB9417` | The darker bottom edge of yellow buttons |
| Dark grass | `#7DB94C` | Tufts, small marks on grass |
| Pond | `#2E8C97` | The lake, the highest bar of a chart |
| Deep | `#143F46` | Dark ground beside the page |
| Cream | `#FFF1D2` | Inside a food stall |
| Wood | `#C98A4B` | Inside a food stall |
| Light wood | `#E0AE72` | Inside a food stall |
| Room light | `#FFEDB5` | Small marks |
| Focus | `#0B5660` | Links on vendor pages, the keyboard focus ring |
| Ground | `#EDF7DF` | Vendor and admin pages: a very pale grass |

## Order states

Always write the state in words next to its colour.

| State | Name | Hex |
|---|---|---|
| Waiting for the stall | Sky | `#9ADCEC` |
| Being made | Sun | `#FFC93C` |
| Ready to pick up | Ready | `#C2F7AE` |
| Not paid or cancelled | Off | `#DDE3DD` |
| Error, reject, delete | Bad | `#9C1C15` |

## Rules

- **Text is Ink** on Paper, Sun, Sky, Grass, Cream, Ready and Off. White text only on Ink, Deep, Focus and Bad.
- **Yellow means go.** Keep it for the one thing that matters most. Something chosen is Ink with white text, not yellow.
- **Ready is always light green** (`#C2F7AE`), never dark green or turquoise.
- **Student look:** white paper with a 3px Ink edge and cut corners. No rounded corners, soft shadows or gradients.
- Pictures stay together in one area; words go on white paper, not on top of a scene.

## Fonts

- **Cubic 11** (`frontend/fonts/`, licence next to it): the pixel font, for titles, big numbers and prices only. Use 24, 36, 48 or 72px, so its pixels stay sharp.
- **Noto Sans TC** (Google Fonts), 400 to 700: all sentences.
- **Archivo** (Google Fonts), condensed: numbers on the vendor and admin pages.

## For slides

A start that fits the app:

- **Title slide:** Sky `#9ADCEC` on top, `cloud.png` a few times, `grass-strip.png` along the bottom and a panda standing on it. Title in Cubic 11, in Ink.
- **Content slides:** Pale sky `#D3F1F0` or Grass `#A6D86E` behind a white paper with a 3px Ink edge; text in Noto Sans TC, in Ink.
- **Accent:** Sun `#FFC93C`, once per slide.
- **Growth or progress:** the four panda stages in a row: newborn, baby, teen, adult.

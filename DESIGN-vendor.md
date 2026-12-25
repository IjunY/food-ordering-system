---
name: NTHU Food Ordering System (vendor and admin pages)
description: The order board and back office of the campus food system, in the colours of the student pages.
colors:
  sky: "#9ADCEC"
  sky-lo: "#D3F1F0"
  sun: "#FFC93C"
  sun-hi: "#FFD666"
  pond: "#2E8C97"
  link: "#0B5660"
  ready: "#C2F7AE"
  ready-ink: "#2F6418"
  "off": "#DDE3DD"
  bad: "#9C1C15"
  bad-deep: "#7E140F"
  bad-tint: "#FBE9E6"
  ground: "#EDF7DF"
  card-white: "#FFFFFF"
  ink: "#17242E"
  mute: "#46575F"
  placeholder: "#5F7078"
  faint: "#9AA7AD"
  hairline: "#D5DEE1"
  field-stroke: "#8FA0A7"
  control-off: "#84949B"
  fill: "#EFF8FA"
  frame: "#FBE6BD"
  frame-ink: "#7A5222"
typography:
  code:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "48px"
    fontWeight: 800
    lineHeight: 0.9
    fontVariation: "'wdth' 78"
  figure:
    fontFamily: "Archivo, Noto Sans TC, sans-serif"
    fontSize: "30px"
    fontWeight: 800
    lineHeight: 1.15
    fontVariation: "'wdth' 78"
  headline:
    fontFamily: "Noto Sans TC, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.25
  title-sm:
    fontFamily: "Noto Sans TC, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.3
  body:
    fontFamily: "Noto Sans TC, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  tag: "4px"
  tag-lg: "5px"
  field: "6px"
  card: "8px"
  pill: "10px"
  pass: "14px"
components:
  button-primary:
    backgroundColor: "{colors.sun}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.sun-hi}"
  button-primary-disabled:
    backgroundColor: "{colors.off}"
    textColor: "{colors.mute}"
  button-outline:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    height: "44px"
  button-outline-hover:
    backgroundColor: "{colors.sky-lo}"
  button-danger:
    backgroundColor: "{colors.card-white}"
    textColor: "{colors.bad}"
    rounded: "{rounded.pill}"
  top-bar:
    backgroundColor: "{colors.sky}"
    textColor: "{colors.ink}"
    height: "64px"
  ticket-band:
    backgroundColor: "{colors.sky}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pass}"
  ticket-band-preparing:
    backgroundColor: "{colors.sun}"
  ticket-band-ready:
    backgroundColor: "{colors.ready}"
  ticket-band-cancelled:
    backgroundColor: "{colors.off}"
    textColor: "{colors.mute}"
---

# Design System: vendor and admin pages

These pages use the **colours of the student pages** (`DESIGN.md`) with their own layout: no scenes, no panda, no pixel letters, and soft round cards instead of the 3px pixel edge. They are for a tablet or a computer behind a busy counter, looked at all day. Styles: `frontend/css/tokens.css`, `base.css`, `app.css`; `frontend/js/look.js` switches between the two looks.

`app.css` still holds rules for the old student pages (stalls, menu, cart, sign-in). No page uses them any more.

## Colors

- **Sky** (sky): the top bar and tickets waiting for the stall. **Pale sky** (sky-lo): hover of white buttons, info chips.
- **Sun** (sun): the main buttons and tickets being made. **Sun light** (sun-hi) on hover.
- **Ink** (ink): text, the outline of buttons, and everything that is chosen: a switch that is on, a ticked box, the current language or period, the line under the current page.
- **Light green** (ready): tickets that are ready, "open" chips, success notes. Green words or icons on white use **ready-ink**.
- **Off** (off): cancelled tickets and disabled main buttons. **Bad** (bad): reject, suspend, errors, paused.
- **Ground** (ground): a pale version of the student pages' grass, easier on the eyes over a long day; the columns of the board are a little greener. Everything to read is on white cards.
- **Link** (link): text links and the keyboard focus ring. **Pond** (pond): the highest bar of a chart; the others are sky.
- **Frame** (frame, frame-ink): the empty frame of a missing photo, as on the student pages.

**The Yellow Means Go Rule.** Yellow is for buttons that do something and for "being made". A chosen thing is ink with white, never yellow.

**The Ink on Colour Rule.** Sky, sun, light green and off carry ink text. White text only on ink and on bad.

**The State Has a Word Rule.** The colour of a ticket is always repeated in words, in its white chip and in the name of the column.

## Typography

Archivo, condensed (width 78), for numbers, codes and prices; Noto Sans TC for every word, form fields and placeholders included. Unit prices read "$120", totals "NT$". One language at a time, switched by 中｜EN.

## Layout

A 64px top bar that stays in view (brand and stall, pages, person, language, tour, sign out), then the page, at most 1440px wide with 24px around it (16px on small screens). The board has four columns side by side and scrolls sideways on narrow screens. Tables turn into stacked rows below 48rem.

## Elevation & Shapes

White cards lift off the ground with two soft layers of shadow tinted with ink; no borders on cards. Corners: buttons and chips 10px, cards 8px, fields 6px, tags 4 to 5px, tickets 14px.

## Components

- **Buttons:** main = yellow with a 1.5px ink outline and ink text; others = white with an ink outline; reject and suspend = red outline. A waiting button shows a spinner in the colour of its text.
- **Kitchen ticket:** a band in the colour of its state with the pickup number (48px), the time and a white chip with the state; a dashed perforation with two notches; then the dishes, the note, the amount and the buttons. A cancelled number is struck through. One pale ring runs off the top right corner, always behind the text.
- **Fields:** 52px, white, 1.5px line; ink line and a sky ring while typing; red line when wrong.
- **Motion:** when a state changes, its chip snaps in two steps over 90ms instead of fading. Nothing moves with `prefers-reduced-motion`.

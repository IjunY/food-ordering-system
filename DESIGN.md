---
name: NTHU Food Ordering System
description: Order-ahead campus food for NTHU students, set on a small pixel-art campus where a panda eats what you eat.
colors:
  ink: "#17242E"
  soft: "#46575F"
  paper: "#FFFFFF"
  sun: "#FFC93C"
  sun-hi: "#FFD666"
  sun-dk: "#DB9417"
  sky: "#9ADCEC"
  sky-lo: "#D3F1F0"
  grass: "#A6D86E"
  grass-dk: "#7DB94C"
  pond: "#2E8C97"
  deep: "#143F46"
  ready: "#C2F7AE"
  "off": "#DDE3DD"
  room: "#FFEDB5"
  cream: "#FFF1D2"
  wood: "#C98A4B"
  wood-hi: "#E0AE72"
  rule: "#C7D3D8"
  bad: "#9C1C15"
  focus: "#0B5660"
typography:
  code:
    fontFamily: "Cubic 11, Noto Sans TC, sans-serif"
    fontSize: "72px"
    fontWeight: 400
    lineHeight: 1
  status:
    fontFamily: "Cubic 11, Noto Sans TC, sans-serif"
    fontSize: "36px"
    fontWeight: 400
    lineHeight: 1.2
  title:
    fontFamily: "Cubic 11, Noto Sans TC, sans-serif"
    fontSize: "24px"
    fontWeight: 400
    lineHeight: 1.2
  speech:
    fontFamily: "Cubic 11, Noto Sans TC, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.35
  body:
    fontFamily: "Noto Sans TC, PingFang TC, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "Noto Sans TC, PingFang TC, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Noto Sans TC, PingFang TC, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 700
    lineHeight: 1.3
  tab:
    fontFamily: "Noto Sans TC, PingFang TC, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.5
rounded:
  none: "0px"
spacing:
  edge: "3px"
  gutter: "19px"
  grid-gap: "18px"
  option-gap: "13px"
  field-gap: "18px"
components:
  button-primary:
    backgroundColor: "{colors.sun}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "8px 14px 12px"
    height: "50px"
  button-primary-hover:
    backgroundColor: "{colors.sun-hi}"
  button-primary-disabled:
    backgroundColor: "{colors.off}"
    textColor: "{colors.soft}"
  button-white:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "8px 14px 12px"
    height: "50px"
  button-danger:
    backgroundColor: "{colors.bad}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    height: "50px"
  button-add:
    backgroundColor: "{colors.sun}"
    rounded: "{rounded.none}"
    size: "44px"
  option:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "4px 14px"
    height: "44px"
  option-chosen:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0 12px"
    height: "48px"
  tab-bar-item:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.tab}"
    height: "62px"
  tab-bar-item-current:
    backgroundColor: "{colors.sun}"
  photo-frame:
    backgroundColor: "#FBE6BD"
    textColor: "#7A5222"
    rounded: "{rounded.none}"
  speech-bubble:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.speech}"
    padding: "9px 12px"
---

# Design System: NTHU Food Ordering System

## Overview

**Creative North Star: "The Pixel Campus"**

Every student page is a place on a small pixel-art campus: the lake, a food stall, the path to the counter, a picnic, your room. The same panda is in all of them, and it is the student's own: it grows over one semester on the food of real orders. The place says where you are, the panda says in one short line what is going on, and below it a calm, ordinary ordering app does the work.

The page is a tool first. Pictures sit in one strip at the top; everything to read or tap is on white paper below it, with plain words, one main action, and that action within reach of the thumb.

This document covers the student pages and the sign-in pages (`frontend/css/student.css`, `frontend/js/pixel/`). The vendor and admin pages share its colours but keep their own layout, without scenes and pixel letters: see `DESIGN-vendor.md` and `frontend/css/app.css`. `frontend/js/look.js` makes sure only one of the two style sheets is active.

**Key Characteristics:**
- Pictures are drawn by code on small canvases and enlarged by whole numbers. No image files, nothing blurred.
- White paper with a 3px ink edge and cut corners. No rounded corners, no soft shadows.
- Yellow means "tap this". Ink means "this is chosen".
- Pixel letters for titles, pickup numbers and prices only. Sentences are in Noto Sans TC.
- One phone column, at most 480px wide.
- One panda, the student's own, in every scene.

## Colors

Colours of a sunny lawn, with one yellow that does the work and a dark ink that holds everything together.

### Primary
- **Sun** (sun): the main button of a page, "+", the food buttons, the cart bar, the current tab, and progress: the growth bar and the order being made. **Sun light** (sun-hi) on hover, **Sun shade** (sun-dk) for the 5px shade along the bottom edge.
- **Ink** (ink): text, every edge and line, and the fill of a chosen option (with white text).

### Secondary: the places
- **Sky** and **Pale sky** (sky, sky-lo): scenes; pale sky is also the hover of white things and the ground of the AI page.
- **Grass** (grass): the ground of most pages. **Dark grass** (grass-dk) for tufts and for the hover line under tabs.
- **Cream**, **Wood** (cream, wood, wood-hi): inside a stall: the menu, a dish, the filter sheet.
- **Pond**, **Deep** (pond, deep): the lake; deep green is the ground left and right of the phone column on wide screens.
- **Room light** (room): small marks (dietary marks, "host", "you") and the hover of the speech bubble.

### Tertiary: the state of an order
- Waiting for the stall: sky, pale on large areas. Being made: sun. **Ready** (ready): light green. Picked up: paper. Not paid or cancelled: **Off** (off).
- **Bad** (bad): error texts, the edge of a wrong field, the button that cancels or deletes, the dot on the Orders tab.

### Neutral
- **Paper** (paper): everything you read or tap. **Soft** (soft): second lines and hints. **Rule** (rule): thin lines inside a paper.
- **Focus** (focus): the 3px ring around whatever the keyboard is on.

### Named Rules
**The Yellow Means Go Rule.** Yellow is for what does something when tapped, the current tab, and progress. A chosen option is ink with white text, never yellow.

**The Light Green Rule.** Ready is light green (#C2F7AE): clearly lighter than the grass behind it, never dark, never turquoise.

**The State Has a Word Rule.** A state is always written out next to its colour.

## Typography

**Display Font:** Cubic 11, a Traditional Chinese pixel font (with Noto Sans TC)
**Body Font:** Noto Sans TC, 400 to 700 (with PingFang TC, system-ui)

**Character:** the pixel letters belong to the drawn world: they are on its signs, tickets and speech bubbles. Noto Sans TC does the explaining and stays easy to read in the sun.

### Hierarchy
- **Code** (Cubic 11, 72px): the pickup number on the ticket; 36px on the strip on the home page.
- **Status** (Cubic 11, 36px): 確認中, 製作中, 可取餐 … on the order page.
- **Title** (Cubic 11, 24px): page titles on the sky, section headings, prices on the menu. A name with more than 15 characters goes to 18px.
- **Speech** (Cubic 11, 18px): what the panda says, at most two short lines.
- **Body** (400, 16px, 1.5) and **Body small** (14px): sentences, second lines, hints.
- **Label** (700, 16px): buttons, field names, names of dishes and stalls.
- **Tab** (600, 13px): the tab bar.

### Named Rules
**The Twelve Rule.** Cubic 11 is drawn on a 12px grid: use 24, 36, 48 or 72px. 18px is only for speech and long names.

**The Pixel Letters Are for Signs Rule.** Titles, numbers, prices and the panda's words. Never a sentence to read, never a form.

**The Whole Pixel Rule.** Set line heights with `--lh`, not `line-height`: the sheet rounds every line to whole pixels, so the scenes below do not fall between two pixels and blur.

**The Seven Hundred Rule.** Noto Sans TC is loaded up to 700. Nothing is bolder.

## Layout

One column, 100% of a phone and at most 480px wide; from 496px on it stands in the middle of a deep-green page with an ink line on each side. Paper keeps 19px from the screen (16px plus its 3px edge). Stalls and dishes stand two in a row with 18px between them; at 320px everything still fits.

A page is, from top to bottom: the scene with the title on its sky, the information, the content, and one bottom area that stays in view. The bottom area holds the five tabs (攤位, 訂單, AI 點餐, 夥伴, 帳號) with the cart bar above them, or the page's main action instead.

### Named Rules
**The One Line Stall Rule.** On the home page a stall says its name and one line, 「前面3單 約14分鐘」 / "3 ahead, 14 min", aligned left. Where it is, what it costs, when it is open and what the panda gets are on the stall's own page. English must not become a wall of text.

**The Thumb Rule.** Everything tappable is at least 44px high, and the main action is at the bottom.

## Elevation & Depth

No shadows. Paper lies flat on the ground and is held by its edge. Buttons have a 5px shade along the bottom; while pressed, the shade moves to the top and the text moves down with it. Dialogs, the filter sheet and the tour lie on a dimmed page (ink at 55%).

### Shadow Vocabulary
- **Edge** (`box-shadow: 0 -3px 0 0 #17242E, 0 3px 0 0 #17242E, -3px 0 0 0 #17242E, 3px 0 0 0 #17242E`): the outline of every paper, button and field. Four separate sides leave the corners cut, like a pixel drawing.
- **Shade** (`box-shadow: inset 0 -5px 0 #DB9417`; `#D3DFE3` on white, `#6B100B` on red): the bottom of a button.

## Shapes

Everything is square with cut corners (0px radius). Round things exist only inside drawings, where they are made of squares. Lines are 3px; thin 1px lines only separate rows inside one paper. A dashed 3px line separates the number of a ticket from its details.

**The Whole Number Rule.** Drawings are enlarged 2, 3 or 4 times, never by a fraction, and every block above a drawing is a whole number of pixels high.

## Components

### Buttons
- **Main** (yellow, 50px high): one per page or paper. It says what happens and, if money is involved, how much: 「結帳這家 NT$210」.
- **White**: the other choice next to it. **Link** (underlined, 44px high): the quiet way out, such as 「取消團購」. **Red**: only in the dialog that confirms a cancellation.
- **Add** (yellow, 44px, "+"): puts a dish in the cart with its usual options; it becomes the stepper.
- **Disabled**: grey paper without shade. If there is a reason, the page says it.

### Stepper
White paper with − and + (40 by 44px) and the number between them. The end of the range is grey but keeps the keyboard focus.

### Options
44px high papers, several in a row. Chosen: ink with white text. Used for dish options, the dietary filter, pickup time and payment (there with a small square in front, because those are full-width rows).

### Fields
48px white paper with the name above it. A button inside a field (show password, send code, join) sits at its right end behind an ink line. A wrong entry turns the edge red and the reason stands below the field, with what to do; it is not a message that disappears.

### Tabs
Areas on the home page and categories on a menu are words with a thick ink line under the current one. The menu shows all categories on one page; its bar sticks to the top under a strip of the stall's awning and follows the scrolling.

### Stall (home page)
A drawn stall with its own awning colour and sign (`js/pixel/looks.js`), one person in front per order ahead (five at most), and a white plate with the name and the wait. Closed stalls have the shutter down and a grey plate.

### Shelf (menu)
Dishes stand on a wooden shelf: a photo frame, the name, what the vendor marked (辣、含花生), the price and "+".

**The Real Photo Rule.** Food is shown with the vendor's own photo or with an empty frame. No drawings and no stand-in pictures of dishes.

### Ticket and status (order page)
The scene shows the panda waiting, lying down while the food is made, and at the counter when it is ready. Below it the status in large letters on its colour with one sentence, four steps with their times, and the ticket: the number, a dashed line, the details. A cancelled number is struck through.

### Strip (home page, orders)
Number, stall, one line and the status in one tappable paper. The whole strip turns light green when the food is ready.

### Speech bubble
White paper with a two-step tail towards the panda. One short remark that fits the moment; never the only place for something the student needs to know.

### Panda
Our own drawing: white, with large eye patches that nearly touch, black ears and limbs, and a tuft of white hair. It is modelled on NTHU's own panda (清華胖達, "Pun"), a licensed souvenir: ask its makers (@nthu.colaz) before using it outside the course.
- Newborn in a basket, cub from 20%, teenager from 50%, adult from 80%. An adult wears what it ate most: a rice ball, a bowl of ramen or a cup of bubble tea.
- `js/pixel/panda.js` draws it from a few circles, so poses and sizes stay consistent.

### Growth bar and food
The bar shows the percentage, light yellow for what is possible this week, and a pin for the week of the semester. The three foods are yellow buttons with the number left; when the panda is full they are grey and the page says why. Feeding plays about two seconds of animation and "+0.4%" floats up from the bar.

A food is dragged from the bag to the panda, or flicked towards it; tapping the button does the same, so dragging is never the only way. While it is held, its icon follows the finger (above it, so it stays visible) at the size of the scene's pixels, the button keeps a pale copy, and the panda looks at it and opens its mouth when it is close. Dropped anywhere else, or when the panda is full, it goes back to the bag.

### Playing with the panda
On the pet page the panda itself is a button. Patting the head, tickling the belly and tapping the feet each have their own movement and two short lines; stroking it leaves small hearts behind the finger; too many quick pokes and it lies down for a moment. It is only for fun: it never changes the growth, and nothing the student needs is said only there. The first time, the panda says 「摸摸看。」 / "Pet me.".

### Garden
Pandas that finished stand together in a small scene on the pet page, each with its name, what it grew into and the date.

### Tab bar and cart bar
Five tabs of 62px with a drawn icon and a word; the current one is yellow. A red dot on 訂單 means an order is ready. The cart bar is one yellow line above the tabs: number of items, the word, the total.

### Sheet, dialog, message
The dietary filter comes as a cream sheet from the bottom. A dialog is a white paper in the middle, for questions that need an answer. A message is a small ink paper above the tabs for a few seconds; during the tour it is at the top.

### Motion
Scenes move about nine times a second (110ms), in whole pixels. Page elements do not fade or slide; the one thing that flies across the page is food on its way to the panda. With `prefers-reduced-motion` all scenes stand still and the panda jumps straight to the result.

## Do's and Don'ts

### Do:
- **Do** use yellow for the action and ink for the choice.
- **Do** give every state a word, a colour and, on the order page, a pose of the panda.
- **Do** write titles, numbers and prices in Cubic 11 at 24, 36, 48 or 72px, and everything else in Noto Sans TC.
- **Do** keep the edge at 3px and the corners cut.
- **Do** draw new places and icons with `js/pixel/` on the same grid and in the same ink outline.
- **Do** put the main action at the bottom and say the amount on it.
- **Do** write unit prices as "$120" and totals as "NT$120".
- **Do** check every text in both languages at 360px; English is longer.

### Don't:
- **Don't** put more than the name and the wait on a stall of the home page.
- **Don't** hang signs over the stalls; the wait belongs in the plate.
- **Don't** use a dark green or turquoise for "ready".
- **Don't** draw or generate pictures of dishes; leave the frame empty.
- **Don't** use rounded corners, soft shadows, gradients or see-through panels.
- **Don't** use emoji as icons.
- **Don't** let the panda grow faster than a semester; the numbers are in `app/pet/service.py`.
- **Don't** show Chinese and English side by side.

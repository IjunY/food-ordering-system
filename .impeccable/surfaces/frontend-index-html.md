---
version: 1
slug: "frontend-index-html"
primary_target: "frontend/index.html"
related_targets: ["frontend/css/student.css","frontend/js/parts.js","frontend/js/pixel/scenes.js","frontend/js/pages/customer.js","frontend/js/pages/group.js","frontend/js/pages/pet.js","frontend/js/pages/chat.js","frontend/css/app.css","frontend/js/components.js","frontend/js/pages/admin.js"]
---

# Frontend app (student, vendor and admin screens)

Scope: the shipped plain HTML/CSS/JS frontend in `frontend/`, served by the backend at `/`. Mode: Operate. Student screens are phone-first (one column, at most 480px); vendor and admin screens are desktop/tablet-first.

Two looks: student and sign-in screens follow `DESIGN.md` (The Pixel Campus, `css/student.css`). Vendor and admin screens share its colours and keep their own layout (`DESIGN-vendor.md`, `css/app.css`). `js/look.js` switches between the two style sheets.

Audience and job: students ordering ahead, watching one status and raising a panda with what they ate; vendor staff advancing orders at a busy counter; an admin opening vendors.

Student screens: sign in, sign up, forgotten and new password, stalls home (strip of the current order, search, sort, areas, two-column street of stalls), stall menu, dietary filter, dish, cart, payment, order page, orders (current, groups, past), group order, AI ordering (a placeholder until the chatbot is merged), pet, account. Vendor screens: order board, menu management, store settings, reports. Admin: platform.

Constraints: existing routes, API wiring and features stay. Food photos come from the vendors; without one the frame stays empty. Light theme only.

Open: the chatbot that goes into the AI tab, the redesign of the vendor and admin screens.

## Direction contract (student screens)

THESIS: Every page is a place on a pixel-art campus with the student's own panda in it; the app around it stays plain and quick. Refuses the purple ticket look another course project also has, walls of text on stall cards, and a pet that is grown in a few days.

OWN-WORLD: Drawn by code on low-resolution canvases and enlarged by whole numbers; white paper with a 3px ink edge and cut corners; yellow (#FFC93C) for actions, the current tab and progress, ink (#17242E) for what is chosen; light green (#C2F7AE) for ready; Cubic 11 for titles, numbers and prices, Noto Sans TC for sentences.

STORY: The student sees the panda and the current order first, picks a stall by its queue, orders, pays, and follows the panda to the counter. The meal becomes food for the panda, which takes one semester (16 weeks at 8 to 10 meals a week) to grow up and then moves to the garden.

FIRST VIEWPORT: The lake with bamboo and the panda saying one line; the strip of the order that is ready or next; search and sort; areas; the first stalls with their queues; five tabs.

FORM: Chosen by the user through the mockup `mockups/pixel-campus.html`. Signature interaction: dragging a food from the bag to the panda (or tapping it) feeds it, and the bar moves by one portion; the panda reacts when it is petted.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

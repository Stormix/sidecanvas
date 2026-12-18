---
name: sidecanvas
description: A shared hand-drawn board where the human marks in pink and the coding agent answers in sky, in the room.
colors:
  human-pink: "#ff8fab"
  human-pink-foreground: "#2a0f18"
  human-ink-light: "#b4235a"
  human-pink-light-solid: "#e8577f"
  agent-sky: "#7dd3fc"
  agent-sky-foreground: "#0b1e2a"
  agent-soft: "#15212a"
  agent-sky-light: "#38bdf8"
  agent-ink-light: "#0369a1"
  agent-soft-light: "#eef8fe"
  bubble-step: "#e6f5ff"
  bubble-step-light: "#0c2533"
  thinking: "#9fb3c0"
  thinking-light: "#4b5d69"
  ok: "#86d9a8"
  ok-foreground: "#0b2416"
  ok-light: "#17784a"
  warn: "#fbbf6a"
  warn-light: "#b45309"
  card-violet-edge: "#b9a6ff"
  card-violet-bg: "#1d1a2b"
  card-green-bg: "#14231b"
  card-grey-edge: "#9a9aa6"
  card-grey-bg: "#1e1e24"
  ink-slate: "#121214"
  island: "#1c1c21"
  muted: "#26262c"
  accent: "#2a2a31"
  border: "#34343c"
  input: "#3a3a43"
  island-edge: "#585864"
  foreground: "#e6e6ea"
  muted-foreground: "#9a9aa6"
  paper-ground: "#f6f6f7"
  paper-island: "#ffffff"
  paper-muted: "#efeff2"
  paper-border: "#d6d6dd"
  paper-island-edge: "#b4b4bf"
  paper-foreground: "#1d1d22"
  paper-muted-foreground: "#5f5f6b"
typography:
  display-hand:
    fontFamily: "tldraw_draw, Geist Variable, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.25
  headline-hand:
    fontFamily: "tldraw_draw, Geist Variable, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.375
  body-hand:
    fontFamily: "tldraw_draw, Geist Variable, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "22px"
  thinking-hand:
    fontFamily: "tldraw_draw, Geist Variable, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  note-hand:
    fontFamily: "tldraw_draw, Geist Variable, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.35
  title:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
  body:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "18px"
  button:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
  label:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: "16px"
  numeral:
    fontFamily: "Geist Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 650
    lineHeight: 1
    fontFeature: "tnum"
  mono:
    fontFamily: "Geist Mono Variable, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
rounded:
  island: "14px 11px 15px 10px / 10px 15px 11px 14px"
  bubble: "16px 12px 17px 6px / 12px 17px 11px 15px"
  hand: "9px 12px 8px 11px"
  card: "14px"
  md: "6px"
  sm: "4px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  island-inline: "14px"
  card: "16px"
  grid: "22px"
components:
  button-send:
    backgroundColor: "{colors.human-pink}"
    textColor: "{colors.human-pink-foreground}"
    typography: "{typography.button}"
    rounded: "{rounded.hand}"
    height: "32px"
    padding: "0 12px"
  button-send-hover:
    backgroundColor: "#ff8fabe6"
  send-count:
    backgroundColor: "#2a0f1826"
    textColor: "{colors.human-pink-foreground}"
    typography: "{typography.numeral}"
    rounded: "{rounded.hand}"
    height: "20px"
    padding: "0 6px"
  button-ghost-icon:
    backgroundColor: "transparent"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    size: "32px"
  button-ghost-icon-hover:
    backgroundColor: "{colors.accent}"
  follow-toggle-on:
    backgroundColor: "#7dd3fc2e"
    textColor: "{colors.agent-sky}"
    rounded: "{rounded.md}"
    size: "24px"
  island:
    backgroundColor: "{colors.island}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.island}"
    padding: "6px 6px 6px 16px"
  status-pill-working:
    backgroundColor: "#7dd3fc26"
    textColor: "{colors.agent-sky}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    height: "24px"
    padding: "0 10px"
  status-pill-listening:
    backgroundColor: "#86d9a826"
    textColor: "{colors.ok}"
    rounded: "{rounded.full}"
    height: "24px"
    padding: "0 10px"
  status-pill-idle:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.muted-foreground}"
    rounded: "{rounded.full}"
    height: "24px"
    padding: "0 10px"
  status-pill-offline:
    backgroundColor: "#fbbf6a26"
    textColor: "{colors.warn}"
    rounded: "{rounded.full}"
    height: "24px"
    padding: "0 10px"
  agent-tag:
    backgroundColor: "{colors.agent-sky}"
    textColor: "{colors.agent-sky-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.hand}"
    padding: "2px 9px"
  agent-bubble:
    backgroundColor: "{colors.island}"
    textColor: "{colors.bubble-step}"
    typography: "{typography.headline-hand}"
    rounded: "{rounded.bubble}"
    padding: "11px 14px 12px"
    width: "300px"
  agent-card:
    backgroundColor: "{colors.agent-soft}"
    textColor: "{colors.bubble-step}"
    typography: "{typography.body-hand}"
    rounded: "{rounded.card}"
    padding: "{spacing.card}"
    width: "320px"
  mark-pin:
    backgroundColor: "{colors.island}"
    textColor: "{colors.human-pink}"
    typography: "{typography.numeral}"
    rounded: "{rounded.full}"
    size: "22px"
  mark-badge-resolved:
    backgroundColor: "{colors.ok}"
    textColor: "{colors.ok-foreground}"
    rounded: "{rounded.full}"
    size: "22px"
  hand-note:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.note-hand}"
    width: "max-content, at most 340px"
  kbd:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.muted-foreground}"
    rounded: "{rounded.sm}"
    height: "20px"
    padding: "0 4px"
  tooltip:
    backgroundColor: "{colors.foreground}"
    textColor: "{colors.ink-slate}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  switch-on:
    backgroundColor: "{colors.agent-sky}"
    rounded: "{rounded.full}"
    width: "32px"
    height: "18.4px"
  switch-off:
    backgroundColor: "{colors.input}"
    rounded: "{rounded.full}"
    width: "32px"
    height: "18.4px"
  menu-item:
    textColor: "{colors.foreground}"
    rounded: "{rounded.sm}"
    padding: "6px 8px"
  menu-item-focus:
    backgroundColor: "{colors.accent}"
---

# Design System: sidecanvas

## Overview

**Creative North Star: "The Agent in the Room"**

sidecanvas is a sketchbook table two parties share. The human leaves pink, handwritten marks; the agent walks over in sky blue, with its own cursor, a speech bubble, and cards that arrive as dashed ghosts and firm up. Nothing is docked to an edge. All chrome floats on small islands over a full-bleed ink-slate canvas with a faint dot grid, so the drawing surface always has the room and the agent is visibly present on it instead of reporting from a side column.

The world is dark by default and stays quiet: neutral slate surfaces, a single ambient shadow per island, and only two voice colors. Hand-drawn character comes from the materials themselves, not from ornament: tldraw's draw font (Shantell Sans) for anything said, roughjs-drawn edges with a seeded wobble, and deliberately lopsided corner radii. Geist carries the operational chrome (counts, buttons, labels) at small, dense sizes for a tool that stays open for hours beside a terminal.

The confirmed visual rejection is the category default: a docked chat or activity column that eats canvas width.

**Key Characteristics:**
- Full-bleed canvas; chrome lives on floating islands only (top-centre board island, bottom-left Activity island, tldraw's toolbar and menu zone).
- Two voices: human pink and agent sky. Every colored thing says who made it.
- Handwriting for speech, Geist for chrome, Geist Mono for tool names.
- Hand-drawn edges: roughjs strokes and asymmetric radii on every island and card.
- Dark ink-slate default; a full light "paper" mode stays available.
- Agent motion is narrative: the cursor glides, ghosts firm up, pins draw themselves on at Send, and marks get ticked off by hand.

## Colors

A dark, near-neutral slate world where saturated color is reserved for authorship and status.

### Primary
- **Human Pink** (`human-pink`): the human's voice. Default color of every new shape (tldraw `light-red` is remapped to it), sticky-note fill, dashed outlines around open marks, numbered mark pins, tldraw's selection color, and the Send button, because sending is the human's act. Text on it is **Rosewood Ink** (`human-pink-foreground`). In light mode shapes use the deeper **Light Pink Solid** (`human-pink-light-solid`) and pin numerals use **Human Ink** (`human-ink-light`).

### Secondary
- **Agent Sky** (`agent-sky`): the agent's voice. Its cursor, name tag, tether, bubble outline, card edges and headers, the timeline spine and stations, the working pin state, the progress bar, the auto-send switch when on, and the focus ring. Text on it is **Deep Harbor** (`agent-sky-foreground`). Light mode swaps to the stronger **Light Sky** (`agent-sky-light`) for fills and **Agent Ink** (`agent-ink-light`) for text.
- **Sky Wash** (`agent-soft`, light `agent-soft-light`): the default agent-card surface.
- **Bubble Step** (`bubble-step`, light `bubble-step-light`): the agent's current step line in its bubble.
- **Thinking Haze** (`thinking`, light `thinking-light`): a lighter, desaturated sky-grey for the agent's reasoning notes, one step quieter than the step line.

### Tertiary
- **Resolved Mint** (`ok`, light `ok-light`; text `ok-foreground`): resolved-mark check badges, done queue pins, and the "listening" pill. Means "handled" and nothing else.
- **Lamp Amber** (`warn`, light `warn-light`): only the "offline" pill, when the board server connection drops.
- **Agent card tints**: the agent may file a card in violet (`card-violet-edge` on `card-violet-bg`), green (`ok` edge on `card-green-bg`) or grey (`card-grey-edge` on `card-grey-bg`) besides the default sky. Each tint has its own ink and code-chip shade in the stylesheet.

### Neutral
- **Ink Slate** (`ink-slate`): the canvas ground and tldraw's background in dark mode.
- **Island Slate** (`island`): every floating panel, the bubble, menus, and the pin face.
- **Muted Slate** (`muted`): pill and kbd fills, the progress track, and the dot-grid dots.
- **Hover Slate** (`accent`): hover and focus fills for rows, ghost buttons, and menu items.
- **Seam** (`border`), **Field Edge** (`input`): dividers, count separators, scrollbar thumbs, and the off switch track.
- **Pencil Edge** (`island-edge`): the hand-drawn roughjs stroke around islands.
- **Chalk** (`foreground`) and **Dust** (`muted-foreground`): primary and secondary text.
- **Paper mode** (`paper-*`): the light counterparts, a cool off-white ground (`paper-ground`) with white islands.

### Named Rules
**The Two Voices Rule.** Pink belongs to the human and sky belongs to the agent. Agent output is never pink and human marks are never sky; neither hue is spent on decoration.

**The Status Means One Thing Rule.** Mint means resolved or listening, amber means the connection is lost. Neither appears for any other purpose.

**The Ink-Slate Ground Rule.** Dark is the default. The ground is ink slate with a 1px dot every 22px in canvas space; the spacing doubles whenever it would fall under 14px on screen, so the grid stays faint at every zoom.

## Typography

**Hand Font:** tldraw_draw (Shantell Sans), bundled with tldraw, falling back to Geist
**Chrome Font:** Geist Variable (with ui-sans-serif, system-ui)
**Mono Font:** Geist Mono Variable (with ui-monospace)

**Character:** A friendly, slightly bouncy handwriting carries everything either party *says*; a crisp, compact grotesk carries everything the interface *labels*. The contrast is the point: the hand reads as voice, Geist reads as instrument.

All three faces ship locally (fontsource and tldraw's bundled assets); nothing loads from a CDN.

### Hierarchy
- **Display Hand** (700, 22px, 1.25): the empty-board invitation, "Leave a mark for the agent", with its next-step line under it in the hand at 16px in Dust.
- **Headline Hand** (700, 17px, 1.375): the agent's current step in its speech bubble, clamped to two lines.
- **Body Hand** (400, 14px / 22px): agent card bodies (markdown-lite: paragraphs, lists, bold, code chips).
- **Thinking Hand** (400, 13-14px, 1.5): reasoning notes in the bubble, the Activity island and the cursor's hover card, in Thinking Haze.
- **Note Hand** (400, 15px, 1.35): the hand note under the top island ("Stopped following the agent", where sent marks wait), in Dust.
- **Title** (600, 13px): island headings ("Activity", "Marks", the board name).
- **Body** (400, 13px / 18px): chrome text, counts, timeline rows (12.5px).
- **Button** (600, 14px): the Send button.
- **Label** (600, 12px / 16px): pills, the agent tag, card headers; tooltips use the same size at 400.
- **Numeral** (650, 11-11.5px, tabular): mark pins and queue pins.
- **Mono** (400, 12px): tool names in the timeline and summary rows, in Agent Ink, and kbd/code.

### Named Rules
**The Hand Speaks, the Chrome Labels Rule.** If a line is something the agent or the human is saying, set it in the hand font. If it is a count, control, or label, set it in Geist. Never set chrome controls in the hand font.

**The Tabular Count Rule.** Every number that updates live (counts, timers, pins, batch numbers) uses tabular numerals so the chrome never jitters.

## Layout

The canvas is full-bleed and fixed to the viewport; there is no page scroll and no docked column. Chrome is placed in four floating zones:

- **Top-centre:** the board island, 8px from the edges (max width viewport minus 16px). Left to right: board name (truncated at 14rem), counts separated by hairline seams, a vertical separator, the status pill and current step, the auto-send switch, Send with its Ctrl+Enter keycaps, and the board menu.
- **Bottom-left:** the collapsible Activity island, 300px wide, 8px from the left, lifted above tldraw's toolbar and capped so it clears the top island by 80px.
- **Bottom-centre:** tldraw's tool toolbar.
- **Top-left:** tldraw's menu zone (page menu, undo, redo, actions).

The agent's presence (cursor, tag, tether, 300px bubble) and the mark decorations live in screen space above the canvas and below the islands.

**Density** is compact: chrome text at 12-13px, controls 24-32px tall, island gaps of 8-12px with 14-16px inline padding. Spacing steps are 4, 6, 8, 12, 14 and 16px.

**Responsive behavior** progressively strips the top island rather than wrapping it: below 1280px the current step text hides; below 1024px counts hide, the auto-send label becomes screen-reader-only, and the Send keycaps disappear; below 640px the board name, separators and auto-send switch go, leaving the pill, Send and the menu (auto-send moves into the menu). Below tldraw's tablet breakpoint undo and redo move into the board menu too, so no third island stacks over the toolbar.

## Elevation & Depth

A hybrid: the canvas is flat, and the chrome floats. Islands sit above the ground with a single diffuse ambient shadow and a hand-drawn edge; cards on the canvas carry a softer shadow of their own. Depth signals "this is chrome over the table," never importance or state.

### Shadow Vocabulary
- **Island lift, dark** (`box-shadow: 0 6px 24px rgb(0 0 0 / 0.45), 0 1px 3px rgb(0 0 0 / 0.3)`): every island, the bubble, and menus.
- **Island lift, light** (`box-shadow: 0 6px 20px rgb(24 24 32 / 0.1), 0 1px 3px rgb(24 24 32 / 0.08)`): the same in paper mode.
- **Card rest, dark** (`box-shadow: 0 8px 22px rgb(0 0 0 / 0.4)`) and **light** (`box-shadow: 0 6px 18px rgb(20 40 60 / 0.1)`): agent cards on the canvas.
- **Pin halo** (`box-shadow: 0 0 0 2px var(--background), 0 2px 6px rgb(0 0 0 / 0.25)`): a ground-colored ring that cuts pins and badges out of whatever they sit on.
- **Cursor drop** (`filter: drop-shadow(0 2px 3px rgb(0 0 0 / 0.35))`): the agent's cursor.

### Named Rules
**The Floating Island Rule.** All chrome floats as islands with the island lift; nothing is docked to an edge and nothing else invents a new shadow.

## Shapes

The form language is "drawn, not machined."

- **Lopsided corners.** Every island, including tldraw's own toolbar, menu zone and style panel, shares one asymmetric radius (`rounded.island`). The speech bubble has a more pronounced asymmetric radius (`rounded.bubble`) with a tight lower-left corner pointing back at the cursor. Small hand-made pieces (Send, the agent tag, mark outlines) use `rounded.hand`.
- **Drawn edges.** Islands and agent cards draw their edge with a roughjs stroke (1.5-1.8px, roughness 1.3, bowing 1.2) instead of a CSS border. The wobble is seeded from a stable key (FNV-1a of the shape id or island name) and sizes round to whole pixels, so an edge keeps the same shape across renders and tabs. Island edges use Pencil Edge; the bubble and cards use their sky or tint edge.
- **Round tokens.** Pins, badges, queue pins, status pills, the switch, and timeline stations are fully round; they read as stickers on the drawing, not as panels.
- **Dashed means unsettled.** An open mark carries a 1.5px dashed pink outline at 75% opacity; an arriving agent shape starts with a 7/8 dashed outline that closes to solid.
- **Default shapes are drawn.** New tldraw shapes default to pink, the `draw` dash, and the `draw` font.

## Components

### Buttons
Few, warm, and decisive.
- **Shape:** hand radius (`rounded.hand`) on Send; ghost icon buttons use a 6px radius.
- **Send (primary):** Human Pink fill with Rosewood Ink text, 32px tall, 12px inline padding, semibold. While drafts exist it reads "Send" followed by a count badge (`send-count`: 20px tall, hand radius, Rosewood Ink at 15% behind a bold tabular numeral), never a dot-joined string; its accessible name is "Send N drafts". It carries its shortcut as two translucent keycaps (Ctrl, Enter) inside the button on wide screens, and reads "Sending…" while in flight. Disabled at 50% opacity when there is nothing to send, with a tooltip saying why.
- **Hover / Focus:** fill drops to 90%; focus shows a 3px sky ring at 60% (`ring`). Transitions cover color, background and box-shadow only.
- **Ghost icon:** 32px square (24px in the Activity header), transparent, Hover Slate on hover; used for the board menu ellipsis, the Activity collapse chevron, and the follow toggle.
- **Follow toggle:** a 24px ghost icon (Lucide ScanEye) with `aria-pressed`; when on it fills with Agent Sky at 18% and turns Agent Ink (`follow-toggle-on`). It sits between the "N earlier" toggle and the collapse chevron, which also keeps those two chevrons apart.
- **Text toggles:** inline 12px Dust text buttons with a rotating chevron ("2 earlier", "Thinking 2"), Chalk on hover.

### Chips
- **Status pill:** 24px tall, fully round, 12px semibold, a 6px current-color dot before the label (or a Lucide WifiOff / Unplug icon for offline and no agent). Tints at 15% of the status hue: sky for working, mint for listening, amber for offline, muted slate for idle and no agent. Each state has a tooltip explaining it.
- **Batch chip:** 11px medium Dust text on Muted Slate, fully round.
- **Keycaps:** 20px tall, 4px radius, Muted Slate with Dust text in Geist (not mono).

### Cards / Containers
- **Island:** Island Slate surface, island radius, island lift, a roughjs Pencil Edge stroke, 13px Geist body.
- **Agent card (signature):** 320px default width, 14px radius, 16px padding, a 28px header with a Lucide Bot icon and "agent" in 12px semibold tint ink, then markdown-lite body in Body Hand. Height grows to fit (96-960px); overflow fades out under a 28px mask and becomes scrollable while the card is being read. Four tints: sky (default), violet, green, grey.

### Inputs / Fields
- **Switch (auto-send):** 32 x 18.4px track, fully round; Field Edge when off, Agent Sky when on (handing initiative to the agent), with a Deep Harbor thumb when on. 3px sky focus ring.
- **Menus:** dropdowns are islands themselves (same radius, lift, and edge), min 11rem, 4px padding; items 6px/8px padding, 4px radius, Hover Slate on focus, checks and radio dots in Agent Ink.
- **Tooltips:** inverted (Chalk fill, Ink Slate text), 6px radius, 12px text, max 18rem, with an arrow. The agent cursor's tooltip widens to 20rem and sets the latest thinking note in full in Thinking Hand above a 70% "Double-click to follow the agent" line.
- **Hand note:** a line of Note Hand in Dust hanging 8px under the top island, centred, at most 340px wide, with a ground-colored text halo instead of a surface. It slides 4px down and fades in over 220ms. It carries short notices ("Stopped following the agent", 2.2s) and, for 6s after a Send no agent was listening for, where the marks went: "Sent 3 marks. They wait here until the agent checks in." ("…until an agent connects." when none has connected). It is `role="status"`.

### Navigation
There is no navigation chrome beyond tldraw's page menu. The board island is the masthead: board name in title weight, then counts with hairline seams.

### Agent Presence (signature)
The agent's body on the board. A 24px Lucide pointer filled Agent Sky with a drop shadow, a sky "agent" name tag in a hand radius, a thin sky tether, and a 300px speech-bubble island with a sky roughjs outline. The bubble holds the current step (Headline Hand, Bubble Step), the latest thinking note (Thinking Hand), an "N earlier notes" toggle, and a 4px progress bar (indeterminate sky sweep while working, full when the batch is done). When the focus shape is off-screen the bubble and tether hide and the tag becomes a button ("agent" + locate icon) that pans to it.

- **Acknowledgement:** from the moment the agent takes this tab's Send until it names a step or writes anything, the step line reads "Got it, N marks". It only appears once the server has handed the batch to the agent, so it never promises a reply that is not coming.
- **Done moment:** when the agent finishes a batch while the tab watches, the step line becomes a drawn mint tick and "All N done" ("Done" for one mark) for 2s, the cursor stays on the last mark it resolved, and only then does it fade to idle. No bigger flourish than that.
- **Hover and double-click:** hovering the cursor or its tag shows the latest thinking note in full; double-clicking toggles follow. While following, the tag carries a small ScanEye icon.
- **Follow:** with follow on, the camera eases to the agent's focus (700ms ease-in-out-cubic, keeping the zoom) whenever the focus lands outside the middle 80% of the viewport. Any other camera change (wheel, pinch, hand tool, a timeline jump) turns follow off with the hand note "Stopped following the agent".

- **Motion:** the cursor glides between targets over 700ms with an ease-out-expo curve; presence fades in over 200ms ease-out. Agent-made shapes enter as ghosts (opacity from 0.3) while their dashed outline closes over 600ms (`cubic-bezier(0.16, 1, 0.3, 1)`), staggered 120ms per shape in a burst. Under `prefers-reduced-motion` the glide jumps, the follow pan cuts, the dash animations stop, and the progress bar shows a static half-opacity fill.

### Mark Decorations (signature)
- **Open mark:** dashed pink outline plus a numbered 22px pin (island face, pink numeral) in queue order. Its ring is a single roughjs circle (2px, roughness 0.7, seeded by the mark id), so no two pins wobble alike. The ring turns sky while the agent works on that mark.
- **Resolved mark:** a 22px mint badge with a handwritten tick, one authored stroke instead of an icon; hovering shows "Resolved by agent." and the resolution note.
- **Drawn by hand (motion):** when marks are sent, from any tab, each pin fades its face in over 150ms while its ring draws itself on (stroke-dashoffset, 300ms, `cubic-bezier(0.33, 0.9, 0.4, 1)`), staggered 40ms per mark in the burst (eight steps at most). When a mark resolves, its tick writes itself in over 350ms the same way. Pins and badges that merely scroll into view are already drawn. Under `prefers-reduced-motion` the strokes appear whole and the tick fades in over 200ms.

### Activity Island (signature)
A collapsible 300px island. Header: "Activity", elapsed time, batch chip, an "N earlier" toggle, the follow toggle, and the collapse chevron. Body: a timeline spine (3px sky line) with 11px stations, filled sky when done and hollow (island face) for the current step; each done station is a row button that zooms to the shape it touched, with the tool name in mono Agent Ink. Below it, "Marks" shows queue pins (hand-drawn rings, pink, sky when working, mint with a handwritten tick when done, a sky halo when fresh; they draw in like the board pins) with an "N/M done" count, and a collapsible "Thinking" list in Thinking Hand. Collapsed, it shows the current step (or "Got it, N marks") and latest note in two lines.

### First-run Hint
On an empty page, centred: "Leave a mark for the agent" in Display Hand, then "Drop a note, circle anything, then press Ctrl+Enter." in the hand at 16px in Dust. A roughjs arrow (2px Human Pink at 85%, one shaft and a two-stroke open head, seeded) bows from under the text to just above tldraw's note tool, drawing itself in over 520ms after a 200ms beat and its head over the next 160ms. The arrow is left out when a panel (the Activity island, the style panel) sits in its path, as on phones, and the hint leaves with the first shape.

## Do's and Don'ts

### Do:
- **Do** keep the canvas full-bleed and put new chrome on a floating island with the island radius, island lift, and a roughjs edge (Pencil Edge, 1.5px).
- **Do** color by authorship: Human Pink for anything the human made or does (marks, pins, Send), Agent Sky for anything the agent is or does.
- **Do** set spoken lines in the hand font and controls, counts, and labels in Geist at 12-13px, with tabular numerals for live numbers.
- **Do** seed every hand-drawn edge from a stable key so it never re-wobbles on render.
- **Do** give every motion a reduced-motion fallback that keeps the state legible without movement.
- **Do** draw acknowledgements by hand (a ring drawn on, a tick written in) and keep them as small as the moment: no confetti, no sparkle, nothing that delays the loop.
- **Do** make every acknowledgement true: say "Got it" only after the agent has taken the batch, and say where the marks wait when nobody is listening.
- **Do** define both modes for every new token: dark first, then the paper counterpart.

### Don't:
- **Don't** dock a chat, activity, or inspector column that eats canvas width.
- **Don't** use pink for agent output or sky for human marks.
- **Don't** use mint or amber for anything except resolved/listening and connection-lost.
- **Don't** give an island a symmetric radius or a plain CSS border when it carries a drawn outline.
- **Don't** set buttons, counts, or menus in the hand font.
- **Don't** separate items in visible text with middle dots; use separate elements, badges, labelled segments or a divider.
- **Don't** load fonts or assets from a CDN; the board must work offline.
- **Don't** cover, restyle, or hide tldraw's "Get a license for production" watermark.

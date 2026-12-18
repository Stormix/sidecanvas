# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Developers working next to a coding agent (Claude Code or Codex, often inside T3 Code), confirmed 2026-12-15. They keep the board open in a browser or preview pane beside their agent session for hours. They sketch, annotate, and steer the agent's work visually instead of typing long chat messages.

## Product Purpose
sidecanvas is a shared whiteboard where the human and the coding agent work back and forth. The human leaves marks (sticky notes, pen circles, cross-outs, arrows, images) and presses Send. The agent wakes up, reads the marks and what they point at, replies on the board with cards, images, and arrows, and resolves each mark. Success means a conversation with the agent happens on the board, not in the chat, and a round trip feels as easy as pointing at something on a shared table.

## Positioning
The board belongs to both parties. Every shape knows whether the human or the agent made it. Human marks move through draft, open (sent), and resolved states. Marks are interpreted spatially: a circle around a card means "this one", an X means "not this". The agent is woken automatically when the human presses Send.

## Operating Context
- Runs locally: one board server per repo on 127.0.0.1, with the board saved to `.sidecanvas/board.json`.
- The UI is a tldraw 5.7 canvas in a browser tab or T3 Code's preview pane, usually sharing the screen with a terminal or agent chat.
- Agents talk to it through an MCP server and a CLI (`wait`, `watch`). A Claude Code plugin wakes the agent on every Send.

## Capabilities and Constraints
- Marks: draft, then open on Send (button or Ctrl/Cmd+Enter, optional auto-send), then resolved with a one-line note. Deletions are reported to the agent.
- Agent output: ✦ agent cards (markdown-lite), images, arrows, labelled frames, and a status line.
- Agent activity the UI must surface (confirmed 2026-12-15): live step/status, a thinking stream of short reasoning notes, a timeline of board actions that jumps to the shape, and the queue of open marks with per-mark progress.
- tldraw SDK license: development use by default; the "Get a license for production" watermark must stay visible and unmodified. No tldraw trademarks in branding.
- Must work offline: no CDN assets.

## Brand Commitments
- Name: sidecanvas.
- The user explicitly made these binding (2026-12-15):
  - an Excalidraw-like, hand-drawn look and feel;
  - dark mode as the default;
  - shadcn/ui as the component foundation for the UI chrome.
- Human marks read as pink and handwritten; agent output reads as the agent's own distinct voice.

## Evidence on Hand
- No testimonials, users, metrics, or press exist; don't invent any.

## Product Principles
1. The canvas is the conversation. Chrome serves the drawing surface and never competes with it.
2. Marks look made by hand. Losing the hand-drawn, sketchbook feel is the main failure the user named.
3. Always show what the agent is doing. The human should never wonder whether the agent heard them.
4. Every agent action is traceable to the mark it answers and the place it landed.

## Accessibility & Inclusion
No product-specific standard has been set. Keep WCAG AA contrast, especially in the default dark mode, and full keyboard reach for Send and the activity view.

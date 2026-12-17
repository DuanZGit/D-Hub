# d-deck (Decision Deck)

Turn decisions that need the user's input into a single interactive HTML page: cards, options, background, trade-offs, recommended choice, and a one-click copyable prompt back to the agent.

## Install

```bash
pi install npm:@duanz/pi-d-deck
```

The extension registers the `d_deck` tool. The model passes structured cards; the code renders the HTML with the bundled template (`assets/deck.py` + `assets/decision-deck-template.html`).

Output goes to `<cwd>/docs/<title>.html` (or an explicit `output` path), plus a sibling `.deck.md` shorthand source.

Flexible input: page-level `hero` / `record`, per-card `compare` tables, `subItems`, `image`, `gallery`, `links`, `macros`, `hideOther` / `hideIgnore`, and `rawLines`. When structured fields are not enough, pass the full `deck.py` shorthand spec in `rawSpec` — style, interactions and copy-prompt behavior still come from the template.

A standalone skill version lives in `skills/d-deck/` for agents without the extension.

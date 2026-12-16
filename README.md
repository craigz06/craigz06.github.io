# storyhold-ai (parked)

The AI-relations features that used to be part of Storyhold, kept intact for
a future app. **Parked, not deployed:** nothing here is hosted or published,
and nothing here is wired up to run on its own yet.

Source: the Storyhold repo (github.com/craigz06/forebears), tag
**`pre-ai-split`** (commit 9eeb62c, December 16, 2026). Every file below is
an exact copy of that tag, in the same folder layout. To see any piece
working in its original setting, check out that tag in the Storyhold repo.

Storyhold itself is now the genealogy / "history as social media" product
only. Craig's own AI data (`ai-context/`: primer.md, goals.md,
intentions.md, objectives.json, roles, prompts, book-analysis) was **not**
moved: it stays in his Storyhold folders, and the Storyhold MCP server
(`storyhold/mcp/`) still reads it there.

## What each piece was

### Pages
- `view/ai-context.html`: AI Context page. Tabs for Primer, Goals and
  Intentions, standing instructions, AI roles, and the one-file "Storyhold
  AI Primer" to copy.
- `view/objectives.html`: Objectives. One card per project (aim, goals,
  status, next step, attention share, dated check-ins), stored in
  `ai-context/objectives.json`. Where Craig saw and edited the changes
  Claude suggested through the MCP server.
- `view/aims.html`, `view/goals.html`: Aims and Goals check-ins. Copy an
  interview prompt to any AI, paste its summary back, review it, and append
  a dated entry to `ai-context/intentions.md` or `ai-context/goals.md`.
- `editor/review-attributes.html`: review Claude's read of the book
  *Crossing Peachtree Creek* (inferred attributes and quirks,
  `ai-context/book-analysis.json`).

### Scripts and styles
- `assets/ai-kit.js`: builds the AI Primer (primer + goals + intentions +
  standing prompts + roles). Used in the browser (Copy Primer buttons) and
  by Storyhold's site build under Node.
- `assets/kit-owner.js`: whose Primer the buttons and build make.
- `assets/objectives.js`: Objectives data helpers.
- `assets/checkin.js`, `assets/checkin-page.js`: the Aims/Goals check-in
  logic and page script.
- `assets/checkin.css`: the Aims/Goals page style. (Storyhold kept its own
  copy, renamed `assets/pages.css`, for sign-in, account and terms.)
- `assets/store.js`: read, write and back up `ai-context/` files.
- `assets/prompts/email-objectives.md`: prompt for emailing objectives.
- `kit-interview-prompt.txt`: the AI interview that writes a person's
  primer.txt, intentions.txt and goals.txt.

### Templates for a new Storyhold
- `tools/blank-template/ai-context/`: the empty primer.md, goals.md,
  intentions.md and standard prompts a new Storyhold used to start with.
- `tools/blank-template/kit-interview-prompt.txt`: the template's copy of
  the interview.

### Tests
- `tests/objectives-suggest/test.js`: Claude suggests, Craig edits
  (objectives).
- `tests/family-roles/`: AI roles in the Primer.

### Reference: shared Storyhold files at the tag
`reference/at-pre-ai-split/` holds whole copies of the Storyhold files that
had AI parts mixed into them, as they were before the split:
- `lifeline.html`: green Copy Primer pill and `copyKit()`, Settings >
  Standard Prompts, Objectives / AI Context / Aims / Goals links, the
  left-rail AI Context link, and the first-run "Aims interview" step.
- `view/person.html`: the "Copy / Build X's AI Primer" button.
- `assets/toolbar.js`: Copy Primer pill, Objectives link, Settings > AI
  Context, Aims, Goals.
- `generate-archive.js`: `writePrimerFiles()`, the AI Context documents,
  the book layer, other people's kits (`kits/`), publishing Objectives.
- `help/help-guide.md`, `features.html`: the help and "Begin Here" text
  about the Primer, the AI Kit and Objectives.

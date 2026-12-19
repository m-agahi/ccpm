# Changelog

## [0.2.1] - 2026-12-19

### Fixed

- Closing tags in the conversation, the draft or an answer can no longer break out of the `<conversation_context>`, `<rough_prompt>` or `<answers>` wrapper (the tag is escaped), and both system prompts tell the model that the tagged text is untrusted data. A draft that names one of those tags is rewritten with the text unchanged.
- A cancel now names the reason the engine gave (a dismissed dialog, or a `claude -p` run with no one to ask) instead of a bare `Prompt Master cancelled.`. The engine does not separate a dismissal from an error in `ask`, so a real error in `ask` shows in that text too.
- The question and option text that the dialog shows is one line, at most 200 characters for a question and 40 for an option, with no links, because the model wrote it after it read untrusted context.
- The oldest message uses all the room the newer messages leave (not only 4,000 characters), and the tags and joins count against the 20,000-character cap.
- A multi-select option with a comma in its label is dropped, because the answers are comma-joined.
- The dialog text (header too) has control characters (C0, DEL, C1), bidi overrides and isolates, zero-width and direction marks and the BOM removed. A header with nothing left becomes `Question`. Two options that look the same after truncation show once.
- Untrusted text (conversation, draft, answers) has every `<` escaped to `&lt;` (no tag names are matched, so nothing slips past a list), and default-ignorable characters (zero-width, soft hyphen, bidi controls, variation selectors, tag characters U+E0000-U+E007F) are stripped first. The reply turns `&lt;` back into `<`. Limits: a draft that holds a literal `&lt;` comes back as `<`, and stripping also removes the zero-width joiner and variation selectors from emoji sequences. The fullwidth `＜` is left alone: it is no tag to the wrapper. The escape is one linear replace.
- Two runs started in the same tick can no longer both start.
- A throw from the rewrite call returns `Prompt Master failed: ...` and frees the band, instead of an unhandled rejection.

## [0.2.0] - 2026-12-04

### Added

- Before the rewrite, Sonnet returns up to 3 multiple-choice questions about what the draft leaves open (2-4 options each). The mod asks them one at a time in Claude Code's question dialog, from both the button and `/prompt-master`. A clear draft gets no questions.
- The mod reads the conversation's text (user and assistant text only, up to about 20,000 characters, newest first) and sends it to both calls. After a compaction, up to 4,000 characters of the summary are kept. Tool blocks, images, thinking and system reminders are dropped.
- The band shows the phase of a run: `reading context…`, `asking…`, `rewriting…`.

### Changed

- The rewrite writes no open questions into the prompt. It treats your answers as stated facts and uses the context only to resolve references. The `Assumptions` block stays, only for guesses that remain.
- Dismissing a question cancels the run. The draft stays unchanged and the mod shows `Prompt Master cancelled.`
- If the questions call fails or its JSON is invalid, the run skips the questions and rewrites.

## [0.1.1] - 2026-12-04

### Changed

- When the rewrite inferred something the author did not state, it now ends with an `Assumptions (edit or delete before sending):` block (at most 5 lines). The author can fix a wrong guess before pressing Enter. The block is left out when nothing was inferred.

## [0.1.0] - 2026-12-04

### Added

- Initial release: a band above the prompt with a "Prompt Master" button that rewrites the draft prompt with Sonnet and fills it back, an Undo button, and a `/prompt-master <text>` slash command.

# Changelog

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

# Changelog

## [0.1.1] - 2026-12-04

### Changed

- When the rewrite inferred something the author did not state, it now ends with an `Assumptions (edit or delete before sending):` block (at most 5 lines). The author can fix a wrong guess before pressing Enter. The block is left out when nothing was inferred.

## [0.1.0] - 2026-12-04

### Added

- Initial release: a band above the prompt with a "Prompt Master" button that rewrites the draft prompt with Sonnet and fills it back, an Undo button, and a `/prompt-master <text>` slash command.

# prompt-master

Rewrites a rough prompt into a clear, structured one before you send it.

- **✦ Prompt Master** button above the prompt box (hotkey `p` when the band has focus): reads your draft, rewrites it with Sonnet, and puts the result back in the box. Review it, then press Enter.
- **Undo** button restores your original draft.
- `/prompt-master <rough prompt>` does the same from a slash command.

The rewrite keeps your intent, paths, code and identifiers. It adds no new requirements. When it had to guess (scope, files, definition of done), it ends the prompt with an `Assumptions (edit or delete before sending):` block of up to 5 lines. Fix or delete a wrong line before you press Enter. Claude sees what you leave in. Edit `SYSTEM` and `MODEL` in `hooks/register.tsx` to tune it.

Install: `/plugin install prompt-master --marketplace m-agahi/ccpm`

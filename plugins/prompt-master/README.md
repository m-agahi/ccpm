# prompt-master

Rewrites a rough prompt into a clear, structured one before you send it.

- **✦ Prompt Master** button above the prompt box (hotkey `p` when the band has focus): reads your draft, rewrites it with Sonnet, and puts the result back in the box. Review it, then press Enter.
- **Undo** button restores your original draft.
- `/prompt-master <rough prompt>` does the same from a slash command.

The rewrite keeps your intent, paths, code and identifiers. It adds no new requirements. Edit `SYSTEM` and `MODEL` in `hooks/register.tsx` to tune it.

Install: `/plugin install prompt-master --marketplace m-agahi/ccpm`

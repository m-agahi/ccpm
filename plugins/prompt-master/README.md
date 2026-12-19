# prompt-master

Rewrites a rough prompt into a clear, structured one before you send it.

- **✦ Prompt Master** button above the prompt box (hotkey `p` when the band has focus): reads your draft, asks what it must, rewrites it with Sonnet, and puts the result back in the box. Review it, then press Enter.
- **Undo** button restores your original draft.
- `/prompt-master <rough prompt>` does the same from a slash command.

## How a run works

1. **Context.** It reads the conversation's text: the user and assistant messages that the next request is built from. After a compaction, the compaction summary is part of that text. It keeps only text. It drops tool calls, tool results, images, thinking and `<system-reminder>` blocks. It keeps the newest messages up to about 20,000 characters, and it keeps up to 4,000 characters of the oldest message (the summary after a compaction). If the read fails, the run goes on with no context.
2. **Questions.** Sonnet reads the draft and the context, and returns at most 3 multiple-choice questions about decisions that only you can make. A clear draft gets no questions. Each question opens in Claude Code's question dialog, one at a time. Pick an option, or type your own answer under "Other".
3. **Rewrite.** Sonnet rewrites the draft. Your answers count as stated facts. The context is used only to resolve references such as "that bug" or "the PR", never to add requirements. The rewritten prompt holds no open questions. When the rewrite still had to guess (scope, files, definition of done), it ends with an `Assumptions (edit or delete before sending):` block of up to 5 lines. Fix or delete a wrong line before you press Enter. Claude sees what you leave in.

The band shows the phase while a run is in progress (`reading context…`, `asking…`, `rewriting…`). Only one run is in progress at a time.

**Cancel.** Dismiss a question to stop the run. Your draft stays as it was, and the mod shows `Prompt Master cancelled` with the reason the engine gave

**Untrusted text.** The conversation, the draft and your answers are wrapped in tags. Before they are sent, every `<` in them becomes `&lt;` and invisible characters (zero-width, soft hyphen, bidi controls, variation selectors, tag characters) are removed, so nothing inside can close a wrapper. The model is told the tagged text is data, not instructions. `&lt;` is turned back into `<` in the rewritten prompt, so a draft that holds a literal `&lt;` comes back as `<`, and emoji joined with a zero-width joiner lose the joiner. The questions come from a model that read that text, so the dialog shows them as one line of bounded length with no links.

**Fallbacks.** If the questions call fails or returns something that is not valid JSON, the run skips the questions and rewrites. There is no one to ask in a `claude -p` run, so `/prompt-master` cancels there when the draft gets questions.

**Privacy and cost.** Each run sends the draft and up to about 20,000 characters of the conversation's text to Sonnet, two times: once for the questions and once for the rewrite. Both calls use low effort. The questions call is capped at 800 output tokens.

Edit `SYSTEM`, `QUESTIONS_SYSTEM` and `MODEL` in `hooks/register.tsx` to tune it.

Install: `/plugin install prompt-master --marketplace m-agahi/ccpm`

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

type Api = EngineInterface

import type { Status } from '../types'

const status = atom({ plugin: 'prompt-master', key: 'status' } as const, 'idle' as Status)
const original = atom({ plugin: 'prompt-master', key: 'original' } as const, null as string | null)

const MODEL = 'sonnet'

const SYSTEM = `You rewrite a developer's rough prompt for Claude Code into a better prompt.
Rules:
- Keep the author's intent, scope and voice. Do not add requirements they did not ask for.
- Fix spelling and grammar. Make the goal explicit in the first sentence.
- Add structure only where it helps: context, the task, constraints, the expected output, how to verify done.
- Keep file paths, code, commands, identifiers, URLs and @mentions exactly as written.
- If something is ambiguous, keep it open as a short question in the prompt; never invent facts.
- Questions are for things the author must decide. Assumptions are for things you guessed. Never put the same point in both.
- Keep it concise. A one-line ask stays short.
- If your rewrite inferred anything the author did not state (scope, target files, intent, constraints, the definition of done), end the rewritten prompt with this block, exactly:
Assumptions (edit or delete before sending):
- <one assumption per line>
At most 5 lines, one assumption per line. Omit the block entirely when nothing was inferred. A short, clear one-line ask stays one line with no block. The block is part of the prompt text.
Reply with the rewritten prompt only: no preamble, no quotes, no code fence around it.`

async function rewrite($: Api, text: string): Promise<string> {
  if ((await read($, status)) === 'busy') return 'A rewrite is already running.'
  await update($, status, () => 'busy')
  try {
    const r = await $.model.complete({
      model: MODEL,
      system: SYSTEM,
      prompt: `<rough_prompt>\n${text}\n</rough_prompt>`,
      maxTokens: 2048,
      effort: 'low',
      timeoutMs: 60000,
    })
    if (!r.isAnswered) return `Prompt Master failed: ${r.reason}`
    const better = r.text.trim()
    await update($, original, () => text)
    const filled = await $.prompt.fill({ text: better, mode: 'replace' })
    return filled.isFilled ? 'Prompt rewritten. Review it, then press Enter.' : better
  } finally {
    await update($, status, () => 'idle')
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-master',
      description: 'Rewrite a rough prompt (args, or the current draft) into a better one',
    })
    return next(e)
  })

  on('command.run', { command: 'prompt-master' }, async ($, e) => {
    const text = e.args.trim()
    if (!text) return { text: 'Usage: /prompt-master <rough prompt>, or press the ✦ Prompt Master button.' }
    return { text: await rewrite($, text) }
  })

  on('prompt.submit', async ($, e, next) => {
    await update($, original, () => null)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const busy = (await read($, status)) === 'busy'
    const before = await read($, original)

    return (
      <Box>
        {busy ? (
          <Text dimColor>✦ Prompt Master: rewriting…</Text>
        ) : (
          <Button
            key="master"
            label="✦ Prompt Master"
            hotkey="p"
            onPress={async () => {
              const { text } = await $.prompt.read()
              if (!text.trim()) return $.ui.toast('Type a rough prompt first.')
              $.ui.toast(await rewrite($, text))
            }}
          />
        )}
        {!busy && before !== null ? (
          <Button
            key="undo"
            label="Undo"
            hotkey="u"
            onPress={async () => {
              await $.prompt.fill({ text: before, mode: 'replace' })
              await update($, original, () => null)
            }}
          />
        ) : null}
      </Box>
    )
  })
}

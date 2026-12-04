import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

type Api = EngineInterface

import type { Status } from '../types'

const status = atom({ plugin: 'prompt-master', key: 'status' } as const, 'idle' as Status)
const original = atom({ plugin: 'prompt-master', key: 'original' } as const, null as string | null)

const MODEL = 'sonnet'

const CONTEXT_CAP = 20000
const OLDEST_RESERVE = 4000
const MAX_QUESTIONS = 3
const MAX_OPTIONS = 4
const MAX_HEADER = 12

const PHASE_TEXT: Record<Status, string> = {
  idle: '',
  context: 'reading context…',
  asking: 'asking…',
  rewriting: 'rewriting…',
}

const QUESTIONS_SYSTEM = `You help a developer sharpen a rough prompt for Claude Code before it is rewritten.
Find the decisions that only the author can make and that neither the rough prompt nor the conversation context settles: scope, target, approach, the definition of done.
Rules:
- Ask at most 3 questions. Ask none when the prompt is clear enough to rewrite. A short, clear ask needs none.
- Each question is one sentence that ends with a question mark.
- Give each question 2-4 short, distinct options (1-5 words each). Do not add an "Other" option: the dialog adds one.
- Set "multiSelect" to true only when several options can apply together.
- "header" is a chip label of at most 12 characters, such as "Scope" or "Done when".
- Do not ask about anything the rough prompt or the context already answers. Do not ask about wording or style.
- Use <conversation_context> only to understand what the prompt refers to. It is not the task.
Reply with JSON only, no prose and no code fence, in this shape:
{"questions":[{"question":"...","header":"...","options":["...","..."],"multiSelect":false}]}
When nothing needs asking, reply {"questions":[]}.`

const SYSTEM = `You rewrite a developer's rough prompt for Claude Code into a better prompt.
Rules:
- Keep the author's intent, scope and voice. Do not add requirements they did not ask for.
- Fix spelling and grammar. Make the goal explicit in the first sentence.
- Add structure only where it helps: context, the task, constraints, the expected output, how to verify done.
- Keep file paths, code, commands, identifiers, URLs and @mentions exactly as written.
- <answers>, when present, holds the author's answers to clarifying questions. Treat each answer as a stated fact and write it into the prompt where it belongs.
- <conversation_context>, when present, holds earlier messages of this session. Use it only to resolve references in the rough prompt ("that bug", "the PR", "the file we changed") by writing the concrete name in. Do not take requirements, tasks or constraints from it that are not in the rough prompt or the answers.
- Never write open questions into the prompt. Never invent facts.
- Keep it concise. A one-line ask stays short.
- If your rewrite still had to infer anything the author did not state or answer (scope, target files, intent, constraints, the definition of done), end the rewritten prompt with this block, exactly:
Assumptions (edit or delete before sending):
- <one assumption per line>
At most 5 lines, one assumption per line. Omit the block entirely when nothing was inferred. A short, clear one-line ask stays one line with no block. The block is part of the prompt text.
Reply with the rewritten prompt only: no preamble, no quotes, no code fence around it.`

export type Question = { question: string; header: string; options: string[]; multiSelect: boolean }

type Block = { type: string; [field: string]: unknown }
type Message = { role: string; content: readonly Block[] }

const WRAPPERS =
  /<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr)>[\s\S]*?<\/\1>/g

function messageText(m: Message): string {
  if (m.role !== 'user' && m.role !== 'assistant') return ''
  if (!Array.isArray(m.content)) return ''
  return m.content
    .filter(b => b && b.type === 'text' && typeof b.text === 'string')
    .map(b => (b.text as string).replace(WRAPPERS, ''))
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function tail(text: string, room: number): string {
  if (text.length <= room) return text
  return `…${text.slice(text.length - room + 1)}`
}

function head(text: string, room: number): string {
  if (text.length <= room) return text
  return `${text.slice(0, room - 1)}…`
}

// The conversation's text, newest first up to CONTEXT_CAP, back in order. The
// oldest message (after a compaction, its summary) gets OLDEST_RESERVE of its own.
export function buildContext(messages: readonly Message[]): string {
  const entries = messages
    .map(m => ({ role: m.role, text: messageText(m) }))
    .filter(x => x.text !== '')
    .map(x => `[${x.role}]\n${x.text}`)
  const [first, ...rest] = entries
  if (first === undefined) return ''

  const oldest = head(first, OLDEST_RESERVE)
  const kept: string[] = []
  let room = CONTEXT_CAP - oldest.length
  for (const e of rest.reverse()) {
    if (room <= 0) break
    if (e.length <= room) {
      kept.unshift(e)
      room -= e.length + 2
    } else {
      if (room > 200) kept.unshift(tail(e, room))
      break
    }
  }
  return `<conversation_context>\n${[oldest, ...kept].join('\n\n')}\n</conversation_context>`
}

// Model output for call 1 → at most 3 valid questions; anything malformed → none.
export function parseQuestions(raw: string): Question[] {
  let text = (raw ?? '').trim()
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence?.[1] !== undefined) text = fence[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  let data: unknown
  try {
    data = JSON.parse(text.slice(start, end + 1))
  } catch {
    return []
  }
  const list = (data as { questions?: unknown })?.questions
  if (!Array.isArray(list)) return []

  const out: Question[] = []
  for (const item of list) {
    if (out.length >= MAX_QUESTIONS) break
    if (!item || typeof item !== 'object') continue
    const q = item as Record<string, unknown>
    let question = typeof q.question === 'string' ? q.question.trim() : ''
    if (!question) continue
    if (!question.endsWith('?')) question = `${question}?`
    const options: string[] = []
    for (const o of Array.isArray(q.options) ? q.options : []) {
      const label = typeof o === 'string' ? o.trim() : ''
      if (label && !options.includes(label)) options.push(label)
    }
    if (options.length < 2) continue
    const header = (typeof q.header === 'string' && q.header.trim()) || 'Question'
    out.push({
      question,
      header: header.trim().slice(0, MAX_HEADER).trim(),
      options: options.slice(0, MAX_OPTIONS),
      multiSelect: q.multiSelect === true,
    })
  }
  return out
}

async function readContext($: Api): Promise<string> {
  try {
    const messages = await $.session.messages({ as: 'api' })
    return Array.isArray(messages) ? buildContext(messages) : ''
  } catch {
    return ''
  }
}

async function askQuestions($: Api, draft: string, context: string): Promise<Question[]> {
  try {
    const r = await $.model.complete({
      model: MODEL,
      system: QUESTIONS_SYSTEM,
      prompt: `${context ? `${context}\n\n` : ''}<rough_prompt>\n${draft}\n</rough_prompt>`,
      maxTokens: 800,
      effort: 'low',
      timeoutMs: 30000,
    })
    return r.isAnswered ? parseQuestions(r.text) : []
  } catch {
    return []
  }
}

export const CANCELLED = 'Prompt Master cancelled.'

type Outcome = { kind: 'done' | 'cancelled' | 'busy' | 'failed'; text: string }

async function rewrite($: Api, text: string): Promise<Outcome> {
  if ((await read($, status)) !== 'idle') return { kind: 'busy', text: 'A rewrite is already running.' }
  await update($, status, () => 'context')
  try {
    const context = await readContext($)
    const questions = await askQuestions($, text, context)

    const answers: { question: string; answer: string }[] = []
    if (questions.length > 0) await update($, status, () => 'asking')
    for (const q of questions) {
      try {
        const answer = await $.ui.ask(q.question, {
          options: q.options,
          header: q.header,
          ...(q.multiSelect ? { multiSelect: true as const } : {}),
        })
        answers.push({ question: q.question, answer })
      } catch {
        return { kind: 'cancelled', text: CANCELLED }
      }
    }

    await update($, status, () => 'rewriting')
    const answerBlock = answers.length
      ? `\n\n<answers>\n${answers.map(a => `Q: ${a.question}\nA: ${a.answer}`).join('\n\n')}\n</answers>`
      : ''
    const r = await $.model.complete({
      model: MODEL,
      system: SYSTEM,
      prompt: `${context ? `${context}\n\n` : ''}<rough_prompt>\n${text}\n</rough_prompt>${answerBlock}`,
      maxTokens: 2048,
      effort: 'low',
      timeoutMs: 60000,
    })
    if (!r.isAnswered) return { kind: 'failed', text: `Prompt Master failed: ${r.reason}` }
    const better = r.text.trim()
    await update($, original, () => text)
    const filled = await $.prompt.fill({ text: better, mode: 'replace' })
    return { kind: 'done', text: filled.isFilled ? 'Prompt rewritten. Review it, then press Enter.' : better }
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
    return { text: (await rewrite($, text)).text }
  })

  on('prompt.submit', async ($, e, next) => {
    await update($, original, () => null)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const phase = await read($, status)
    const busy = phase !== 'idle'
    const before = await read($, original)

    return (
      <Box>
        {busy ? (
          <Text dimColor>✦ Prompt Master: {PHASE_TEXT[phase]}</Text>
        ) : (
          <Button
            key="master"
            label="✦ Prompt Master"
            hotkey="p"
            onPress={async () => {
              const { text } = await $.prompt.read()
              if (!text.trim()) return $.ui.toast('Type a rough prompt first.')
              $.ui.toast((await rewrite($, text)).text)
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

import { expect, test } from 'claude-code/testing'
import { buildContext, parseQuestions } from './register'

const BAND = { plugin: 'prompt-master', surface: 'terminal', component: 'AbovePrompt', props: {} } as const
const USAGE = { input_tokens: 1, output_tokens: 1 }
const answered = (text: string) => ({ value: { isAnswered: true, text, usage: USAGE } })
const isQuestionsCall = (system: string) => system.includes('"questions"')

test('the button rewrites the draft and Undo puts it back', async ($, on) => {
  const filled: string[] = []
  let asked = ''
  on('prompt.read', () => ({ value: { text: 'fix the thing in auth its broke', cursor: 0 } }))
  on('model.complete', (_, e) => {
    if (isQuestionsCall(e.system)) return answered('{"questions":[]}')
    asked = e.prompt
    return answered('  Fix the bug in the auth module.  ')
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(asked).toContain('fix the thing in auth its broke')
  expect(filled).toEqual(['Fix the bug in the auth module.'])

  await ui.press({ key: 'undo' })
  expect(filled).toEqual(['Fix the bug in the auth module.', 'fix the thing in auth its broke'])
  await ui.unmount()
})

test('an empty draft calls no model', async ($, on) => {
  let calls = 0
  on('prompt.read', () => ({ value: { text: '   ', cursor: 0 } }))
  on('model.complete', () => {
    calls += 1
    return answered('x')
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(calls).toBe(0)
  await ui.unmount()
})

test('the rewrite system prompt keeps the Assumptions block and forbids open questions', async ($, on) => {
  let system = ''
  on('prompt.read', () => ({ value: { text: 'fix auth', cursor: 0 } }))
  on('model.complete', (_, e) => {
    if (isQuestionsCall(e.system)) return answered('{"questions":[]}')
    system = e.system
    return answered('x')
  })
  on('prompt.fill', (_, e) => ({ isFilled: true, text: e.text, cursor: e.text.length }))

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(system).toContain('Assumptions (edit or delete before sending):\n- <one assumption per line>')
  expect(system).toContain('Omit the block entirely when nothing was inferred')
  expect(system).toContain('At most 5 lines')
  expect(system).toContain('Never write open questions into the prompt')
  expect(system).toContain('Treat each answer as a stated fact')
  expect(system).toContain('Use it only to resolve references')
  expect(system).not.toContain('keep it open as a short question')
  await ui.unmount()
})

test('the rewrite keeps the Assumptions block the model returns', async ($, on) => {
  const out =
    'Fix the login bug in src/auth.ts.\n\nAssumptions (edit or delete before sending):\n- Only src/auth.ts is in scope.\n- Done means the login test passes.'
  const filled: string[] = []
  on('prompt.read', () => ({ value: { text: 'fix login', cursor: 0 } }))
  on('model.complete', (_, e) => (isQuestionsCall(e.system) ? answered('{"questions":[]}') : answered(`${out}\n`)))
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })

  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(filled).toEqual([out])
  await ui.unmount()
})

// ---- context ----

test('buildContext keeps only user and assistant text and drops tool blocks, images, thinking and reminders', () => {
  const ctx = buildContext([
    { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nCLAUDE.md rules\n</system-reminder>' }] },
    { role: 'user', content: [{ type: 'text', text: 'please fix the login bug' }, { type: 'image', source: {} }] },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'secret thoughts' },
        { type: 'text', text: 'Looking at src/auth.ts.' },
        { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/x' } },
      ],
    },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'FILE BODY' }] },
    { role: 'user', content: [{ type: 'text', text: 'ok <system-reminder>noise</system-reminder>go on' }] },
  ])
  expect(ctx).toContain('<conversation_context>')
  expect(ctx).toContain('</conversation_context>')
  expect(ctx).toContain('please fix the login bug')
  expect(ctx).toContain('Looking at src/auth.ts.')
  expect(ctx).toContain('ok go on')
  expect(ctx).not.toContain('CLAUDE.md rules')
  expect(ctx).not.toContain('noise')
  expect(ctx).not.toContain('secret thoughts')
  expect(ctx).not.toContain('FILE BODY')
  expect(ctx).not.toContain('file_path')
  expect(ctx.indexOf('please fix the login bug')).toBeLessThan(ctx.indexOf('ok go on'))
})

test('buildContext applies the cap, keeps the newest, and still keeps the oldest message (the compaction summary)', () => {
  const summary = 'This session is being continued from a previous conversation. SUMMARY-MARK'
  const msgs = [{ role: 'user' as const, content: [{ type: 'text', text: summary }] }]
  for (let i = 0; i < 60; i += 1) {
    msgs.push({ role: i % 2 ? ('user' as const) : ('assistant' as const), content: [{ type: 'text', text: `M${i}-${'x'.repeat(1000)}` }] })
  }
  const ctx = buildContext(msgs)
  expect(ctx.length).toBeLessThan(21000)
  expect(ctx).toContain('SUMMARY-MARK')
  expect(ctx).toContain('M59-')
  expect(ctx).not.toContain('M10-')
  expect(ctx.indexOf('SUMMARY-MARK')).toBeLessThan(ctx.indexOf('M59-'))
})

test('buildContext returns an empty string for no usable text', () => {
  expect(buildContext([])).toBe('')
  expect(buildContext([{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'y' }] }])).toBe('')
})

test('the conversation context reaches both model calls', async ($, on) => {
  const prompts: string[] = []
  on('session.messages', () => ({ value: [{ role: 'user', content: [{ type: 'text', text: 'the bug is in src/pay.ts' }] }] }))
  on('prompt.read', () => ({ value: { text: 'fix that bug', cursor: 0 } }))
  on('model.complete', (_, e) => {
    prompts.push(e.prompt)
    return isQuestionsCall(e.system) ? answered('{"questions":[]}') : answered('Fix the bug in src/pay.ts.')
  })
  on('prompt.fill', (_, e) => ({ isFilled: true, text: e.text, cursor: e.text.length }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(prompts.length).toBe(2)
  for (const p of prompts) expect(p).toContain('<conversation_context>')
  for (const p of prompts) expect(p).toContain('the bug is in src/pay.ts')
  await ui.unmount()
})

test('a failed messages call still rewrites, with no context', async ($, on) => {
  const prompts: string[] = []
  const filled: string[] = []
  on('prompt.read', () => ({ value: { text: 'fix auth', cursor: 0 } }))
  on('model.complete', (_, e) => {
    prompts.push(e.prompt)
    return isQuestionsCall(e.system) ? answered('{"questions":[]}') : answered('Fix auth.')
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(filled).toEqual(['Fix auth.'])
  for (const p of prompts) expect(p).not.toContain('<conversation_context>')
  await ui.unmount()
})

// ---- question parsing ----

test('parseQuestions reads fenced JSON', () => {
  const qs = parseQuestions('```json\n{"questions":[{"question":"Which file?","header":"File","options":["a.ts","b.ts"],"multiSelect":false}]}\n```')
  expect(qs).toEqual([{ question: 'Which file?', header: 'File', options: ['a.ts', 'b.ts'], multiSelect: false }])
})

test('parseQuestions returns none for invalid JSON', () => {
  expect(parseQuestions('not json at all')).toEqual([])
  expect(parseQuestions('{"questions": [ {')).toEqual([])
  expect(parseQuestions('{"questions":"nope"}')).toEqual([])
  expect(parseQuestions('')).toEqual([])
})

test('parseQuestions clamps to 3 questions, 4 options and a 12-character header', () => {
  const q = (n: number) => ({ question: `Q${n}?`, header: 'A very long header text', options: ['1', '2', '3', '4', '5', '6'], multiSelect: false })
  const qs = parseQuestions(JSON.stringify({ questions: [q(1), q(2), q(3), q(4), q(5)] }))
  expect(qs.length).toBe(3)
  for (const x of qs) {
    expect(x.options.length).toBe(4)
    expect(x.header.length).toBeLessThanOrEqual(12)
  }
})

test('parseQuestions adds a missing question mark, dedupes labels and drops a question left with fewer than 2', () => {
  const qs = parseQuestions(
    JSON.stringify({
      questions: [
        { question: 'Which scope', header: 'Scope', options: [' api ', 'api', 'ui'], multiSelect: 'yes' },
        { question: 'Only one?', header: 'One', options: ['x', 'x', ' '] },
        { question: '', header: 'Empty', options: ['a', 'b'] },
      ],
    }),
  )
  expect(qs).toEqual([{ question: 'Which scope?', header: 'Scope', options: ['api', 'ui'], multiSelect: false }])
})

// ---- asking ----

test('zero questions: no ask call is made', async ($, on) => {
  let asks = 0
  on('prompt.read', () => ({ value: { text: 'fix auth', cursor: 0 } }))
  on('model.complete', (_, e) => (isQuestionsCall(e.system) ? answered('{"questions":[]}') : answered('Fix auth.')))
  on('tool.call', { tool: 'AskUserQuestion' }, () => {
    asks += 1
    return { deny: 'should not be asked' }
  })
  on('prompt.fill', (_, e) => ({ isFilled: true, text: e.text, cursor: e.text.length }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(asks).toBe(0)
  await ui.unmount()
})

const TWO_QUESTIONS = JSON.stringify({
  questions: [
    { question: 'Which module?', header: 'Module', options: ['auth', 'billing'], multiSelect: false },
    { question: 'Which checks?', header: 'Done when', options: ['unit tests', 'e2e', 'lint'], multiSelect: true },
  ],
})

test('the answers reach the rewrite call, asked one at a time with header and multiSelect', async ($, on) => {
  const asked: { question: string; header: string; labels: string[]; multiSelect: boolean }[] = []
  let rewritePrompt = ''
  const filled: string[] = []
  on('prompt.read', () => ({ value: { text: 'fix it', cursor: 0 } }))
  on('model.complete', (_, e) => {
    if (isQuestionsCall(e.system)) return answered(TWO_QUESTIONS)
    rewritePrompt = e.prompt
    return answered('Fix the auth module; done when unit tests and lint pass.')
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const q = e.questions[0]
    asked.push({ question: q.question, header: q.header, labels: q.options.map(o => o.label), multiSelect: q.multiSelect })
    const answer = q.question === 'Which module?' ? 'auth' : 'unit tests, lint'
    return { result: { questions: e.questions, answers: { [q.question]: answer } } }
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(asked).toEqual([
    { question: 'Which module?', header: 'Module', labels: ['auth', 'billing'], multiSelect: false },
    { question: 'Which checks?', header: 'Done when', labels: ['unit tests', 'e2e', 'lint'], multiSelect: true },
  ])
  expect(rewritePrompt).toContain('<answers>')
  expect(rewritePrompt).toContain('Which module?')
  expect(rewritePrompt).toContain('auth')
  expect(rewritePrompt).toContain('unit tests, lint')
  expect(filled).toEqual(['Fix the auth module; done when unit tests and lint pass.'])
  await ui.unmount()
})

test('cancel on question 2: no rewrite, the draft is unchanged, and the user is told', async ($, on) => {
  let modelCalls = 0
  let asks = 0
  const filled: string[] = []
  const toasts: string[] = []
  on('prompt.read', () => ({ value: { text: 'fix it', cursor: 0 } }))
  on('model.complete', () => {
    modelCalls += 1
    return answered(TWO_QUESTIONS)
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asks += 1
    if (asks === 2) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [e.questions[0].question]: 'auth' } } }
  })
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(asks).toBe(2)
  expect(modelCalls).toBe(1)
  expect(filled).toEqual([])
  expect(toasts).toEqual(['Prompt Master cancelled.'])
  expect(await ui.find({ key: 'undo' })).toBeUndefined()
  expect(await ui.find({ key: 'master' })).toBeDefined()
  await ui.unmount()
})

test('the slash command asks too and reports a cancel', async ($, on) => {
  on('model.complete', () => answered(TWO_QUESTIONS))
  on('tool.call', { tool: 'AskUserQuestion' }, () => ({ deny: 'dismissed' }))
  const r = await $.command.run({ command: 'prompt-master', args: 'fix it' })
  expect(r).toEqual({ text: 'Prompt Master cancelled.' })
})

test('a failed questions call skips the questions and still rewrites', async ($, on) => {
  const filled: string[] = []
  on('prompt.read', () => ({ value: { text: 'fix auth', cursor: 0 } }))
  on('model.complete', (_, e) =>
    isQuestionsCall(e.system) ? { value: { isAnswered: false, reason: 'timeout' } } : answered('Fix auth.'),
  )
  on('prompt.fill', (_, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(filled).toEqual(['Fix auth.'])
  await ui.unmount()
})

test('the questions call is bounded: low effort, about 800 tokens, a timeout', async ($, on) => {
  const calls: { maxTokens?: number; effort?: string; timeoutMs?: number; q: boolean }[] = []
  on('prompt.read', () => ({ value: { text: 'fix auth', cursor: 0 } }))
  on('model.complete', (_, e) => {
    calls.push({ maxTokens: e.maxTokens, effort: e.effort, timeoutMs: e.timeoutMs, q: isQuestionsCall(e.system) })
    return isQuestionsCall(e.system) ? answered('{"questions":[]}') : answered('Fix auth.')
  })
  on('prompt.fill', (_, e) => ({ isFilled: true, text: e.text, cursor: e.text.length }))
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(calls.length).toBe(2)
  expect(calls[0]).toEqual({ maxTokens: 800, effort: 'low', timeoutMs: 30000, q: true })
  expect(calls[1].effort).toBe('low')
  expect(calls[1].q).toBe(false)
  await ui.unmount()
})

test('the busy guard refuses a second run while one is in flight', async ($, on) => {
  let second: unknown
  on('model.complete', async (_, e) => {
    if (isQuestionsCall(e.system)) {
      second = await $.command.run({ command: 'prompt-master', args: 'another' })
      return answered('{"questions":[]}')
    }
    return answered('Fix auth.')
  })
  on('prompt.fill', (_, e) => ({ isFilled: true, text: e.text, cursor: e.text.length }))
  const r = await $.command.run({ command: 'prompt-master', args: 'fix auth' })
  expect(second).toEqual({ text: 'A rewrite is already running.' })
  expect(r).toEqual({ text: 'Prompt rewritten. Review it, then press Enter.' })
})

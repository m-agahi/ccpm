import { expect, test } from 'claude-code/testing'

const BAND = { plugin: 'prompt-master', surface: 'terminal', component: 'AbovePrompt', props: {} } as const

test('the button rewrites the draft and Undo puts it back', async ($, on) => {
  const filled: string[] = []
  let asked = ''
  on('prompt.read', () => ({ value: { text: 'fix the thing in auth its broke', cursor: 0 } }))
  on('model.complete', (_, e) => {
    asked = e.prompt
    return { value: { isAnswered: true, text: '  Fix the bug in the auth module.  ', usage: { input_tokens: 1, output_tokens: 1 } } }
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
    return { value: { isAnswered: true, text: 'x', usage: { input_tokens: 1, output_tokens: 1 } } }
  })
  const ui = await $.ui.mount(BAND)
  await ui.press({ key: 'master' })
  expect(calls).toBe(0)
  await ui.unmount()
})

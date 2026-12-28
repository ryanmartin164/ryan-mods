import { expect, mock, test } from 'claude-code/testing'

const typed = (args: string) =>
  ({ command: 'autocorrect', args, origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } }) as const

test('/autocorrect turns it off and on and keeps a word list', async ($, on) => {
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'autocorrect' } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const say = async (args: string) => (await $.command.run(typed(args)) as { text: string }).text

  expect(await say('')).toMatch(/^Autocorrect is on\. Words left alone: 0\./)
  expect(await say('off')).toBe('Autocorrect is off.')
  expect(await say('')).toMatch(/is off/)
  expect(await say('on')).toBe('Autocorrect is on.')
  expect(await say('words')).toBe('Your word list is empty.')
  expect(await say('add Trotter')).toBe('"trotter" will be left alone.')
  expect(await say('add')).toMatch(/Name a word/)
  expect(await say('words')).toBe('Left alone: trotter')
  expect(await say('remove trotter')).toBe('"trotter" can be corrected again.')
  expect(await say('words')).toBe('Your word list is empty.')
  expect(await say('sideways')).toMatch(/^Use \/autocorrect/)
})

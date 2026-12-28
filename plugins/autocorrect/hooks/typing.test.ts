import { expect, test } from 'claude-code/testing'
import type { Said } from './rules'
import { speller } from './speller'
import { typing } from './typing'
import type { Box, Edit } from './typing'

const MAC: Record<string, Said> = {
  teh: { isBad: false, fix: 'the' }, recieve: { isBad: true, fix: 'receive' }, xqzt: { isBad: true, fix: 'exit' },
}
// A message box as the engine keeps one.
function desk(ask = async (w: string): Promise<Said | null> => MAC[w] ?? { isBad: false, fix: null }) {
  const words = new Set<string>()
  const t = typing(ask, () => words, w => words.add(w))
  let box: Box = { text: '', cursor: 0 }
  const core = async (e: Edit): Promise<Box> => ({
    text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length,
  })
  const put = async (inputText: string, key?: string) => {
    box = await t.edit({ ...box, start: box.cursor, end: box.cursor, inputText, ...(key && { key: { key } }) }, core)
  }
  return {
    t, words, put,
    type: async (s: string) => { for (const c of s) await put(c, c) },
    back: async () => { box = await t.edit({ ...box, start: box.cursor - 1, end: box.cursor, inputText: '', key: { key: 'backspace' } }, core) },
    at: (cursor: number) => { box = { ...box, cursor } },
    set: (text: string) => { box = { text, cursor: text.length } },
    get text() { return box.text }, get cursor() { return box.cursor }, get box() { return box },
  }
}

test('a sentence typed key by key comes out right', async () => {
  const d = desk()
  await d.type('i recieve teh mail. then i go, ok ')
  expect(d.text).toBe('I receive the mail. Then I go, ok ')
  expect(d.cursor).toBe(d.text.length)
})

test('Backspace takes a spelling fix back and the word is left alone after', async () => {
  const d = desk()
  await d.type('So teh ')
  await d.back()
  expect(d.text).toBe('So teh ')
  await d.type('teh ')
  expect(d.text).toBe('So teh teh ')
  expect([...d.words]).toEqual(['teh'])
  await d.back()
  expect(d.text).toBe('So teh teh')
})

test('Backspace later on is only Backspace', async () => {
  const d = desk()
  await d.type('So teh c')
  await d.back()
  await d.back()
  expect(d.text).toBe('So the')
})

test('an undone capital stays down for this message only', async () => {
  const d = desk()
  await d.type('hello ')
  await d.back()
  expect(d.text).toBe('hello ')
  expect(d.words.size).toBe(0)
  d.set('')
  d.t.reset(true)
  await d.type('hello ')
  expect(d.text).toBe('Hello ')
})

test('a file name typed through its dot is put back', async () => {
  const d = desk()
  await d.type('See recieve.ts ')
  expect(d.text).toBe('See recieve.ts ')
  const i = desk()
  await i.type('Land, i.e. dirt ')
  expect(i.text).toBe('Land, i.e. dirt ')
})

test('keys folded into one edit are checked, a paste is not', async () => {
  const d = desk()
  await d.type('So te')
  await d.put('h i ')
  expect(d.text).toBe('So the I ')
  const p = desk()
  await p.put('teh recieve i ')
  expect(p.text).toBe('teh recieve i ')
})

test('typing in the middle keeps the rest and the cursor', async () => {
  const d = desk()
  d.set('So teh cat')
  d.at(6)
  await d.put(',', ',')
  expect(d.text).toBe('So the, cat')
  expect(d.cursor).toBe(7)
})

test('an unsure word is underlined until it is gone', async () => {
  const d = desk()
  await d.type('So xqzt go')
  expect(d.text).toBe('So xqzt go')
  expect(d.box.decorations).toEqual([{ start: 3, end: 7, underline: true, color: 'error' }])
  d.set('So ')
  await d.type('a')
  expect(d.box.decorations).toBeUndefined()
})

test('a late, dead or missing helper never holds up a key', async () => {
  const never = new Promise<never>(() => {})
  const late = speller(async () => ({ send: async () => {}, read: () => never }), async () => {})
  expect(await late.ask('teh')).toBeNull()
  let opened = 0
  const missing = speller(async () => { opened++; throw new Error('no') }, () => never)
  for (let i = 0; i < 5; i++) expect(await missing.ask(`w${i}`)).toBeNull()
  expect(opened).toBe(3)
  expect(missing.state()).toBe('down')
  const d = desk(w => late.ask(w))
  await d.type('i saw teh ')
  expect(d.text).toBe('I saw teh ')
})

test('answers split across pieces and out of order reach the right word', async () => {
  const pieces = ['{"word":"b","isBad":true,"fi', 'x":null}\n{"word":"a","isBad":false,"fix":"don’t"}\n']
  const never = new Promise<never>(() => {})
  const s = speller(async () => ({ send: async () => {}, read: async () => pieces.shift() ?? never }), () => never)
  const [a, b] = await Promise.all([s.ask('a'), s.ask('b')])
  expect(a).toEqual({ isBad: false, fix: "don't" })
  expect(b).toEqual({ isBad: true, fix: null })
})

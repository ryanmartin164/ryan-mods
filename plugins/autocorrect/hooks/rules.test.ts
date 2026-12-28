import { expect, test } from 'claude-code/testing'
import { correct, isSentenceStart, judge, marks, wordAt } from './rules'
import type { Said } from './rules'

// What the Mac's corrector really answered for these words on macOS 27.
const MAC: Record<string, Said> = {
  teh: { isBad: false, fix: 'the' },
  Teh: { isBad: false, fix: 'The' },
  hte: { isBad: true, fix: 'the' },
  adn: { isBad: true, fix: 'and' },
  recieve: { isBad: true, fix: 'receive' },
  definately: { isBad: true, fix: 'definitely' },
  tommorow: { isBad: true, fix: 'tomorrow' },
  accomodate: { isBad: false, fix: 'accommodate' },
  dont: { isBad: false, fix: "don't" },
  im: { isBad: false, fix: "I'm" },
  youre: { isBad: true, fix: "you're" },
  adress: { isBad: false, fix: 'dress' },
  worktree: { isBad: true, fix: 'corktree' },
  vercel: { isBad: true, fix: 'verbal' },
  webhook: { isBad: true, fix: 'web hook' },
  oauth: { isBad: true, fix: 'oath' },
  tsx: { isBad: true, fix: 'tax' },
  xqzt: { isBad: true, fix: 'exit' },
  Appling: { isBad: true, fix: null },
}
const ask = async (word: string): Promise<Said | null> => MAC[word] ?? { isBad: false, fix: null }
const none = { words: new Set<string>(), undone: new Set<string>() }
const typed = async (text: string, at = text.length) => (await correct(text, at, ask, none))?.text ?? text

test('capitals: I, its contractions, and sentence starts', async () => {
  expect(await typed('So and i ')).toBe('So and I ')
  expect(await typed("so i'm ")).toBe("so I'm ")
  expect(await typed("so i'll ")).toBe("so I'll ")
  expect(await typed('hello ')).toBe('Hello ')
  expect(await typed('Done. next ')).toBe('Done. Next ')
  expect(await typed('Really? yes ')).toBe('Really? Yes ')
  expect(await typed('One\ntwo ')).toBe('One\nTwo ')
})

test('no capital after an abbreviation, an ellipsis, or for a tool name', async () => {
  expect(await typed('Use e.g. this ')).toBe('Use e.g. this ')
  expect(await typed('Land vs. retail ')).toBe('Land vs. retail ')
  expect(await typed('Well... maybe ')).toBe('Well... maybe ')
  expect(await typed('npm ')).toBe('npm ')
  expect(isSentenceStart('Call Dr. ')).toBe(false)
})

test('clear typos and contractions are fixed', async () => {
  for (const [a, b] of [
    ['teh', 'the'], ['hte', 'the'], ['adn', 'and'], ['recieve', 'receive'], ['definately', 'definitely'],
    ['tommorow', 'tomorrow'], ['accomodate', 'accommodate'], ['dont', "don't"], ['im', "I'm"],
    ['youre', "you're"], ['adress', 'address'], ['alot', 'a lot'],
  ]) expect(await typed(`So ${a} `)).toBe(`So ${b} `)
  expect(await typed('Teh ')).toBe('The ')
  expect(await typed('recieve ')).toBe('Receive ')
  expect(await typed('So teh, ')).toBe('So the, ')
  expect(await typed('So "teh" ')).toBe('So "the" ')
})

test('words it should not touch', async () => {
  for (const w of ['worktree', 'vercel', 'webhook', 'oauth', 'tsx', 'PSA', 'TEH', 'CREXi', 'Appling', 'xqzt',
    'recieve.ts', 'src/teh', '@teh', '#teh', 'teh_x', '--teh', 'https://teh.com', 'teh2', '`teh'])
    expect(await typed(`So ${w} `)).toBe(`So ${w} `)
  expect(await typed('So `git teh ')).toBe('So `git teh ')
  expect(await typed('So\n```\nteh ')).toBe('So\n```\nteh ')
  expect(await typed('/teh recieve ')).toBe('/teh recieve ')
  expect(await typed('!teh ')).toBe('!teh ')
})

test('his own words and undone words are left alone', async () => {
  const known = { words: new Set(['teh']), undone: new Set(['hello']) }
  expect(await correct('So teh ', 7, ask, known)).toBeUndefined()
  expect(await correct('hello ', 6, ask, known)).toBeUndefined()
})

test('an unsure word is underlined, a skipped one is not', async () => {
  expect(judge('xqzt', MAC.xqzt!, false)).toBe('unsure')
  expect(judge('Appling', MAC.Appling!, false)).toBe('fine')
  expect(marks('So xqzt and xqzt', new Set(['xqzt']), 16)).toEqual([{ start: 3, end: 7, underline: true, color: 'error' }])
  expect(marks('axqzt xqzt.ts', new Set(['xqzt']), 0)).toEqual([])
})

test('a fix in the middle keeps what follows', async () => {
  expect(await correct('So teh  cat', 7, ask, none)).toEqual(
    { text: 'So the  cat', cursor: 7, word: 'teh', fixed: 'the', isSpelling: true })
  expect(await correct('So dont  go', 8, ask, none)).toEqual(
    { text: "So don't  go", cursor: 9, word: 'dont', fixed: "don't", isSpelling: true })
})

test('no answer from the corrector still gives capitals', async () => {
  expect((await correct('teh ', 4, async () => null, none))?.text).toBe('Teh ')
  expect(wordAt('  ', 2)).toBeUndefined()
})

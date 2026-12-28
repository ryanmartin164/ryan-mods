import type { PromptDecoration } from 'claude-code'

// What the Mac's corrector says of one word.
export type Said = { isBad: boolean; fix: string | null }
export type Ask = (word: string) => Promise<Said | null>
// `words`: never corrected, lowercase. `undone`: capitals taken back in this draft.
export type Known = { words: ReadonlySet<string>; undone: ReadonlySet<string> }
export type Fix = { text: string; cursor: number; word: string; fixed: string; isSpelling: boolean }

// The corrector gets these wrong, or marks them misspelled.
const TRADE = new Set(
  `anthropic api apis async auth claude cli codex config css eslint firecrawl geotech git github html http https js json
  jsx localhost mcp md npm npx oauth openai outparcel png pdf pnpm postgres propwire py regex repo sql sqft sq ssh stdout
  svg ts tsx txt url urls vercel vite webhook webhooks wispr worktree worktrees yaml yml zsh`.split(/\s+/),
)
// Typos the corrector misreads, seen while testing it.
const TYPOS: Record<string, string> = { adress: 'address', adresses: 'addresses', alot: 'a lot', wich: 'which' }
// Tool names a sentence may start with in lowercase.
const LOWER = new Set('claude cd curl git grep js json md node npm npx pnpm py python sql ssh ts tsx yarn zsh'.split(' '))
const SHORT = /(?:^|[\s("'])(?:e\.g|i\.e|etc|vs|dr|mr|mrs|ms|st|ave|rd|blvd|hwy|ste|no|approx|inc|co|corp|jr|sr|u\.s|a\.m|p\.m)\.$/i
const WORD = /^[A-Za-z]+(?:'[A-Za-z]+)*$/
const OPENERS = /^["'“‘(]+/
const CLOSERS = /["'”’).,!?;:]+$/

// The finished word before the space or mark that ends at `at`.
export function wordAt(text: string, at: number): { word: string; start: number } | undefined {
  let end = at
  while (end > 0 && !/\s/.test(text[end - 1]!) && /["'”’).,!?;:]/.test(text[end - 1]!)) end--
  if (end === at) end = at - 1
  if (end <= 0) return undefined
  let start = end
  while (start > 0 && !/\s/.test(text[start - 1]!)) start--
  const token = text.slice(start, end)
  const lead = OPENERS.exec(token)?.[0].length ?? 0
  const word = token.slice(lead).replace(CLOSERS, '')
  return WORD.test(word.replace(/’/g, "'")) ? { word, start: start + lead } : undefined
}

// True where the next word opens a sentence.
export function isSentenceStart(before: string): boolean {
  const lead = before.replace(/["'“‘(]+$/, '')
  if (lead.trim() === '' || /\n[ \t]*$/.test(lead)) return true
  if (!/\s$/.test(lead)) return false
  const said = lead.trimEnd().replace(/["'”’)]+$/, '')
  return /[.!?]$/.test(said) && !/\.\.$/.test(said) && !SHORT.test(said)
}

// Code, a slash command and a shell line are not prose.
function isCode(text: string, at: number): boolean {
  if (/^\s*[/!]/.test(text)) return true
  const before = text.slice(0, at)
  if ((before.match(/```/g)?.length ?? 0) % 2 === 1) return true
  const line = before.slice(before.lastIndexOf('\n') + 1)
  return (line.replace(/```/g, '').match(/`/g)?.length ?? 0) % 2 === 1
}

// Edits between two words, where swapping two neighbours counts as one.
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)))
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1
      let n = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + same)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, d[i - 2]![j - 2]! + 1)
      d[i]![j] = n
    }
  return d[a.length]![b.length]!
}

// Whether the corrector's answer is safe to apply.
export function judge(word: string, said: Said, opensSentence: boolean): 'fix' | 'unsure' | 'fine' {
  const a = word.toLowerCase()
  const b = said.fix?.toLowerCase()
  if (b !== undefined && b.replace(/'/g, '') === a.replace(/'/g, '')) return b === a ? 'fine' : 'fix'
  // A capitalized word inside a sentence is most likely a name.
  if (/^[A-Z]/.test(word) && !opensSentence) return 'fine'
  if (b === undefined) return said.isBad ? 'unsure' : 'fine'
  if (/\s/.test(b)) return 'unsure'
  const isSwap = a.length === b.length && [...a].sort().join('') === [...b].sort().join('')
  const off = distance(a, b)
  if (isSwap && off === 1) return 'fix'
  if (a[0] !== b[0]) return 'unsure'
  if (off === 1 && a.length >= (said.isBad ? 4 : 7)) return 'fix'
  return off === 2 && said.isBad && a.length >= 8 ? 'fix' : 'unsure'
}

// The draft with the word that ends at `at` put right, or undefined to leave it.
export async function correct(
  text: string, at: number, ask: Ask, known: Known, onUnsure?: (word: string) => void,
): Promise<Fix | undefined> {
  const found = wordAt(text, at)
  if (!found || isCode(text, found.start)) return undefined
  const { word, start } = found
  const plain = word.replace(/’/g, "'")
  const low = plain.toLowerCase()
  if (/^[A-Z]{2,}/.test(plain) || /[a-z][A-Z]/.test(plain)) return undefined
  if (known.words.has(low)) return undefined

  const opens = isSentenceStart(text.slice(0, start))
  let fixed = plain
  let isSpelling = false
  if (TYPOS[low] !== undefined) {
    fixed = TYPOS[low]!
    isSpelling = true
  } else if (low.length > 1 && !TRADE.has(low)) {
    const said = await ask(plain)
    if (said) {
      const verdict = judge(plain, said, opens)
      if (verdict === 'fix') {
        fixed = said.fix!
        isSpelling = true
      } else if (verdict === 'unsure') onUnsure?.(plain)
    }
  }
  if (/^i(?:'(?:m|ll|ve|d))?$/.test(fixed) && !known.undone.has(low)) fixed = `I${fixed.slice(1)}`
  const wantsCapital = /^[A-Z]/.test(plain) || (opens && !LOWER.has(low) && !known.undone.has(low))
  if (wantsCapital) fixed = fixed[0]!.toUpperCase() + fixed.slice(1)
  if (fixed === plain) return undefined
  return {
    text: text.slice(0, start) + fixed + text.slice(start + word.length),
    cursor: at + fixed.length - word.length,
    word, fixed, isSpelling,
  }
}

// Underlines for the unsure words standing in the draft, but the one being typed.
export function marks(text: string, unsure: ReadonlySet<string>, cursor: number): PromptDecoration[] {
  if (unsure.size === 0) return []
  const out: PromptDecoration[] = []
  for (const m of text.matchAll(/\S+/g)) {
    const lead = OPENERS.exec(m[0])?.[0].length ?? 0
    const word = m[0].slice(lead).replace(CLOSERS, '')
    const start = m.index + lead
    const end = start + word.length
    if (unsure.has(word) && end !== cursor) out.push({ start, end, underline: true, color: 'error' })
  }
  return out
}

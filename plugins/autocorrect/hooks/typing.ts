import type { PromptDecoration } from 'claude-code'

import { correct, marks } from './rules'
import type { Ask, Fix } from './rules'

export type Edit = { text: string; cursor: number; start: number; end: number; inputText: string; key?: unknown }
export type Box = { text: string; cursor: number; decorations?: PromptDecoration[] }

const BOUNDARY = /[\s.,!?;:)]/
// More than this at once, with no key named, is a paste.
const BURST = 8

export type Typing = {
  edit: (e: Edit, next: (e: Edit) => Promise<Box>) => Promise<Box>
  // The box was emptied or refilled by something other than typing.
  reset: (isEmpty: boolean) => void
}

export function typing(ask: Ask, words: () => ReadonlySet<string>, learn: (word: string) => void): Typing {
  const unsure = new Set<string>()
  const undone = new Set<string>()
  // The fix just made: the box it left, and the box as typed.
  let last: { after: Box; typed: Box; fix: Fix; mark: string } | undefined

  const shown = (box: Box): Box => {
    const mine = marks(box.text, unsure, box.cursor)
    return mine.length === 0 ? box : { ...box, decorations: [...(box.decorations ?? []), ...mine] }
  }

  return {
    reset: isEmpty => {
      last = undefined
      if (isEmpty) {
        unsure.clear()
        undone.clear()
      }
    },
    edit: async (e, next) => {
      const held = last
      last = undefined

      if (held && e.text === held.after.text && e.cursor === held.after.cursor) {
        const isBackspace = e.inputText === '' && e.end === e.cursor && e.start === e.end - 1
        if (isBackspace) {
          const low = held.fix.word.replace(/’/g, "'").toLowerCase()
          if (held.fix.isSpelling) learn(low)
          // A capital comes back in the next message, or "the" would never have one.
          else undone.add(low)
          return shown(held.typed)
        }
        // "recieve.ts": the dot was no full stop, so the word was no word.
        const isInsert = e.start === e.end && e.start === e.cursor
        if (isInsert && /[.:]/.test(held.mark) && /^[\w/\\]/.test(e.inputText)) {
          const { text, cursor } = held.typed
          return shown(await next({ ...e, text, cursor, start: cursor, end: cursor }))
        }
      }

      const landed = await next(e)
      const isPaste = e.key === undefined && e.inputText.length > BURST
      if (e.inputText === '' || isPaste) return shown(landed)

      // Another mod may have changed what landed; then the places no longer hold.
      const from = landed.cursor - e.inputText.length
      if (from < 0 || landed.text.slice(from, landed.cursor) !== e.inputText) return shown(landed)

      let box = landed
      let fixes = 0
      for (let i = 0; i < e.inputText.length; i++) {
        const mark = e.inputText[i]!
        if (!BOUNDARY.test(mark)) continue
        const tail = e.inputText.length - i - 1
        const fix = await correct(box.text, box.cursor - tail, ask, { words: words(), undone }, w => unsure.add(w))
        if (!fix) continue
        const typed = box
        box = { ...box, text: fix.text, cursor: fix.cursor + tail }
        fixes++
        last = tail === 0 && fixes === 1 ? { after: box, typed, fix, mark } : undefined
      }
      return shown(box)
    },
  }
}

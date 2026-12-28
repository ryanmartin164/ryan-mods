import type { Said } from './rules'

// Runs under osascript for as long as the chat does: one word in per line, one
// JSON answer out per line. NSSpellChecker is the corrector Mail and Notes use.
const HELPER = `
ObjC.import('AppKit');
function run() {
  const c = $.NSSpellChecker.sharedSpellChecker;
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  const output = $.NSFileHandle.fileHandleWithStandardOutput;
  let held = '';
  while (true) {
    const data = input.availableData;
    if (data.length == 0) return;
    held += $.NSString.alloc.initWithDataEncoding(data, 4).js;
    let i;
    while ((i = held.indexOf('\\n')) >= 0) {
      const word = held.slice(0, i);
      held = held.slice(i + 1);
      const fix = c.correctionForWordRangeInStringLanguageInSpellDocumentWithTag($.NSMakeRange(0, word.length), $(word), $('en_US'), 0);
      const isBad = c.checkSpellingOfStringStartingAt($(word), 0).length > 0;
      const line = JSON.stringify({ word: word, isBad: isBad, fix: fix.isNil() ? null : fix.js }) + '\\n';
      output.writeData($(line).dataUsingEncoding(4));
    }
  }
}`

export const ARGV = ['/usr/bin/osascript', '-l', 'JavaScript', '-e', HELPER] as const

// The helper's two pipes. `read` resolves undefined once it has ended.
export type Pipe = { send: (text: string) => Promise<void>; read: () => Promise<string | undefined> }

export type Speller = {
  start: () => void
  ask: (word: string) => Promise<Said | null>
  state: () => 'idle' | 'running' | 'down'
}

// Asks the helper, and answers null when it is late or gone so typing goes on.
export function speller(open: () => Promise<Pipe>, late: () => Promise<void>): Speller {
  const known = new Map<string, Said>()
  const waiting = new Map<string, ((said: Said | null) => void)[]>()
  let pipe: Promise<Pipe | undefined> | undefined
  let failures = 0

  const settle = (word: string, said: Said | null) => {
    for (const done of waiting.get(word) ?? []) done(said)
    waiting.delete(word)
  }
  const stop = () => {
    pipe = undefined
    failures++
    for (const word of [...waiting.keys()]) settle(word, null)
  }
  const listen = async (from: Pipe) => {
    let held = ''
    try {
      for (let text = await from.read(); text !== undefined; text = await from.read()) {
        held += text
        const lines = held.split('\n')
        held = lines.pop()!
        for (const line of lines) {
          const { word, isBad, fix } = JSON.parse(line) as Said & { word: string }
          const said = { isBad, fix: fix === null ? null : fix.replace(/’/g, "'") }
          known.set(word, said)
          failures = 0
          settle(word, said)
        }
      }
    } catch {
      // Ended or unreadable: the same as gone.
    }
    stop()
  }
  const start = () => {
    // Three failures in a row and it is left alone for this chat.
    if (pipe || failures >= 3) return
    pipe = open().then(
      p => {
        void listen(p)
        return p
      },
      () => {
        stop()
        return undefined
      },
    )
  }

  return {
    start,
    state: () => (failures >= 3 ? 'down' : pipe ? 'running' : 'idle'),
    ask: word => {
      const held = known.get(word)
      if (held) return Promise.resolve(held)
      start()
      const to = pipe
      if (!to) return Promise.resolve(null)
      const answer = new Promise<Said | null>(done => {
        const list = waiting.get(word)
        if (list) list.push(done)
        else {
          waiting.set(word, [done])
          void to.then(p => p?.send(`${word}\n`)).catch(() => settle(word, null))
        }
      })
      return Promise.race([answer, late().then(() => null, () => null)])
    },
  }
}

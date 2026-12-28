import type { EngineInterface, Register } from 'claude-code'

import { ARGV, speller } from './speller'
import type { Pipe, Speller } from './speller'
import { typing } from './typing'
import type { Typing } from './typing'

// Past this the key lands as typed. A running helper answers in about 10 ms.
const LATE_MS = 150

const HELP = 'Use /autocorrect on, off, words, add <word> or remove <word>.'

let isOn = true
let words = new Set<string>()
let loaded: Promise<void> | undefined
let mac: Speller | undefined
let box: Typing | undefined

async function readWords($: EngineInterface): Promise<Set<string>> {
  const held = await $.store.get('words')
  return new Set(Array.isArray(held) ? held.map(String) : [])
}

async function readAll($: EngineInterface): Promise<void> {
  try {
    isOn = (await $.store.get('isOn')) !== false
    words = await readWords($)
  } catch {
    // Unreadable: on, with an empty list.
  }
}

function load($: EngineInterface): Promise<void> {
  return (loaded ??= readAll($))
}

async function change($: EngineInterface, verb: 'add' | 'delete', word: string): Promise<void> {
  // At once for the next key, then over what another chat may have saved.
  words[verb](word)
  const all = await readWords($)
  all[verb](word)
  words = all
  await $.store.set('words', [...all].sort())
}

async function open($: EngineInterface): Promise<Pipe> {
  const { token } = await $.process.open({ argv: ARGV })
  return {
    send: text => $.process.send({ token, text }),
    read: async () => {
      for (;;) {
        const piece = await $.process.read({ token })
        if ('exit' in piece) return undefined
        if (piece.stream === 'stdout' && 'text' in piece) return piece.text
      }
    },
  }
}

function helper($: EngineInterface): Speller {
  return (mac ??= speller(() => open($), () => $.clock.sleep(LATE_MS)))
}

function editor($: EngineInterface): Typing {
  return (box ??= typing(
    word => helper($).ask(word),
    () => words,
    word => void change($, 'add', word).catch(() => {}),
  ))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await load($)
    await $.command.register({
      name: 'autocorrect',
      description: 'Autocorrect in the message box: on, off, words, add <word>, remove <word>',
    })
    return next(e)
  })

  on('prompt.edit', async ($, e, next) => {
    await load($)
    if (!isOn) return next(e)
    helper($).start()
    return editor($).edit(e, edit => next({ ...e, ...edit, key: e.key }))
  })

  on('prompt.change', ($, e, next) => {
    box?.reset(e.text === '')
    return next(e)
  })

  on('command.run', { command: 'autocorrect' }, async ($, e) => {
    await load($)
    const [verb = '', ...rest] = e.args.trim().split(/\s+/)
    const word = rest.join(' ').toLowerCase().replace(/’/g, "'")
    if (verb === 'on' || verb === 'off') {
      isOn = verb === 'on'
      await $.store.set('isOn', isOn)
      return { text: `Autocorrect is ${verb}.` }
    }
    if (verb === 'add' || verb === 'remove') {
      if (word === '') return { text: `Name a word: /autocorrect ${verb} Trotter` }
      await change($, verb === 'add' ? 'add' : 'delete', word)
      return { text: verb === 'add' ? `"${word}" will be left alone.` : `"${word}" can be corrected again.` }
    }
    if (verb === 'words') {
      return { text: words.size === 0 ? 'Your word list is empty.' : `Left alone: ${[...words].sort().join(', ')}` }
    }
    if (verb !== '') return { text: HELP }
    const spelling = mac?.state() === 'down' ? " The Mac's spelling helper would not start, so only capitals are fixed." : ''
    return { text: `Autocorrect is ${isOn ? 'on' : 'off'}. Words left alone: ${words.size}.${spelling} ${HELP}` }
  })
}

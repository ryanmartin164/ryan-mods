import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const HOME = '/home/t'
const ROOT = `${HOME}/.claude/plugins`

const PANE = {
  plugin: 'mod-switchboard',
  component: 'Pane',
  requestId: 'mods',
  props: {
    title: 'Mods',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

// A /mods line as the person types it: the test kit takes the whole input.
const typed = (args: string) => ({
  command: 'mods',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: true, columns: 120 },
} as const)

// Where a switch stands, told the way a person hears it: by what a press will do.
type Seen = { find: (q: { key: string }) => Promise<{ props: Record<string, unknown> } | undefined> }
const stands = async (ui: Seen, id: string) => {
  const label = String((await ui.find({ key: `sw:${id}` }))?.props.label ?? '')
  return label.endsWith(' off') ? 'ON' : label.endsWith(' on') ? 'OFF' : 'none'
}

type Listed = {
  id: string
  version: string
  scope: string
  enabled: boolean
  installPath?: string
  displayName?: string
}

// The world beneath the mod: a claude command that lists and switches four
// plugins in memory, their folders, and what this chat says it loaded. The
// command also lists two built-in mods, as a newer one does: no folder, the
// user scope, and a name of their own.
function world(on: On, options: { hasCli?: boolean; refuses?: string; isOpen?: boolean; canReload?: boolean } = {}) {
  const list: Listed[] = [
    { id: 'watch@claude-video', version: '0.3.2', scope: 'user', enabled: true, installPath: `${ROOT}/watch` },
    { id: 'human-in-the-loop@synced', version: '0.1.4', scope: 'synced', enabled: true, installPath: `${ROOT}/hitl` },
    { id: 'excalidraw@synced', version: '1.0.0', scope: 'synced', enabled: false, installPath: `${ROOT}/excalidraw` },
    { id: 'mod-switchboard@tools', version: '0.1.0', scope: 'user', enabled: true, installPath: `${ROOT}/me` },
    { id: 'cc-plugin-verbs@builtin', version: 'unknown', scope: 'user', enabled: true, displayName: 'Spinner verbs' },
    { id: 'cc-plugin-tips@builtin', version: 'unknown', scope: 'user', enabled: false, displayName: 'Tips' },
  ]
  const files: Record<string, string> = {
    [`${ROOT}/watch/.claude-plugin/plugin.json`]: JSON.stringify({ name: 'watch', description: 'Watch a video.' }),
    [`${ROOT}/hitl/.claude-plugin/plugin.json`]: JSON.stringify({
      name: 'human-in-the-loop',
      displayName: 'Human in the loop',
      description: 'Tasks only you can do.',
    }),
    [`${ROOT}/hitl/hooks/hooks.json`]: JSON.stringify({ modules: ['./register.tsx'] }),
    [`${ROOT}/excalidraw/.claude-plugin/plugin.json`]: JSON.stringify({ name: 'excalidraw', description: 'Diagrams.' }),
    [`${ROOT}/me/.claude-plugin/plugin.json`]: JSON.stringify({ name: 'mod-switchboard', displayName: 'Mod Switchboard' }),
    [`${ROOT}/me/hooks/hooks.json`]: JSON.stringify({ modules: ['./register.tsx'] }),
  }
  const ran: string[][] = []
  const broken = { isOn: false }
  const done = (stdout: string, exitCode = 0) => ({
    value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  })

  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: new Date(2026, 11, 3, 19, 47).getTime() })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'chat-1' }))
  on('command.register', () => ({ value: { command: 'mods' } }))
  on('command.list', () => ({ value: options.canReload ? [{ name: 'reload-plugins' }] : [] }) as never)
  const reloads: string[] = []
  on('command.run', { command: 'reload-plugins' }, (_, e) => {
    reloads.push(e.command)
    return { text: 'Reloaded.' }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: options.isOpen ? [{ id: 'mods' }] : [] }) as never)
  on('fs.exists', (_, e) => ({ value: e.path in files }))
  on('fs.read', (_, e) => ({ value: files[e.path] ?? '' }))
  on('fs.list', () => ({ value: [] }))
  const settings = { mtimeMs: 1 }
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: settings.mtimeMs, isLink: false } }))
  // What this chat loaded: the same plugins as they stood at its start, and
  // one built-in mod the claude command never lists.
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({
    value: {
      value: [
        { name: 'watch', scope: 'user', state: 'enabled' },
        { name: 'human-in-the-loop', scope: 'synced', state: 'enabled' },
        { name: 'excalidraw', scope: 'synced', state: 'disabled' },
        { name: 'cc-plugin-easel', scope: 'builtin', state: 'enabled' },
        { name: 'app-skills', scope: 'session', state: 'enabled' },
      ],
      version: 1,
    },
  }))
  on('process.run', (_, e, next) => {
    // No claude command anywhere: the call goes unanswered, as one that cannot start.
    if (options.hasCli === false) return next(e)
    if (broken.isOn) return done('', 1)
    ran.push([...e.argv])
    const [, , verb, id] = e.argv
    if (verb === 'list') return done(JSON.stringify(list))
    const row = list.find(p => p.id === id)
    if (!row || id === options.refuses) {
      return done(`${JSON.stringify({ command: verb, outcome: 'error', message: 'Your organization manages this plugin' })}\n`, 1)
    }
    row.enabled = verb === 'enable'
    return done(`${JSON.stringify({ command: verb, outcome: 'ok', pluginId: id })}\n`)
  })

  return { list, files, ran, clock, settings, broken, reloads }
}

test('the pane lists every mod and plugin with its switch, on every surface', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect(await stands(ui, 'watch@claude-video')).toBe('ON')
    expect(await stands(ui, 'human-in-the-loop@synced')).toBe('ON')
    expect(await stands(ui, 'excalidraw@synced')).toBe('OFF')
    // Names and descriptions come from each plugin's own manifest.
    expect(await ui.find({ type: 'Text', text: /Human in the loop/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Tasks only you can do/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /4 on, 1 off/ })).toBeDefined()
    // The pane has no switch for itself, and the built-in mod is named, not switched.
    expect(await ui.find({ key: 'sw:mod-switchboard@tools' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /This pane/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Easel/ })).toBeDefined()
    // Built-in mods the claude command lists are named too, by their own
    // name, with no row and no switch. One that is off says so.
    expect(await ui.find({ key: 'sw:cc-plugin-verbs@builtin' })).toBeUndefined()
    expect(await ui.find({ key: 'sw:cc-plugin-tips@builtin' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /Easel, Spinner verbs, Tips \(off\)\. These have no switch\./ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Cc Plugin/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('a press turns a plugin off through the claude command, and a second press turns it on', async ($, on) => {
  const { list, ran } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    ran.length = 0

    await ui.press({ key: 'sw:watch@claude-video' })
    expect(ran[0]).toEqual(['claude', 'plugin', 'disable', 'watch@claude-video', '--json'])
    expect(list.find(p => p.id === 'watch@claude-video')?.enabled).toBe(false)
    expect(await stands(ui, 'watch@claude-video')).toBe('OFF')
    expect(await ui.find({ type: 'Text', text: 'Watch turned off' })).toBeDefined()
    // This chat loaded it at its start, so the row says it still runs here.
    expect(await ui.find({ type: 'Text', text: /Still running in this chat/ })).toBeDefined()

    ran.length = 0
    await ui.press({ key: 'sw:watch@claude-video' })
    expect(ran[0]).toEqual(['claude', 'plugin', 'enable', 'watch@claude-video', '--json'])
    expect(list.find(p => p.id === 'watch@claude-video')?.enabled).toBe(true)
    expect(await stands(ui, 'watch@claude-video')).toBe('ON')
    expect(await ui.find({ type: 'Text', text: 'Watch turned on' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Still running in this chat/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('turning on a plugin that is off uses enable, and says this chat has not loaded it', async ($, on) => {
  const { ran } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  ran.length = 0

  await ui.press({ key: 'sw:excalidraw@synced' })

  expect(ran[0]).toEqual(['claude', 'plugin', 'enable', 'excalidraw@synced', '--json'])
  expect(await stands(ui, 'excalidraw@synced')).toBe('ON')
  expect(await ui.find({ type: 'Text', text: /Not loaded in this chat yet/ })).toBeDefined()
  await ui.unmount()
})

test('a switch the claude command refuses stays where it was and says why', async ($, on) => {
  const { list } = world(on, { refuses: 'watch@claude-video' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'sw:watch@claude-video' })

  expect(list.find(p => p.id === 'watch@claude-video')?.enabled).toBe(true)
  expect(await stands(ui, 'watch@claude-video')).toBe('ON')
  expect(await ui.find({ type: 'Text', text: /Could not turn Watch off: Your organization manages this plugin/ })).toBeDefined()
  await ui.unmount()
})

test('Refresh picks up a switch flipped somewhere else', async ($, on) => {
  const { list } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  const row = list.find(p => p.id === 'human-in-the-loop@synced')
  if (row) row.enabled = false
  await ui.press({ key: 'refresh' })

  expect(await stands(ui, 'human-in-the-loop@synced')).toBe('OFF')
  expect(await ui.find({ type: 'Text', text: /List refreshed/ })).toBeDefined()
  await ui.unmount()
})

test('with no claude command the pane says so and still names what this chat loaded', async ($, on) => {
  world(on, { hasCli: false })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Could not read the list with the claude command/ })).toBeDefined()
  // Nothing can be switched, so no row has one.
  expect(await ui.findAll({ key: 'sw:watch@claude-video' })).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: /Watch/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /No switch/ })).toBeDefined()
  await ui.unmount()
})

test('/mods list, /mods off and /mods on work without the pane', async ($, on) => {
  const { list, ran } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const listed = await $.command.run(typed('list'))
  expect(listed.text).toMatch(/on {3}Watch \(watch@claude-video\)/)
  expect(listed.text).toMatch(/off {2}Excalidraw \(excalidraw@synced\)/)
  expect(listed.text).toMatch(/Mod Switchboard \(mod-switchboard@tools\), This pane/)
  expect(listed.text).toMatch(/Built into Claude, no switch: Easel, Spinner verbs, Tips \(off\)/)
  expect(listed.text).not.toMatch(/builtin/)

  ran.length = 0
  const off = await $.command.run(typed('off Watch'))
  expect(off.text).toBe('Watch is off. New chats start without it.')
  expect(ran).toContainEqual(['claude', 'plugin', 'disable', 'watch@claude-video', '--json'])
  expect(list.find(p => p.id === 'watch@claude-video')?.enabled).toBe(false)

  const again = await $.command.run(typed('off watch'))
  expect(again.text).toBe('Watch is already off.')

  const back = await $.command.run(typed('on watch@claude-video'))
  expect(back.text).toBe('Watch is on. New chats start with it.')
  expect(list.find(p => p.id === 'watch@claude-video')?.enabled).toBe(true)

  const self = await $.command.run(typed('off mod-switchboard'))
  expect(self.text).toBe('Mod Switchboard has no switch: This pane.')
  const none = await $.command.run(typed('off nothing-here'))
  expect(none.text).toMatch(/No mod or plugin is called "nothing-here"/)
})

test('before the first look the pane says it is looking', async ($, on) => {
  world(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /Looking for mods/ })).toBeDefined()
  await ui.unmount()
})

const words = async (ui: { findAll: (q: { type: string }) => Promise<{ text: string }[]> }) => (await ui.findAll({ type: 'Text' })).map(x => x.text)

test('the desktop draws each switch as a pill with a real button over it, and no other surface does', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const pills = await ui.findAll({ type: 'Svg' })
  // Three rows can be switched: two on and one off.
  expect(pills.map(p => p.props.alt).sort()).toEqual(['Off', 'On', 'On'])
  for (const p of pills) {
    const source = String(p.props.source)
    expect(source.startsWith('<svg ') && source.endsWith('</svg>')).toBe(true)
    // Green only when on, and nothing fetched from outside.
    expect(source.includes('class="on1"')).toBe(p.props.alt === 'On')
    expect(source.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:|data:|@import|@font-face/)
  }
  const button = await ui.find({ key: 'sw:watch@claude-video' })
  expect(button?.props.plain).toBe(true)
  expect(button?.props.label).toBe('Turn Watch off')
  await ui.unmount()

  for (const surface of ['vscode', 'mobile'] as const) {
    const other = await $.ui.mount({ ...PANE, surface })
    expect(await other.findAll({ type: 'Svg' })).toHaveLength(0)
    expect((await other.find({ key: 'sw:watch@claude-video' }))?.text).toMatch(/ON/)
    expect((await other.find({ key: 'sw:excalidraw@synced' }))?.text).toMatch(/OFF/)
    await other.unmount()
  }
})

test('the sections come in order with lines between them, What changed last', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const said = await words(ui)
  const at = ['Mods', 'Plugins', 'Built into Claude', 'What changed'].map(x => said.indexOf(x))
  expect(at.every(i => i >= 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
  expect(said).toContain('Nothing yet in this chat.')
  // A thin line under each of the four headings, a thick one above all but the first.
  const lines = (await ui.findAll({ type: 'Box' })).filter(b => b.props.backgroundColor !== undefined)
  expect(lines.filter(b => b.props.backgroundColor === 'promptBorder')).toHaveLength(4)
  expect(lines.filter(b => b.props.backgroundColor === 'inactive')).toHaveLength(3)
  await ui.unmount()

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.findAll({ type: 'Text', text: /^\u2500+$/ })).toHaveLength(4)
  expect(await term.findAll({ type: 'Text', text: /^\u2501+$/ })).toHaveLength(3)
  await term.unmount()
})

test('a description is cut to about two lines of the width the surface has, and the line under it is whole', async ($, on) => {
  const { files } = world(on)
  files[`${ROOT}/watch/.claude-plugin/plugin.json`] = JSON.stringify({ name: 'watch', description: 'x'.repeat(400) })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  for (const [surface, most] of [['terminal', 2 * 48], ['desktop', 2.5 * 52]] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const what = (await ui.find({ type: 'Text', text: /^x+\.\.\.$/ }))?.text ?? ''
    expect(what.length).toBeGreaterThan(80)
    expect(what.length <= most).toBe(true)
    expect(await ui.find({ type: 'Text', text: 'From your Claude account, version 0.1.4' })).toBeDefined()
    await ui.unmount()
  }
})

test('a plugin the chat was given at its start sits with the plugins, with no switch', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const said = await words(ui)
  expect(said.indexOf('App Skills')).toBeGreaterThan(said.indexOf('Plugins'))
  expect(said).toContain('Given to this chat when it started')
  expect(said).not.toContain('Written in this chat')
  expect(await ui.find({ key: 'sw:app-skills' })).toBeUndefined()
  await ui.unmount()
})

test('What changed lists the newest first, with the time, and keeps six', async ($, on) => {
  const { clock } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'sw:watch@claude-video' })
  expect(await words(ui)).toContain('7:47 PM')
  await clock.advance(60_000)
  await ui.press({ key: 'sw:excalidraw@synced' })
  let said = await words(ui)
  expect(said.indexOf('Excalidraw turned on')).toBeGreaterThan(said.indexOf('What changed'))
  expect(said.indexOf('Excalidraw turned on')).toBeLessThan(said.indexOf('Watch turned off'))
  expect(said).toContain('7:48 PM')
  expect(said).not.toContain('Nothing yet in this chat.')

  for (let i = 0; i < 8; i += 1) await ui.press({ key: 'sw:watch@claude-video' })
  said = await words(ui)
  expect(said.filter(x => / turned (on|off)$/.test(x))).toHaveLength(6)
  await ui.unmount()
})

test('a switch flipped, a plugin installed and one removed in another chat all show up', async ($, on) => {
  const { list, clock, settings } = world(on, { isOpen: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  const row = list.find(p => p.id === 'watch@claude-video')
  if (row) row.enabled = false
  list.splice(list.findIndex(p => p.id === 'excalidraw@synced'), 1)
  list.push({ id: 'new-thing@market', version: '1.0.0', scope: 'user', enabled: true })
  settings.mtimeMs = 2
  await clock.advance(5000)
  await clock.settle()

  const said = await words(ui)
  expect(said).toContain('Watch turned off')
  expect(said).toContain('Excalidraw removed')
  expect(said).toContain('New Thing installed')
  expect(await stands(ui, 'watch@claude-video')).toBe('OFF')
  await ui.unmount()
})

test('a look that fails is not taken for everything being removed', async ($, on) => {
  const { broken } = world(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  broken.isOn = true
  await ui.press({ key: 'refresh' })
  expect((await words(ui)).some(x => / removed$/.test(x))).toBe(false)
  broken.isOn = false
  await ui.press({ key: 'refresh' })
  expect((await words(ui)).some(x => / installed$/.test(x))).toBe(false)
  expect(await words(ui)).toContain('Nothing yet in this chat.')
  await ui.unmount()
})

test('Reload this chat shows only when a row lags and the chat can reload, and runs the reload', async ($, on) => {
  const { reloads } = world(on, { canReload: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run(typed(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'reload' })).toBeUndefined()

  await ui.press({ key: 'sw:watch@claude-video' })
  expect(await ui.find({ key: 'reload' })).toBeDefined()
  await ui.press({ key: 'reload' })
  expect(reloads).toEqual(['reload-plugins'])
  expect(await words(ui)).toContain('This chat reloaded its mods.')
  await ui.unmount()
})

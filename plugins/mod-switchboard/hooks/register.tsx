import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { PILL_HEIGHT, PILL_WIDTH, pill } from './look'
import type { Board, Change, ModRow } from '../types'

// The Mods pane: every mod and plugin on this computer, one row each, with an
// On/Off switch. A switch runs `claude plugin enable` or `claude plugin
// disable`, the same thing the /plugin menu does, so Off means off in every
// new chat. The list comes from `claude plugin list --json`, plus what this
// chat loaded that the command does not list (built-in mods, this chat's own).

const ME = 'mod-switchboard'
const PANE = 'mods'
const TITLE = 'Mods'
const WATCH_MS = 5000
const CHIP_COLS = 12
const PILL_COLS = 8
const KEPT_CHANGES = 6
// Figure spaces: each as wide as a digit, so the pressable part covers the pill.
const PRESS_AREA = '\u2007\u2007\u2007\u2007'

const EMPTY: Board = { rows: [], builtIn: [], problem: '', canReload: false, scannedAt: 0 }

const board = atom({ plugin: 'mod-switchboard', key: 'board' } as const, EMPTY, { shape: 'board-1' })
const note = atom({ plugin: 'mod-switchboard', key: 'note' } as const, '')
const busy = atom({ plugin: 'mod-switchboard', key: 'busy' } as const, '')
const changes = atom({ plugin: 'mod-switchboard', key: 'changes' } as const, [] as readonly Change[], { shape: 'changes-1' })
const LOADED = { plugin: 'engine', key: 'plugins' } as const

// Module variables start over at a reload. Both are found again by themselves.
let cli = ''
let stamp = -1
let scanning: Promise<void> = Promise.resolve()

const text = (v: unknown) => (typeof v === 'string' ? v : '')
const bare = (name: string) => name.split('@')[0] ?? name
const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 160)

function cut(s: string, n: number) {
  if (n <= 0) return ''
  return s.length <= n ? s : `${s.slice(0, Math.max(0, n - 3))}...`
}

function parse(raw: string): Record<string, unknown> {
  try {
    const json = JSON.parse(raw) as unknown
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

// The claude command prints one JSON line last when asked for --json.
function lastJson(out: string): Record<string, unknown> {
  const lines = out.split('\n').filter(line => line.trim().startsWith('{'))
  return parse(lines[lines.length - 1] ?? '')
}

function titleCase(name: string) {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

async function homeOf($: EngineInterface) {
  try {
    return (await $.env.get('HOME')) ?? ''
  } catch {
    return ''
  }
}

async function readText($: EngineInterface, path: string) {
  try {
    if (!(await $.fs.exists(path))) return ''
    return await $.fs.read(path)
  } catch {
    return ''
  }
}

// Runs the claude command. The app does not always pass on the PATH a terminal
// has, so the usual install folders are tried too, and the one that works is kept.
async function runCli($: EngineInterface, args: readonly string[]) {
  const home = await homeOf($)
  const tries = cli ? [cli] : ['claude', `${home}/.local/bin/claude`, '/opt/homebrew/bin/claude', '/usr/local/bin/claude']
  let last: unknown = new Error('the claude command was not found')
  for (const bin of tries) {
    try {
      const out = await $.process.run([bin, ...args], { timeoutMs: 60_000 })
      cli = bin
      return out
    } catch (err) {
      last = err
    }
  }
  cli = ''
  throw last
}

// What a folder holds: its manifest, and whether it ships a hooks module.
async function inspect($: EngineInterface, root: string) {
  const manifest = root ? parse(await readText($, `${root}/.claude-plugin/plugin.json`)) : {}
  const hooks = root ? parse(await readText($, `${root}/hooks/hooks.json`)) : {}
  return { manifest, isMod: Array.isArray(hooks.modules) && hooks.modules.length > 0 }
}

async function settingsStamp($: EngineInterface) {
  try {
    return (await $.fs.stat(`${await homeOf($)}/.claude/settings.json`)).mtimeMs
  } catch {
    return 0
  }
}

async function scan($: EngineInterface): Promise<Board> {
  const rows: ModRow[] = []
  const builtIn: string[] = []
  const builtInNames: string[] = []
  let problem = ''

  // 1. Everything installed, on or off, as the claude command lists it.
  try {
    const out = await runCli($, ['plugin', 'list', '--json'])
    if (out.exitCode !== 0) throw new Error(out.stderr.trim() || `exit code ${out.exitCode}`)
    const listed = JSON.parse(out.stdout) as unknown
    for (const item of Array.isArray(listed) ? listed : []) {
      const p = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      const id = text(p.id)
      if (!id) continue
      const name = bare(id)
      // A newer claude command also lists the mods built into Claude. They are
      // named under the rows, not switched.
      if (id.endsWith('@builtin')) {
        const title = text(p.displayName) || titleCase(name.replace(/^cc-plugin-/, ''))
        builtIn.push(p.enabled === false ? `${title} (off)` : title)
        builtInNames.push(name)
        continue
      }
      const scope = text(p.scope)
      const { manifest, isMod } = await inspect($, text(p.installPath))
      const isSelf = name === ME
      const isManaged = scope === 'managed'
      rows.push({
        id,
        name,
        title: text(manifest.displayName) || titleCase(text(manifest.name) || name),
        what: text(manifest.description),
        version: text(p.version) || text(manifest.version),
        scope,
        isOn: p.enabled === true,
        isMod,
        canSwitch: !isSelf && !isManaged,
        tag: isSelf ? 'This pane' : isManaged ? 'Set by your organization' : '',
      })
    }
  } catch (err) {
    problem = `Could not read the list with the claude command: ${why(err)}`
  }

  const known = new Set([...rows.map(r => r.name), ...builtInNames])
  let loaded: readonly { name: string; scope: string; state: string }[] = []
  try {
    loaded = (await $.state.get(LOADED)).value ?? []
  } catch {
    loaded = []
  }
  const here = new Map(loaded.map(p => [bare(p.name), p]))

  // 2. Mods written in this chat, which only this chat loads.
  try {
    const dir = `${await homeOf($)}/.claude/dev-mods/${await $.session.id()}`
    for (const entry of await $.fs.list(dir)) {
      if (entry.kind !== 'dir' || entry.name.startsWith('.')) continue
      const { manifest, isMod } = await inspect($, `${dir}/${entry.name}`)
      const name = text(manifest.name) || entry.name
      if (!text(manifest.name) || known.has(name)) continue
      known.add(name)
      rows.push({
        id: name,
        name,
        title: text(manifest.displayName) || titleCase(name),
        what: text(manifest.description),
        version: text(manifest.version),
        scope: 'session',
        isOn: here.get(name)?.state !== 'disabled',
        isMod,
        canSwitch: false,
        tag: name === ME ? 'This pane' : 'This chat only',
      })
    }
  } catch {
    // No folder for this chat means it wrote no mods.
  }

  // 3. What this chat loaded that neither list has: the built-in mods, by name,
  //    and anything else as a row with no switch.
  for (const p of loaded) {
    const name = bare(p.name)
    if (known.has(name)) continue
    known.add(name)
    if (p.scope === 'builtin') {
      const title = titleCase(name.replace(/^cc-plugin-/, ''))
      builtIn.push(p.state === 'disabled' ? `${title} (off)` : title)
      continue
    }
    rows.push({
      id: name,
      name,
      title: titleCase(name),
      what: '',
      version: '',
      scope: p.scope === 'session' ? 'handed' : p.scope,
      isOn: p.state !== 'disabled',
      // The engine does not say whether it changes the interface. One given to
      // this chat as a folder is most often a set of skills, so it goes with the
      // plugins. No setting holds it, so there is nothing to switch.
      isMod: name === ME || p.scope !== 'session',
      canSwitch: false,
      tag: name === ME ? 'This pane' : 'No switch',
    })
  }

  let canReload = false
  try {
    canReload = (await $.command.list()).some(c => c.name === 'reload-plugins')
  } catch {
    canReload = false
  }

  rows.sort((a, b) => Number(b.isMod) - Number(a.isMod) || a.title.localeCompare(b.title))
  return { rows, builtIn: builtIn.sort(), problem, canReload, scannedAt: (await $.clock.now()) || 1 }
}

// What is different between two looks: a switch that moved, here or in another
// chat, and anything installed or removed. A look that failed says nothing.
function compare(before: Board, after: Board): Change[] {
  if (before.scannedAt === 0 || before.problem || after.problem) return []
  const listed = (b: Board) => new Map(b.rows.filter(r => r.id.includes('@')).map(r => [r.id, r]))
  const old = listed(before)
  const now = listed(after)
  const found: Change[] = []
  for (const [id, r] of now) {
    const was = old.get(id)
    if (!was) found.push({ title: r.title, what: 'installed', at: after.scannedAt })
    else if (was.isOn !== r.isOn) found.push({ title: r.title, what: r.isOn ? 'turned on' : 'turned off', at: after.scannedAt })
  }
  for (const [id, r] of old) if (!now.has(id)) found.push({ title: r.title, what: 'removed', at: after.scannedAt })
  return found
}

// One look at a time, so one change is never counted twice.
function rescan($: EngineInterface): Promise<void> {
  const look = async () => {
    const before = await read($, board)
    const next = await scan($)
    stamp = await settingsStamp($)
    await update($, board, () => next)
    const found = compare(before, next)
    if (found.length > 0) await update($, changes, seen => [...found, ...seen].slice(0, KEPT_CHANGES))
  }
  scanning = scanning.then(look, look)
  return scanning
}

// Flips one switch through the claude command, then looks again.
// Answers what happened. The pane keeps only a failure as a note: a switch that
// moved shows under What changed.
async function flip($: EngineInterface, id: string): Promise<string> {
  if (await read($, busy)) return ''
  const row = (await read($, board)).rows.find(r => r.id === id)
  if (!row || !row.canSwitch) return ''
  const turnOff = row.isOn
  let said = ''
  let failed = false
  await update($, busy, () => id)
  try {
    const out = await runCli($, ['plugin', turnOff ? 'disable' : 'enable', id, '--json'])
    const result = lastJson(out.stdout)
    if (out.exitCode === 0 && result.outcome === 'ok') {
      said = turnOff ? `${row.title} is off. New chats start without it.` : `${row.title} is on. New chats start with it.`
    } else {
      const reason = text(result.message) || out.stderr.trim() || `exit code ${out.exitCode}`
      said = `Could not turn ${row.title} ${turnOff ? 'off' : 'on'}: ${cut(reason, 160)}`
      failed = true
    }
  } catch (err) {
    said = `Could not turn ${row.title} ${turnOff ? 'off' : 'on'}: ${why(err)}`
    failed = true
  }
  await update($, note, () => (failed ? said : ''))
  try {
    await rescan($)
  } catch {
    // What happened is already known. The next look fixes the list.
  }
  await update($, busy, () => '')
  return said
}

async function refresh($: EngineInterface) {
  try {
    await rescan($)
    await update($, note, () => 'List refreshed.')
  } catch (err) {
    await update($, note, () => `Could not refresh: ${why(err)}`)
  }
}

async function reload($: EngineInterface) {
  try {
    await update($, note, () => 'Reloading the mods in this chat.')
    await $.command.run({ command: 'reload-plugins' })
    await rescan($)
    await update($, note, () => 'This chat reloaded its mods.')
  } catch (err) {
    await update($, note, () => `Could not reload this chat: ${why(err)}`)
  }
}

// While the pane is open: look again when settings.json changed, which is what
// a switch flipped in another chat or in the /plugin menu does.
async function watch($: EngineInterface) {
  if (!(await $.ui.panes()).some(p => p.id === PANE)) return
  const seen = await read($, board)
  if (seen.scannedAt !== 0 && (await settingsStamp($)) === stamp) return
  if (await read($, busy)) return
  await rescan($)
}

const WHERE: Record<string, string> = {
  user: 'Installed on this computer',
  synced: 'From your Claude account',
  project: 'This project',
  local: 'This project, you only',
  managed: 'From your organization',
  session: 'Written in this chat',
  handed: 'Given to this chat when it started',
}

// The time of day, as a clock on the wall says it.
function clockTime(ms: number) {
  const d = new Date(ms)
  const h = d.getHours()
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    try {
      await $.command.register({
        name: 'mods',
        description: 'Open the Mods pane: every mod and plugin on this computer, each with an On/Off switch',
        argumentHint: '[list | on name | off name]',
        immediate: true,
      })
      $.clock.every(WATCH_MS, () => {
        void watch($).catch(() => undefined)
      })
    } catch (err) {
      $.ui.log(`mod-switchboard could not start: ${why(err)}`, { to: 'debug' })
    }
    return next(e)
  })

  // /mods opens the pane. /mods list prints the list. /mods off <name> and
  // /mods on <name> flip one switch without the pane.
  on('command.run', { command: 'mods' }, async ($, e) => {
    const words = text(e.args).trim().split(/\s+/).filter(Boolean)
    const verb = (words[0] ?? '').toLowerCase()

    if (verb === 'list' || verb === 'on' || verb === 'off') {
      try {
        await rescan($)
      } catch (err) {
        return { text: `Could not read the list: ${why(err)}` }
      }
      const seen = await read($, board)
      if (verb === 'list') {
        const lines = seen.rows.map(r => `${r.isOn ? 'on ' : 'off'}  ${r.title} (${r.id})${r.canSwitch ? '' : `, ${r.tag}`}`)
        if (seen.builtIn.length > 0) lines.push(`Built into Claude, no switch: ${seen.builtIn.join(', ')}`)
        if (seen.problem) lines.push(seen.problem)
        return { text: lines.join('\n') || 'No mods or plugins found.' }
      }
      const want = words.slice(1).join(' ').toLowerCase()
      const row = seen.rows.find(r => [r.id, r.name, r.title].some(x => x.toLowerCase() === want))
      if (!row) return { text: `No mod or plugin is called "${want}". Type /mods list to see the names.` }
      if (!row.canSwitch) return { text: `${row.title} has no switch: ${row.tag}.` }
      if (row.isOn === (verb === 'on')) return { text: `${row.title} is already ${verb}.` }
      return { text: (await flip($, row.id)) || `${row.title} did not change.` }
    }

    await $.ui.open({ id: PANE, title: TITLE })
    try {
      await update($, note, () => '')
      await rescan($)
    } catch (err) {
      await update($, note, () => `Could not read the list: ${why(err)}`)
    }
    const seen = await read($, board)
    const onCount = seen.rows.filter(r => r.isOn).length
    return { text: `Opened the Mods pane: ${onCount} on, ${seen.rows.length - onCount} off.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const now = await read($, board)
    const said = await read($, note)
    const working = await read($, busy)
    const moved = await read($, changes)
    const cols = Math.max(30, e.props.bodyColumns)
    // Two lines of a description. A terminal's letters are one cell each; the
    // other surfaces set type, where about five letters take four cells.
    // (maxLines would say this better, but older builds refuse a pane with it.)
    const perCell = e.surface === 'terminal' ? 1 : 1.25

    // What this chat has loaded. An older Claude Code does not say, and then
    // no row shows a catch-up line.
    const here = new Map<string, string>()
    try {
      for (const p of (await $.state.get(LOADED)).value ?? []) here.set(bare(p.name), p.state)
    } catch {
      here.clear()
    }

    // What this chat still has to catch up on for a row, if anything.
    const lag = (r: ModRow) => {
      if (!r.canSwitch) return ''
      const state = here.get(r.name)
      if (!r.isOn && state === 'enabled') return 'Still running in this chat.'
      if (r.isOn && state === 'disabled') return 'Not loaded in this chat yet.'
      if (r.isOn && state === 'failed') return 'It failed to load in this chat.'
      return ''
    }

    // A thin line under a heading, a thick one between two sections. A surface
    // that can draw part of a row gets a hairline, a terminal a row of dashes.
    const line = (weight: 'thin' | 'thick') =>
      e.surface === 'terminal' ? (
        <Text dimColor={weight === 'thin'} wrap="truncate-end">
          {(weight === 'thin' ? '\u2500' : '\u2501').repeat(cols)}
        </Text>
      ) : (
        <Box
          width={cols}
          height={weight === 'thin' ? 0.05 : 0.1}
          marginTop={weight === 'thin' ? 1 : 2}
          backgroundColor={weight === 'thin' ? 'promptBorder' : 'inactive'}
        />
      )

    const heading = (title: string, about: string, isFirst = false) => (
      <Box flexDirection="column">
        {isFirst ? null : line('thick')}
        <Box flexDirection="column" marginTop={1}>
          <Text size="heading" weight="semibold">
            {title}
          </Text>
          {about ? (
            <Text dimColor wrap="wrap">
              {about}
            </Text>
          ) : null}
        </Box>
        {line('thin')}
      </Box>
    )

    // The desktop app draws a plain Button with no frame, so a real one lies
    // over a drawing of the switch: it keeps the click, the keyboard and the
    // focus ring. Every other surface gets a chip in an ordinary Button.
    const toggle = (r: ModRow) => {
      const verb = `Turn ${r.title} ${r.isOn ? 'off' : 'on'}`
      if (e.surface === 'desktop') {
        const { Svg } = $.ui.resolve(e)
        const state = working === r.id ? 'working' : r.isOn ? 'on' : 'off'
        return (
          <Box>
            <Svg source={pill(state)} alt={state === 'working' ? 'Working' : r.isOn ? 'On' : 'Off'} width={PILL_WIDTH} height={PILL_HEIGHT} />
            <Box position="absolute" top={0} bottom={0} left={0} right={0} justifyContent="center" alignItems="center">
              <Button key={`sw:${r.id}`} label={verb} plain onPress={() => flip($, r.id)}>
                <Text>{PRESS_AREA}</Text>
              </Button>
            </Box>
          </Box>
        )
      }
      return (
        <Button key={`sw:${r.id}`} label={verb} onPress={() => flip($, r.id)}>
          {working === r.id ? (
            <Text dimColor>{' working '}</Text>
          ) : r.isOn ? (
            <Text backgroundColor="success" color="inverseText" weight="semibold">
              {'  ON  \u25CF '}
            </Text>
          ) : (
            <Text backgroundColor="inactive" color="inverseText">
              {' \u25CF  OFF '}
            </Text>
          )}
        </Button>
      )
    }

    const draw = (r: ModRow) => {
      const behind = lag(r)
      const where = WHERE[r.scope] ?? r.scope
      const meta = [where, r.version && r.version !== 'unknown' ? `version ${r.version}` : ''].filter(Boolean).join(', ')
      const right = r.canSwitch ? (e.surface === 'desktop' ? PILL_COLS : CHIP_COLS) : r.tag.length + 2
      const left = Math.max(16, cols - right)
      return (
        <Box key={`row:${r.id}`} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} marginTop={2}>
          <Box flexDirection="column" width={left}>
            <Text weight="semibold" dimColor={!r.isOn} wrap="truncate-end">
              {r.title}
            </Text>
            {r.what ? (
              <Text dimColor wrap="wrap">
                {cut(r.what, Math.floor(left * 2 * perCell) - 4)}
              </Text>
            ) : null}
            {meta ? (
              <Text dimColor size="caption" wrap="truncate-end">
                {meta}
              </Text>
            ) : null}
            {behind ? (
              <Text color="warning" size="caption" wrap="wrap">
                {behind}
              </Text>
            ) : null}
          </Box>
          {r.canSwitch ? (
            toggle(r)
          ) : (
            <Text dimColor size="caption">
              {r.tag}
            </Text>
          )}
        </Box>
      )
    }

    const mods = now.rows.filter(r => r.isMod)
    const plugins = now.rows.filter(r => !r.isMod)
    const onCount = now.rows.filter(r => r.isOn).length
    const isWaiting = now.rows.some(r => lag(r) !== '')

    return (
      <Box flexDirection="column" width={cols}>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Text dimColor tabular>
            {now.scannedAt === 0 ? 'Looking for mods.' : `${onCount} on, ${now.rows.length - onCount} off`}
          </Text>
          <Button key="refresh" onPress={() => refresh($)}>
            Refresh
          </Button>
        </Box>

        {now.problem ? (
          <Text color="error" wrap="wrap">
            {now.problem}
          </Text>
        ) : null}

        {mods.length > 0 ? (
          <Box flexDirection="column">
            {heading('Mods', 'Change how Claude looks or works.', true)}
            {mods.map(draw)}
          </Box>
        ) : null}

        {plugins.length > 0 ? (
          <Box flexDirection="column" marginTop={2}>
            {heading('Plugins', 'Add skills and commands.', mods.length === 0)}
            {plugins.map(draw)}
          </Box>
        ) : null}

        {now.scannedAt !== 0 && now.rows.length === 0 && !now.problem ? (
          <Text dimColor>No mods or plugins found.</Text>
        ) : null}

        {now.builtIn.length > 0 ? (
          <Box flexDirection="column" marginTop={2}>
            {heading('Built into Claude', '')}
            <Box marginTop={1}>
              <Text dimColor wrap="wrap">
                {`${now.builtIn.join(', ')}. These have no switch.`}
              </Text>
            </Box>
          </Box>
        ) : null}

        <Box flexDirection="column" marginTop={2}>
          {heading('What changed', 'Off means off in every new chat on this computer.')}
          <Box flexDirection="column" marginTop={1}>
            {said ? (
              <Text color={said.startsWith('Could not') ? 'error' : 'success'} wrap="wrap">
                {said}
              </Text>
            ) : null}
            {moved.length === 0 ? (
              <Text dimColor wrap="wrap">
                Nothing yet in this chat.
              </Text>
            ) : (
              moved.map((c, i) => (
                <Box key={`change:${i}`} flexDirection="row" justifyContent="space-between" gap={1}>
                  <Text wrap="truncate-end">{`${c.title} ${c.what}`}</Text>
                  <Text dimColor size="caption" tabular>
                    {clockTime(c.at)}
                  </Text>
                </Box>
              ))
            )}
            {isWaiting ? (
              <Box flexDirection="column" marginTop={1}>
                <Text color="warning" wrap="wrap">
                  This chat has not caught up with every switch. New chats already have.
                </Text>
              </Box>
            ) : null}
            {isWaiting && now.canReload ? (
              <Box marginTop={1}>
                <Button key="reload" onPress={() => reload($)}>
                  Reload this chat
                </Button>
              </Box>
            ) : null}
          </Box>
        </Box>
      </Box>
    )
  })
}

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, ModRow } from '../types'

// The Mods pane: every mod and plugin on this computer, one row each, with an
// On/Off switch. A switch runs `claude plugin enable` or `claude plugin
// disable`, the same thing the /plugin menu does, so Off means off in every
// new chat. The list comes from `claude plugin list --json`, plus what this
// chat loaded that the command does not list (built-in mods, this chat's own).

const ME = 'mod-switchboard'
const PANE = 'mods'
const TITLE = 'Mods'
const WATCH_MS = 5000
const SWITCH_COLS = 12

const EMPTY: Board = { rows: [], builtIn: [], problem: '', canReload: false, scannedAt: 0 }

const board = atom({ plugin: 'mod-switchboard', key: 'board' } as const, EMPTY, { shape: 'board-1' })
const note = atom({ plugin: 'mod-switchboard', key: 'note' } as const, '')
const busy = atom({ plugin: 'mod-switchboard', key: 'busy' } as const, '')
const LOADED = { plugin: 'engine', key: 'plugins' } as const

// Module variables start over at a reload. Both are found again by themselves.
let cli = ''
let stamp = -1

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
      scope: p.scope,
      isOn: p.state !== 'disabled',
      isMod: true,
      canSwitch: false,
      tag: name === ME ? 'This pane' : p.scope === 'session' ? 'This chat only' : 'No switch',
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

async function rescan($: EngineInterface) {
  const next = await scan($)
  stamp = await settingsStamp($)
  await update($, board, () => next)
}

// Flips one switch through the claude command, then looks again.
async function flip($: EngineInterface, id: string) {
  if (await read($, busy)) return
  const row = (await read($, board)).rows.find(r => r.id === id)
  if (!row || !row.canSwitch) return
  const turnOff = row.isOn
  await update($, busy, () => id)
  try {
    const out = await runCli($, ['plugin', turnOff ? 'disable' : 'enable', id, '--json'])
    const result = lastJson(out.stdout)
    if (out.exitCode === 0 && result.outcome === 'ok') {
      const said = turnOff ? `${row.title} is off. New chats start without it.` : `${row.title} is on. New chats start with it.`
      await update($, note, () => said)
    } else {
      const reason = text(result.message) || out.stderr.trim() || `exit code ${out.exitCode}`
      await update($, note, () => `Could not turn ${row.title} ${turnOff ? 'off' : 'on'}: ${cut(reason, 160)}`)
    }
  } catch (err) {
    await update($, note, () => `Could not turn ${row.title} ${turnOff ? 'off' : 'on'}: ${why(err)}`)
  }
  try {
    await rescan($)
  } catch {
    // The note already says what happened. The next look fixes the list.
  }
  await update($, busy, () => '')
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
      await flip($, row.id)
      return { text: (await read($, note)) || `${row.title} did not change.` }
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
    const cols = Math.max(30, e.props.bodyColumns)
    const left = Math.max(16, cols - SWITCH_COLS)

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

    const draw = (r: ModRow) => {
      const behind = lag(r)
      const where = WHERE[r.scope] ?? r.scope
      const meta = [where, r.version ? `version ${r.version}` : ''].filter(Boolean).join(', ')
      return (
        <Box key={`row:${r.id}`} flexDirection="row" justifyContent="space-between" gap={1} marginTop={1}>
          <Box flexDirection="column" width={left}>
            <Text bold dimColor={!r.isOn} wrap="truncate-end">
              {cut(r.title, left)}
            </Text>
            {r.what ? (
              <Text dimColor wrap="wrap">
                {cut(r.what, left * 2 - 2)}
              </Text>
            ) : null}
            {meta ? (
              <Text dimColor italic wrap="truncate-end">
                {cut(meta, left)}
              </Text>
            ) : null}
            {behind ? (
              <Text color="warning" wrap="wrap">
                {behind}
              </Text>
            ) : null}
          </Box>
          {r.canSwitch ? (
            <Button key={`sw:${r.id}`} onPress={() => flip($, r.id)}>
              {working === r.id ? (
                <Text dimColor>{' working '}</Text>
              ) : r.isOn ? (
                <Text backgroundColor="success" color="inverseText" bold>
                  {'  ON  ● '}
                </Text>
              ) : (
                <Text backgroundColor="inactive" color="inverseText">
                  {' ●  OFF '}
                </Text>
              )}
            </Button>
          ) : (
            <Text dimColor italic>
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
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text dimColor>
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
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Mods</Text>
            <Text dimColor wrap="wrap">
              Change how Claude looks or works.
            </Text>
            {mods.map(draw)}
          </Box>
        ) : null}

        {plugins.length > 0 ? (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Plugins</Text>
            <Text dimColor wrap="wrap">
              Add skills and commands.
            </Text>
            {plugins.map(draw)}
          </Box>
        ) : null}

        {now.scannedAt !== 0 && now.rows.length === 0 && !now.problem ? (
          <Text dimColor>No mods or plugins found.</Text>
        ) : null}

        {now.builtIn.length > 0 ? (
          <Box flexDirection="column" marginTop={1}>
            <Text bold>Built into Claude</Text>
            <Text dimColor wrap="wrap">
              {`${now.builtIn.join(', ')}. These have no switch.`}
            </Text>
          </Box>
        ) : null}

        <Box flexDirection="column" marginTop={1}>
          {said ? (
            <Text color="success" wrap="wrap">
              {said}
            </Text>
          ) : null}
          {isWaiting ? (
            <Text color="warning" wrap="wrap">
              This chat has not caught up with every switch. New chats already have.
            </Text>
          ) : null}
          {isWaiting && now.canReload ? (
            <Button key="reload" onPress={() => reload($)}>
              Reload this chat
            </Button>
          ) : null}
          <Text dimColor wrap="wrap">
            Off means off in every new chat on this computer.
          </Text>
        </Box>
      </Box>
    )
  })
}

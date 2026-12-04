// One row of the Mods pane: a mod or plugin found on this computer.
export type ModRow = {
  // What the claude command calls it, name@marketplace. A plain name for one
  // that only this chat holds.
  id: string
  name: string
  title: string
  what: string
  version: string
  // user, project, local, synced, managed, session, handed.
  scope: string
  // On in settings, which is what a new chat starts from.
  isOn: boolean
  // True for a mod (it ships a hooks module that changes the interface),
  // false for a plugin of skills and commands alone.
  isMod: boolean
  canSwitch: boolean
  // Shown in place of the switch when canSwitch is false.
  tag: string
}

// The last look at what is installed.
export type Board = {
  rows: ModRow[]
  // Names of the mods that ship inside Claude Code.
  builtIn: string[]
  // Why the list could not be read, or empty.
  problem: string
  // True when this chat has a /reload-plugins command the pane can run.
  canReload: boolean
  // 0 until the first look.
  scannedAt: number
}

// One thing that moved between two looks, newest first in the list.
export type Change = {
  title: string
  what: 'turned on' | 'turned off' | 'installed' | 'removed'
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'mod-switchboard': { board: Shaped<Board>; note: string; busy: string; changes: Shaped<readonly Change[]> }
  }
}

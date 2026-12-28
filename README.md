# ryan-mods

Mods for Claude Code. Each one lives in its own folder under `plugins/`.

## mod-switchboard

Type `/mods` to open a pane that lists every mod and plugin on your computer. Each row has an On/Off switch.

- A switch runs `claude plugin enable` or `claude plugin disable`, the same thing Claude's own plugin menu does. Off means off in every new chat.
- A chat that is already open keeps running a mod until it reloads. The row says so, and the pane offers a button that reloads the chat.
- The bottom of the pane, What changed, lists the last six things that moved while the chat was open: a switch flipped here or in another chat, a plugin installed, a plugin removed.
- `/mods list` prints the list. `/mods off <name>` and `/mods on <name>` flip one switch without the pane.
- The pane has no switch for itself. Mods built into Claude are named but not switched, and neither are plugins your organization sets.

## autocorrect

Fixes your typing in the message box, the way a phone does. A word is checked when you press Space or type punctuation after it.

- Capitalizes "I" and the first word of a sentence, puts in missing apostrophes, and fixes clear typos.
- Press Backspace right after a fix to get back what you typed. A spelling you take back is left alone from then on. A capital you take back stays down until that message is sent or cleared.
- A word it is unsure of gets a red underline and is not changed.
- It skips code, file names, links, slash commands, pasted text, words in all capitals, and names in the middle of a sentence.
- The last word is only checked if you type a space or punctuation before you press Enter.
- `/autocorrect off` and `/autocorrect on` switch it. `/autocorrect add <word>`, `remove <word>` and `words` manage the words it leaves alone.

It asks the spelling corrector built into macOS, so nothing you type leaves the computer and no model is called. On other systems only capitals and a few listed typos are fixed. It works in Claude Code, not in regular Claude chats.

## Install

At the prompt of a terminal session:

```
/plugin install mod-switchboard --marketplace ryanmartin164/ryan-mods
```

These steps name `mod-switchboard`. Put `autocorrect` in its place for the other mod.

Answer `y` to add the marketplace, then pick a scope. The user scope turns the mod on in every chat.

From a shell:

```
claude plugin install mod-switchboard --marketplace ryanmartin164/ryan-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `ryanmartin164/ryan-mods`, then Add plugin.

## What it needs

- A Claude Code build that loads mods, meaning plugins with a hooks module.
- The `claude` command on the same computer. The pane looks for it on the PATH, then in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`.

It was built and tested on macOS. It has not been tried on Windows or Linux.

## Check a change

```
claude plugin validate plugins/mod-switchboard
claude plugin test plugins/mod-switchboard
claude plugin validate plugins/autocorrect
claude plugin test plugins/autocorrect
```

Run both with the same Claude Code build that will load the mod, so the types match. The desktop app can carry a newer build than the `claude` on your PATH, and the older one then reports type errors that are not real.

The mod-switchboard tests cover the pane on all four surfaces, the drawn switch, presses both ways, a refused switch, Refresh, Reload this chat, What changed, the typed commands, and a missing `claude` command. The desktop app draws the switch as a pill; a terminal, VS Code and the phones show an ON or OFF chip.

## License

MIT. See `LICENSE`.

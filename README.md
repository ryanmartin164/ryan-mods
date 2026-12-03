# ryan-mods

Mods for Claude Code. Each one lives in its own folder under `plugins/`.

## mod-switchboard

Type `/mods` to open a pane that lists every mod and plugin on your computer. Each row has an On/Off switch.

- A switch runs `claude plugin enable` or `claude plugin disable`, the same thing Claude's own plugin menu does. Off means off in every new chat.
- A chat that is already open keeps running a mod until it reloads. The row says so, and the pane offers a button that reloads the chat.
- `/mods list` prints the list. `/mods off <name>` and `/mods on <name>` flip one switch without the pane.
- The pane has no switch for itself. Mods built into Claude are named but not switched, and neither are plugins your organization sets.

## Install

At the prompt of a terminal session:

```
/plugin install mod-switchboard --marketplace ryanmartin164/ryan-mods
```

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
```

Run both with the same Claude Code build that will load the mod, so the types match. The desktop app can carry a newer build than the `claude` on your PATH, and the older one then reports type errors that are not real.

The tests cover the pane on all four surfaces, switch presses both ways, a refused switch, Refresh, the typed commands, and a missing `claude` command.

## License

MIT. See `LICENSE`.

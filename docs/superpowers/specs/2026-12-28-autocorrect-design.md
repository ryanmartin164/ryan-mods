# Autocorrect mod: design

Approved in chat on 2026-12-28.

## Why
Typing in the Claude Code message box has no autocorrect. A lowercase "i" or a typo means going back to fix it by hand. The box should fix these the way an iPhone does.

## What it does
- Fixes a word when Space or punctuation is typed after it, never mid-word.
- Capitalizes "I", "I'm", "I'll" and the first word of each sentence.
- Fixes clear misspellings and missing apostrophes. Underlines words it is unsure about.
- Backspace right after a fix restores what was typed, and that word is left alone from then on.
- Skips file names, links, code, slash commands, pasted text and words in all capitals.
- Keeps a personal word list, and has an on/off command.

## Not in this version
Predictive text. Regular Claude chats and other apps, which mods cannot reach.

## What would make it a failure
Slow typing, lost keystrokes, a moved cursor, or changing a word that was right.

## Constraints
- Typing stays on the computer: no model or network calls.
- A mod has no direct system access; the Mac's corrector is reached by running a process through `$.process`.
- Known bad correction: "adress" becomes "dress". Guardrails must catch this kind.

## Approaches
1. Mac's own corrector plus rules for capitals (chosen): knows names and contractions, nothing to install. macOS only.
2. A fixed list of common typos: instant, but misses most mistakes.
3. A model call per sentence: best judgment, but slow, costs usage and sends drafts out early.

## Left to the builder
How the corrector process is kept fast, the confidence rule, storage of the word list, command names.

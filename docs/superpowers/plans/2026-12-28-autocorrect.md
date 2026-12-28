# Autocorrect Implementation Plan

**Goal:** Fix capitals, contractions and clear typos in the Claude Code message box as Ryan types.

**Architecture:** A pure rules file decides what to change. A small client keeps one `osascript` helper open that asks the Mac's NSSpellChecker. The hooks module joins them on `prompt.edit`.

**Tech Stack:** Claude Code mod (TypeScript), JavaScript for Automation. No packages.

**Spec:** `docs/superpowers/specs/2026-12-28-autocorrect-design.md`

## Files (all in `plugins/autocorrect/`)
- `hooks/rules.ts`: `wordAt`, `isSentenceStart`, `judge`, `correct`, `marks`. No `$`.
- `hooks/speller.ts`: helper source and a client, `ask(word)`; null when late or down.
- `hooks/register.ts`: `prompt.edit`, `prompt.change`, `session.start`, `/autocorrect`.
- `hooks/rules.test.ts`, `hooks/register.test.ts`; manifest, hooks.json, tsconfig; marketplace and README entries.

## Confidence rule
Measured on the real corrector (recieve, adress, worktree, vercel, tsx).
- Apply: only an apostrophe, space or case differs; or two neighbouring letters swapped; or one letter off, 4+ letters, same first letter, and flagged misspelled; or two off, 8+ letters, same first letter, and flagged misspelled.
- Otherwise underline. A capitalized word in mid-sentence is a name: leave it.

## Review Focus
1. `recieve.ts`: a fix made at "." is taken back when a letter follows.
2. Keys folded into one edit: each finished word is still checked; a long insert is a paste and is not.
3. Editing mid-draft: text after the cursor and the cursor itself stay right.
4. Helper slow or dead: the key lands as typed, capitals still work.
5. Undoing a capital must not stop that word being capitalized forever; undoing a spelling fix is remembered.

## Tasks
- [x] 1. Rules, test first. Run `claude plugin test plugins/autocorrect`.
- [x] 2. Helper client and hooks, test first, each Review Focus line pinned.
- [x] 3. Check against the real corrector, sent as the desktop app sends typing. Typing in the app itself is left to Ryan.
- [x] 4. README, marketplace entry, PR, merge.

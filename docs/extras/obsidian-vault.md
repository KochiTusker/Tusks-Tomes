# Input folder and Obsidian vault

<sub>Last edited 27 December 2026. Last checked for Tomes 3.0.0</sub>

Plenty of GMs already keep their campaign in Obsidian — characters, factions,
locations, the lot — and asking them to duplicate all of that into a separate
folder just to get names spelled right was never going to fly. I keep mine
there too, which is how this came about.

Tusk's Tomes has exactly two folders:

- **Input folder**, under **Campaign**: what the AI reads for grounding. Point it at an Obsidian
  vault or at any folder of notes and documents.
- **Output folder**, in **Settings → Storage and backup**: where Tomes saves the Word chronicles it writes. It is a
  real folder on your disk (a synced drive such as Google Drive works).

Input and Output can be the same folder, but don't have to be. If your Output
folder is inside your Input folder (or is the Input folder), Tomes says so:
new chronicles will also be read as lore. It is a warning only, and nothing is
blocked. Tomes compares the real locations of the two folders, so a shortcut or
link into the Input folder counts, and on Windows and macOS capital letters
don't matter.

Tomes **never writes into the Input folder**. It reads it, and that is all.
Everything Tomes derives from it (the entity index, the vault map) is kept in
the app's own data and cache folders.

## How it works

If the Input folder holds a `.obsidian` folder, Tomes reads it as an Obsidian
vault: wikilinks, `aliases:`, frontmatter and the vault map below. Any other
folder is read as a plain folder of documents (Markdown, text, Word and PDF).
The Input folder is shown with one status line, for example "Obsidian vault ·
312 notes · map built 12 Dec" or "Folder · 14 documents".

The entity index (canonical names and aliases) fixes mis-transcribed names in
Phase 1, for example "Merr" → "Meera Tarn". It prefers a curated
`_system/entity-index.json` if your vault has one; otherwise it reads each
note's frontmatter.

Tomes also recognises **nicknames**: an `aka:` or `nickname:` field, a line
such as "AKA: Mudlark" or "Nickname: Mudlark", or "Berrin Holt (aka Mudlark)"
in the note. A nickname helps Tomes find the right character, but Tomes never
swaps it for the full name in your transcript, so a nickname that is also an
everyday word, or a joke name said on purpose, is left as spoken. Use
`aliases:` only for spellings you do want corrected.

If you set no Input folder (or press **Stop using this folder** on the Input row), Tomes reads the documents in the Output folder, as
it always did. If you used the old Obsidian vault setting, a vault that was
switched on becomes your Input folder the first time you open the new version;
one that was switched off leaves the Input folder unset.

## Leaving folders out

Open **Folders to read** under the Input folder to see every folder in it, with
how many notes it holds. Untick one, press **Save folders**, and nothing in it is
used any more: not for names, in the chronicle, in the vault map, or for links in
your session notes. The folders inside it go with it. Open a folder to untick only
some of what is inside.

- Your files are never changed, and nothing counts as deleted. Tick the folder
  again and it is read from the next chronicle.
- Folders Tomes leaves out of an Obsidian vault by itself, such as `Templates`,
  are shown unticked, and you can tick them.
- A folder you add or rename later is read until you untick it.
- A copy your browser sent still holds the files of a folder you left out. Tomes
  just never reads them.
- Each campaign has its own choice, and it follows your notes if their folder
  moves. Another folder has its own, and Tomes remembers both if you go back. Your
  choices are in your backup too.
- When Tomes can't be sure, it keeps folders out and asks. Choose other notes with
  a folder of a name you left out before, or leave a folder out for one campaign and
  open another on the same notes, and nothing in it is read until you press
  **Leave it out** or **Read it**.
- Two folders on your computer with different names are two sets of notes to Tomes,
  even if they hold the same ones. Leave the folder out of each.
- With no Input folder, Tomes reads your Output folder. A folder there with the name
  of one you left out of your notes stays out too.
- In a vault, saving a change writes a new vault map, which is one request to your
  AI. Until it is there, chronicles do without a map that may tell of the folder.
- Tusk's Vault has the same list, and keeps its own choice.

## The vault map

A vault only helps if the model knows where to look in it. So after a re-index,
Tusk's Tomes asks the AI that writes your chronicles to read the vault's outline and
write a short map of it: what each folder is for, how your sessions are
numbered, which heading in a session note holds its summary, and when each kind
of note is worth reading.

The model sees the outline only: folder names, a few note titles per folder,
the most common section headings, the frontmatter keys and the `type:` values.
That covers every folder, including the ones Tomes keeps out of the lore by
itself (such as templates or planning folders), so it can say what each one is
for. Folders you unticked, folders starting with a dot and `graphify-out/` are
left out. In a vault with more than 40 folders, the smallest inner ones are
described together with the folder they are in. It never sees what's
written in your notes. The map is kept in the app's cache
folder beside the index, never in the vault.

The audit and the chronicle read the map before the lore on every chunk of the
transcript, so they know which notes matter for what's happening at the table.
It's written again only when the shape of the vault changes: a new folder, one
you leave out, or a new kind of note. Writing up last night's session note doesn't cost an AI call.
If no AI model is set up yet, or the call fails, you get a warning and
everything works as it did without a map; the next **Refresh** tries again.

### Folder roles: any vault layout

The map also gives every folder one role:

- **canon**: in-world lore (characters, places, factions, plot threads).
- **session log**: one note per played session.
- **reference**: out-of-world material such as rules, advice and inspiration.
- **exclude**: not lore at all, such as templates, indexes, tooling output and
  plans the table hasn't played yet.

Tusk's Tomes saves those roles in a small file, `.tusks-vault-layout.json`, at
the root of your Output folder, beside `tusks-lore.json`. It never goes in
the vault (and if your Output folder sits inside the vault, it isn't
written at all). Tusk's Vault reads the same file, so both apps agree on which
of your folders are lore, however your vault is laid out.

You can write the file yourself instead: put `.tusks-vault-layout.json` at the
top of your Input folder, with a `roles` entry naming each folder's role
(`canon`, `session-log`, `reference` or `exclude`). A file you write there
always wins over the one the map writes, in both apps, and neither app ever
changes it.

Once the file names at least one **exclude** folder, those are the folders
left out of the index and the knowledge base, in place of the built-in list
below. What you tick or untick under **Folders to read** comes before both.
Folders starting with a dot are always left out. A
folder the model gave no role keeps the built-in list's answer, so a template
or planning folder never becomes lore because the model skipped it. The file
applies only to the vault whose map wrote it: point Tusk's Tomes at a
different vault and the built-in list is used until that vault has its own
map. When **Send only
relevant lore** is on, notes in a reference folder and all but the newest
session log are kept out unless the transcript names them. A note the
transcript names is always sent.

To change a role by hand, edit the file: each entry is a folder path inside
the vault (spelled exactly as on disk, with `/` between folders) and its role.
The longest matching folder wins, so `Lore/Retired` can be excluded while the
rest of `Lore` stays canon. Leave `builtAt` as it is: Tusk's Tomes uses it to
tell that the file belongs to the vault's current map. If the file is deleted
or can't be read, Tusk's Tomes goes back to the built-in list. The next map
rewrite replaces hand edits.

## Choosing and refreshing the folders

Both folders are together under **Campaign**; the Output folder is in **Settings →
Storage and backup** too. Each row has its path, a **Change…** button (**Choose folder…**
while no Input folder is chosen) and, for the Input folder, the status line. On
your own computer **Change…** opens your system's folder window (File
Explorer's on Windows, Finder's on macOS, zenity or kdialog on Linux) and
Tomes reads the folder where it is, with no copy. Picking a new Output folder
asks you to confirm first, because that is where chronicles are saved from
then on.

In Docker, **Change…** keeps a copy of the folder in Tomes. To have Tomes read it
where it is, open **Read my notes where they are, without a copy**, name the
folder and paste the line Tomes writes into the **Terminal** in Docker Desktop.
Tusk's Vault can read the same folder. If you start Tomes with the scripts, use
`Choose-Obsidian-Vault.bat` (Windows), `Choose Obsidian Vault.command` (macOS) or
`./tomes.sh choose-vault` (Linux) instead.

**Refresh**, beside the Input folder, reads your notes again after you edit
them. The line next to it says when they were last read and what that read
found: how many notes were added, changed and removed. The vault map
is written if there is none yet, and again only when the shape of the vault has
changed.

You don't have to remember to press it. When you open the card, or come back to
the window, Tomes looks at the names, sizes and dates in the folder. If they
differ from what it last read, it says what changed and offers **Read them
again**. It doesn't watch the folder in between.

A chronicle that Tomes writes in the background always reads the folder as it
is at that moment, pressed or not. That holds for a folder read in place. A
folder read in your browser is a copy, so its changes only arrive with
**Refresh**.

### If the folder moved, or it's the wrong one

If the folder can't be found (it was moved, renamed or deleted, or its drive
isn't connected), Tomes says so and asks you to **Show where it is now**. It
never takes a missing folder for notes you deleted. Until it is found, new
chronicles are written without those notes. A folder read in your browser is
different: Tomes goes on using the copy it has. A chronicle written by the open
page waits up to a minute for a folder that doesn't answer, such as a drive that
is asleep, and tells you if it had to begin without your notes.

When you choose a folder, Tomes compares it with the notes it last read:

- **Mostly the same notes**: it is your folder in a new place. Tomes carries on
  from there and says what changed.
- **Very different** (five or more notes before, and fewer than half of them in
  the new folder): Tomes asks first, and names the campaign. You can choose
  another folder, add it as a separate campaign, use it anyway, or keep what you
  had.

Where your browser reads the folder and Tomes keeps a copy, it also names any
notes that would go from the copy, however few, and asks first.

It asks in the same way if most of the notes have gone from the folder you
already use. Nothing in your own folders is ever changed.

> [!NOTE]
> The **Glossary** and **Speaker mappings** apply whatever the Input folder
> is. They run before AI grounding, so they stay visible and editable.

### A file that can't be read

**Campaign** names every lore file Tomes couldn't read and says why:
damaged, password-protected, empty, a scan with no selectable text, or too big.
This covers a plain folder of documents and the Output folder, not the notes of
an Obsidian vault. Your other files are read as usual. Fix or replace the file
yourself (Tomes never changes it), then press **Refresh**.

### A folder read in your browser

When Tomes runs somewhere it cannot see your disk (a cloud service, or Docker
when you have named no folder as above), **Choose folder…** opens your browser's folder window and the
browser reads the folder for Tomes. Only documents Tomes can read are sent
(Markdown, text, Word and PDF files; for an Obsidian vault, its Markdown notes),
never anything in a hidden folder such as `.obsidian`, so a plain folder of
Word and PDF files works too. Tomes keeps its copy in its
own data folder, so it survives a restart, and your folder is never changed.
Notes past the limits are left out, and Tomes says how many: one over 2 MB,
more than 5,000, or more than 64 MB in all.

**Refresh** sends only what changed: your browser lists the files with their
size and modified time, Tomes says which are new, changed or gone, and only
those are sent. Notes you have deleted are removed from Tomes' own copy, never
from your folder. The copy stays readable after Tomes restarts; when you press
**Refresh**, Chrome and Edge remember the folder and ask once to allow reading
it again, and other browsers ask you to choose the folder again. Until the browser
may read the folder again it can't see whether your notes changed, and the card
says so. If the folder is no longer where it was, Tomes keeps using the notes it
already has. (If a copy saved by an older version is no longer there, the card
asks where the folder is, and grounding uses the Output folder until you show
it.)

## Getting the most out of your vault

The integration rewards a lightly-structured vault. None of this is required —
the adapter degrades gracefully — but each item improves grounding accuracy:

- **`aliases:` is the highest-value field.** List alternate spellings and
  mishearings in each note's frontmatter so grounding can map spoken/heard forms
  to the canonical name. This is the single biggest lever on accuracy. Names
  said on purpose go in `aka:` instead, which corrects nothing.
- **One note per entity**, with a `type:` (`npc`, `pc`, `location`, `faction`,
  `deity`, `patron`, …). Unrecognised types are still indexed.

### Recommended Obsidian community plugins

- **Linter** — normalises YAML frontmatter so the adapter parses cleanly.
- **Templater** (or core Templates) — keeps new entity notes on a consistent
  frontmatter schema.
- **Dataview** — handy for maintaining an entity index / map-of-content.
- **Local REST API** — optional; enables connecting an Obsidian MCP server for
  interactive, on-demand note lookups (separate from this batch integration).

## What is skipped

- Tomes never writes to your Input folder.
- Meta folders are skipped from the index. Until the
  [folder roles](#folder-roles-any-vault-layout) file names an excluded folder,
  the built-in list is: `_system/`, `Templates/`, `.obsidian/`, `.trash/`,
  `_MOCs/`, `13 - Planning/`, `14 - Ideas/`. Dot folders are skipped either way.
- Dev/scaffolding files at the vault root are skipped too, so a generated (or
  hand-written) `CLAUDE.md`, `README`, `LICENSE`, `CONTRIBUTING`, and dotfiles
  are never indexed as lore entities.

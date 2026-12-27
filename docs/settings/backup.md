# Back up and bring back your work

<sub>Last edited 24 December 2026. Last checked for Tomes 3.0.0</sub>

Your recordings, names, voices and settings live in Tomes' own storage. A backup
puts a copy of them, and of your chronicles and transcripts, in a folder of
yours as ordinary files: you can open them without Tomes, and Tomes can bring
them back on a new or wiped computer.

## Where it is

The **Backup** card in **Settings → Storage and backup**.

## Back up

1. Choose your **Output folder** first, if you haven't. The backup goes there.
   In Docker it depends on where your work is kept: see
   [In Docker](#in-docker).
2. Press **Back up now**. Recordings are big, so the first one can take a
   while. You can close the page; it carries on.

After that Tomes also backs up by itself, once a day and a few minutes after you
finish something. Only what is new or changed is copied, and every copy is read
back and checked. Before Tomes says a backup is finished, it looks for every file
once more in the folder, and reads the new ones again.

**Use a folder that is also kept somewhere else.** A backup on the same computer
does not help if that computer is lost. An Output folder inside Google Drive,
OneDrive or Dropbox is copied online by that app. Recordings run to gigabytes, so check there
is room, both there and on your disk.

**See everything in one place.** Open **Contents.html** in the folder, in any
browser. It lists every campaign and session, newest first, with links to the
recording, both transcripts, the chronicles and the note. The files are yours:
open, copy or play them without Tomes.

## In Docker

A new install in Docker keeps everything inside Docker, and Tomes needs no
folder of yours. That is the simplest way, but it is one copy: if Docker is
reset or this computer is lost, your work goes with it. We recommend a second
copy in a folder of yours. **Home** asks for one once there is work to lose.

1. In **Settings → Storage and backup**, name a folder, best one that Google
   Drive, OneDrive or Dropbox copies online. With Google Drive, make an ordinary
   folder on your computer, such as `D:\Tomes`, and add it in Google Drive's own
   app. Docker may not be able to save into the drive that app makes. Tomes writes a line with it. Paste
   that into the **Terminal** in Docker Desktop, and Tomes restarts. (If you start
   Tomes with the scripts, run the Choose Output Folder one instead.)
2. That is all. The first copy starts by itself about a minute later, and new
   work follows.

The folder holds copies only. Tomes keeps working from its own, so a file you
change or delete there doesn't change in Tomes, and the next backup puts it back.

**If you already had a folder, nothing changes.** An install that saves into the
`data` folder, or into a folder you chose, goes on doing that, and its backup
goes there too, as described above.

To take out one thing without any folder, use the save buttons: a chronicle
saves as Word, a transcript under **More** on its page in the Library, and a
recording under **Recordings** in the Library.

## What is in the folder

`Contents.html` lists it all. Tomes writes it again after each backup.

**A second copy from Docker** keeps everything of a session together:

```
Campaign name/
└── Session 07 - 2026-03-05/
    ├── Recording/           the zip you uploaded, and a track for each speaker
    ├── Raw transcript/      as it was heard
    ├── Edited transcript/   with names corrected
    └── Chronicle/           full and short, as Word documents and as text, and the Obsidian note
```

The date is the day you played, or the day the chronicle was saved if Tomes
doesn't know it. The Word documents are made for you, and quotes, jests and gore
are in the full chronicle. A recording with no chronicle yet waits in
`Recordings`, under its date and name, and moves to its session once the
chronicle is written. So do the files of a session you give another number. Tomes
only moves its own copies: one you have changed or added stays where it is.

**A backup in your Output folder** leaves your finished work where Tomes uses it, and adds
the rest:

| Folder | What it holds |
|---|---|
| `Sessions`, `Transcripts`, `Obsidian notes` | Your chronicles, transcripts and notes of sessions. They were there already |
| A campaign's own folder | The same for a campaign you keep apart. One kept in a folder elsewhere is copied to `Campaigns`. If Tomes can't find a campaign's folder, it backs up the rest and says which one is missing |
| `Recordings` | One folder for each session you uploaded, named by its date and its name in Tomes, with every speaker's track and the zip you uploaded. One backed up by an earlier version keeps the folder it has |
| `Full chronicles` | Every full chronicle and the transcript it was written from, as plain text files |

Both also hold:

| Folder | What it holds |
|---|---|
| `Notes copy` | Your notes folder, if you tick [the copy of it](#a-copy-of-your-notes-too) |
| `.tomes` | The Library, dice from Foundry, your Campaign Wrapped list, what an AI found for it and the Wrappeds you made (not their videos: save those yourself), names, voices and settings |
| `Earlier versions` | What a file looked like before it changed |
| `Records` | What each backup holds, so Tomes can check it and bring it back |

If you keep notes of your own in this folder, Tomes still reads them, also in a
folder of yours called `Records` or `Recordings`. It never reads what the backup put
there as notes.

A backup never deletes anything. A recording you delete in Tomes stays in
the folder, so it only grows. Leave the files where they are: Tomes
finds them by name.

**In your Output folder, chronicles and transcripts are different.** `Sessions`, `Transcripts`, `Obsidian notes` and the
saved chronicles are the ones Tomes works with, not a second copy. Change or
delete one, and it changes there too. Tomes keeps the older version, but only on
this computer. Google Drive, OneDrive and Dropbox also keep deleted files for a while.

## A copy of your notes too

Tick **Keep a copy of my notes there too** on the Backup card, and the next backup
copies your notes folder, pictures included, into `Notes copy`. After that only
what changed is copied, once a day, with other new work, or when you press **Back up now**.

- Tomes only reads your notes, and never puts anything back into them.
- Change a file in the copy, and it stays as you made it. When the note itself
  changes later, the new one is saved beside yours.
- A note you delete or rename stays in the copy under its old name.
- Hidden files, such as Obsidian's own settings, are left out: a plugin may keep a key there.
- No copy is made when your notes and the backup folder are inside one another.

## Bring something back

1. Choose the same folder on this computer (the Output folder, or in Docker the
   folder for the second copy).
2. Press **Bring something back** and pick a backup. The newest is first.
3. Press **See what it brings back**. Tomes compares every file, and nothing
   changes yet.
4. Press **Bring it back**.

Nothing you have now is deleted. A saved chronicle you moved, edited or added to
since this computer made that backup stays as it is, and is not listed twice. Its
Obsidian note stays as it is too. An
unfinished session whose chronicle is in your Library by now is left out. To get
those too, such as the words from before an edit, press **Also bring these back,
beside what you have** first. A chronicle edited on another computer is kept
twice. Any other file that differs is saved beside yours, and names and settings
are joined, with yours kept where both have their own. A
recording that got another part on a second computer gets that part here too, and
a run that has gone on since the backup stays as it is now. If your settings file
is damaged, it stays as it is too: [set your settings again](../troubleshooting/faq.md)
first, then bring back a backup from before it was damaged. Add
your keys and sign in again afterwards: they are never in a backup.

A campaign kept in a folder elsewhere needs a folder on this computer first.
Bring back the rest, then find that campaign under **Campaign**, choose an empty
folder for it, and bring the same backup back again.

## When Tomes stops and asks

| It says | What to do |
|---|---|
| It can't reach the folder, or sees no sign of your backups in it | Connect the drive, or start the app that syncs it, and press **Back up now**. If Tomes runs in Docker, restart it after connecting a drive. Press **This is a new folder, use it** only if you chose a new one |
| This is not the folder your backups went to before | Choose that folder again, or press **Use this folder from now on** |
| Another computer's backup is in the folder | On a new computer, bring that backup back first. To let two computers share the folder, press **Keep both in this folder**. If one of them works in that folder as its Output folder, press **Back up now** there first, so that the other knows which files to leave alone |
| Much of your work has gone since the last backup | Check that it really went. A missing drive looks the same. Then press **Back up what is here** |
| It can't find a campaign's folder | Connect its drive, or press **show Tomes where it is** beside it under **Campaign**. Everything else is in the backup |
| Some files could not be copied | Close any program using them. Rename one that has a `\` in its name. Everything else is in the backup, and Tomes tries those again in an hour |
| Files could not be found whole in your backup folder | Something lost, changed or is holding them after they were copied: the drive, the app that syncs it, or another program. Check that, then press **Back up now**. Tomes also tries again in an hour |
| Files have gone from Tomes and from your backup folder | Try **Bring something back**. If it can't, look in an older copy of the folder, or in the deleted files of the app that syncs it. Tomes says this once |
| The disk is full | Make room and press **Back up now**. The last good backup is untouched |

## What is left out

Your keys and sign-ins, your notes folder unless you tick [the copy of it](#a-copy-of-your-notes-too), the copy of it
Tomes makes when you pick it in the browser, speech models
and other downloads, anything else you keep in the folder yourself, and work
that is only in an open page.

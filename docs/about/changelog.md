# Changelog

<sub>Last edited 27 December 2026</sub>

What changed between versions. The rest of the documentation describes how the
current version works and does not carry version history — if you want to know
what something used to do, this is the page for it.

## When each version came out

| Version | Released |
|---|---|
| 3.0.0 | December 2026 |
| 2.9.2 | 17 December 2026 |
| 2.9.0 | 17 December 2026 |
| 2.8.0 | 18 November 2026 |
| 2.7.0 | 17 November 2026 |
| 2.5.0 | 24 August 2026 |
| 2.0.0 to 2.0.4 | 9 August 2026 |
| 1.3.0 | 7 August 2026 |
| 1.2.0 | 4 June 2026 |
| 1.1.0 | 29 May 2026 |
| 1.0.0 | 22 May 2026 |

## 2026-12 — The new look, and chronicles that carry on without the page (3.0.0)

**Coming from 2.9? What matters most:**

- **A new look.** **Home** shows the one thing to do next.
- **Close the page and the work carries on:** chronicles, extras, short versions and a Reforge.
- **Docker starts with one pasted line.** No download and no script.
- **Set up with what you have:** one OpenRouter key, or your Claude or ChatGPT plan. Gemini keys still
  work; steps you never chose a model for now use newer models, which cost more.
- **Better quote lists.** 25 at most, whole exchanges, and you can choose, join, mend or remove them yourself.
- **Your work is easier to keep:** backups as ordinary files, an Obsidian note for each chronicle you finish or change, and a Library you can search.
- **You see the cost and who pays** before you begin.
- **Campaign Wrapped** (experimental, off until you turn it on) turns a campaign into cards and a video.

Everything else is listed below.

**Updating from 2.9.2 or any other 2.x version.** Your settings, keys, saved chronicles,
recordings, speaker names, glossary and paused runs are kept, in both the Docker
version and the install without Docker. What you will notice:

- **Tomes opens in its new look.** The tabs are now a menu: **Home**,
  **Library**, **Campaign**, **Settings** and **Help**.
  [Where things moved](../settings/the-new-look.md). To go back to the old tabs,
  open **Settings → Look** and untick **Use the new look**.
- **Finish or pause a chronicle before you update.** A paused one waits for you
  on **Home** afterwards. Keep your own copy of a transcript you pasted but
  never started.
- **A Gemini key that only works from a web page** can't be used by chronicles
  that run without the page. Tomes says so and pauses. Use a key without that
  restriction, or turn off **Keep runs going when the page closes**.
- **In Docker you need no script any more.** Paste one line instead, and Tomes
  asks where your folder is and goes on with it.
  [The steps](../getting-started/docker.md#coming-from-an-earlier-docker-version).
  The scripts still work, and updating with them changes nothing about where
  your work is.
- An Obsidian vault you had switched on becomes the **Input folder** by itself.
  In Docker, if you picked your vault in the browser, open the **Folders** card
  and press **Refresh** once, so Tomes reads it again. From then on the copy
  survives restarts.
- **A plan you are signed in to now goes before a key**, if you have never chosen
  an AI or written a chronicle. Otherwise the AI you use stays the same. If you
  chose a plan or a free key that is no longer connected, Tomes now says so
  instead of moving to a paid key.
- **A new folder, Obsidian notes, appears in your Output folder.** Each chronicle
  you finish or change from now on gets a note in it. Tomes never reads them as lore. To go
  without, untick it in **Settings → Style and content**.
- **Still on the install without Docker?** It keeps working and updates as
  before. Docker is the recommended way now, and
  [these steps](../getting-started/docker.md#moving-from-the-install-without-docker)
  bring your work across.
- **The Update button says you have "1 uncommitted change"?** Setting up 2.9.2
  with Node.js 22 can leave a changed `package-lock.json`, which is not your
  work. [One command](../getting-started/installation.md#the-update-button-says-uncommitted-change)
  clears it, and updates after 3.0.0 no longer stop for it.
- **New Gemini models by default.** Google no longer gives the 2.5 models to new
  keys, so a step you never chose a model for now uses Gemini 3.1 Pro or Gemini 3.8
  Flash. A model you chose yourself stays. On those defaults a three-hour session
  costs about $4.74 instead of $3.70. Google doubles the price of 3.8 Flash on
  1 January 2027, and the estimates change over on that day.
  [What it costs](../models/costs.md).

**New.**

- **See what a recording will take before you start it.** After you add a Craig
  zip, Tomes shows how long it is, how much of it is speech once the silences are
  cut, what cloud transcription will cost, and, once it has transcribed one
  recording before, how long it will take.
  [Before you start](../extras/audio-transcription.md#before-you-start).
- **The estimate allows for how long Gemini 4 thinks over the quotes.** That can
  be most of what they cost, so the price before you begin is closer to the bill. The setting
  for thinking on quotes and on the short version now shows as ticked when it is
  on, and unticking it covers every request of the quotes step, in Reforge too. What Campaign Wrapped asks of
  the same model is priced the same way.
  [What it costs](../models/costs.md).
- **Long answers on Gemini 4 have more room.** Its thinking counts towards the
  length of an answer, so a busy part of the session could run out of room and be
  written, and paid for, again in halves. On a Gemini key it now has twice the room.
- **See what each step will cost.** Under **Begin the Chronicle**, **Cost of
  each step** lists every step with its model: what it should cost on your API
  key, or that it is in your Claude or ChatGPT plan. A finished run shows what
  each step cost. A Gemini key is now priced at Google's own prices.
  [What it costs](../models/costs.md#what-each-step-will-cost).
- **See how long your chronicle should be.** Above **Begin the Chronicle**, Tomes says
  about how many words the chronicle and the condensed version should come to. It
  counts only what was said, and learns from the last five sessions you finished.
  [How it is worked out](../chronicling/recommended-settings.md#how-long-a-chronicle-gets).
- **Start Tomes in Docker with one pasted line.** Nothing to unzip and no script:
  paste it into Docker Desktop's Terminal and click the link it ends with. The same
  line updates it, and Tomes' own pages write it for you with your folders in it.
  [How](../getting-started/docker.md).
- **A new install in Docker needs no folder.** Chronicles, transcripts and
  recordings are kept in Docker's own storage. Name a folder in **Settings →
  Storage and backup** and a second copy of everything goes there by itself.
  **Home** asks for one once there is work to lose.
  [How it works](../settings/backup.md#in-docker).
- **All your files, in one folder you can open.** A second copy from Docker is laid
  out by campaign and session, with the recording, both transcripts and the
  chronicle together, Word documents included. Open **Contents.html** in it, or in a
  backup in your Output folder, to see every session with links to its files. They
  are yours, and open without Tomes.
  [What is in the folder](../settings/backup.md#what-is-in-the-folder).
- **A copy of your notes in the same folder,** if you tick it on the Backup card.
  Tomes copies only what changed, and never touches the notes themselves.
  [How it works](../settings/backup.md#a-copy-of-your-notes-too).
- **Set up with the Claude or ChatGPT plan you already pay for.** **Set up Tusk's
  Tomes** asks about it first, signs you in on the same page, and the plan can do
  every step with no key. A key you paste is tried before you go on.
- **Plainer words** on the recording page, when the AI account is out of credit or
  the internet is down, and when a short version comes out too short. A backup
  brought back on another computer opens the campaign you played last.
- **Model lists show only what can do the job.** The list for each step leaves out
  image, video and speech models, and says so if the one you saved is among them.
  Codex has its own **Re-check**, and **Handles mature content** marks only models
  that were really tried on such scenes.
  [Choosing a provider](../models/choosing-a-provider.md).
- **Pick the model for cloud transcription from a short list.** Whisper large-v3
  stays the default, with the cheaper ones below it and the price per hour of
  speech beside each. **Show all** adds the rest that work, new ones too.
  [How it works](../extras/audio-transcription.md#cloud-transcription-optional-off-by-default).
- **Long recordings need far less memory.** A track where one person speaks for
  hours, usually the DM's, is read in pieces, with the same result. Before, one
  of three hours or more could stop part-way in Docker.
- **A missing track is never quiet.** If someone's recording can't be turned into
  text, Tomes says whose it is and offers to do just that one again. It no longer
  offers the incomplete transcript as if it were finished; **Go on without** is
  there if you mean to.
- **Cloud transcription no longer loses a player over one answer.** It is now told
  that the table speaks English, as transcription on your own computer is. Before,
  it could take a short line for another language and leave out when each word was
  said, and Tomes gave up on that person's whole recording. Such a piece is now
  asked for again, from another provider if there is one, and placed by the times
  of its lines. What a failed recording cost is counted too. **If your table
  doesn't play in English,** set **Language spoken** to **Work out the language**
  in the **Transcription engine** card.
- **Fewer made-up lines from cloud transcription.** A breath, a click or a cough on
  a quiet track could come back as "Bye" or "Thank you". Such a line is now left
  out when no voice is heard there. Short real answers stay.
- **The transcript you chose is the one that is written up.** A long session's can
  take a few minutes to prepare after **Use this transcript**. **Begin the
  Chronicle** now waits for it, where before it would have started on the one
  loaded earlier.
- **A slow AI is waited for.** An answer that takes more than five minutes, from a
  model on your own computer or a large one with a long session, is no longer
  given up on and asked for again. Tomes waits up to 30 minutes.
- **The moving background is far lighter on your computer** while the page stays
  open. It can still be switched off in **Settings → Look**.
- **Save a transcript or a recording with one press.** The transcript is under
  **More** on a session's page in the Library. A recording uploaded as separate
  files now has a save link for each one.
- **Never an empty Library by mistake.** If Tomes in Docker is started in a way
  that can't see your earlier work, it stops, says so, and helps you go on.
- **Every quote says what was going on.** One short line of setting comes with
  each quote, so it makes sense to someone who wasn't there.
- **How far the humour goes is up to the AI you use.** With **Dark** or **Filthy**
  picked under **What do you find funny?**, Tomes neither asks for the edgiest jokes
  nor forbids them, and a short note there says what to expect. If any AI refuses a
  part, the rest carries on and the page says what is missing. Anything sexual about
  minors is always blocked.
  [How it works](../chronicling/how-the-phases-work.md#phase-4--extras).
- **Innuendo and sarcasm are looked for.** Tomes now checks a plain-looking line
  against the reactions after it and what happened before it. The line above the
  quote says what was meant, and the chronicle quotes such a line instead of
  retelling it as if it were serious. It helps, but won't find them all, and a
  stronger model finds more.
  [How it works](../chronicling/how-the-phases-work.md#phase-4--extras).
- **Raised voices and late laughs count.** In a long recording, a player whose voice
  goes up and down a lot could shout all evening without one line being marked as
  loud. And with **Listen for laughter** on, a smaller model was only shown the
  laughs from the first part of a merry evening. It now gets the likeliest jokes
  from the whole of it, and looks further back from each laugh, to what set it up.
- **A running joke keeps its later scenes.** When somebody says the same line
  again later in the evening and gets a different answer, the second exchange is
  no longer taken for a copy of the first. The same goes for two exchanges that only share a short answer, like "No."
- **You are told when the quotes missed a last check**, because the AI didn't do
  the final pick or the second look at where the table laughed.
- **One refused part no longer stops a chronicle, whichever AI you use.** When
  Gemini, OpenRouter, Claude Code or Codex declines a part, that part is marked
  and the rest is written. **Repair what is missing** then lets you pick any AI
  you have connected to write it. It used to need a Gemini key.
  It also works now when the missing part opens or ends the chronicle, and for a
  part refused during a Reforge.
- **Tomes tells you when lines seem to be missing.** An AI correcting names
  sometimes drops a line without saying so. The finished page now says about how
  many. The transcript you gave Tomes still has them.
  [How it works](../chronicling/how-the-phases-work.md#if-the-ai-wont-do-a-part-or-stops-part-way).
- **Reforge on your Claude or ChatGPT plan.** The model picker now offers every cloud AI you
  have connected, Claude Code and Codex too. If the plan's allowance runs out, the finished
  parts are kept and **Resume Reforge** does the rest; a condense starts over.
- **A part Google blocks is asked for once.** Tomes no longer sends it again
  joined to the part before it, or from the free key to the paid one. It is
  marked like any other refused part.
- **An answer the AI cuts short is noticed.** When any AI stops part-way, or
  leaves a stretch of the session out, Tomes asks for that part again in smaller
  pieces. If it still can't be had, the finished page says which part is missing
  and **Repair what is missing** has another of your AIs write it. A transcript
  is never replaced by a shorter one, and **Tidy a caption file** says how many
  captions the AI skipped.
- **Money spent on an answer that came to nothing is counted**, in the cost a run
  shows and towards your spending limit. When a run pauses, the message says which
  step it was in, in plain words.
- **A model that is no longer offered doesn't stop you.** When Google or
  OpenRouter has dropped the model a step is set to, the one Tomes would pick for
  that size answers instead, on the same connection, and the page names both. Your
  choice stays as it is until you change it.
- **OpenRouter models that write short answers work.** Tomes asks each model for
  no more than it can write, so one with a small limit no longer fails.
- **What a character says is told apart from what a player narrates.** "I kick
  the door in" is no longer shown as something the character said: it has no quote
  marks and is marked **(narrating)**. Out-of-character talk is marked **(table
  talk)**. What one person does and says in a row reads as one quote, on the page,
  in Word, in Obsidian and in a copied chat message. For a chronicle you already
  have, reforge its Extras.
  [How it works](../chronicling/how-the-phases-work.md#phase-4--extras).
- **A new look.** **Home** shows the one thing to do next, what is waiting for
  you and your latest sessions. Adding a session starts with your recording or
  transcript, with the rest folded away until you want it. A chronicle being written
  has the page to itself, with its steps and what it has used so far, and a finished
  one opens as a page to read, with what you can save, check or add above it. Settings is a short list that says how each part
  is set. Guides can be read light or dark. The menu is at the side, or along the
  bottom on a phone.
- **Close the page and the chronicle carries on.** Tomes writes it by itself.
  Come back to any page to see how far along it is, answer its questions, or
  pause, stop and resume it. After a restart, one press of **Resume** goes on
  from the last finished part.
  The finished chronicle's text file is in Tomes' own `Sessions` folder even if
  no page was open.
  [How it works](../chronicling/how-the-phases-work.md#keep-a-run-going-when-the-page-closes).
- **Your choices are the same in every browser.** What the AI may write, and which
  model redoes a part it refused, used to be kept by one browser only. A page
  that was already open takes up a change when you come back to its tab.
- **Back up your work, and bring it back.** The **Backup** card in **Settings →
  Storage and backup** copies your recordings, chronicles, transcripts, names,
  voices and settings into your Output folder, as ordinary files, and checks
  every copy. Keys and sign-ins stay out. Bringing one back adds what is missing
  and keeps what you changed since, also for a campaign you had already begun on
  a new computer. [How it works](../settings/backup.md).
- **Choose which folders are read.** **Folders to read**, under your notes folder
  on the Campaign page, shows every folder in it. Untick any, at any depth, and
  nothing in it is used. The choice is kept for each campaign and in your backup,
  and Tomes asks before it reads a folder it isn't sure about.
  [How it works](../extras/obsidian-vault.md#leaving-folders-out).
- **The vault map works for big vaults too.** With very many folders, the AI was
  asked for more than fits in one answer. **Refresh** also tries again when there
  is no map yet.
- **Every helper uses the AI you chose.** The vault map, **Generate with AI** for
  a narrator, and tidying a caption file now ask the AI that writes your
  chronicles, whichever it is. Before, all three needed Gemini.
- **Back to the folder Tomes was started with.** In Docker, if you chose another
  notes folder or stopped using yours, **Read that folder** on the Campaign page
  goes back to it, with the folders you left out still left out.
- **Tomes notices when your notes change.** The Campaign page says what was
  added, changed or removed since it last read them, with **Refresh** right
  beside the folder. If the folder moved, Tomes asks where it is now. If you pick
  one that looks very different, it asks before using it.
- **The audit reads the whole session.** For a session recorded with a track per
  person, the check before the questions compared the wrong passages and could stop
  before the end. It now reads every line, so questions fit the scene they are about.
  [How it works](../chronicling/how-the-phases-work.md#phase-2--audit).
- **Fewer, better questions, to try.** Turn on **Check questions against the whole
  session** in **Settings → Updates and advanced**. Tomes then reads all its
  questions together before asking you: repeats become one, and each says where in
  the story you were and why it matters. What your players answered later on is shown
  under the questions, with the line that says so, for you to put right if it's wrong. One more AI
  request per session, and off until you turn it on.
  [How it works](../chronicling/how-the-phases-work.md#phase-2--audit).
- **Keep campaigns apart.** Each campaign can have its own notes folder and its
  own place for saved chronicles. Open a campaign and both
  change with it, also while a chronicle for another one is being written. You can also see one campaign's sessions and move a
  session to another. The campaign you are in is named under **Tusk's Tomes** on every
  page, and **Add a campaign** is there and on the **Campaign** page. Until you
  add one, nothing changes. [How it works](../extras/campaigns.md).
- **What you type and edit stays put.** Closing the clarification questions
  keeps your answers and no longer skips them, and **Open clarifications**
  brings them back. Those answers, and the moments you found funny, are still
  there after a reload, and a transcript you pasted but have not begun is still
  there after Tomes restarts. If you close the page with an edit you have not saved, or
  while a recording is still being sent or a caption file is being tidied, your
  browser asks first. Glossary and speaker edits wait while you visit another
  tab, and a row you haven't finished stays on screen when you save the rest. With
  Tomes open in two windows, saving keeps what each one changed. A chronicle
  file you have edited yourself is kept, and the new one is numbered. Each
  finished chronicle goes on with its own file when you open it again, and a
  file you delete stays deleted. The cleaned transcript in your Output folder
  follows the same rules. **Start over** asks first when what is on the page is
  not in your library, such as quotes you took without a chronicle.
- **Your browser's Back button works.** It goes to the page of Tomes you were
  on before, and from a guide in Help to what you searched for.
- **A new glossary starts empty.** It used to hold four made-up names, which
  were also looked for in your sessions. If you never saved your glossary, they
  are gone from it now.
- **Sign in to Claude Code and Codex on the page.** Both rows in **Settings → AI
  and models** say what will happen, then show one step at a time. Codex no longer
  needs a launcher or a terminal: Tomes shows a link and a short code to type into
  ChatGPT. If a code has expired, is only half copied, or you paste the link by
  mistake, you are told what to do next.
- **Codex's own list of models.** The Codex names you can pick now come from the
  Codex you are signed in to, and the ready-made plans leave the choice to it. If
  Codex stops offering a name you saved, Tomes tells you and uses Codex's default
  instead of failing. Codex is marked **Experimental** until it has been proven on
  a full session.
- **Set-up tries your key before saving it.** If the key is wrong, you are told
  beside the box and put it right there, with your other answers kept.
- **New session** offers the number after the last one in that campaign, also
  while another is still being written or waits for your answers.
- **When a session was played.** A saved chronicle says which day it was played,
  when it started and how long it ran. A Craig recording fills them in;
  otherwise Tomes asks before you begin, and you can skip it. Add or correct
  them later in the **Library**.
- **The same date everywhere.** **Latest sessions** on **Home** now gives the
  day a session was played too, as the Library does, and a day still to come
  is not accepted.
- **Plainer words** where you choose what to write and on the glossary and
  speakers cards, and the Gemini plan prices
  show only when your chronicles use Gemini.
- **Dice from Foundry (experimental, off until you turn it on).** Tomes reads
  the file the Tusk dice recorder saves and works out which rolls counted. A
  session with dice gets a **Dice** tab with its totals and the turns to check.
  Link Foundry once and its sessions come over by themselves. It needs the
  recorder, a module for Foundry that is planned for Tomes 3.1.
  [How it works](../chronicling/dice-from-foundry.md).
- **Campaign Wrapped, the list (experimental, off until you turn it on).** One
  list of what your campaign adds up to: who turned up, who talks the most, damage
  dealt and taken, natural 20s, swearing, and the running jokes you want
  counted, each with the lines behind it. The counting uses no AI.
  [How it works](../chronicling/campaign-wrapped.md).
- **Campaign Wrapped is easy to start.** Tomes offers it once, on a small card
  with a finished chronicle: one press switches it on, one more says who your heroes are, and **No thanks** puts the card away for
  good. The chronicle on screen can be read then and there with **Read this one now**, for the price beside it. While it is on it has its own place in the menu.
- **Campaign Wrapped can keep its own tally.** Say yes to a little extra AI and each new session is
  read for crimes, romances, promises and more once its chronicle is saved, also
  with the page closed. The finished chronicle then says what was found. The cost is said first, you can keep the AI away from one session, and
  Tomes tells you what stops being tracked before you turn it off.
  [How it works](../chronicling/campaign-wrapped.md#things-that-happened).
- **Choose the AI for Campaign Wrapped.** **AI for Wrapped** on its page picks the AI and the model that read your
  sessions and write the jokes, without touching the one that collects your quotes. Beside the button Tomes says
  which AI it is, whose plan or key it is on and what it costs, and it asks again before a new session goes to one
  that charges. It warns you about an OpenRouter model that isn't known to be up to it, and names better ones.
  What one AI declines, another of yours can take at a press.
  [How it works](../chronicling/campaign-wrapped.md#things-that-happened).
- **Your Wrapped (experimental).** In **Campaign Wrapped**, press **Make a
  Wrapped** and Tomes turns a session, or a whole campaign, into cards that fill the
  screen: the best exchanges, the joke that would not die, the charge sheet, and
  a card with a title for each hero. You check every card first, choose the tone,
  and can leave a player out. It starts in your group's own humour: from **What do
  you find funny?**, or else from what your table laughed at. It costs nothing. If
  you like, your own AI writes the jokes, but never a number or a name.
  [How it works](../chronicling/campaign-wrapped.md#your-wrapped).
- **Your Wrapped as a video (experimental).** Press **Make a video** and your cards
  become an MP4 to share, wide for a TV or tall for a phone, with your own song from
  the place you choose. It is made on your computer and costs nothing.
  [How it works](../chronicling/campaign-wrapped.md#make-a-video).
- **Things that happened (experimental).** With your yes, an AI goes through your sessions in **Campaign Wrapped** for the funniest scenes, crimes,
  romances, promises, last words and more. It says what it will cost first, reads
  each session once, and goes on with the page closed. Every find opens to the
  exchange in your transcript. Each crime is graded, from petty to war crime, and
  the charge sheet shows the worst of each hero. You can add things of your own to look for, and it
  suggests your running jokes.
  [How it works](../chronicling/campaign-wrapped.md#things-that-happened).
- **Laughs round the table** are counted in **Campaign Wrapped**, for sessions
  where **Listen for laughter** was on.
- **Campaign Wrapped is quicker** with a large library, when it opens and when
  you correct something.
- **Deleting a chronicle** passes what you corrected in Campaign Wrapped to another copy of that
  session. With the last copy, it goes too.
- **Started Tomes from Docker Desktop?** The first page now gives the steps to
  sign your browser in, which you do once. The link is easy to find: it is on a
  line of its own near the end of the container's **Logs**, which end with a
  clear welcome the first time and the plain address after that.
- **One lore folder, no copies.** In Docker, name your notes folder on the
  **Campaign** page and Tomes writes the line to paste, so it reads your notes where
  they are and cannot change them. Tusk's Vault can read the same folder. You can
  still pick a folder in the browser instead, which keeps a copy.
- **Jests and gore keep the whole exchange.** The lines that were said now sit
  under each description, on screen and in the downloads, and every line is
  checked against the transcript. Extras answers are longer for it, which adds
  a few cents to a long session on a paid model. Chronicles you already have
  open as before; reforge their Extras to add the lines.
- **Every session as a finished Obsidian note.** When a chronicle is finished,
  a note of it is waiting in your Output folder, under **Obsidian notes**, ready
  to copy into your vault. It holds the short version if you had one written,
  key events, jests, gore and one list of quotes, with the session, day and
  characters at the top. It links to the sessions either side and to the
  people, places and groups your vault has notes for. A note you edited is never written over. It uses no
  AI, and a tick box in **Settings → Style and content** turns it off. The
  same note is one press away under **More**, on a chronicle just finished and in the **Library**.
- **One moment is one quote.** A back-and-forth that came as several quotes is now
  one exchange. If the bit paused for a few lines and went on, "…" stands where
  lines are left out. A quote cut off mid-sentence gets the rest of it back.
  Chronicles you already have stay as they are until you reforge their Extras.
- **Cleaner files to share.** Quotes, jests and gore name the speaker by
  character, without the player's name beside it, on screen and in every file and copy; a tick box in
  **Settings → Style and content** puts them back. A name somebody says out loud can
  still be there, so look before you share. In Word, a word the AI wrote
  as `*this*` is now in italics instead of showing its stars, and headings and
  lists in the story are real ones. Odd lines such as `"bulletPoints": [` no
  longer turn up in a short version, in sessions you already have too.
- **The AI is told who the characters are, not who plays them.** Each speaker
  reaches it by their character's name, or as a number until you name the voice,
  and the names are put back in what it answers. A name said out loud still goes
  with the words.
- **A Library you can search.** Every session is one row; type a
  name, a place or a few words anybody said and Tomes finds the sessions that
  hold them. Each session opens as a page to read, with its short version,
  quotes, transcript and dice as tabs.
- **Help is in order, and you can search it.** Guides are grouped by what you are
  trying to do. The search reads every word of every guide, understands everyday
  words, and opens the right part. Each guide shows when it was last edited and
  for which version it was last checked.
- **Settings tries a key before keeping it**, as guided setup does, so a
  mistyped one is caught there and not half way into a run. If it can't be
  checked, say with no internet, it is saved and you are told. Guided setup saves
  a key as soon as it works, so it is in Settings even if you close the setup
  before its last page, and says what it does in plainer words.
- **Home says when a chronicle was stopped**, and stops offering a session you
  have deleted. The page of a session names its campaign. Looking at a backup counts the same files that bringing it back
  does.
- **You see who writes a chronicle and who pays, before you begin.** A line above
  **Begin the Chronicle** names the AI and says "No extra bill", or who charges
  you and about how much. If you have never chosen an AI or written a
  chronicle, Tomes uses the Claude or ChatGPT plan you are signed in to before
  any key. Otherwise the AI you use stays the same. **Repair what is missing**
  starts on a plan or a free key too, and says who charges, as **Restore what was
  toned down** does.
- **Costs are clearer before and after**, for your notes and for cloud
  transcription. Guided setup suggests a spending limit where there is none.
  The estimate before a run counts only what you ticked, all of your notes when all of them
  are sent, and what a model spends on thinking in a short session, so it is closer to the bill.
- **Lighter and quicker.** Tomes left open on the page uses far less of your
  processor, its pages open sooner, and the Docker version is ready within a few
  seconds of a start.
- **Tomes speaks up when something needs you.** A chronicle finished with
  something to check says so on the other pages too. You are told if one begins
  without your notes because the folder did not answer, and if Tomes stops
  answering during a transcription.
- **Adding a session says where recordings are switched on** if they are not, and
  no longer shows what the last run spent.
- **Copy a session for WhatsApp or Discord.** On a session in the
  **Library**, or one just finished, tick what to send (quick recap, one page, quotes, jests, gore or
  the full chronicle), pick the app and copy it with that app's own bold and
  italics. A text too long for one Discord message comes in parts.
- **25 quotes at most, not a hundred of them.** After a long session you see
  about five quotes for each hour you played, 25 at most, the ones the AI
  puts first, in the order they were said, with each running joke once and the rest folded under **More from this
  session**. On a Claude plan, Sonnet picks them now unless you chose another model. It is asked to name the joke before it calls a line funny, so swearing or shouting
  alone doesn't count. It won't always agree with your table. A long exchange may leave out
  a few lines at its ends, and **Show the whole exchange** brings them back. Nothing is deleted.
- **Quotes keep the whole scene.** With a cloud AI, Tomes asks which lines a moment starts
  and ends on and takes them from your transcript, so the set-up and the
  reactions stay in and the AI can't change a word. It also asks for fewer
  moments, so there is less to go through.
- **Copy just the one you want.** Every quote, jest and gore entry has its own
  **Copy** button, for WhatsApp, Discord, Obsidian or as plain text.
- **Choose the quotes yourself.** Go through a session's quotes one at a time and say
  favourite, like or leave out, with the **A**, **S** and **D** keys, the buttons, or by dragging the
  card. Your place is saved, and a count shows what is left. When you finish, the page and every
  file have only what you kept, favourites first. No AI, no cost. A quote that
  was cut off or misheard can be put right from the transcript on the way, and one encounter
  that came as two quotes can be joined, without the lines said in between.
- **Remove what isn't funny on paper.** Beside it is **Remove**. The entry goes from the
  page, its running joke, every copy and file, the automatic Obsidian note and Campaign Wrapped's
  counts and moments. **Undo**, or **Removed** at the end of the quotes, brings it back.
  Having the quotes written again starts a new list, which can have it once more. The
  transcript and the recording are not touched.
- **Extras in one place.** **Settings → Add-ons** has a switch
  each for transcribing recordings, Listen for laughter, Dice from Foundry,
  Campaign Wrapped and the link with Tusk's Vault. What is off is out of sight, and nothing is deleted.
- **Listen for laughter (experimental, off by default).** With one track per
  person, Tomes can find where people laughed together. Extras picks as before,
  then looks again at those moments for anything it missed; the session
  shows when and who. It downloads a 7 MB model when you turn it on and runs on
  your own computer. Allow half an hour or more for a long evening.
- A link from one guide to another opens it inside the app.
- **Newer Claude and ChatGPT models in Docker.** The Docker version now installs
  newer releases of Claude Code and Codex. With Claude Code, **sonnet** and
  **opus** now mean the 5.6 models. With Codex left on **default**, ChatGPT
  accounts that have GPT-6.3 Astra can use it. Your sign-in is kept.
- **Start with one OpenRouter key.** **Set up Tusk's Tomes** used to accept only
  a Gemini key. It now offers OpenRouter first, tests the key and picks the model
  that did best at each step. The same key can transcribe recordings on a
  computer without a strong graphics card. Gemini, Claude Code and Codex work as
  before.
- **Extras, the short versions and a Reforge carry on when you close the page.**
  Pressing **Generate extras**, **Condense**, **Quick recap** or **Write it
  again** on a finished chronicle used to need the page open until it was done.
  Now each carries on by itself, waits its turn behind a chronicle being written,
  can be resumed after a restart, and keeps to a spending limit of its own. They
  can only be started on the computer Tomes runs on.
- **A Reforge keeps your corrections and its result.** It starts from the text as
  you last saved it, also when you corrected it after choosing it. If the result
  can't be saved, Tomes keeps it, says so and offers **Save it now**.
- **Your recording zip is kept.** Tomes now keeps the zip you upload, not only
  the tracks inside it. Download it again from the list of sessions with one
  press, or delete it there to free the space.
- **One damaged recording no longer stops the page.** A recording whose record
  has parts missing is still listed, and everything else opens as usual.
- **Big recordings upload as they are.** A Craig zip over 2 GB no longer has to
  be unzipped by hand, and one upload can hold up to 16 GB. Tomes says so
  before unpacking if the disk does not have the room.
- **A restart costs less.** An upload stopped part way leaves no half-filled
  session or hidden copies behind, and Tomes says at start-up how many
  transcriptions are waiting to be carried on.
- **Refresh asks before it lets go of notes.** If the Input folder your browser
  reads is missing notes Tomes holds (it may still be syncing), Tomes names some
  and changes nothing until you say so.
- **Quick recap (off unless you tick it).** One short paragraph and about five
  bullets, for keeping track from session to session. Pick it before a run,
  press it on a finished chronicle, or tick it in Reforge. It is written from
  the finished chronicle, and Tomes tells you if it uses a name the chronicle
  does not.
- **The Condense length slider now sets the length with a persona too**, and 0% makes
  no condensed version, as it says.
- **The condensed version is now the story alone**, retold to the length you
  pick, without a list of bullets. Bullets are the quick recap's. Chronicles
  you saved before keep theirs, in a tab now called **Main points**.
- A speaker list or glossary that didn't load says so, with **Try again**, and
  can't be saved over until it has.
- If your saved keys, AI choices, speakers, glossary or chosen Input folder
  can't be read, Tomes now names the file on every screen and says how to put it
  right. The old file is kept.
- **What do you find funny?** Tell Tomes your table's sense of humour, and it
  looks for that when it picks jests and quotes. Leave it empty and nothing
  changes.
- **Nicknames.** Tomes recognises `aka:` and `nickname:` fields, "AKA:" lines
  and "Name (aka X)" in your notes, without ever rewriting them in your
  transcript.

### Two folders, clearer runs, and help without a graphics card

**Also new since 2.9.2.**

- **See where a run's tokens and time go.** **What it used**, under a
  finished chronicle, shows the cost, time and tokens, how many were reused from
  a cache, and the same for each step and each AI. Claude Code, Codex and local models now
  report real counts.
- **A spending limit for one run**, in **Settings → Spending** (0 means
  none). A run on an API key pauses when it has cost that much, with your
  progress saved.
- **No NVIDIA card?** The install check and the upload screen now say when
  transcription on your computer will be slow, and point to the optional paid
  cloud transcription, with its cost and what leaves your computer. Nothing is
  switched on for you.
- **An NVIDIA driver that is too old is now said plainly.** The Whisper
  install check, the setup wizard and `setup` no longer say the graphics card
  will be used when its driver is older than 525. They say what to update, and
  that transcription runs on the processor (slower) until then.
- **Cloud transcription failures can be retried.** **Try the missing track
  again** runs only the tracks that are missing, so a finished track is never
  redone or paid for again. A run where nothing came back says it failed
  instead of showing an empty transcript. Tomes says before you choose it, and
  before you start, that the speech leaves your computer.
- **Plain-English status.** The window Tomes runs in (in Docker, the
  container's **Logs**) says what it is doing and whether it is safe to stop.
- **Tomes on your home network opens by IP address**, for example
  `http://192.168.1.10:5173`. A computer name in the address is no longer
  accepted, and the page says what to type instead. Only matters if you set
  `TUSKS_HOST`.

**Cheaper runs when Tomes reads its own Output folder.** That is the case when
you have not chosen an Input folder, or when the Output folder is the Input
folder or inside it. Tomes no longer sends the cleaned transcripts of earlier
sessions to the AI as if they were lore. Your notes and chronicles there are
still read.

**Runs finish sooner.** The steps before and after the chronicle now send up to
three parts of your session to the AI at once, instead of one after another. The
requests and the cost of a whole run are the same. If your plan or provider says
to slow down, that step goes one part at a time by itself. A spending limit can be
passed by up to two parts, and a run stopped half way may ask again for up to two.
To go back to one at a time, untick **Run prep steps side by side** in
**Settings → Updates and advanced**.

**To try if you like (all off).** These are being compared on real sessions
before any becomes the default. The first five are in **Settings → Updates and
advanced**, the last one in **Settings → Add-ons**.

- **Skip unchanged chunks**: running a session again only pays for what changed.
- **Cache the lore on Claude Code**: your plan goes further on long sessions.
- **Send lore as cards**: each part is sent only the lore it names.
- **Keep a session ledger**: smoother joins between parts.
- **Carry the ledger to the next session**: works with the session ledger.
- **Fast mode**: about twice as fast on an NVIDIA card.

**A lore file that can't be read is now named.** A damaged, password-protected,
empty or scanned file used to be left out without a word. The **Folders** card
now lists each one and says what to do. Your other files are read as before.

**Fixes to the Docker version.**

- Unpacking a newer ZIP over your folder now updates Tomes: the Start launcher
  builds the new version before it starts it.
- Folder paths holding spaces, quotes or `$` work in the folder launchers.
- Docker reads the mounted Input folder on a fresh install and after an
  upgrade, without pressing **Change…**. A folder chosen with the
  **Choose Obsidian Vault** launcher now takes over from one picked earlier in
  the browser.
- A big vault no longer looks stuck: the **Folders** card shows both folders at
  once, **Refresh** ends when the folder has been read, and the Chronicle tab
  says "Reading your lore…" instead of "Not chosen".
- Choosing an Output folder in Docker now explains itself, and a new
  **Choose Output Folder** launcher (Windows, Mac and Linux) sets it. The
  Windows folder windows look like Explorer's own.
- The Input folder's **Change…** says how to switch a mounted
  folder to another one, and the Input folder is mounted read-only, so Tomes
  cannot change it. Guided setup shows a folder picked in the browser by its
  name.
- The **Diagnostics** card shows paths on your computer and points to the Logs
  launcher.
- The warning that the Output folder is inside the Input folder now works in
  Docker.
- In Docker the **Paired with Tusk's Vault** card says to choose Tomes' Output
  folder as Docker Vault's Input folder, and **Send to Vault** is not offered.
- **Settings** in Docker shows the right whisper.cpp and update status, and
  says Uninstall isn't available where Whisper is built in.
- The **Sessions** upload heading updates as soon as a transcription finishes.
- A malformed request to the Docker version gets the same plain page as other
  refused requests.
- The Windows **Support** launcher writes its file even when Windows can't read the
  latest diagnosis, and says so in it.
- The log and the Support file say which track of a recording a line is about by
  its number. The page still shows its file name.
- Docker Tomes is capped at 5 GB of memory by default.

**Fixes for everyone.**

- **Lines keep their first word.** In recordings Tomes transcribed itself, a
  line could lose its opening "I", "you" or "it's" to the end of the speaker's
  line before. It now starts where the sentence does, in the transcript, the
  quotes and the story.
- Commas stay while you type a glossary hint's misheard spellings. Before,
  they vanished and the spellings ran together as one word.
- Removing the last glossary entry and pressing **Save** removes it, instead of
  showing "Save failed".
- A speaker row with names but no Speaker ID stays on screen with a message to
  add one, instead of disappearing after **Speakers saved**.
- If your settings file is damaged or won't open, Tomes now says so on every tab
  instead of quietly using the standard settings with no spending limit. A
  damaged file is kept beside the new one, and one that won't open is never
  written over.
- Audio pieces left over when Tomes is stopped during a transcription are now
  removed the next time it starts.
- A full browser storage says so in plain words, on a phone-sized screen the
  feedback and coffee buttons no longer cover text, and in Docker the
  whisper.cpp panel says it isn't available instead of asking for paths.

- If the AI service fails while names are being fixed or during the audit, the
  run is now paused with its progress saved, like a failure in a later step.
  **Resume** carries on without paying again for the parts already done.
- A paused run you resume keeps its own campaign and session number, even if
  the page shows others by then: in its title, in Saved Chronicles, and in the
  names and folder of its Word and Markdown files. Condensing it also uses the
  length you first chose. A reforged chronicle keeps its own in the same way.
- A finished chronicle keeps the campaign and session its run began with. Typing
  the next session at the top of the page no longer saves it again under each
  name you type. To correct a name, type the right one there and press
  **File as** on the chronicle: that renames it on screen and in Saved
  Chronicles and saves its Markdown file under the new name. The file already
  saved stays where it was.
- The Markdown file saved by itself in the `Sessions` folder never replaces
  another chronicle's. A second run of the same session is saved beside the
  first, with a number: `Session 3 (2)`. A reforge no longer replaces the
  original's file.
- **Save full .docx** and **Save condensed .docx** never replace a Word file you
  have edited: a save that differs goes beside it, with a number.
- A run no longer shows as idle for a moment in its first step.
- Audit set to a local model now gets the instructions written for local
  models, so it tends to ask you a few more questions. Polish now runs whenever
  the Chronicle step is on a local model, whatever the other steps use.
- If a local model stops during Polish, **Continue from the Polish step**
  carries on from the chronicle you already have.
- The Claude Code model list offers Claude Opus 5.6 and Sonnet 5.6 when Tomes
  can't fetch the current list.
- A step set to a local model stays local after the page is reloaded. Condense,
  Extras and the outputs you pick follow your saved routing, and if the local
  model does not answer the step stops and says so.
- Opening Tomes in a second tab during a run says the run is in the other tab,
  instead of "Run interrupted" with an offer to start it again.
- The **Load** button works again after a file Tomes had to refuse.
- A long transcript pasted without blank lines keeps one speaker per line.
- Speaker names you save or re-render reach a transcript that has already
  finished.
- An audio file Tomes cannot read is refused by name, instead of becoming an
  empty session.
- A recording zip made on a Mac uploads cleanly, without an extra empty
  speaker.
- A crash or full disk while saving no longer leaves a half-written file.
- The **Chronicle** tab and **Caption Repair** no longer say a Gemini key is
  missing when Claude Code, Codex or a local runner is set up, and the card
  clears as soon as you connect one. A missing Claude Code or Codex program
  reads as not found on every platform.
- The **Claude Code** row in **Connections** updates its status as soon as its
  panel rechecks or a sign-in finishes.
- Guided setup no longer offers to skip Whisper once it is installed, names the
  Input folder already in use, and says a check that could not run was not
  checked.
- Sending a long session to the **Chronicle** tab no longer sits silent: the
  buttons say "Preparing the transcript…" and take one press.
- The Folders card opens faster on a big Input folder.
- A finished transcription also keeps its raw transcript in your Output folder,
  so a synced Output folder backs up everything together.
- **Stop using this folder** on the Input row goes back to reading the Output
  folder. A layout file you write at the top of the Input folder always wins
  over the one Tomes builds.
- **Any campaign name can be saved.** A very long name, one in another alphabet, or
  one like "CON" that Windows keeps for itself, gets a folder and files of its own.
  Session 1.5 is saved as 1.5, not as 1.
- **When something can't be saved, Tomes says why in plain words**, such as "The disk
  is full. Free some space, then try again."
- **Clearer words.** Messages name the button you will find and the services you
  use, and the link from a chronicle to Settings opens the part about AI.
- **A recording deleted while Tomes is still measuring it stays deleted**, with no
  small file left behind.

**Two folders, one card.**

- The Tome of Lore tab has one **Folders** card: the **Input folder** (an
  Obsidian vault or any folder, only ever read) and the **Output folder**
  (where chronicles are saved), each with **Change…**, and one **Refresh**.
- Refresh in a browser-read folder sends only the files that changed, and the
  copy Tomes keeps now survives a restart. A saved Input folder that has gone
  keeps its name and says "Refresh to read it again".
- An Obsidian vault that was switched on becomes the Input folder on first use.
- The card says "Input and Output can be the same folder, but don't have to be",
  and warns (never blocks) when the Output folder is inside the Input folder,
  because new chronicles would then be read as lore too.
- A folder read in your browser now takes Word, PDF and text files as well as
  Markdown, so a plain folder works in Docker; the same size limits apply, and
  the card says how many notes were left out and shows progress while a big
  folder is sent.
- Docker: the Output folder is shown by its place on your computer rather than
  `/tomes/Tusks-Lore`, Tomes refuses an Output folder that exists only inside
  Docker, and the Input folder is read in place from the folder you mounted;
  where nothing is mounted, pick it in the browser and Docker keeps a copy.
- Removed: the Lore Source, Knowledge Base, Bulk and Lore Migration cards, and
  the buttons that wrote into a vault (Word and PDF conversion, the graphify
  map, the CLAUDE.md guide).

**Known limits.** The Docker version is reachable from this computer only.
whisper.cpp GPU transcription stays out of Docker.

## 17 December 2026 — Choose your vault from the lore card, and Docker updates (2.9.2)

- The **Lore Source** card at the top of the Tome of Lore shows your Obsidian
  vault and has **Choose vault…** / **Change vault…**, so you never need the
  guided setup to pick or change it. Picking **Obsidian vault** with no vault
  chosen opens the folder window instead of sending you to another tab.
- In the Docker version, **Settings → Maintenance → Updates → Check** says
  whether a newer version is out and links to
  [Updating](../getting-started/docker.md#updating), the one page with the
  update steps.
- The Docker Update launcher gets the newest code in a cloned copy before it
  rebuilds; a ZIP download is told to get the newest ZIP.

## 2026-12 — Docker guide and a clearer Docker log (2.9.1, released with 2.9.2)

- A step-by-step [Docker install guide](../getting-started/docker.md) on the
  docs site and in the Help tab.
- Docker Desktop's own Start and Stop buttons are enough day to day. The log
  shows the address you can open, <http://localhost:5180>, and a link that
  signs a new browser in once, so no launcher is needed after the first start.
- In the Docker version, **Browse…** for the Obsidian vault in the setup
  wizard opens your browser's own folder window, as the Lore settings already
  did.
- The docs say plainly that Claude Code and Codex come with the Docker
  version: they download into your own Docker volume when you first sign in.

## 17 December 2026 — One folder for Tomes and Vault, and Docker in the box

**Version 2.9.0: the Docker version ships with Tomes, transcription can run
in the cloud, and the lore folder and Obsidian vault can be anywhere.**

**The Docker version ships with the app.** The `docker/` folder lives in this
repository and is released from the same commit as the install without
Docker, so the two always match. Docker is the recommended way to install
Tomes, and the install without Docker keeps working as it is. The image runs
Node 24 LTS, every Whisper package in it is pinned, and the launchers
recommend the latest NVIDIA driver when your card's is too old. Windows is
proven; the macOS and Linux launchers are not yet.

**Cloud transcription through OpenRouter.** The **Transcription engine** card
in **Settings → Transcription** can send the speech in each Craig track to
Whisper large-v3 through OpenRouter, on your own prepaid key, for computers
without a working NVIDIA card. It is off until you choose it. Before
**Start**, the upload panel shows the cost at live OpenRouter prices, worked
out from how much speech each track holds. Only the speech is sent, not the
silence.

**Choose your Obsidian vault in a real folder window.** **Browse…** on the
Obsidian card opens the full folder window on Windows. Where Tomes cannot open
a window on your computer, your browser opens its own and reads the vault for
Tomes, read-only, with a one-click **Reconnect** after a restart.

**Put your lore folder anywhere, with any name.** On the Tome of Lore tab,
**Choose folder…** picks the folder Tomes saves into and Tusk's Vault reads.
A Google Drive folder works. Each run's files, including its cleaned
transcript, are saved there.

**Tomes and Vault read any vault layout.** The vault map gives each folder a
role (canon, session log, reference or exclude) and saves the roles in your
lore folder, where Tusk's Vault reads them too. A vault with no saved roles is
read as before.

**Sign in to Claude Code from Settings.** The Claude Code row in **Settings →
Providers & models** has a **Sign in to Claude Code** button that shows the
link and takes the code you paste back, so no terminal is needed. **Sign
out** is beside it.

**See what a run spent.** The Chronicle tab lists what each model really
cost, line by line. After three finished runs, the estimate on the Run button
adjusts to your own runs.

**Better Extras.** Quote and jest capture finds whole funny exchanges,
including ones that cross a chunk boundary. Reforge has a tick box for each
list, so you can redo only the quotes and keep the jests and gore.

**Smaller fixes.**
- Tomes opens faster and shows an "opening…" page while it loads, and
  `Start_Tusks_Tomes.bat` opens the built app in about a second.
- The Session label starts from the header's campaign and session number.
- Chronicles save under the session number you typed.
- Gemini's Flash-Lite models are back in the picker, and Gemini 4 Carbon and
  Argon sit under a Pro+ heading.
- A file you added to the app folder no longer blocks **Apply update**.
- **Read docs** opens the page it names.
- Audio transcription works with the newest PyAV.

## 18 November 2026 — Runs that finish what they start

**Version 2.8.0: pick up where a run stopped, edit a chronicle, and
documentation with drawings.** The updater asks you to run `npm install` once
after it pulls this version, because Vite and the test tools are on their
current releases.

**Continue a run after the page closes.** If the page closes or reloads
mid-run, the **Run interrupted** screen offers **Continue from** the step it
reached. It skips the steps that finished and runs only the outputs that are
still missing, without a second entry in Saved Chronicles. **Start again from
Phase 1** and **Reset** are still there.

**Edit a chronicle.** An **Edit** button beside the chronicle, in the result
view and in a chronicle opened from **Saved Chronicles**, turns the prose into a
text box with **Save** and **Cancel**. Saving updates your saved copy and, from
the result view, the Markdown file in your campaign's sessions folder. Both
Markdown downloads give the same file.

**Chronicle files take your campaign's name.** The Markdown copy in
`Sessions/<campaign>/` is named `<campaign> - Session N.md`. Files already on
disk keep their names.

**A warning before browser storage fills up.** When browser storage passes 90%
of its usual limit, a notice says so once per page load and offers the same
backup download as the storage-full message.

**Choose whether the model list keeps itself up to date.** New models and price
changes reach the cost estimates and the model picker without you doing
anything: the app checks OpenRouter's public lists at most once a day. Untick
**Keep the model list up to date automatically** in the Model lists strip under
**Settings → Providers & models** to keep using the saved lists until you press
**Re-check**.

**Claude Code phases run on the prompt alone.** A phase gives the same result
whatever is set up in your own Claude Code; its personal settings, MCP servers
and slash commands play no part.

**The app's typefaces come with it.** Headings and text appear in their
intended faces offline and on the very first load.

**Keys kept by uninstall work after a reinstall.** `npm run uninstall` keeps
your keys unless you pass `--purge-user-data`, and they now open again once you
reinstall.

**Setup checks the ffmpeg download.** If npm skipped it, setup says how to fetch
it, so audio import does not fail later.

**Condense is now Phase 5.** Polish, which does not run today, is numbered 3.5,
between Chronicle and Extras where it would run, so the numbers count the passes
that do run. Saved settings and routing are unaffected.

**Drawings in the documentation and the Help tab.** 25 hand-drawn diagrams
explain the pipeline, the ways in, routing, pausing and resuming, and where
files live, and the Help tab now shows them as GitHub and the docs site do. The
documentation was checked page by page against the app, and the security
overview opens with a plain-English list of known risks and what you can do
about each.

**Version 2.7.0 needs Node.js 22.** Earlier releases run on Node.js 20; from
2.7.0 the app needs Node 22 or newer. Setup refuses an older Node. An install
that is already set up still starts on one, but warns with the install command
at every start, and the updater says so after it pulls, until you upgrade. The
[installation guide](../getting-started/installation.md) has the steps.

**A finished transcription says so.** When every track of a recording has been
transcribed, the transcript panel now reads **Transcription finished**, with how
many tracks were transcribed and what to press next, instead of leaving a
progress bar at 100%.

**Saving from two tabs at once no longer fails on Windows.** With Tomes open in
two tabs, a chronicle saved from both at the same moment could now and then be
refused by Windows, which showed as an error in the browser console. A save that
is briefly refused is now retried. Nothing was lost either way.

**Current Gemini and OpenAI libraries.** The Gemini and OpenAI connections, and
the libraries that handle uploads and web requests, are on their current
releases. Runs behave as before. Because the dependencies changed, the updater
asks you to run `npm install` once after it pulls this version.

**The Help pages describe the app as it is.** Pages that still mentioned an
Upload tab, a **Test connection** button or old file locations now match the
current app.

**Under the hood.** The code is organised by feature, duplicated code is merged
and code nothing used is gone. Nothing changes on screen, and the settings,
chronicles and sessions saved by earlier versions load as they did. Six local
server endpoints that the app itself never called were removed with it:
`POST /api/parse/pdf`, `POST /api/diagnostics/clear-ring`,
`POST /api/lore/index/rebuild`, `GET /api/obsidian/preview`,
`GET /api/sessions/:id` and `POST /api/local/list-models`.

**A stopped Reforge keeps its work.** When a Reforge stops part-way — a
provider out of credits, a model error, or **Cancel** — the chunks it finished
are kept. The panel says what stopped it, what was kept and what a resume will
still run, and **Resume Reforge** carries on from that point on the same
models.

**The condensed recap no longer drops part of the session.** A Condense chunk
whose answer could not be read used to be skipped without a word, so the
Condensed and Recap tabs could begin partway through the session. Slightly
malformed answers are now recovered, an unreadable chunk is re-run once, and
if it still fails the phase stops and says so rather than returning a recap
with a gap in it.

**Audit questions survive on Claude Code.** A short, valid answer — a handful
of DM questions, or none — was being read as a refusal, which left Claude Code
runs with no DM questions at all. An answer that parses as the expected JSON
now counts as an answer, however short.

**Paid OpenRouter models run at full speed.** They were waiting about a minute
before every chunk after the first; they now pause only when OpenRouter asks
them to.

**Claude Code's model list stays current.** New Claude releases appear in the
picker without an update, models chosen from the OpenRouter catalogue are no
longer flagged as possible typos, and a failed Claude Code call shows the
CLI's own reason, with a sign-in hint when the login has expired.

**Model lists say when they were last checked.** **Customise phases** now
shows when the Gemini key test last ran and when the OpenRouter catalogue was
last fetched, with a button beside each to check again. The catalogue row
covers Claude Code too, since its model list is drawn from the same
catalogue. A check that gets no answer says so and keeps the list it had,
rather than reporting an update.

**Your own models are no longer buried in the picker.** Recommended now opens
on its top six with the rest one click away, so the Gemini key, Claude Code
and Codex folders sit just below it rather than under hundreds of OpenRouter
models, and the picker opens on the folder holding the model already chosen.

**A running Reforge stays in sight.** Collapsing the panel used to hide a run
without a trace; the header now shows that it is running, the current step and
its progress, and the panel opens itself when a run starts.

## 2026-09 — Reforge picks a model per phase, and a letter means one thing

**Reforge chooses a model per phase, from the whole catalogue.** Chronicle,
Extras and Condense can each run on their own model, graded for that phase
rather than for the run as a whole, and the finished result lands on the
Chronicle screen as the chronicle on show. Phases you kept are carried over
exactly as they were.

**The lore now reaches Audit, Chronicle and Extras.** Only Ground used to see
the Knowledge Base, so the audit was weighing candidates against canon it
could not read, and the narrator had no way to put right what the table had
said wrongly about a character. Audit and Extras take the compact form;
Chronicle takes the full text in its cacheable prefix, narrowed by retrieval
when it would not fit the model's window. The cost estimate and the structural
check both account for it.

**A letter grade is capability, and nothing else.** A grade used to be quality
passed through a cost rule, so a cheap model could gain a step and the
strongest model in the catalogue read as middling. The letter now says how
well a model did; cost is a column beside it, and "quality per dollar" is a
sort the picker offers against today's prices. The Ground rubric is written
down as thresholds, so a run scores the same way next year.

**Most models carry a prediction.** Where nothing has been measured, a grade
is inferred from a model's purpose, its declared size, or how its own line has
scored, and drawn dashed so it can never be mistaken for a run. A measurement
of the same line and size outranks a prediction, and a prediction never hides
a model from the default list.

**The routing dropdowns start shorter.** Models measured poorly, models
declaring fewer than 10B parameters, and free models are held back behind a
single tick, with the same note about what free models cost instead of money
wherever the tick applies — the Reforge picker included.

**A tab switch no longer throws work away.** An in-flight run keeps running
when you leave the Chronicle tab, and a routing change you have not saved is
still there when you come back to Settings. If the routing was changed
elsewhere in the meantime, by the setup wizard or a fallback, the unsaved edit
is dropped rather than restored over it, and says so.

**Saving a route accepts every configured connection.** A per-phase route
pointing at Claude Code, Codex or OpenRouter was rejected on save; each is
accepted now.

**A transcription stays in view.** Leaving the Sessions tab while Whisper
worked used to drop the upload panel back to an empty dropzone with no way
back into the running transcript; the panel now stays mounted across tab
switches, remembers the session across a reload, and every session in the
list has a *View transcript* toggle, whether it is running or finished. A
reforge finishing no longer pulls you off whatever tab you were on; it offers
the switch instead. A chronicle run interrupted by a reload says so, with
the resume banner where the checkpoint is.

**You can tell slow from stuck.** The transcription view shows how much of
the audio is done in hours and minutes, which speaker track is in progress
and when it started, the rate against real time and an estimate of what is
left, and which engine and device are doing the work. A counter shows when
the server last reported progress; it turns amber after a minute of silence
with a note that long tracks take several minutes, and red only after far
longer than a track has been taking. A run the server lost to a restart says
it was interrupted rather than sitting at zero for ever.

**The app answers as soon as it starts.** The port is bound first and a
numbered list of start-up steps prints with elapsed times, ending in a READY
line. Opening the address early shows a starting page that names the current
step and turns into the app on its own, and the launchers open the browser on
READY instead of on a timer, so the first start after an update no longer
lands on a connection error.

**Whisper reports the device it actually ran on**, and the model load no
longer counts against the request timeout on a first-run download. A machine
without a working GPU pays for that discovery once, then runs every track on
a CPU engine that stays loaded instead of reloading the model per track. The
whisper.cpp bridge is used as soon as its binary and model check out, with no
separate install step. The speed figures in the documentation now match what
a mid-range NVIDIA card measures: about ten minutes per hour of session with
five or six speaker tracks.

## 2026-08 — OpenRouter, and a smaller set of things to configure

**One key reaches around 400 models.** OpenRouter is now a first-class
connection. Any model in its catalogue can be assigned to any phase, and the
model picker is populated from the public catalogue before you have pasted a key
at all.

**The direct Anthropic and OpenAI key slots were retired.** OpenRouter fronts
both vendors at pass-through rates — the same models, the same prices, reached
with one key. Three keys bought nothing over two except more to configure, two
more adapters to keep current as vendor SDKs move, and two more rate-limit
header formats to parse. Routing that names a retired provider is rewritten on
read to the same model in the OpenRouter namespace, matched by model and never
swapped for something cheaper, and the change is logged rather than made
silently.

**Gemini stays a separate, direct connection.** It is measurably cheaper direct
— the same Pro model lists roughly a fifth dearer through OpenRouter — and the
only generation that collapsed into a repetition loop during the comparison was
Gemini routed through OpenRouter, while the same model on the direct key was
clean on identical input. The cause was not content filtering: a deliberately
graphic passage sent three ways produced identical uncensored output on all
three.

**Six of the seven optional modules stopped being installations.** Their install
step only ever wrote a marker file and then asked for a server restart —
install-shaped ceremony for code that already shipped in the bundle. Only Audio
Transcription installs anything now. Whether one of the others is *usable* is a
detection question its own status row answers.

**Uninstalling Personas can no longer delete your work.** The old uninstall
removed `personas.json`, the file holding personas you had written yourself.
Personas is built in now and has no uninstall path, so that way of losing your
own authoring is gone by construction rather than by remembering not to click
the button.

**Routing became one surface.** It had been split across a model profiles
editor, a hybrid routing panel and two generations of preset buttons. It is now
a single list of phases with a ladder of complete presets above it, and the
per-phase detail one disclosure deep.

**A refused passage can be repaired without a Gemini key**, on OpenRouter, and an
**OpenRouter hybrid** preset keeps a whole run off Gemini. **Extras tells a
character's own words from the DM's narration** better.

**Run-start provider selection was removed.** Choosing a provider at the moment
you press Run asked the question at the point of least context. A banner above
the Chronicle controls now states which connection the next run will use.

**Cost estimates were recalibrated against real billing.** Thinking tokens bill
at the output rate, and on the chronicle phase they run near the model's
ceiling on every call — none of which was being counted. Two real bills put the
old estimate at roughly a fifth of actual. The estimator now accounts for them,
so the figures it shows are several times higher than before and considerably
closer to the truth.

## 2026-08 — Documentation

**Reorganised by what a reader is trying to do.** Pages sit on shelves —
getting started, bringing a session in, writing the chronicle, models and cost,
extras, settings, privacy, troubleshooting — and are named for the task rather
than for the file. Every previously published URL still resolves; the site
emits a forwarding page at each old path.

**Costs are generated, not typed.** Every publish prices each routing against
the live OpenRouter catalogue using the same estimator the app shows before a
run, so a model getting cheaper updates the docs without anyone editing them.

**Emoji were replaced by colour.** Red marks a warning, orange a notice, green
something that got simpler. Sections render open rather than collapsed.

## 29 May 2026 — The Condense Slider, and a bug hunt (1.1.0)

- **The Condense Slider** sets how long the short version is, as a share of the
  chronicle. Before, a short chronicle came back longer than asked.
- The short version no longer says the same thing twice in different words, and
  Tomes tells you when it comes back much longer than you chose.
- The setup scripts run on macOS and Linux, and `npm run whisper:setup` works on
  every system.
- A damaged saved run no longer opens to a blank screen, and a damaged add-on
  settings file no longer switches every add-on on.
- Tomes warns you before the browser's storage fills up during a run, and when
  you change a key while one is going.
- The Chronicle tab no longer flashes "No cloud API key configured" when you
  have one, and the self-test no longer counts a healthy install as failed.
- Gemini's Pro models moved behind billing, so the guides stopped recommending
  a fully free run.

## Earlier

Version history before this point was not kept separately; the
[roadmap](roadmap.md) records what shipped and when.

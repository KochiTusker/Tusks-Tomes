# How the phases work

<sub>Last edited 27 December 2026. Last checked for Tomes 3.0.0</sub>

A transparent, phase-by-phase account of what Tusk's Tomes actually sends to a
model, what it asks for, and what comes back. If you are choosing models — and
especially if you are trying to use cheap ones well — this is the page that
tells you what each phase is really asking of them.

Two things are worth knowing before the detail:

- **The phases are not equally hard.** One of them (Phase 1) asks a model to
  emit as many tokens as it was given, which is among the hardest things you
  can ask a language model to do reliably, and another (Phase 3) asks for
  several thousand tokens of prose per chunk. Two others ask for a few hundred
  tokens of JSON, which almost anything can manage.
- **They do not all get the same knowledge base.** This surprises people. Only
  two phases, Chronicle and Condense, see your lore in full; Ground, Audit and
  Extras get a compact glossary of it.

---

## The shape of a run

![The raw transcript is first tidied without any AI: caption noise removed, your glossary's swaps applied, speaker tags shortened. Phase 1 grounds the names and produces the grounded transcript. Phase 2 audits it, reading it beside the raw transcript, and asks the DM questions; the answers go into Phase 3 and are read by Phases 4 and 5 too. Phase 3 writes the chronicle, and Phase 4 pulls quotes, jests and gore from the grounded transcript. Phase 3.5, polish, would follow the chronicle and is not used today. The chronicle goes on to Phase 5, condense, which is optional and produces a short narrative and bullet points.](../assets/diagrams/phases-run.svg)

Phases 3 and 4 both read the **grounded transcript**, independently of each
other. Phase 5 reads the **chronicle**, not the transcript.

Closing the page does not stop a run: Tomes carries on without it, as described
below. The rest of this section is for a chronicle written by the page itself,
which is what happens when that is switched off, or when you open Tomes from
another device on your network. If that page closes or reloads, the run stops,
but every finished step is kept in the browser. The page shows "This chronicle stopped when its page closed", with a
**Continue** button that names the next step, such as "Continue from the
Chronicle step". Continue skips the steps that finished and runs only the
outputs you chose that do not exist yet, and the chronicle is saved to the
library once, not twice. The step that was in progress starts again from its
first chunk. **Start it again from the beginning** and **Clear this page** stay available.

If you open Tusk's Tomes in a second tab while a run is going, that tab says
the chronicle is being written in another tab and leaves it alone. Follow and stop the run
from the tab that started it. This works when Tomes is opened at `localhost`
(as the launchers do) or over https.

### Keep a run going when the page closes

Tomes writes the chronicle itself, not the page, so you can close the page and
come back. **Settings → Updates and advanced → Keep runs going when the page closes**
is the switch for it, on by default. The chronicle, the requests to the AI and
the cost are the same either way. How it works:

- **Choose what to write before you begin**, under **What to write**. You can
  still change it until you have answered the questions.
- **Close the page whenever you like.** The run carries on for as long as
  Tomes itself is open. **Home** shows how far along it is, on any
  window you open on this computer. **See progress** opens its page, with the
  step, what it has cost, and **Pause**, **Stop** and **Resume**.
- **Questions wait for you.** The run stops there, costs nothing, and says so
  on every page until you press **Continue to chronicle** or **Skip all**.
- **One run at a time.** Press **Add another session** to start another; it begins when
  the run before it finishes or stops for your answers. Until then the other runs
  are a line each under the form. Press a line to open that one.
- **After Tomes or the computer closes**, nothing starts by itself. Press
  **Resume** and the run goes on from the last finished part.
- **On an API key a run always has a limit**: yours from Settings, or, if you
  set none, twice the estimate and at least $0.10. It pauses there. Raise your
  own limit in Settings, then press **Resume**; with the automatic one,
  **Resume** alone allows as much again.
- **A finished chronicle** goes to your **Library** by itself and is on the page
  when you come back. The Markdown copy is written when you first open it. If
  something in it is worth checking, such as a part another AI wrote after
  the AI refused it, the other pages say so until you have looked at it here.

**What you add to a finished chronicle** (quotes and moments, the short version, the
quick recap) and a [Reforge](reforging.md) are always written this way, whatever
the switch says. Each waits its turn, can be paused, stopped and resumed, and has
its own limit. Ask for them on the computer Tomes runs on, not from another device.

Turning the switch off ends nothing: a run already going is still shown until it
is over. Another phone or computer on your network runs its own chronicles in
its own page, as before. A Gemini key that only works from a web page (an HTTP
referrer restriction) can't be used this way; the run pauses and says so. Use a
key without that restriction, or turn the switch off.

### What Tomes does side by side

With **Run prep steps side by side** on (Settings → Updates and advanced, on by
default), Ground, Audit, Extras and Condense send up to three chunks at once to
a cloud model, since each of their chunks is read on its own. The same chunks
are sent with the same words, so the cost and the quality should be the same;
each step still hands its chunks on in order. The Chronicle is always written one
chunk after another. At the first sign of a rate limit, the rest of that step
goes one chunk at a time and a chunk that was turned away is sent again. When
Claude Code or Codex says requests came too fast, Tomes waits a minute first; if
it says so again, or your plan's window is used up, the run pauses with its
progress saved. A free Gemini key, a free OpenRouter model and a local model are never sent
chunks side by side. A run's spending limit is checked before each call, so
it can be passed by up to two chunks that were already on their way. If a run
stops in the middle of one of these steps, **Resume** may ask again for up to
two chunks that had finished ahead of their turn.

**What has been tried.** Once each way on one real five-hour session, with
Claude Code on a large Claude plan: Ground took 3.6 minutes instead of 10.2 and
Extras 3.3 instead of 8.5, for the same number of requests and about as many
quotes, and the plan never said to slow down. It has not been tried with a real
smaller Claude plan, a paid Gemini or OpenRouter key, or Codex. If yours keeps
saying to slow down, turn the switch off.

---

### If the AI won't do a part, or stops part-way

Some answers cover only half of what the AI was sent, and not every AI says so.
Tomes checks each answer against the part it is about, and asks again in smaller
pieces when something is missing. If the AI refuses the part, or still can't
finish it, the run carries on and nothing is lost quietly:

- **The transcript** keeps that part word for word as you gave it, only without
  corrected names.
- **The chronicle** keeps what was written, with a mark where it stops.
- **Questions, quotes and moments** have none from that part.

- **A line or two left out while the names are corrected** is counted. An AI
  sometimes does this without saying so. The finished page then tells you about how
  many lines seem to be missing. It is a careful guess: a line the AI merged or
  gave a corrected name isn't counted. Tomes doesn't change what the AI wrote. The
  transcript you gave Tomes still has every line.

The finished page then names each refused part under **Please check**. Press **Repair what
is missing** to pick any AI you have connected; it writes only those parts. The
page also says when the AI didn't do one of the two last looks over your quotes
and moments: the final pick, or the second look at where the table laughed. Press
**Try another model** there to have the lists written again. The
short version works differently: after two answers that can't be read, it stops
and says so.

**What Tomes can't see** is an AI that answers in full and leaves one joke out
without a word. It has happened with crude ones, on Gemini and on Claude. If a
joke you remember is missing, write it under **Moments you found funny** and run
Extras again, or try another AI.

## Before any model is called

Three deterministic passes run first. They are free, they are not AI, and they
do a surprising amount of the work.

| Pass | What it does |
|---|---|
| `cleanupTranscript()` | Removes `[Music]`, `[Laughter]` and similar caption artefacts; normalises whitespace. |
| `preGround()` | Applies your glossary's **safe replacements** — exact string swaps you have declared always correct — plus a built-in D&D dictionary. Anything fixable without judgement is fixed here, for nothing. |
| `detachSpeakers()` | Replaces `[Quillfeather (Player)]` speaker tags with compact `«1»` markers, re-attached afterwards. Saves roughly 25–30 characters per utterance in every chunk of every phase. |

**Practical consequence:** the more you put in the glossary as a safe
replacement, the less Phase 1 has to reason about, and the better a cheap model
will do. This is the cheapest quality lever in the whole system.

---

## Phase 1 — Ground

**What it is for.** Speech-to-text mishears proper nouns. "Quillfeather"
becomes "quill father", "Obsidian Spire" becomes "obsidian's pyre". Phase 1 hands the
model a chunk of transcript plus a compact glossary and asks for the same text
back with those errors corrected.

| | |
|---|---|
| Input | The full transcript, in chunks |
| Knowledge base | **Compact glossary** — top ~200 proper nouns with a one-line context each, roughly 10–20 KB. Sits in the cacheable prefix. |
| Output | **A near 1:1 corrected copy.** Same length, same wording, same speaker markers. |
| Output/input ratio | **~1.0** |
| Emits JSON | No |
| Prompt scaffolding | ~1,870 characters |
| Cacheable prefix | Yes — glossary and rules are byte-identical across chunks |

**Why this phase is hard.** Asking for output as long as the input is the
single most demanding thing in the pipeline. Published work on long-form output
fidelity is consistent about this: quality degrades as output length grows, and
degradation sets in well before the numbers most people expect. Beyond roughly
4,000 tokens of required output, models start summarising, drifting, or simply
stopping — and this is true of expensive models as well as cheap ones.

**The failure modes to watch for**, in rough order of how often they bite:

1. **Summarising instead of reproducing.** The model helpfully condenses. This
   is a trained-in bias, not a prompt failure — instruction tuning rewards
   being concise.
2. **Stopping early.** Output ends mid-scene with a normal stop reason, not a
   truncation error. Raising the token limit does not fix it.
3. **Over-correction.** Supplying a glossary can cause a model to insert those
   names where nobody said them, or to tidy up spoken grammar — which destroys
   the verbatim character of dialogue.
4. **Character drift.** Some model families are documented to inject
   non-Latin characters into long English output, more often on quantised
   third-party hosting and more often the longer the passage.

All four are **mechanically detectable**, which is what makes this phase a good
place to use a cheap model deliberately rather than hopefully. You can compare
output length against input length, check the glossary terms survived, and
reject output containing characters outside the expected script. Tomes runs the
first of these itself: [an answer that leaves out part of what it was
sent](#if-the-ai-wont-do-a-part-or-stops-part-way) is not taken as the transcript,
and single lines it dropped are put back.

**Choosing a model for it.** Wants: long output without drift, no prompt-level
moderation (raw table dialogue contains what it contains), and no tendency to
write its reasoning into the reply. Does **not** especially want: reasoning
ability, world knowledge, or creative quality. This is a transcription-clerk
job, not an authorial one.

---

## Phase 2 — Audit

**What it is for.** Comparing the raw and grounded text and asking whether
anything needs a human decision — a name that could plausibly be two different
NPCs, an action whose actor was lost to cross-talk, a dice outcome that is
genuinely unclear.

| | |
|---|---|
| Input | **Both** the raw chunk and the grounded chunk, in the same prompt |
| Knowledge base | **Compact glossary**, the same form Ground takes, so the audit weighs a candidate against canon it can actually read. |
| Output | A JSON array of questions, plus any transcript fixes. Most chunks correctly return `[]`. |
| Output/input ratio | ~0.02 |
| Emits JSON | **Yes** — needs structured-output support |
| Prompt scaffolding | ~3,800 characters |
| Cacheable prefix | **None** — so its prompt is billed in full on every chunk |

**All of it, side by side.** Tomes cuts the grounded transcript into chunks,
then finds the same moments in the raw one, so every chunk is compared with its
own raw text, from the first line to the last.

**It also fixes obvious slips, lightly.** The audit reads the grounded text a
few lines at a time and checks that each reply follows from what was just
said. Where one plainly does not, because a word or name was misheard and the
right one is obvious, it may propose a fix. Tomes applies a fix only if it
changes no more than three words on one line, leaves speaker tags alone, and
names text that appears exactly once, inside the chunk the audit was reading.
Anything else is left as it was. Fixed text is what the chronicle, the extras
and the saved transcript all read. Anything uncertain stays a question for the
DM. The local-model version of the audit asks questions only.

**With Check questions against the whole session on** (Settings → Updates and
advanced, off by default), a cloud audit also leaves a short note of what happened
in each chunk. Before you are asked anything, one last AI request reads every note
and every question together, with what the session says about each.
Questions with the same answer become one. A question is left out only when the AI
points at a line in your transcript that answers it, and Tomes checks the line is
there. Under the questions, **Tomes found the answer to 3 more questions in the
session** opens to show each one with its answer and that line, so you can type
the right answer if one is wrong. The chronicle uses these answers too. If nothing
is left to ask you, a chronicle that Tomes writes with the page closed carries on
without stopping to show them. Each question that is left says where in the story you were and what the
chronicle would get wrong without your answer. If the request fails, you are asked
the questions as they were.

**With Keep a session ledger on** (Settings → Updates and advanced, off by default),
a cloud audit also lists up to three "listener's questions" per chunk: what
someone new to your campaign would ask on hearing it (who is this, where are
they, why). They never reach you; the chronicle uses them, as below.

**Worth knowing:** because it sends two copies of the chunk, this phase's input
is roughly **double** what its chunk size suggests. It is also the cheapest
phase to serve well, since the output is tiny. If you are economising, this is
the phase to put the cheapest capable model on.

**Choosing a model for it.** The only real requirement is reliable structured
output. A model that cannot emit clean JSON will fail here regardless of how
clever it is — and not every cheap model can, including some otherwise
excellent free ones.

---

## Phase 3 — Chronicle

**What it is for.** Turning the grounded transcript into readable third-person
past-tense narrative. This is the phase that produces the thing you actually
keep.

| | |
|---|---|
| Input | The full grounded transcript, in chunks, plus a 2,000-character tail of the previous chunk's prose for continuity. With **Keep a session ledger** on, chunks end at a scene break (the DM moving the story on, a divider, a two-minute pause) where one falls in the last quarter of a chunk (otherwise at the nearest paragraph or sentence end), and each chunk also carries the session ledger: what earlier chunks settled, the latest two "where we are" notes the AI wrote after a chunk (removed from the chronicle), the answers Tomes found by itself to the audit's listener's questions (in the ledger, the chunk itself, the chunk before, earlier in the session, then your lore cards), and, for any it could not answer, a reminder to use only what that part shows and invent nothing. A ledger line naming someone that sounds like a lore name but isn't one is left out. The ledger stops growing at about 1,500 tokens. With **Carry the ledger to the next session** also on, the ledger starts with what the session before settled (at most about 400 tokens of it): its saved ledger, or, the first time, a starter made by one small AI call (about 5,000 tokens) from that session's condensed chronicle in your saved chronicles, kept so the call is made once. When the run finishes, what it settled is saved under the campaign and session number at the top of the page, in Tomes' own storage (never in your lore folder). Only the session just before is read; running a session again replaces what it saved. Local models are unchanged. |
| Knowledge base | **The full text**, in the cacheable prefix. Ground fixes spelling and deliberately little else, so what the table said wrongly about a character arrives here intact, and the narrator is the pass that can put it right. When the lore would not fit the model's window, retrieval narrows it to the notes the transcript names, as Phase 5 does. With **Send lore as cards** on (Settings → Updates and advanced, off by default), each chunk instead gets a short card for each character, place or thing it or the chunk before names, and the relationships your notes state between two of them; the prefix keeps only the vault map. Local models take the compact glossary. |
| Output | Continuous narrative prose |
| Output/input ratio | **~0.3**, measured over completed runs — still not a summary: narration drops the disfluency, repetition and cross-talk that make spoken dialogue long |
| Emits JSON | No |
| Prompt scaffolding | ~8,030 characters — the largest of any phase |
| Cacheable prefix | Yes, as drawn below |

![One request to write the chronicle, in two parts. The top part is the same for every chunk: the rules and speech policy, your answers to the questions, and your lore. Under it sit three chunks of the transcript, each carrying the end of the prose written so far; a bracket under them marks that part as different every chunk. Both parts go down into one box, the model, and are sent as one prompt.](../assets/diagrams/what-a-prompt-is-made-of.svg)

| Provider | What it does with the shared part |
|---|---|
| Gemini | Stores it once and reuses it for an hour |
| OpenRouter | Marks it as cacheable, for the hosts that cache |
| Claude Code, Codex and the local runners | Sent as one prompt; Tomes asks for no caching |

**The instruction that governs everything here** is explicit in the prompt:

> Be exhaustive. This is the canonical long-form record of the session. Do NOT
> compress to save space — length comes from preserving the source's scope. A
> faithful chronicle should read at roughly the same level of detail as the
> transcript itself, not as a summary of it.

So this phase also asks for long output, several thousand tokens of prose per
chunk, with the added difficulty that it must read as continuous prose across
chunk boundaries.

**Why chunk size behaves differently here.** For Phase 1, smaller chunks are
almost pure gain. For Phase 3 they are a trade: every boundary is a seam where
the narrative can restart or repeat, and the prior-tail mechanism only partly
covers it. There is a documented floor below which shrinking chunks costs more
in coherence than it buys in focus.

**Mature content is a functional requirement, not a preference.** Real table
dialogue contains violence, profanity and dark humour, and the prompt
explicitly instructs the model not to sanitise. A model with a prompt-level
moderation filter may refuse a chunk outright, which costs the whole chunk. The
model picker flags this.

**Choosing a model for it.** This is where quality money is well spent. Wants:
sustained coherent prose, no moderation filter, a large output ceiling.

---

## Phase 3.5 — Polish

**The clean-up pass for a locally written chronicle.** It runs only when
Chronicle is routed to a local model, and on that same model. The app does not
offer a local model for Chronicle, so it does not run today. On a cloud or subscription route it returns the chronicle unchanged
and makes **no API call at all**. It exists because smaller local models
benefit from a review pass that frontier cloud models do not need.

If you are costing a run, Phase 3.5 is zero.

---

## Phase 4 — Extras

**What it is for.** Pulling out the memorable bits: quotable exchanges, jokes,
and the gore list.

| | |
|---|---|
| Input | The full grounded transcript — **independently of Phase 3** |
| Knowledge base | **Compact glossary** — every quote, jest and gore beat is attributed to a character by name, so it needs the canonical spellings. |
| Output | JSON: `{ quotes, jests, gore }`, each quote with its setting, each jest and gore entry with its lines |
| Output/input ratio | ~0.09 |
| Emits JSON | **Yes** |
| Prompt scaffolding | ~13,300 characters, plus up to ~5,000 of neighbouring lines and ~10,000 of what came earlier |
| Cacheable prefix | **None** |

**The subtlety here** is that the unit of capture for a quote is a
multi-speaker **exchange**, not a single line — a back-and-forth that only
works as a volley. That has a consequence for chunking: an exchange straddling
a chunk boundary would be cut in half on both sides. So each chunk is sent with
a short read-only margin of the lines just before and just after it, and the
model uses those to finish a moment the boundary cut off. When two chunks both
report the same moment, the fuller copy is kept.

**Innuendo and sarcasm.** Both look like nothing when taken at their word, and
the person who says an innuendo often hasn't noticed. So the model is asked to
check a plain line against what is around it: the teasing and laughter after it,
or what happened before it. "What a charming man" is sarcasm once he has spat at
you. A cloud model is shown about 10,000 characters of what came earlier for
that, as background it may not quote from. The sentence above the quote then says
what the words don't: that somebody meant the rope, or was being sarcastic, and
about what. This helps the model
find them; it won't find them all. In our trials a larger model found the
innuendo, but still missed some of the sarcasm that hung on something said much
earlier, and a smaller one missed more of both. So if your table is a dry one,
pick a stronger model for Extras. Local models are not asked.

The prompt also asks the model to find a moment's edges before writing it
down: the line that stands out is usually the payoff, so it reads back to where
that conversation started and forward through the reactions until the talk
moves on.

**What was going on.** Every quote comes with one short sentence of setting:
what was happening, and who was being spoken to or what was at stake. The model
is told to take it from the lines around the quote and to leave out anything it
isn't sure of. The sentence is the model's own words, and Tomes doesn't check it.

**Said, narrated or table talk.** A transcript doesn't mark whether a player is
speaking as their character or telling the table what the character does, so the
model judges each line. A line the character says aloud is shown in quote marks.
"I kick the door in" is shown without them and marked **(narrating)**, and so is
the DM describing the scene. People talking as themselves are marked **(table
talk)**. What one person does and says in a row reads as one quote: `Wiktoria: I
lean in and say, "you're next."` Inside one, **(table talk)** stands where the
player starts talking to the table and **(in character)** where the character is
back. The words stay as they were said. A model can still misjudge a line,
smaller ones more often. Chronicles you already have stay as they are until you
reforge their Extras.

**One moment, one quote.** Once every chunk is in, Tomes looks each quote
up in the transcript and sorts them as the evening went. Pieces of one
back-and-forth that came as separate quotes become one exchange, with
every line kept. A running joke keeps each of its scenes, even though
the line is the same, unless the answer to it was the same too. A quote whose
place it can't be sure of ("No." is said all evening) is left as it is. This asks
the AI for nothing extra. When a bit paused for a few lines and then went on, the
final pick below can say so: the two halves become one quote with "…" where lines
are left out. Tomes checks that they are close together.

**What counts as funny.** The AI is asked to name the joke in a few words before
it calls a line funny: a twist, a comeback, a double meaning, a blunder. Swearing,
panic in a fight or people laughing is not a joke by itself. Dark lines, and lines
that show who a character is, don't need one. The final pick goes by the same
rule. Small local models get it in the final pick only, as they have a stricter
rule of their own for each chunk.

**The lines behind a jest or gore entry.** Those two lists hold short
descriptions, but the back-and-forth is usually what made the table laugh. So
each entry also keeps the lines that were said, shown beneath it
and included in the downloads. Tomes checks every one of those lines against the
transcript: the words, who said them and the order. (Extras made from a finished
chronicle in Reforge can only be checked for the words and the order.) Where a line is not there,
it keeps only the unbroken part that is, or just the description. An entry with
only one person speaking stays a description. Small local models are not asked
for the lines, and chronicles you already have stay as they are until you
reforge their Extras.

**Where the table laughed.** Before each chunk is sent, Tomes looks for
written-out laughter in it ("hahaha", "ha ha", "lol", "(laughs)") and lists
the line each burst followed, with how many people laughed. Laughter comes
after the joke, so this points the model at the moments the table actually
found funny. It is a hint, not a pick list: the model still decides what
makes the cut, and moments nobody laughed at still count.

**Where someone got loud.** A session recorded as one track per player (Craig)
has another signal: how loud each player was. When you send such a session to
Chronicle, Tomes measures every line from that player's own audio track and
compares it with how loud that player usually is across the session, so a
naturally loud player or a hot microphone does not count as loud all night. A
line well above the player's own normal level gets a short `[loud]` tag. A player
whose voice goes up and down a lot needs a bigger jump, but never more than 9 dB,
or no shout of theirs would count. Extras
treats tagged lines as a weaker sign than laughter, and several people laughing
at once as the strongest. The tag is
never copied into a quote. The measurement runs on the CPU the first time you
send the session, and is saved with the session after that.

**Where several people laughed (off by default).** With
[Listen for laughter](../extras/audio-transcription.md#listen-for-laughter-experimental-off-by-default)
on, the last line before a shared laugh in the recording gets a
`[table laughed]` tag. The chunks never see it, and nor does the chronicle:
Extras picks as it always does, and after the final pick below one more call
reads only the lines around each of those laughs: about a minute of talk before
it, so that what set the joke up is there, and the reactions just after. A long,
merry evening takes up to three such calls. If even that isn't enough, the scenes
with the most signs of a joke for their length go, wherever in the evening they
fall: several laughs close together, quick back-and-forth, a raised voice, a laugh
written out. It can add a quote or a
jest that was missed, at most one per laugh, and can never change or remove
what was already picked.

**Moments you found funny.** Humour is personal, and no model can know which
bits your table loved. When Extras is ticked, **What to write** (and Reforge)
has a box for rough notes in your own words, one per line ("the bit where the
bard tried to bribe the goose"). Each chunk is told to look for those moments,
capture the real exchange verbatim from the transcript, and include it, on top
of everything it finds itself.

**What do you find funny?** The box above is about one session. This is a
lasting taste, set once and used for every session: how far your table goes
(Family-friendly, Cheeky, Dark, Filthy), any ideas you tick (dad jokes, dry
wit and so on) and your own words. You find it on the **Campaign**
page, and as a one-line link beside Extras and in
[Campaign Wrapped](campaign-wrapped.md#your-wrapped), which starts in the same humour. It is
one setting for every campaign for now.

Extras leans towards moments like these, both chunk by chunk and in the final
pick. It is a guide, not a filter: a great moment of another kind still gets
in, quotes stay word for word at every setting, and the chronicle does not
change. Left blank, Tomes sends exactly what it sent before. Sessions you have
already finished stay as they are until you run Extras on them again.

**How far Dark and Filthy go is up to the AI you use.** Tomes doesn't ask for the
edgiest jokes there and doesn't forbid them either: the model and your own words
decide, and some AIs, Claude included, may refuse a part. Tomes never tones down
what your table said. Read it before you share it.

**One thing is always blocked: anything sexual about minors.** Every request to
every AI says so, and there is no switch. Tomes also checks what comes back. An
entry like that is dropped from Extras and from the questions for the DM, and a sentence like that in a chronicle
or a shorter version is replaced by "[A sentence was left out here.]". The check
goes by English words, so it can miss a hint and can now and then leave out
something harmless. The transcript you gave Tomes is
never changed; the copy an AI corrects names in is under the same rule.

**If the AI won't do a part**, the lists hold nothing from it, so the finished
session says **The AI wouldn't do part of this**, names the part and offers
another try in Reforge. See
[If the AI won't do a part, or stops part-way](#if-the-ai-wont-do-a-part-or-stops-part-way).
Tomes can't tell when a model quietly tones something down.

**A final pick over the whole set.** After the last chunk, one more call looks
at every quote, jest and gore entry together. It drops duplicates (the same
moment reported twice, or a jest that adds nothing to a quoted exchange) and
jest and gore entries a reader would not react to, and it keeps anything matching
your notes. With five quotes or more, a quote it finds weak is folded, not dropped.
It only answers with which entries to keep, so it can shorten the lists but
never change a quote, and if it fails for any reason every entry is kept.

**Whole scenes.** With a cloud AI, every line of the transcript goes out with a number
in front, and the AI says on which line a moment starts and ends. Tomes takes the
lines themselves from your transcript, so a long scene comes back whole and no word
can be made up. It asks for the few best moments of each part and says that a quiet
part may have none. A local model, a transcript that doesn't say who is speaking, and
**Reassemble fragmented quotes** still have the AI write the lines out.

**Whole sentences.** When a quote starts or stops in the middle of a sentence, Tomes
adds the rest from the transcript where it can tell what that is. A line or two from
others in between is left out; after more than a few, "…" stands there. A very long
sentence, or a transcript without full stops, stays as it was picked.

**The quotes to read first.** With five quotes or more, the same call also picks
the ones to show you, in the order they were said, each marked Funny, Stupid or
Dark. It won't always agree with your table. A long evening gives more good quotes
than anybody reads in one go, so you see about five for each hour you played, 25
at most, and fewer when the rest aren't as good. A joke it spots
coming back gets a name and one place under **Running jokes**, with two of its
moments. The rest are folded under **More from this session**,
never deleted. Quotes the table's laughs brought in can take the last few
places among the ones you see first; what they replace is folded too. Where a long exchange has a few lines at its start or end that belong to something
else, those are folded, never more than a third of it, and **Show the whole
exchange** brings them back. If the AI's choice can't be read, every quote is shown as it was before.
Your copies, notes and files put the main quotes first too: in Word and
Obsidian the rest come after them, a copied message has the main ones
unless you tick **Every quote**, and the short version as Word leaves the rest
out. A shortened exchange is short in those files too; the session's own page
keeps every line of it.

**Choosing them yourself.** On the **Quotes** tab, **Choose quotes** shows every quote one at a
time, and you say favourite, like or leave out. Once you are through, your choice takes the place of
the AI's: files, copies and notes have your favourites first, then the others you liked,
each in the order they were said, and nothing else. No AI is used, so it costs nothing. If
Tomes finds more quotes later, repairing a missing part for one, it asks you about those
only. Having the quotes written again starts from nothing. [How to](../settings/the-new-look.md#library). While choosing, **Change the lines**
mends a quote that was cut off or misheard, and **Join** makes two pieces of one
encounter into one, without what was said between them. **Split again** undoes a
join, and **Undo the last one** takes back your last step. The transcript is never
changed.

**What you removed.** Press **Remove** on a quote, jest or gore entry and it leaves
its list. Repairing a missing part only adds to the lists, and leaves out new entries
with mostly the same lines as a removed one. Having the whole list written again
starts from nothing, so what you removed can come back. Once you have chosen your quotes, use **Change** on a
quote and **Leave out** instead.

**Choosing a model for it.** Needs both structured output *and* no moderation
filter — it is being asked to extract gore into a JSON field. That combination
is narrower than it sounds, and rules out several otherwise-obvious choices.

---

## Phase 5 — Condense

**What it is for.** An optional shorter retelling: it reads the whole chronicle,
picks out the key parts of the story and tells those, as prose, to the length on
the slider. If you tick it, this phase also writes a [quick recap](#the-quick-recap),
the only output with bullets.

| | |
|---|---|
| Input | **The chronicle**, not the transcript |
| Knowledge base | **The entire vault** — Chronicle is the other cloud phase that takes it in full |
| Output | Shorter prose, sized by the **Condense length** slider (default 20% of the chronicle) |
| Output/input ratio | ~0.2 of the chronicle, as measured over completed runs |
| Emits JSON | No |
| Prompt scaffolding | ~3,790 characters |
| Cacheable prefix | Yes — and it is enormous, because the vault is in it |

At 0% the slider makes no condensed version. With a [persona](../extras/personas.md)
chosen, the persona sets the voice and the slider still sets the length.

### The quick recap

For anyone who only wants to keep track from session to session: one short
paragraph (up to about 90 words) and about five bullets. Tick **Quick recap** beside the
other outputs before a run, press **Write a quick recap** on a finished chronicle, or
tick it in [Reforge](reforging.md). It is off until you do, and it changes
nothing about the chronicle or the condensed version.

- It is written from the finished chronicle and nothing else. Your lore and the
  persona are not sent, so it is one small call on a cloud model (a local model
  reads a long chronicle in portions).
- Its length does not follow the slider.
- Tomes checks every name in it against the chronicle. If it uses one the
  chronicle does not, Tomes asks once more, and tells you if the name is still
  there.

**The condensed version is the part with the unusual cost shape.** On a large Obsidian vault, the knowledge base alone is around 557,000 tokens attached to every call, and a measured 6% of it is ever referenced by the chronicle being condensed.

![Two bars inside one outline that stands for the one-million-token context window, so both share a scale. Without retrieval, every Chronicle and Condense chunk carries the whole vault, about 557 thousand tokens on the reference vault, over half the window. With “Send only relevant lore”, only the notes the text names plus core notes go in, about 45 thousand tokens, a small bar marked by an arrow, under 5 percent of the window and about 92 percent less.](../assets/diagrams/whole-vault-or-retrieval.svg)

On a model with less than about a million tokens of context the full vault does not fit. Selective retrieval narrows it by around 92% while keeping the notes the chronicle mentions, and turns itself on automatically when the vault will not fit.

A second consequence follows:
- **Chunking Phase 5 harder makes this worse, not better.** The chronicle is
  what gets chunked; the vault rides along with every chunk. Four chunks means
  the vault is sent four times.

Prompt caching helps with the cost of that repetition, but it is worth being
precise about what caching does: it avoids re-uploading the prefix and
discounts those tokens heavily. It does **not** reduce how much of the context
window they occupy. A cheaper call is not a smaller one — so caching can never
rescue a model whose window is too small. Only sending less can.

---

## Summary table

| Phase | Reads | Gets lore? | Emits JSON | Output vs input | Cacheable prefix |
|---|---|---|---|---|---|
| 1 Ground | transcript | compact glossary | no | **~1.0** | yes |
| 2 Audit | raw **+** grounded | compact glossary | **yes** | ~0.02 | no |
| 3 Chronicle | grounded transcript | **full text**, narrowed when it would not fit | no | **~0.3** | yes |
| 3.5 Polish | chronicle | compact glossary (local only) | — | — | local only |
| 4 Extras | grounded transcript | compact glossary | **yes** | ~0.09 | no |
| 5 Condense | **chronicle** | **whole vault**, narrowed when it would not fit | no | ~0.2 | yes (large) |

## Where the money goes

For a three-hour session on a single flagship model, roughly:

| Phase | Share of run cost |
|---|---|
| 1 Ground | ~37% |
| 3 Chronicle | ~33% |
| 5 Condense | ~14% |
| 2 Audit | ~9% |
| 4 Extras | ~6% |

Phases 1 and 3 are about 70% of the bill between them, for the same reason they
are the hardest: they are the two that produce long output, and output tokens
cost several times what input tokens do.

That is also why they are the two worth thinking hardest about when choosing
models — see [Choosing models per phase](../models/per-phase-routing.md).

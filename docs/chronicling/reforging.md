# Reforging a chronicle

<sub>Last edited 26 December 2026. Last checked for Tomes 3.0.0</sub>

Reforge takes a chronicle you've **already** generated and re-runs the downstream
pipeline phases on any AI you have connected — without
re-running the whole thing from the transcript. Open the
session in the **Library** and press **More → Write it again**. For a chronicle you
paste in or upload, choose **Write a chronicle again** under **Other jobs**.

A Reforge runs on any cloud AI connected in **Settings → AI and models**: Gemini, OpenRouter,
Claude Code or Codex. AI on your own computer can write a chronicle, but can't reforge one.

## Why it exists

This one came out of a specific annoyance. A run would produce a genuinely good
chronicle — the prose was right, the names were right, the whole thing read
well — and then the quotes list would come back half-empty because the model
had quietly declined to repeat anything rude. Which, at a table where the
funniest line of the night is rarely printable, meant losing the best bits.

Re-running the entire pipeline to fix the last phase is a waste of forty
minutes and a chunk of API credit, so Reforge keeps the part that worked and
redoes the rest somewhere more suitable:

- Run the grounding + chronicle on whichever model writes the best prose.
- Then **reforge** the quotes / jests / gore and the condensed recap on a model
  that's better at picking out memorable, in-character, and dark lines.

It's also the recovery tool when the later phases failed outright — for example
when running on a [Claude Code subscription](../extras/claude-code.md), where a
chunk can be declined or the usage window can run out before the later phases
finish.

## What you can do per run

Reforge is a guided, three-step panel.

1. **Choose a chronicle**: saved, pasted or uploaded.
2. **Choose what to produce**:

   | Option | Choices |
   |---|---|
   | Chronicle | Keep existing, or Rewrite it (needs the grounded transcript) |
   | Extras | Which lists to redo (quotes, jests, gore), and whether to read from the transcript or from the chronicle |
   | Condensed chronicle | Tick it and set the length |
   | Quick recap | Tick it for one short paragraph and about five bullets |
   | Dice and damage | Read the dice of this session again, with an AI of its own. Only shown with [Dice from Foundry](dice-from-foundry.md) turned on |
   | Voice | Bard, or any persona |

3. **Review and run**: the panel shows what will happen, then a progress bar.
   You can close the page: the Reforge carries on for as long as Tomes is open.
   If a chronicle is being written, the Reforge starts when that one finishes or
   stops for your answers. **Dice and damage** needs the page open, and is read first.

The result is a new session in your Library; your original stays as it was. It keeps the original's campaign and session number, and its file is saved without replacing the original's.
If **Dice and damage** is the only thing you tick, no new entry is made: only the
dice of that session are read again. Redoing the quotes gives the new
entry a fresh list: your choices and removed quotes don't carry over, and the
original keeps them. Lists you don't redo carry over with your choices.

You can also paste or upload a chronicle file, optionally with its grounded transcript. The panel shows what the source carries (chronicle, grounded transcript, DM Q&A), which decides what is available. **Rewrite it** needs the grounded transcript; it regenerates the prose, applies the selected narrator voice, and improves the distinction between a player *describing their character's actions* and the character *speaking in character*. **Keep existing** is the default. Under **Extras**, untick any list you are happy with: to redo only the quotes, untick **jests** and **gore**. The model is then asked for the quotes alone, and the new entry keeps your existing jests and gore exactly as they were. Extras also follows [What do you find funny?](how-the-phases-work.md#phase-4--extras), so a change there takes effect the next time you reforge. For the extras, reading the *grounded transcript* is the most thorough (verbatim table dialogue) at a higher token cost; reading the *chronicle prose* is cheaper but limited to what the narrative preserved. The condensed chronicle retells the key parts of the story at the length you set, in the selected voice. The [quick recap](how-the-phases-work.md#the-quick-recap) is always plain. Whichever of the two you leave unticked is kept as it was. Any installed [Persona](../extras/personas.md), or the default Bard, supplies the voice for the rewritten chronicle and the condense.

## If a Reforge stops part-way

A Reforge can run for a long time, and it's paid per chunk — so when one stops
late (a provider out of credits on the last chunk, a model that errors, or you
pressing **Cancel**), the work it finished is kept rather than thrown away.

The Reforge panel then shows what stopped it, what was kept, and what a resume will still run — for example *"Kept: Extras chunks 1–5 of 6. Resume runs Extras from chunk 6 and Condense."*

![A Reforge that stops because credits ran out, an error or Cancel keeps the chunks it finished. From there, Resume Reforge carries on where it stopped with the same settings, or Discard throws the kept work away. The list below says what each part of a resumed Reforge does.](../assets/diagrams/reforging-stopped.svg)

**Resume Reforge** carries on from that point; **Discard** throws the kept work away.

- A chronicle rewrite and extras resume from the chunk that stopped. Condense is
  short, so one that was part done starts over; a finished one is kept.
- A resumed Reforge runs on the same settings and models, and its result is saved
  as a new entry, as usual.
- Starting a different Reforge discards the kept work.
- The kept work is still there after a reload, or after Tomes or the computer
  closes. A resume uses the text the Reforge began with, even if you have edited
  the chronicle since.
- If a provider ran out of credits, top up before resuming — a resume runs on the
  same models.

## If the result can't be saved

A Reforge can finish while your Output folder is full, read-only or away. The
Reforge panel then says it is finished but not saved yet, and Tomes keeps the
result, also when you close the page or Tomes. Put the folder right and press
**Save it now**. Nothing is run or paid for twice.

## Companion: refusal markers + targeted repair

When any AI declines a part, in words, with an error or at its provider's own
filter, or stops part-way and can't finish it in smaller pieces, that part is **marked in the output** and recorded, and the run carries on. **Repair what is missing** on the finished
chronicle, on the page where it was written, lets you pick any AI you have connected to write just those parts and
puts the results back in — no full re-run needed. Reforge handles "redo a whole
phase elsewhere"; repair handles "fix the specific chunks that were declined".

## Tips

- On an API key a Reforge stops at a spending limit, counted for that Reforge alone:
  yours from **Settings → Spending**, or twice its estimate and at least $0.10 if you
  set none. Raise your own, then press **Resume Reforge**.
- On Claude Code or Codex a Reforge uses your plan's allowance, not a key, unless you turned on
  having Claude's refused parts redone by another AI. If the allowance runs out, the Reforge
  pauses, and **Resume Reforge** carries on as described above.
- **Cost:** extracting extras from the grounded transcript reads far more text
  than reading the chronicle prose. If you're cost-sensitive, use the chronicle
  source; if you want every verbatim line, use the transcript.
- **Quotes / jests / gore favour quality over quantity** — a few sharp entries,
  and dark / edgy / explicit lines are kept (that's the table's authentic voice),
  not padded lists.
- Corrected the chronicle after choosing it here? A Reforge starts from the text
  as it is saved when you begin.
- Reforge from the library is the lowest-friction path, since the grounded
  transcript and DM Q&A are stored alongside each saved chronicle.

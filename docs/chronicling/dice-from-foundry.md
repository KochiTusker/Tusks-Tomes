# Dice from Foundry

<sub>Last edited 27 December 2026. Last checked for Tomes 3.0.0</sub>

**Experimental, and off by default.** Tomes reads the dice file that the Tusk
dice recorder saves from Foundry and works out which rolls really counted. At a
real table that is not obvious: people roll twice by accident, forget
advantage, or roll damage for an attack that missed.

It runs after a chronicle is finished and never changes one.

**It needs the Tusk dice recorder, a module for Foundry that isn't out yet.** It is
planned for Tomes 3.1. Until then, there is no file to add and nothing to link.

## Turn it on

**Settings → Add-ons → Dice from Foundry**. Your **Library** then has **Add dice
from Foundry** under **Other jobs**, and every session with dice has a **Dice**
tab. Turn it off and all of that is hidden; nothing is
deleted.

## Read an evening, or several

1. In Foundry, save the recorder's file (a `.csv`).
2. In the **Library**, press **Add dice from Foundry**, then **Choose the
   file**. One file can hold several evenings, and you can add more than one
   file. You can also open one session and press **More → Add a Foundry file**.
3. **Check the list.** Tomes finds the chronicle of each evening from the
   numbers read aloud. If it can only guess from the date, it says so. Change
   any that is wrong, or leave one out. Give two sessions the same chronicle if
   they were one evening with a long break.
4. **Tests are left out.** Rolls you made between games to try something out
   are listed on their own, marked as a test, and are in no total, also when
   they were made an hour after a game. Tomes goes by the recorder's Testing
   switch, or by nobody but the DM being there. If it is wrong, press **This was
   a real game**, or **This was only a test**.
5. **Check who is who.** Names that agree are matched for you. Set the rest
   once, such as a nickname or a summoned creature; Tomes remembers them for
   the campaign, and evenings you already read are worked out again.
6. Choose the AI and press **Read the dice**. A small, cheap model will do. When
   one evening is read, its **Dice** tab opens.

You can do this for old sessions too, as long as their chronicle is still in
the **Library** with its transcript. Nothing is transcribed again.

Adding the same evening again replaces what was there, and keeps your answers.

## Let sessions come over by themselves

Optional. Link Foundry to Tomes once, and you never have to save and choose a
file again.

1. In Tomes, open **Settings → Add-ons → Dice from Foundry** and press
   **Link Foundry**. It shows a code.
2. In Foundry, open the recorder's settings, press **Link** beside **Link to
   Tomes** and type the code. It works once, for ten minutes.
3. If your browser asks whether Foundry may reach apps on this device, choose
   **Allow**. In Firefox, also tick the box to remember it.

From then on, sessions go over whenever both are open on the same computer, even
for a moment, about ten quiet minutes after the last roll. If Tomes was closed
for a few evenings, they all go over the next time. If either one closes halfway,
the rest follows later; nothing is doubled or lost.

**Home** then says how many came over. Press **Read the dice** there and carry
on from step 3 above. Tomes reads nothing by itself. One you leave out is
kept, and **Bring back** returns it.

**To clear out what came over**, go back to where you linked Foundry. Tomes says
how many sessions it keeps, and clears the ones you have read or left out, or the
ones still waiting. Dice you have read stay with their sessions. Anything else is
then only in Foundry, and in your backups if you make them. It doesn't come back
by itself unless that session changes there.

**Does Foundry's address change every time?** Then a link won't last. In Foundry,
open your recorded sessions, tick some and press **Send ticked to Tomes**. Tomes
opens and asks before it adds them. Use the same browser for both.

**More than one campaign in the same Foundry game?** Name them once, in the
recorder's settings under **Several campaigns**. The recorder then works out from
who rolled which campaign a session was, once each campaign has had a session,
and asks when it isn't clear. You can change it any time in your recorded
sessions. Tomes shows the name with each session, remembers which of your
campaigns it stands for from the chronicle you choose, and looks only there from
then on.

**What a linked Foundry can do:** add dice files, and nothing else. It can't see
or change anything in Tomes. **Remove link** in the same place ends it. Only
type the code in your own Foundry. The link works on this computer only, also if
you have opened Tomes to your home network.

If your Foundry is opened over the internet at an address that starts with
`http`, not `https`, browsers don't allow the link. Use **Send ticked to Tomes**
or the file.

A [backup](../settings/backup.md) holds the sessions that came over, but not the
link. On a new computer, or after a reinstall, link again.

## See what counted

Open the session and choose **Dice**. The totals come first, as damage rolled or
as hit points lost, with the biggest hit and the natural 20s of the players.

**Check the turns Tomes wasn't sure about.** Each one shows what was said next
to the rolls to hit, the damage and the hit points lost. Press the damage that
counted, then **Count**. You can also say that none counted, or type another
number. **Undo** takes the last answer back.

If the dice are later put together differently, for example after another AI
read the evening, Tomes shows you a turn you had settled once more instead of
guessing.

You don't have to check them all. A turn you skip stays out of the totals, and
the totals say how many are missing.

**Every turn** lists the whole session, with the reason each turn counted. Open
any of them to change it, or to take your answer back.

While turns wait to be checked, **Home** says so. **Don't remind me about the
dice** removes that line for good.

## Read the dice again

If another AI might do better, open the session in the
**Library**, press **More → Write it again** and tick **Dice and damage**. It has its own choice of AI, and you need not redo anything
else. Turns you settled yourself stay as you left them. If the AI can't read the
evening this time, or reads less of it than before, the earlier reading stays.
While a chronicle is being written the dice are left alone. Rewriting the chronicle
or its quotes without this box keeps the dice as they are.

## How it decides

A turn counts only when two of these three agree exactly:

- the dice in Foundry,
- the hit points Foundry took off,
- what was said at the table. If the DM and a player disagree, the DM's last
  word wins.

An attack with no damage rolled, and no word of a hit, counts as no damage.
Hit points that two turns explain equally well are given to neither.

**Spells with saving throws** count once, however many creatures they hit. A
28-damage fireball is 28 rolled, also when two creatures saved and lost 14
each. Tomes uses the saves in Foundry where they are linked to the spell, and
otherwise the hit points lost and what was said. Losing half on a failed save,
or a quarter or nothing on one that was made, is taken as resistance or
Evasion.

**The armour class** in Foundry helps when nobody says how many attacks hit. It
never overrules the table. If somebody uses Shield, Parry or the like and
neither the words nor the hit points say how it ended, the turn is kept for
review.

**The DM's own dice** need not be in Foundry. What the DM says a monster did is
what counts, and a monster's roll that is missing is never something to review.

Everything else is kept **for review** and is not added to a total. No roll is
ever thrown away.

The AI only reads what was said, with the words that prove it. It is never
shown the dice and never adds anything up. Only the parts of the transcript
where dice were rolled are sent to it. It stops at your spending limit, and
does not start while a chronicle is being written or reforged.

## What helps

- **Take hit points off in Foundry.** It is the best evidence there is.
- **Say things aloud**: how many attacks, how many hit, the damage total.
- **Turn off automatic damage in Beyond20.** With it on, damage is rolled even
  for a miss, and far more turns need your review.
- **A recording has times; a saved transcript does not.** If Tomes still has
  the recording's captions it uses their times. Otherwise it matches by order,
  which is rougher, and says so. You can add the recording's `.sbv` file.

## Known limits

- The link has only been tried with a stand-in for Foundry, not the real one.
- It has only been tried on invented evenings. How well it does at a real table
  is not known yet.
- If the recording was paused, or split in two, the second half mostly goes to
  review.
- Totals across a campaign are in [Campaign Wrapped](campaign-wrapped.md).

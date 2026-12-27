# What it costs

<sub>Last edited 26 December 2026. Last checked for Tomes 3.0.0</sub>

Nothing goes to me. This is MIT-licensed and it always will be — there's no
paid tier, no upsell, and no feature behind a paywall. The Buy Me a Coffee link
exists if you're feeling generous, and that's the extent of it.

The only money involved is whatever your chosen AI provider charges for the
tokens. You pay only on the weeks you actually play, and there are two ways to
take it down: draw on a Claude Code or ChatGPT subscription you already pay
for, or put the mechanical phases on a local model. The chronicle itself needs
a cloud model or a subscription.

## How much a session costs

<!-- COSTS:START -->
| Routing | Per session | What it is |
|---|---|---|
| **Subscription everywhere** | $0.00 | Every phase on a Claude Code or Codex plan you already pay for. |
| **OpenRouter prose + subscription grounding** | $0.59 | A Claude Code plan on the mechanical phases, OpenRouter on the prose. |
| **OpenRouter everywhere** | $0.66 | Every phase on OpenRouter, chosen for cost against measured quality. |
| **Gemini Flash everywhere** | $1.81 | Flash on every phase. It matched Pro in a blind test on a real session. |
| **Gemini Smart Budget** | $3.17 | Pro for the chronicle, Flash for the mechanical phases, Flash-Lite to condense. |
| **Gemini Pro prose + subscription grounding** | $2.84 | A Claude Code plan carries the mechanical phases; Gemini writes the prose. |
| **Gemini Pro everywhere** | $5.41 | The reference number. Every phase on the strongest Gemini model. |
| **OpenRouter, strongest models** | $11.76 | The same catalogue, routed for quality rather than for price. |

Figures are USD for a 3-hour session — about 190k characters of transcript with a furnished campaign’s lore in context.

The Gemini routings were priced on **2026-12-24** from Google's own price list, and the rest on **2026-12-17** against the live OpenRouter catalogue (464 models). All are regenerated every time the site is published.
<!-- COSTS:END -->

> [!IMPORTANT]
> **Gemini Flash doubles in price on 1 January 2027.** Google's present price for
> 3.8 Flash is an introductory one. From that day **Gemini Flash everywhere** costs
> about $3.61 for the session above instead of $1.81, and **Gemini Smart Budget**
> about $3.92 instead of $3.17. Routings on OpenRouter's other models are not
> affected. The estimate in the app changes over by itself on the day.

> [!NOTE]
> These numbers are generated, not typed. Every time the site is published, the
> build prices each routing against the live OpenRouter catalogue using the
> same estimator the app shows you before a run — so a model getting cheaper
> shows up here without anyone editing this page.

> [!WARNING]
> An estimate is an estimate. It assumes a three-hour session and a furnished
> campaign's lore in context; a shorter session with a thin glossary costs
> less, a marathon with a large lore folder costs more. The estimate
> beside **Begin the Chronicle** is for *your* transcript and *your* routing, which is the
> number to trust before committing to a long run. It counts only what you ticked
> under **What to write**, and all of your notes with every part of the chronicle.
> An AI that doesn't reuse the notes from one part to the next costs more than it says.

## A long session, about five hours

Figures in USD as of 26 December 2026, for one real session of 4 hours 54
minutes with six voice tracks. All are estimates except the $2.22, which was
measured from that run's token counts.

| How you run it | Per session |
|---|---|
| A Claude or Codex plan for every step | Nothing extra |
| A plan, with only quotes, jests and gore on a paid key | About $0.45 with Gemini 3.8 Flash or GLM-5.2 on OpenRouter; $2.22 with Gemini 4 Hydrogen |
| A paid key for every step | About $1.55 on OpenRouter's recommended mix; $3.85 with Gemini 3.8 Flash (about $7.70 from 1 January 2027); $11.45 with Gemini Pro |
| Cloud transcription through OpenRouter, on top | About $0.20; up to about $1.91 if only the dearest provider answers |

Which AI writes your quotes is a matter of taste. If you like what your plan
writes, the whole run can stay on it.

## What each step will cost

Under **Begin the Chronicle**, open **Cost of each step** to see every step of the
run you are about to start, the model it goes to, and what it should cost.
A step on a Claude Code or Codex plan says it is in your plan, a step on a free
Gemini key or on your own computer is marked as such, and a step on an API key
shows its share of the figure on the button. It follows what you tick under
**What to write** and the model you pick for each step.

Prices are read from OpenRouter's public model list, which Tomes refreshes about
once a day while **Keep the model list up to date** is on. A Gemini key is priced
from Google's own list, which comes with the app, unless OpenRouter's list shows
a model's price has moved by more than a quarter. If a price can't be read, the
step says **Price not known**.

## What a run actually cost

While a run goes, its card on the **Add a session** page shows what it has cost.
When it finishes, the page shows **What it used**: the cost, the time, the requests
and the tokens. **For each AI** opens one entry per model, with what it cost.
**For each step** lists each step: what it cost on an
API key, its calls, tokens sent and received, how many were reused from a cache,
and how long it took. The dollar figures come from the providers, not from the
estimate:

| Line | Where the figure comes from |
|---|---|
| **OpenRouter** | What OpenRouter billed for each call. It reports the charge on every response, so this matches your credit balance. |
| **Gemini, paid key** | Google's own token counts for each call (prompt, cached prompt, and thinking, which bills as output), at Google's list price. Prompts past 200k tokens on a Pro model are priced at Google's higher long-prompt rate, which applies to the whole call. |
| **Gemini, free key** | No charge. |
| **Claude Code and Codex** | Included in your subscription. Shown so you can see how much of a usage window a run takes, never as money. |
| **Local models** | Ran on your computer. |

Calls that fail and are retried cost nothing, so they are not counted.

A short session costs more than its length suggests: a model thinks for
thousands of tokens however little it was given. On OpenRouter the estimate
allows for that.

Gemini 4 thinks far more over the quotes than Gemini Flash does. One nearly
five-hour session on Gemini 4 Hydrogen cost $2.22 for the quotes alone, about
$1.50 of it thinking, and the estimate now expects that. **Gemini 3.8 Flash** is
the cheaper choice for that step. [Campaign Wrapped](../chronicling/campaign-wrapped.md) uses the same
model unless you pick another on its page, with the same thinking setting, so Tomes prices its readings like the quotes. No such reading has been
measured on Gemini 4 yet, so the bill may be lower.

Once three runs have finished, the estimate beside **Begin the Chronicle** adjusts to
what your own runs really cost compared with what was estimated (the middle of
your last ten runs, so one odd run does not move it). The note under the
button says when it has done so.

> [!NOTE]
> Gemini figures are computed from Google's price list, so they can drift
> from your Google bill if Google changes a price before the app's price list
> catches up. OpenRouter figures cannot drift: they are the bill.

## Stopping a run at a limit

**Settings → Spending** has a limit for one run, in dollars. When
a run has cost that much on an API key, it pauses with your progress saved;
raise the limit and press Resume. Subscription and local calls never count. A
Reforge, or extras you add to a finished chronicle, has the same limit, counted
for that work alone.

With **Keep runs going when the page closes** on (it is unless you turn it off), a run on an API key always has
a limit, because nobody may be watching it. So does a Reforge or anything added
to a finished chronicle, whatever that setting says. If you set none, it is twice the
estimate, and at least $0.10. The run shows it, and **Resume** then allows as
much again.

## Running a session again for less

**Settings → Updates and advanced → Skip unchanged chunks** (off by default) saves
every answer the AI gives for a chunk. When you run a session again, any chunk
whose request is exactly the same as before (same text, lore, settings and
model) uses the saved answer: no call, no charge. An answer that was not
usable (a refusal, or a reply that should have been data and was not) is not
saved, so it is asked for again. In testing, a fix to one late line cut the
tokens sent by 27% on Claude Code and 43% on Gemini.

What still runs again: the chunk you changed, the steps that read it (the
audit reads the grounded chunk, each chronicle chunk reads how the previous one
ended, extras and condense read the chronicle), and every chronicle chunk when
the change alters the DM questions, since all of them read the answers. Adding
or removing text moves the chunk boundaries after it, so those later chunks run
again too. Saved answers are capped at 64 MB, oldest removed first; **Forget
saved answers** clears them, which you want before re-running for a different
wording. Reforge always asks the AI afresh.

## Making a Claude Code plan go further

**Settings → Updates and advanced → Cache the lore on Claude Code** (off by default
while it is checked on real runs). Grounding, Chronicle and Condense send the
same lore and instructions with every chunk. Gemini, OpenRouter and Codex
reuse that part from their cache; Claude Code caches only its own system
prompt, so it used to read your whole lore again on every chunk. With this on,
the unchanging part rides in Claude Code's system prompt and is read from its
cache from the second chunk of each step onward. The AI sees the same words in
the same order. It needs a recent Claude Code: an older one stops the run and
asks you to update it (`claude update`) or turn this off. It costs no money either way; it makes a run take less of your
subscription's usage window.

## Where the money actually goes

Thinking tokens, mostly. They bill at the **output** rate, and on the chronicle
phase they run at close to the model's ceiling on every call — on a
reconciliation against two real bills they accounted for the large majority of
the spend.

> [!CAUTION]
> **Turning thinking off is not the saving it looks like.** With it disabled, a
> fast-tier model misattributed dialogue to the wrong character. A cheaper
> chronicle that puts words in the wrong character's mouth is not cheaper, so
> thinking stays on in every shipped routing.

The levers that do work, and are already applied:

- **Prompt caching.** System instructions, lore, and DM answers sit in a
  cacheable prefix, so the lore is not re-billed on every chunk. This was the
  single largest cost driver before it landed.
- **Chunk sizes keyed to the model tier.** A fast-tier model runs chunks about
  half the flagship size: cheaper per call, and it degrades less on long input,
  so quality holds at the lower token count.
- **Routing the mechanical phases somewhere cheap.** Grounding, audit and
  extras do not need a flagship. Putting them on a cheap model, a subscription
  CLI, or a local runner is where most of the difference between the rows above
  comes from.

## Getting it to zero

| Route | Cost | Trade-off |
|---|---|---|
| **A subscription you already pay for** — [Claude Code](../extras/claude-code.md) or [Codex](../extras/codex.md) | No API spend | Metered in rolling windows rather than per token. One session can use a large share of a five-hour window, so budget one or two per window. Exhausting it pauses the run rather than failing it. |
| **A local model** — [Ollama, LM Studio or Unsloth](../extras/local-llms.md) | Electricity only | Prose quality on smaller models is noticeably weaker; [Local LLMs](../extras/local-llms.md) says where it starts to matter. A local model takes Ground, Audit and Extras only; the chronicle and Condense go to a cloud model or a subscription. |

## What is never paywalled

Every feature, forever. There is no pro tier, no seat count, no export limit,
and no account to create. If a future version adds something, it will be in the
same MIT-licensed repository as everything else.

## Next

- [Choosing a provider](choosing-a-provider.md) — which connection to set up
- [Per-phase routing](per-phase-routing.md) — how to build a cheaper recipe by hand
- [Recommended settings](../chronicling/recommended-settings.md) — sensible defaults to start from

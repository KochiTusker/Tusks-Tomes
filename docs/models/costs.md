# What it costs

Nothing goes to me. This is MIT-licensed and it always will be — there's no
paid tier, no upsell, and no feature behind a paywall. The Buy Me a Coffee link
exists if you're feeling generous, and that's the extent of it.

The only money involved is whatever your chosen AI provider charges for the
tokens. You pay only on the weeks you actually play, and there are two ways to
take it down: draw on a Claude Code or ChatGPT subscription you already pay
for, or put the mechanical phases on a local model. The chronicle itself needs
a cloud model or a subscription.

## What a session costs

<!-- COSTS:START -->
| Routing | Per session | What it is |
|---|---|---|
| **Subscription everywhere** | $0.00 | Every phase on a Claude Code or Codex plan you already pay for. |
| **OpenRouter prose + subscription grounding** | $0.59 | A Claude Code plan on the mechanical phases, OpenRouter on the prose. |
| **OpenRouter everywhere** | $0.66 | Every phase on OpenRouter, chosen for cost against measured quality. |
| **Gemini Flash everywhere** | $1.05 | The cheapest all-Gemini route. Prose is noticeably less polished than Pro. |
| **Gemini measured hybrid** | $1.94 | Derived from a controlled A/B on a real session rather than from guesswork. |
| **Gemini Smart Budget** | $2.36 | Pro for the chronicle, Flash for the mechanical phases, Flash-Lite to condense. |
| **Gemini Pro prose + subscription grounding** | $2.82 | A Claude Code plan carries the mechanical phases; Gemini writes the prose. |
| **Gemini Pro everywhere** | $5.27 | The reference number. Every phase on the strongest Gemini model. |
| **OpenRouter, strongest models** | $11.76 | The same catalogue, routed for quality rather than for price. |

Figures are USD for a 3-hour session — about 190k characters of transcript with a furnished campaign’s lore in context.

Priced on **2026-11-17** against the live OpenRouter catalogue (466 models), and regenerated every time the site is published.
<!-- COSTS:END -->

> [!NOTE]
> These numbers are generated, not typed. Every time the site is published, the
> build prices each routing against the live OpenRouter catalogue using the
> same estimator the app shows you before a run — so a model getting cheaper
> shows up here without anyone editing this page.

> [!WARNING]
> An estimate is an estimate. It assumes a three-hour session and a furnished
> campaign's lore in context; a shorter session with a thin glossary costs
> less, a marathon with a large lore folder costs more. The **Run** button
> shows the estimate for *your* transcript and *your* routing, which is the
> number to trust before committing to a long run.

## What a run actually cost

While a run goes, and after it finishes, the Chronicle tab shows **What this
run has spent**: one line per model, with the calls it made, the tokens it
used, and what they cost. The figures come from the providers, not from the
estimate:

| Line | Where the figure comes from |
|---|---|
| **OpenRouter** | What OpenRouter billed for each call. It reports the charge on every response, so this matches your credit balance. |
| **Gemini, paid key** | Google's own token counts for each call (prompt, cached prompt, and thinking, which bills as output), at Google's list price. Prompts past 200k tokens on a Pro model are priced at Google's higher long-prompt rate, which applies to the whole call. |
| **Gemini, free key** | No charge. |
| **Claude Code and Codex** | Included in your subscription. Shown so you can see how much of a usage window a run takes, never as money. |
| **Local models** | Ran on your computer. |

Calls that fail and are retried cost nothing, so they are not counted.

Once three runs have finished, the estimate on the **Run** button adjusts to
what your own runs really cost compared with what was estimated (the middle of
your last ten runs, so one odd run does not move it). The note under the
button says when it has done so.

> [!NOTE]
> Gemini figures are computed from Google's price list, so they can drift
> from your Google bill if Google changes a price before the app's price list
> catches up. OpenRouter figures cannot drift: they are the bill.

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

# Tusk's Vault

<sub>Last edited 26 December 2026. Last checked for Tomes 3.0.0</sub>

Once you've got a couple of years of chronicles saved, a new problem appears:
you have a genuinely good archive and no way to ask it anything. Someone says
"wait, who was Nettlecombe the Pale again?" and you're scrolling through
seventeen files trying to remember which session she turned up in.

That's what **[Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault)** is
for — a sibling project that answers questions about your campaign lore in
plain language, in Discord. This page covers how the
two fit together.

They're two halves of the same idea. Tomes records what happened; Vault
remembers it for you. Each works perfectly well on its own — you don't need
Vault to get value from this — but paired, the loop closes.

> **play → record → transcribe (Tomes) → chronicle (Tomes) → ingest as lore (Vault) → query in Discord (Vault)**

> ** Free-tier Gemini key?** Vault is the better home for it. Vault makes one model call per question (your lore in, one citation-grounded answer out) — a free quota covers many of those, where Tomes' five-phase pipeline makes dozens of calls over a 3-hour transcript. A free Gemini quota carries Vault's per-query workload comfortably. Tomes does not need a Gemini key at all: an OpenRouter key, a Claude Code or Codex subscription, or a local runner each carry the pipeline, and on the Gemini route the main pipeline wants a paid key. A free key in Tomes is optional, and the Smart Budget recipe uses it for Phase 4 extras only. If you have one key to spend, Vault is where it earns its keep.

<details class="docs-section">
<summary><h2>At a glance</h2></summary>
<div class="docs-section-body">


| Tusk's Tomes (this repo) | Tusk's Vault |
|---|---|
| Records → transcribes → chronicles each session | Indexes the whole campaign and answers questions about it |
| Whisper + 5-phase LLM pipeline | Local semantic retrieval + citation-grounded Discord answers |
| **Output**: chronicles as Markdown, and as `.docx` in your Output folder | **Input**: the one Input folder you choose |
| Use case: "We just finished Session 17, write me a recap" | Use case: "`@Tusk` who is Nettlecombe the Pale and what did the party last hear about him?" |


</div>
</details>

<details class="docs-section">
<summary><h2>Auto-pairing — how it works</h2></summary>
<div class="docs-section-body">


Drop the two repos as **siblings** on disk and Tomes finds Vault, which adds the **Send to Vault** button. Vault does not import or sync your chronicles: it answers from the one Input folder you choose in it. To have it answer from Tomes' chronicles, choose Tomes' Output folder there (any folder, a Google Drive one included), or copy the chronicles you want into your Vault Input folder:

```
Documents/
├── Tusks-Tomes/        ← this repo, cloned from github.com/KochiTusker/Tusks-Tomes
└── Tusks-Vault/        ← Vault repo, cloned from github.com/KochiTusker/Tusks-Vault

D:/Campaign Lore/               ← the Output folder you chose in Settings → Storage and backup
├── tusks-lore.json             ← added by Tomes when you chose the folder
├── .tusks-vault-layout.json    ← which Obsidian vault folders are lore (written by Tomes' vault map, read by both)
└── Sessions/
    └── <campaign>/
        └── Session-NN-<date>-<full|condensed>.docx
```

Tomes looks for any of these sibling folder names for Vault: `tusks-vault`, `Tusks-Vault`, `tusks_vault`. A directory is recognised as a Vault install if it has both a `Lore/` subdirectory and a `package.json` whose `name` field is `tusks-vault` (case-insensitive). The second check stops random folders named "tusks-vault" from triggering false positives.

The Output folder is not looked up by name. You choose it once in Tomes (Settings → Storage and backup → Output folder → **Change…**), and Tomes adds a `tusks-lore.json` marker to it. An older install whose `Tusks-Lore` folder sits next to Tomes keeps it: Tomes records that folder as your choice the first time it starts, and you can choose another at any time.

> **About this repo's folder name:** keep this checkout named **`Tusks-Tomes`** (the default `git clone` directory name). The Vault repo's mirror-side detector looks for that exact name as a sibling. Renaming this folder to anything else breaks the Vault-side auto-discovery.

If your repos live somewhere other than as siblings, set `TUSKS_VAULT_DIR` to Vault's absolute path. `TUSKS_LORE_DIR` names the lore folder for an install that fixes it in advance (the Docker image sets it to its mount); Tomes sets that folder up the first time it sees it. Both are absolute paths. The app reads them from your shell or system environment, not from `.env`.


</div>
</details>

<details class="docs-section">
<summary><h2>What you get when paired</h2></summary>
<div class="docs-section-body">


- **From the Tomes side:** **Settings → Add-ons → Link with Tusk's Vault** is a switch. It is on by itself when Tomes finds Vault, and shows the folder chronicles go to. A finished chronicle has **Send to Vault** under **More**, which pushes it into `<vault>/Lore/Tomes/<campaign>/<file>.md`. Separately, once you have an Output folder (**Settings → Storage and backup**), **More** also has **Save as Word in Tusk's Lore** and **Save the short version in Tusk's Lore**, on the page where the chronicle was written. They write structured `.docx` files into `<Output folder>/Sessions/<campaign>/`. Where Docker keeps everything inside, these two buttons aren't there: the Word files are in your second copy.
- **Later on**, a session in your **Library** has **Send to Vault** under **More**. Switch the link off and Tomes stops looking for Vault, and every **Send to Vault** button goes; copies already sent stay where they are. In Docker there is nothing to switch.
- **From the Vault side:** nothing is imported automatically. Choose Tomes' Output folder as Vault's Input folder, and Vault can answer from the `.docx` chronicles in it.

The `Tomes/` prefix inside `Lore/` keeps Tomes-generated chronicles namespaced separately from your hand-written lore documents, so they don't collide. A **Send to Vault** copy is only read while the folder Vault reads includes it.


</div>
</details>

<details class="docs-section">
<summary><h2>The closed-loop pitch</h2></summary>
<div class="docs-section-body">


The reason these two projects exist as a pair: once everything is set up, the recurring per-week work is:

1. Record your session (Craig / YouTube / nothing — your choice).
2. Drop the recording or transcript into Tomes → click **Begin the Chronicle** → wait.
3. When the chronicle finishes, press **More → Save as Word in Tusk's Lore**, with Tomes' Output folder chosen as Vault's Input folder. (In Docker there is no pairing and no **Send to Vault** button. Where Docker keeps everything inside, choose your second-copy folder as Vault's Input folder instead.)
4. In Discord: `@Tusk` whatever you need to know.

**That's it.** No re-tagging, no re-uploading, no maintaining a separate wiki. The minimum-effort long-run cost of running a campaign archive drops to roughly "a click or two per session, plus the time the LLM spends thinking."


</div>
</details>

<details class="docs-section">
<summary><h2>Setting up Vault</h2></summary>
<div class="docs-section-body">


See the [Tusk's Vault repo](https://github.com/KochiTusker/Tusks-Vault) for its own setup walkthrough. The TL;DR: clone it next to this one, run its setup, point it at your Discord, done. Same MIT licence, same local-first philosophy, same zero-subscription promise.


</div>
</details>

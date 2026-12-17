# Tusk's Vault

Once you've got a couple of years of chronicles saved, a new problem appears:
you have a genuinely good archive and no way to ask it anything. Someone says
"wait, who was Vellichor the Pale again?" and you're scrolling through
seventeen files trying to remember which session she turned up in.

That's what **[Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault)** is
for — a sibling project that answers questions about your campaign lore in
plain language, in Discord. It's publishing shortly; this page covers how the
two fit together.

They're two halves of the same idea. Tomes records what happened; Vault
remembers it for you. Each works perfectly well on its own — you don't need
Vault to get value from this — but paired, the loop closes.

> **play → record → transcribe (Tomes) → chronicle (Tomes) → ingest as lore (Vault) → query in Discord (Vault)**

> ** Free-tier Gemini key?** Vault is the better home for it. Vault makes one model call per question (your lore in, one citation-grounded answer out) — a free quota covers many of those, where Tomes' five-phase pipeline makes dozens of calls over a 3-hour transcript. A free Gemini quota carries Vault's per-query workload comfortably. Tomes does not need a Gemini key at all: an OpenRouter key, a Claude Code or Codex subscription, or a local runner each carry the pipeline, and on the Gemini route the main pipeline wants a paid key. A free key in Tomes is optional, and the Smart Budget preset uses it for Phase 4 extras only. If you have one key to spend, Vault is where it earns its keep.

<details class="docs-section">
<summary><h2>At a glance</h2></summary>
<div class="docs-section-body">


| Tusk's Tomes (this repo) | Tusk's Vault |
|---|---|
| Records → transcribes → chronicles each session | Indexes the whole campaign and answers questions about it |
| Whisper + 5-phase LLM pipeline | Local semantic retrieval + citation-grounded Discord answers |
| **Output**: Markdown chronicles in `Sessions/<campaign>/...` | **Input**: anything you drop in `Lore/` |
| Use case: "We just finished Session 17, write me a recap" | Use case: "`@Tusk` who is Vellichor the Pale and what did the party last hear about him?" |


</div>
</details>

<details class="docs-section">
<summary><h2>Auto-pairing — how it works</h2></summary>
<div class="docs-section-body">


Drop the two repos as **siblings** on disk and they find each other automatically. The lore folder they share is a folder you pick, wherever it is and whatever it is called (a Google Drive folder works well):

```
Documents/
├── Tusks-Tomes/        ← this repo, cloned from github.com/KochiTusker/Tusks-Tomes
└── Tusks-Vault/        ← Vault repo, cloned from github.com/KochiTusker/Tusks-Vault

G:/My Drive/Campaign Lore/      ← the lore folder you chose in Tome of Lore → "Choose folder…"
├── tusks-lore.json             ← added by Tomes when you chose the folder
├── .tusks-vault-layout.json    ← which Obsidian vault folders are lore (written by Tomes' vault map, read by both)
└── Sessions/
    └── <campaign>/
        └── Session-NN-<date>-<full|condensed>.docx
```

Tomes looks for any of these sibling folder names for Vault: `tusks-vault`, `Tusks-Vault`, `tusks_vault`. A directory is recognised as a Vault install if it has both a `Lore/` subdirectory and a `package.json` whose `name` field is `tusks-vault` (case-insensitive). The second check stops random folders named "tusks-vault" from triggering false positives.

The lore folder is not looked up by name. You choose it once in Tomes (Tome of Lore → **Choose folder…**), Tomes adds a `tusks-lore.json` marker to it, and Tusk's Vault on the same computer reads the folder Tomes chose. An older install whose `Tusks-Lore` folder sits next to Tomes keeps it: Tomes records that folder as your choice the first time it starts, and you can choose another at any time.

> **About this repo's folder name:** keep this checkout named **`Tusks-Tomes`** (the default `git clone` directory name). The Vault repo's mirror-side detector looks for that exact name as a sibling. Renaming this folder to anything else breaks the Vault-side auto-discovery.

If your repos live somewhere other than as siblings, set `TUSKS_VAULT_DIR` to Vault's absolute path. `TUSKS_LORE_DIR` names the lore folder for an install that fixes it in advance (the Docker image sets it to its mount); Tomes sets that folder up the first time it sees it. Both are absolute paths. The app reads them from your shell or system environment, not from `.env`.


</div>
</details>

<details class="docs-section">
<summary><h2>What you get when paired</h2></summary>
<div class="docs-section-body">


- **From the Tomes side:** Settings → **"Paired with Tusk's Vault"** card shows status. Every finished chronicle has a **Send to Vault** button that pushes it into `<vault>/Lore/Tomes/<campaign>/<file>.md`. Separately, Settings → **"Tusk's Lore — shared lore folder"** is where you choose the lore folder, and it surfaces **Save full .docx** / **Save condensed .docx** buttons on each chronicle that write structured `.docx` files into `<lore folder>/Sessions/<campaign>/`.
- **From the Vault side:** a **"Paired with Tusk's Tomes"** card on the Knowledge tab listing every chronicle, with one-click bulk import. Vault also reads the shared lore folder as a lore corpus — the same documents Tomes saves into it.

The `Tomes/` prefix inside `Lore/` keeps Tomes-generated chronicles namespaced separately from your hand-written lore documents, so they don't collide. The lore folder's `Sessions/` is the .docx archive both projects converge on.


</div>
</details>

<details class="docs-section">
<summary><h2>The closed-loop pitch</h2></summary>
<div class="docs-section-body">


The reason these two projects exist as a pair: once everything is set up, the recurring per-week work is:

1. Record your session (Craig / YouTube / nothing — your choice).
2. Drop the recording or transcript into Tomes → click **Run** → wait.
3. Click **Send to Vault** when the chronicle finishes.
4. In Discord: `@Tusk` whatever you need to know.

**That's it.** No re-tagging, no re-uploading, no maintaining a separate wiki. The minimum-effort long-run cost of running a campaign archive drops to roughly "one click per session, plus the time the LLM spends thinking."


</div>
</details>

<details class="docs-section">
<summary><h2>Setting up Vault</h2></summary>
<div class="docs-section-body">


See the [Tusk's Vault repo](https://github.com/KochiTusker/Tusks-Vault) for its own setup walkthrough. The TL;DR: clone it next to this one, run its setup, point it at your Discord, done. Same MIT licence, same local-first philosophy, same zero-subscription promise.


</div>
</details>

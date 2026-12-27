# Codex

<sub>Last edited 24 December 2026. Last checked for Tomes 3.0.0</sub>

Use your own locally-installed **OpenAI Codex CLI** as the pipeline's LLM —
no API key, no per-token billing. Runs bill against the ChatGPT Plus/Pro
subscription you're already paying for.

This is the Codex twin of **Claude Code**. The two are fully independent: use
either, both, or neither, and turning one on or off never affects the other.

Built in — nothing to install, nothing to restart. The app detects the CLI and
its login state on its own.

## Setup

1. Without Docker, install the CLI first: `npm install -g @openai/codex` (or the
   Homebrew package on macOS). In the Docker version, skip this step.
2. Open **Settings → AI and models**, open the **Codex** row and press **Sign in
   to Codex**.
3. Press **Open ChatGPT's sign-in page** and sign in to ChatGPT.
4. Type the code Tomes shows you into that page and approve. Tomes notices by
   itself and says you are signed in.
5. If you have not chosen an AI or written a chronicle yet, that is all: chronicles go to the plan you
   are signed in to (Claude Code first, if you are signed in to both), even with
   a paid key saved. The line above **Begin the Chronicle** says which AI writes
   and whether it costs anything.
6. To choose for yourself, route individual phases to it in the routing rows, or press **Apply** on a
   subscription plan in the list to put every phase on it at once. Then press
   **Save**.

You stay signed in after restarts and updates. **Sign out** is in the same place,
for moving to another account. `codex login` in a terminal still works on an
install without Docker.

> [!NOTE]
> **Using the Docker version?** Don't install Codex on your computer: Docker
> can't see it there. Tomes downloads it for you when you press Sign in, into its
> own Docker storage, with a sign-in of its own.

### If the sign-in doesn't finish

- **The code ran out.** It works for 15 minutes. Press **Get a new code**.
- **ChatGPT says device codes are turned off.** Turn on device code sign-in in
  ChatGPT's own settings, under Security, then try again. On a work account, your
  admin decides.
- **"Codex couldn't reach OpenAI"**: check the internet connection, then press
  **Get a new code**.

> [!CAUTION]
> Nothing to unset. Tomes removes any OpenAI API key or base URL left in your
> environment from the Codex call, so it always uses your subscription login
> and billing stays on your plan. If Codex itself is signed in with an API key,
> Tomes doesn't start it and tells you.

## Model selection

Leave the model on **default** and Codex uses the one it recommends for your
plan. The ready-made plans do this for every phase.

To choose one yourself, pick it in the routing rows. The names there come from
the Codex you are signed in to, so they change when Codex or your plan does.
When Codex stops offering a name you saved, Tomes tells you and uses **default**
for that phase; the run carries on.

## Usage limits, pausing, and resuming

ChatGPT subscriptions meter usage in rolling windows.

When Codex reports the window is spent, the run pauses by itself with every
finished part saved. Press **Resume** once your window resets, and it goes on
from there. [More on pausing](../troubleshooting/faq.md).

> [!WARNING]
> Codex's limit messages include a human-readable reset time (shown in the
> error toast) but no machine-readable timestamp, so the app cannot count down
> to the reset for you.

## Privacy and safety notes

- Prompts are sent to the CLI via stdin, never via shell arguments.
- Codex only writes text here. Tomes starts it with its tools switched off, so it
  runs no commands, opens none of your files and has no web search. A Codex that
  can't switch them off is not started, and Tomes asks you to update it.
- Your own Codex settings, skills and MCP servers are not used. A personal `AGENTS.md` in
  your Codex folder still is, so instructions there can change how it writes.
- On a work computer, your company's settings can give Codex tools. If Tomes sees
  one it can't switch off, it doesn't start Codex. It can't see settings that your
  company sends only after sign-in.
- Codex keeps no copy of your transcript in its own history.
- The app never sees or stores your ChatGPT login; Codex keeps it where it
  always does (in the Docker version, your own Docker storage).

## Known limitations

> [!WARNING]
> Marked **Experimental**: it hasn't yet been proven on a full session with a
> real ChatGPT plan. Try a short session first. If Tomes says to update Codex,
> the version on your computer is too old for it.

- The setting that has another AI redo a refused part by itself is Claude
  Code's only. A part Codex refuses is marked, the rest is written, and **Repair
  what is missing** on the finished chronicle lets you pick another of your AIs.

# Dinopad

An infinite canvas where you and your AI agent work together, like two people at a whiteboard with one pen each.
You write notes, circle things and ask about them, drop in recordings and videos. Your agent, called **dino** on the canvas,
answers by drawing: diagrams, cards, images, options you can pick from. It runs on your own agent session
(Claude Code first; other MCP clients can draw too), with your model and your settings.

Built on [tldraw](https://tldraw.dev).

## Requirements

- **Node.js 22 or newer**
- **Claude Code** (recent version). Other MCP clients work with one difference, see [Other agents](#other-agents).
- Optional: **yt-dlp** on your PATH, for YouTube transcripts and other video links.
- Optional: **faster-whisper**, for transcribing dropped audio/video files locally:
  `python3 -m venv .venv && .venv/bin/pip install faster-whisper` (inside this folder).

## Setup

```sh
git clone <this repo> dinopad
cd dinopad
npm install
npm start
```

Open http://127.0.0.1:4560 and make a board. The terminal prints the two commands below with the right path filled in;
the **dino** chip at the top right of a board shows them too, with copy buttons.

## Connect your agent

In the project folder where you want to use Dinopad (not necessarily this repo), run once:

```sh
claude mcp add dinopad -s local -- node /path/to/dinopad/server/mcp.mjs
```

`-s local` adds it to that folder only. Repeat in any other folder you want it in.

Then start Claude Code in that folder with canvas messages turned on:

```sh
claude --dangerously-load-development-channels server:dinopad
```

The flag lets things you do on the canvas (a note, a circle-and-ask, a tapped button) arrive in your session as messages.
It's a Claude Code preview feature for MCP servers that aren't on Anthropic's allowlist. Tip: make an alias,
e.g. `alias dino='claude --dangerously-load-development-channels server:dinopad'`.

The chip turns green ("dino") when your session is connected. Now write a note on the board and press **Enter** (Shift+Enter for a new line).

You can also just ask in the terminal ("draw how DNS works on the canvas"): dino draws on the board open in your browser.

## Using it

- **Write a note**: dino answers next to it.
- **Lasso** a region and ask about just that part.
- **Mark up** dino's work with the pen (ring = this one, ✗ = not this), or select a shape and tap "This one" / "Not this", then press **✦ Your turn, dino** (top right) to hand it back.
- **Drop audio/video files or paste a YouTube link**: you get a player card with Summarize, Key moments, Action items
  and Ask buttons. Nothing is summarized until you tap one; the transcript button works without the agent.
- While dino works, its status shows at the top right; click it (■) to stop.

## Updating

```sh
git pull && npm install
```

What each kind of change needs. Your Claude Code conversation keeps going in all but the last case:

| Changed | What to do |
|---|---|
| The canvas (`src/`) | Reload the browser tab |
| The server (`server/server.mjs`, `server/media.mjs`) | Restart `npm start`; dino reconnects by itself |
| Tools and their descriptions (`server/tools.mjs`) | Nothing: running sessions are told to refresh their tool list |
| The canvas guide (`skill/SKILL.md`) | Nothing: a session gets the new guide with its next canvas message |
| The connector (`server/mcp.mjs`) | Start a new agent session (rare) |

## Other agents

Every MCP client can use the tools (look, draw, update, reply, ...), so any agent can draw on the canvas when you ask it to.
Canvas messages reach the agent **automatically** only in Claude Code, through the channel flag above.
In other clients, say "watch the canvas": the agent calls the `inbox` tool, which waits for your next canvas message.
It's busy while it waits, so ask again after you've typed something to it directly.

Add the server the way your client adds stdio MCP servers, with the command `node /path/to/dinopad/server/mcp.mjs`.

## What the agent is told

All of it is in this repo, so you can read and change it:

- `skill/SKILL.md`: the canvas guide (how to work on the board).
- `server/tools.mjs`: tool descriptions, including what `draw` can put on the board, and the short connection instructions.
- `server/server.mjs` (`turnPrompt`): how each canvas action is described to the agent.

## Settings

Environment variables:

- `DINOPAD_PORT`: server port (default 4560). If you change it, pass it to the MCP server too:
  `claude mcp add dinopad -s local -e DINOPAD_PORT=4600 -- node /path/to/dinopad/server/mcp.mjs`
- `DINOPAD_BOARD`: a fixed default board id for the MCP server (normally the board open in your browser).
- `DINOPAD_WHISPER_MODEL`: faster-whisper model for local transcription (default `small`).

Your boards, uploads and transcripts are stored in `data/` (not tracked by git).

## Tests

The tests use stand-in MCP clients. They refuse to run while a real agent session is connected to the server
(it would receive the test notes), so run a second server on another port:

```sh
DINOPAD_PORT=4570 npm start                    # terminal 1
# make a scratch board at http://127.0.0.1:4570 and open it, then:
DINOPAD_PORT=4570 npm run test:bridge -- <board id>
DINOPAD_PORT=4570 npm run test:live
```

## License note

tldraw is free for development; using it in production needs a [tldraw license](https://tldraw.dev/pricing).
That's what the small "Get a license" mark in the corner is about.

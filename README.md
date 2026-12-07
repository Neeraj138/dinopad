# Dinopad

An infinite canvas where you and your AI agent work together, like two people at a whiteboard with one pen each.
You write notes, circle things and ask about them, drop in recordings and videos. Your agent, called **dino** on the canvas,
answers by drawing: diagrams, cards, images, options you can pick from. It runs on your own Claude Code session,
with your model and your settings. Everything stays on your machine.

Built on [tldraw](https://tldraw.dev).

## Install

You need **Node.js 22+**, **git** and **Claude Code**.

```sh
git clone https://github.com/Neeraj138/dinopad.git ~/dinopad
cd ~/dinopad
npm install
npm link        # adds the `dino` command
```

Keep the `~/dinopad` folder: `dino` runs from it. `dino update` pulls the latest version.

Or let your agent do it: paste this into Claude Code.

```
Set up Dinopad for me by following https://github.com/Neeraj138/dinopad/blob/main/SETUP.md
```

## Use

In a terminal, in whatever folder you're working in:

```sh
dino
```

That's all. dino starts Dinopad if it isn't running, opens this folder's board in your browser, and starts Claude Code
with the canvas attached. Each folder gets its own board. Write a note on the board and press **Enter**; dino answers on the canvas.
You can also ask in the terminal ("draw how DNS works on the canvas").

Claude Code shows a "development channels" warning when it starts: press **Enter**. Canvas messages use Claude Code's
channels preview, and that's how it confirms you meant to turn them on.

Claude Code options pass through: `dino -c` continues your last conversation, `dino --model opus`, and so on.

On the canvas:

- **Write a note**: dino answers next to it.
- **Lasso** a region and ask about just that part.
- **Mark up** dino's work with the pen (ring = this one, ✗ = not this), or select a shape and tap "This one" / "Not this", then press **✦ Your turn, dino** (top right) to hand it back.
- **Drop audio/video files or paste a YouTube link**: you get a player card with Summarize, Key moments, Action items
  and Ask buttons. Nothing is summarized until you tap one.
- While dino works, its status shows at the top right; click it (■) to stop.

## Commands

| | |
|---|---|
| `dino` | start a canvas session here (Claude Code) |
| `dino codex` | the same with Codex (it watches the canvas through the `inbox` tool) |
| `dino open` | open this folder's board |
| `dino feedback "…"` | report a bug or idea: opens a pre-filled GitHub issue for you to submit |
| `dino doctor` | check that everything works |
| `dino update` | update Dinopad |
| `dino whisper` | optional: install local transcription for dropped audio/video files |
| `dino uninstall` | remove Dinopad; asks before deleting your boards |

Optional: install [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) for YouTube and other video links.

## Feedback and bugs

Something broken, or an idea? Tell dino in your session: *"report this as a Dinopad bug"*. It writes the issue
(steps to reproduce, what you expected, exact errors, versions, the recent server log with personal paths removed)
and opens it pre-filled on GitHub; you check it and press Submit. Or run `dino feedback "what happened"`.

## Where things live

- **Your data**: `~/.dinopad` holds boards, uploads, transcripts, the server log and the optional transcription environment.
- **Claude Code and Codex settings are never changed.** Dinopad is attached only to the sessions `dino` starts.
  Plain `claude` sessions don't see it.
- **The server** runs on http://127.0.0.1:4560, only reachable from your machine. It keeps running in the
  background after sessions end. `dino uninstall` stops it.

Uninstalling (`dino uninstall`) stops the server, asks whether to keep or trash `~/.dinopad`, and removes the command.
Then delete the `~/dinopad` code folder. Nothing else is left behind.

## Settings

Environment variables:

- `DINOPAD_PORT`: server port (default 4560).
- `DINOPAD_HOME`: data folder (default `~/.dinopad`).
- `DINOPAD_BROWSER`: browser command for opening boards (default: your system's default browser).
- `DINOPAD_WHISPER_MODEL`: faster-whisper model for local transcription (default `small`).
- `DINOPAD_NO_UPDATE_CHECK=1`: don't check npm for a newer version (dino checks at most once a day).

## Develop

The install above is already a development setup: a git checkout serves the canvas with Vite, so changes show up as you save. What each kind of change needs
(your Claude Code conversation keeps going in all but the last case):

| Changed | What to do |
|---|---|
| The canvas (`src/`) | Reload the browser tab |
| The server (`server/server.mjs`, `server/media.mjs`) | Run `dino` again (it replaces an outdated server), or restart `npm start`; sessions reconnect by themselves |
| Tools and their descriptions (`server/tools.mjs`) | Nothing: running sessions are told to refresh their tool list |
| The canvas guide (`skill/SKILL.md`) | Nothing: a session gets the new guide with its next canvas message |
| The connector (`server/mcp.mjs`) | Start a new session (rare) |

What the agent is told lives in three places:
- `skill/SKILL.md`: the canvas guide.
- `server/tools.mjs`: the tool descriptions, including what `draw` can put on the board.
- `server/server.mjs` (`turnPrompt`): how each canvas action is described to the agent.

Other MCP clients can use the tools too: run `node <dinopad>/server/mcp.mjs` as a stdio server.
Only Claude Code receives canvas messages automatically. In other clients, say "watch the canvas" and the agent waits on the `inbox` tool.

Publishing a release: bump `version` in package.json, then `npm publish`. The canvas is built automatically when the package is packed.

### Tests

The tests use stand-in MCP clients. They refuse to run while a real session is connected to the server
(it would receive the test notes). So run a separate server, with its own port and data folder:

```sh
DINOPAD_PORT=4570 DINOPAD_HOME=/tmp/dinopad-test npm start      # terminal 1
# make a scratch board at http://127.0.0.1:4570 and open it, then:
DINOPAD_PORT=4570 DINOPAD_HOME=/tmp/dinopad-test npm run test:bridge -- <board id>
DINOPAD_PORT=4570 DINOPAD_HOME=/tmp/dinopad-test npm run test:live
```

## License note

tldraw is free for development; using it in production needs a [tldraw license](https://tldraw.dev/pricing).
That's what the small "Get a license" mark in the corner is about.

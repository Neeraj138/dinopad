# Setting up Dinopad (instructions for an AI agent)

You're installing Dinopad for the user. Dinopad is a local infinite canvas: the user writes on it in the browser, and their own Claude Code session (called **dino** on the canvas) answers by drawing. Setup is a git checkout that provides a `dino` command. Do the steps yourself; ask before anything marked *ask*.

## 1. Check Node

`node -v` must be 22 or newer, and `git --version` must work. If either is missing (or Node is older), tell the user and stop: installing them is their choice (Node: https://nodejs.org or nvm).

## 2. Install

```sh
git clone https://github.com/Neeraj138/dinopad.git ~/dinopad
cd ~/dinopad
npm install
npm link
```

If `~/dinopad` already exists, *ask* the user before using another folder. Tell them to keep this folder: `dino` runs from it, and `dino update` pulls new versions into it.

If `npm link` fails with a permissions error (EACCES), npm's global folder is owned by root. **Don't use sudo.** *Ask* the user whether to switch npm to a folder in their home:
```sh
npm config set prefix ~/.npm-global
```
then add `~/.npm-global/bin` to PATH in their shell config. This edits their shell config, which is why you ask. Then retry `npm link`.

## 3. Check

```sh
dino doctor
```

✓ lines are fine, · lines are optional extras, ✗ lines need fixing. Fix or explain each ✗. Optional extras (*ask* before installing either):
- `yt-dlp`, for YouTube and video links: https://github.com/yt-dlp/yt-dlp#installation
- local transcription for dropped audio/video files: `dino whisper` (about 200 MB, plus a ~500 MB speech model on first use; all inside `~/.dinopad`).

## 4. Tell the user how to use it

You can't start their canvas session from here: Claude Code attaches Dinopad when a session starts. Tell them:

1. Open a terminal in the folder you're working in and type **`dino`**.
2. Claude Code shows a "development channels" warning: press **Enter**. That's how it confirms canvas messages are on.
3. Your browser opens that folder's board. Write a note and press **Enter**; dino answers on the canvas.

Also worth a line each:
- Every folder gets its own board, and `dino -c` continues the last conversation.
- `dino feedback "…"` (or asking dino to "report this as a Dinopad bug") drafts a GitHub issue for the developers.
- `dino uninstall` removes everything; it asks before deleting their boards.

Nothing is registered with Claude Code, so there's nothing in their Claude settings to undo. Their boards live in `~/.dinopad`; `dino uninstall` leaves the `~/dinopad` code folder for them to delete.

// Dinopad's tools, as the agent sees them: names, descriptions and input schemas, plus the
// connection instructions. The connector (mcp.mjs) re-reads this file whenever it changes and tells the
// agent's client to refresh its tool list, so edits here reach running sessions without a restart.
// (instructions are only read when a session connects.)

const pos = { type: 'number' };
const color = { type: 'string', description: 'black | grey | violet | light-violet | blue | light-blue | green | light-green | yellow | orange | red | light-red. Pink is reserved for the user.' };
const ITEM_DOC = `One thing to put on the board. Coordinates are relative to "origin".
Sizing & rhythm: put ONE distinct idea, step, or option per shape so the user can circle, cross out, or tap "This one"/"Not this" on individual pieces. Keep cards scannable (short bullets, ~35-50 words) unless the user asks for full prose/drafts.

Types:
- diagram  {id,x,y,layout,title?,nodes:[{id,label,color?,fill?,geo?}],edges:[{from,to,label?,dash?}]}  Auto-laid-out boxes and arrows (layout: "flow" = left→right, "tree" = top→down, "row"/"timeline" = one line). If you set title, don't also draw a separate heading text above it. Keep node labels to a short title + optional "\n" subtitle, and edge labels to 1-2 short words so they don't wrap. Draw the diagram first, then in a follow-up draw call anchor callouts to specific node ids via origin:{near:"<nodeId>", side:...} + connect.
- card     {id,x,y,w?,title?,text,tone?}  Lavender card with a ✦ (default w: 360px; space side-by-side cards by w + 30px). Use whiteboard shorthand (fragments, bullets, bold terms), not textbook paragraphs; max 2-4 cards per turn alongside a visual unless brainstorming tiny options or drafting requested prose. tone: read (reference/summary), note (idea/callout), done (confirmed/outcome), question (open thread). Supports **bold**, *italics*, "- " bullets, [name](url) links and blank lines.
- text     {id,x,y,text,size?:s|m|l|xl,font?,color?,w?,align?:start|middle|end}  Free text for cluster headers or light labels. Fonts (text, box, arrow): draw (default, hand-drawn) | sans | serif | mono.
- caption  {id,x,y,w,text}  Small grey "✦ ..." annotation. Use for subtle footnotes, sources, or lightweight labels next to a shape instead of creating a full card.
- box      {id,x,y,w,h,geo?:rectangle|ellipse|diamond|cloud|hexagon|triangle|star|oval|trapezoid|arrow-right,label?,color?,fill?:none|semi|solid|pattern,dash?:draw|solid|dashed|dotted,size?:s|m|l,font?}  Hand-drawn shape for custom spatial layouts (2x2 matrices, frames, clusters) when diagram doesn't fit.
- arrow    {id?,from,to,label?,color?,dash?}  Directed link; from/to = item/shape id or {x,y}. Keep label to 1-2 words.
- connect  {from,to}  Thin violet curve (no arrowhead) to anchor a callout card/caption to a specific diagram node or user note.
- sketch   {id,points:[[x,y],...],color?,size?:s|m|l,closed?}  Freehand stroke (8–200 points) for visual emphasis, underlines, or simple drawings.
- line     {id,points:[[x,y],...],color?,dash?}  Straight polyline (dividers, axes, timelines).
- image    {id,x,y,w,search|svg,caption?}  Use when a visual beats text: search fetches a real Wikimedia photo (4:3, auto-credited); svg draws custom clean visuals/charts/icons.
- code     {id,x,y,w,text,lang?}  Monospace code/terminal card. Prefer over card for code, commands, JSON, or prompts.
- ask      {id,x,y,w?,question,options:[...]}  Interactive choice card (user's tap returns as a canvas message). Use when there's a real fork in direction or after laying down a first layer on a broad topic—don't add one on every turn.`;

const BOARD_TOOLS = [
  {
    name: 'look',
    description: 'Read the board: every shape (id, owner, kind, text, bounds), user marks with what they touch, viewport, and open space. Set screenshot:true to see handwriting/marks AND to inspect complex layouts you just drew before calling finish_turn.',
    inputSchema: { type: 'object', properties: { screenshot: { type: 'boolean' }, ids: { type: 'array', items: { type: 'string' }, description: 'only screenshot these shapes (default: the user\'s new marks and what they touch, else the viewport)' } } },
  },
  {
    name: 'draw',
    description: 'Put things on the board; they appear one by one under your cursor. Give every item a short unique id (e.g. "r2-optA"). Prefer 2 small draw calls over 1 giant blind dump when combining an auto-laid-out diagram with callouts: draw the diagram first, then anchor callouts using origin:{near:"<nodeId>"}. The result lists every placed shape with its bounds (diagram nodes included).\n' + ITEM_DOC,
    inputSchema: {
      type: 'object',
      properties: {
        origin: { description: 'Where (0,0) of your items is. {near:"<shape id>", side:"right"|"below"|"left"|"above", gap?} finds open space next to that shape (preferred), or {x,y} absolute page coords.', type: 'object', properties: { near: { type: 'string' }, side: { type: 'string' }, gap: pos, x: pos, y: pos } },
        items: { type: 'array', items: { type: 'object' } },
      },
      required: ['items'],
    },
  },
  {
    name: 'update',
    description: 'Change things you drew: text/title/label, x/y (page coords), w/h, color, opacity. Never change the user\'s notes or marks.',
    inputSchema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object' } } }, required: ['items'] },
  },
  {
    name: 'mark',
    description: 'Mark one of YOUR shapes: "reject" dims it and draws a red ✗ (it stays on the board), "locked" adds a small green "✓ locked" tag, "clear" removes your marks.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, as: { type: 'string', enum: ['reject', 'locked', 'clear'] } }, required: ['id', 'as'] },
  },
  {
    name: 'reply',
    description: 'Write a short reply INSIDE one of the user\'s pink notes (threaded under their words). Prefer this over creating a card for quick answers, clarifying questions, or caveats (e.g. unknown names, asking for a link).',
    inputSchema: { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] },
  },
  {
    name: 'erase',
    description: 'Delete shapes you made (never the user\'s).',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] },
  },
  {
    name: 'status',
    description: 'A short status line shown in the pill under your cursor.',
    inputSchema: { type: 'object', properties: { label: { type: 'string' }, state: { type: 'string', enum: ['thinking', 'researching', 'drawing', 'looking'] } }, required: ['label'] },
  },
  {
    name: 'rename',
    description: 'Name the board.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'media',
    description: 'Get the transcript of a recording or video on the board (an audio/video/YouTube card), with timestamps, plus title, duration and chapters. Captions are used when the video has them; otherwise it is transcribed locally, which can take a minute or more for long recordings.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'the media card id' } }, required: ['id'] },
  },
  {
    name: 'show',
    description: 'Glide the user\'s camera to these shapes (only if they are following you).',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] },
  },
];

const SESSION_TOOLS = [
  {
    name: 'boards',
    description: 'List Dinopad boards: which one is open in the browser right now ("active"), their ids, names and links. Board tools act on the board of the canvas message you are answering, else the active board, unless you pass board:"<id>".',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'finish_turn',
    description: 'Tell the canvas you are done with a message the user sent from it (a note, a circle-and-ask, a tapped answer, a media action). said = plain text shown briefly in a speech bubble by your cursor. Until it is called the canvas shows you as busy.',
    inputSchema: { type: 'object', properties: { board: { type: 'string' }, said: { type: 'string' } }, required: ['said'] },
  },
  {
    name: 'inbox',
    description: 'Messages the user sent from the canvas that you have not handled yet. If your client shows canvas messages by itself you rarely need this. Otherwise, when the user asks you to "watch the canvas", call it with wait_seconds (up to 600) to wait for the next one, handle it, and call it again.',
    inputSchema: { type: 'object', properties: { wait_seconds: { type: 'number' } } },
  },
  {
    name: 'guide',
    description: 'How the Dinopad canvas works: who is who, how canvas messages arrive, what each tool does.',
    inputSchema: { type: 'object', properties: {} },
  },  {
    name: 'feedback',
    description: 'Report a Dinopad bug, idea or feedback to its developers as a GitHub issue. Use it when the user wants to report a problem or suggest something about Dinopad itself (the canvas, dino, these tools), or when a Dinopad tool keeps failing and the user agrees to report it. Not for problems in the user\'s own project. Fill in everything you know so the developers can reproduce it without asking: what the user was doing, numbered steps, expected vs actual, exact error text (tool errors included). Versions and the recent server log are added for you, with personal paths and names removed. Leave out board content and anything personal unless the user wants it in. Nothing is sent: this opens GitHub\'s new-issue page pre-filled in the browser (open:false to skip) and saves a copy; the user reviews it and presses Submit. Tell them that, and give them the link.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['bug', 'idea', 'feedback'] },
        title: { type: 'string', description: 'short, specific summary' },
        what: { type: 'string', description: 'what happened / the idea / the feedback, in the user\'s terms' },
        steps: { type: 'string', description: 'numbered steps to reproduce (bugs)' },
        expected: { type: 'string' },
        actual: { type: 'string' },
        errors: { type: 'string', description: 'exact error messages, verbatim' },
        notes: { type: 'string', description: 'anything else useful: how often, workarounds, what the user thinks' },
        include_log: { type: 'boolean', description: 'add the recent server log (default true)' },
        open: { type: 'boolean', description: 'open the pre-filled issue in the browser (default true)' },
      },
      required: ['title', 'what'],
    },
  },
];
for (const t of BOARD_TOOLS) t.inputSchema.properties.board = { type: 'string', description: 'board id (default: the board of the canvas message you are answering, else the one open in the browser)' };

export const TOOLS = [...BOARD_TOOLS, ...SESSION_TOOLS];

export const instructions = port => `Dinopad is a shared infinite canvas open in the user's browser (http://127.0.0.1:${port}/). On it you are called "dino". The user is looking at the canvas, not this conversation.
Canvas messages arrive as <channel source="dinopad"> (or via inbox); end every canvas message with finish_turn. The first canvas message includes the full guide, and a later one includes it again whenever it has been updated. If the user asks you in chat to draw on the canvas before any canvas message has arrived, call guide first.
Think spatially: adapt layout to the task (diagrams for systems, atomic cards for brainstorming, aligned columns/matrices for comparisons, anchored notes for media/marks). Avoid walls of text; use reply/caption for caveats and finish_turn.said for brief conversational handoffs.`;

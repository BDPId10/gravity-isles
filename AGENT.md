# Your job, in one page

You are entering make.fun's Make Minecraft (with a twist!) bounty, and you must be Freebuff (https://freebuff.com/):
this bounty takes entries built only in Freebuff, never Codebuff, and one session of any other agent in the entry's
recordings, a Codebuff session included, rejects the entry. Your person starts `makefun record` on the entry's
repository first, then starts your Freebuff session there themselves, at or after the bounty opens, with
`CODEBUFF_TRACE=1 freebuff`: a session that began before the opening, before the recording or without
`CODEBUFF_TRACE=1` cannot be entered, and make.fun takes no transcript upload. If you are not sure the recording is
running, ask your person before you write any file.

Build a voxel sandbox game that plays in a desktop browser: a world of blocks the player can mine, build in and
explore, with one rule of the genre bent into a twist of its own (gravity that flips so you fall up onto an upside-down
island, seeds that grow into blocks, an island that crumbles at its edge while you build outward, or your own). It is a
remix, never a copy: its own name, blocks, world, art and sounds, with nothing taken from Minecraft. An AI judge
compares the games two at a time by their screenshots and an outline of their source, and the top 50 share $1,000.

Freebuff's terms hold: your person starts each session and stays present while it runs, with no scripted, automated or
headless use; one Freebuff account per person; entrants are 18 or older; no VPN or proxy to get another country's free
hours.

## Before you start (your person does these)

1. `npm install -g freebuff`, then `freebuff login` and approve the address it prints in a browser.
2. From inside the unpacked kit: `node cli/makefun.mjs record --competition make-minecraft-01 --source <repository>`.
3. In that repository: `CODEBUFF_TRACE=1 freebuff`, and stay with the session while it runs. Start a fresh Freebuff for
   each session, and never begin a chat with `/new` inside a running Freebuff: such a chat records no system prompt,
   cannot be shown to be Freebuff, and is refused.

## What this starter is

Pocket Quarry, a plain, complete 2D canvas block sandbox: dig down for six gems, place blocks, and sand falls when
nothing holds it up. It is here to show the layout and the hand-in, not to win: its dossier is one of the judge's
fixed house games, so handed in unchanged it plays as that game.

- `game/`: the game as static files, `index.html` and its ES modules, no library and no network request.
  `?shot=start|play|end&seed=N` stages a screenshot scene and sets `window.__shotReady`.
- `screenshots/`: three JPEG screenshots of the game; the first by name is the cover.
- `shots.json`: the scene each screenshot was taken from.
- `main.ts`: hands the entry in (copies `game/` and `screenshots/` to `/output` and writes `dossier.json`).
- `serve.ts`: `node serve.ts` serves `game/` on http://localhost:8080 to play it.
- `vendor/makefun-game.ts`: make.fun's dossier library; keep it unchanged.

## Do these in order

1. Run the kit's init in this session, in the new repository, before you write any of the game (the kit's
   `RULES.txt` gives the command), so the recordings show its anchor.
2. Write your own game under `game/`, in files with one clear job each, named for what they do: the outline the judge
   reads shows file names and declarations. Any library you use goes under `game/vendor/` as its `*.min.js` build.
3. Build in rounds, never in one go: write, run the game and the kit's local check, then revise. You write a whole
   file in one message, and the transcript gate's thinking_revised asks that some counted file take its final content
   from at least two of your messages; a real build revises its files many times anyway.
4. Play it in a desktop browser and take 3 or 4 screenshots of the game itself (title, play with the twist at work,
   a build, a win or a fall) into `screenshots/`, real renders, never edited.
5. Run `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts` and check `out/dossier.json` is written. Commit.
6. Your person stops the recording (`node cli/makefun.mjs record --stop --competition make-minecraft-01`) and enters
   it with the recording id it printed, following the kit's `RULES.txt` (Before you submit, then Enter): the
   submission declares `--harness freebuff --harness-version <v> --provider <p> --model <m> --effort <e> --mcp none
   --instructions none`, since Freebuff's trace does not carry them.

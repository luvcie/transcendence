# Getting started with 42tris

The deployed version is at [42tris.fly.dev](https://42tris.fly.dev/). It can run
a newer version than `main`; check the branch or PR when comparing behavior.
Once the `Deploy to Fly` workflow is on `main`, it can be run manually from
[GitHub Actions](https://github.com/luvcie/transcendence/actions): select the
workflow, click **Run workflow**, choose the branch and confirm. The workflow
needs the `FLY_API_TOKEN` repository secret.

## Run it locally

We use Bun. The [Dockerfile](../Dockerfile) uses **Bun 1.4.2**, which is a good
version to use locally. The repository doesn't specify a minimum version. You
also need a browser with Canvas 2D and WebSocket support.

```sh
git clone https://github.com/luvcie/transcendence.git
cd transcendence
bun install --frozen-lockfile
bun run dev
```

`bun install --frozen-lockfile` installs the workspace dependencies, including
Vite. There is no need to install them separately.

Open [localhost:5173](http://localhost:5173). `bun run dev` starts the Elysia
server with Bun's watch mode and the Vite frontend. The backend listens on
`127.0.0.1:3000`; Vite proxies `/api` and `/ws` to it. If you change the backend
port, update the [Vite proxy](../packages/web/vite.config.ts) too.

You don't need Docker, a database server, an `.env` file or extra configuration
for local development. The server keeps user accounts and login sessions in
SQLite: on startup it creates `data/42tris.db` (ignored by git) and applies any
pending migrations, so you stay logged in across restarts. Expired login
sessions are deleted at startup, then every hour. To use another file,
set `DATABASE_PATH` to an absolute path: the server starts from
`packages/server`, so a relative path would point inside that folder. Game rooms
and guest sessions are kept in server memory and disappear when the server
restarts. Stop the development servers with `Ctrl+C`.

## Repository structure

The root `package.json` declares the [Bun workspaces](https://bun.com/docs/pm/workspaces),
so installing from the root covers all packages. The packages use `workspace:*`
dependencies to share local TypeScript code without publishing it.

```text
packages/
  core/
  db/
  match/
  protocol/
  replay/
  server/
  web/
docs/
```

| Area | Package |
| --- | --- |
| Pieces, movement, timing, clears or attacks | [core](../packages/core/) |
| Account tables, migrations or the SQLite connection | [db](../packages/db/) |
| Garbage routing, rounds, scores or prediction rules | [match](../packages/match/) |
| WebSocket message shapes or the typed client | [protocol](../packages/protocol/) |
| Recording, replay playback or verification | [replay](../packages/replay/) |
| Rooms, connections or the authoritative match | [server](../packages/server/) |
| Controls, game display, settings, skins or editor | [web](../packages/web/) |

`match` builds on `core`; `replay` uses both. The server runs matches and
exposes the protocol. The browser uses the same simulation code for local games
and prediction, and the protocol to communicate with the server.

## Stack and direction

| Technology | Purpose |
| --- | --- |
| Bun and TypeScript | Run the server, scripts and tests; share typed code between packages. |
| Vite | Develop and build the browser app; proxy local API and WebSocket requests. |
| Elysia and Eden | Elysia handles the server's HTTP and WebSocket routes. Eden provides a typed client based on the server's app type. |
| WebSockets | Carry room messages, player inputs and server updates during online play. |
| Canvas 2D | Draw the boards and pieces in the browser. |

On `main`, the browser UI is vanilla TypeScript. [PR #5](https://github.com/luvcie/transcendence/pull/5)
introduces Solid 2.0, Kobalte 2.0 alpha and UnoCSS Wind4 for mode selection and
Audio settings. It also adds a shared UI foundation and browser tests. The game
engine remains independent of the UI framework, and gameplay still uses Canvas.

You can create an account and sign in from the header's menu. Profiles, friends
and persistent statistics are planned. Accounts are stored in SQLite through
Drizzle, and `docker compose up --build` serves the app over HTTPS behind Caddy
(see [Running with Docker](../README.md#running-with-docker)). See the PR #5
project plan and the [architecture notes](ARCHITECTURE.md) for the decisions and
open questions.

## How a game runs

### One board

The engine in [core](../packages/core/src/) is deterministic: the same initial
configuration, seed, ordered inputs and times produce the same result. It takes
time and inputs from its caller rather than reading a browser clock or network.

- [board.ts](../packages/core/src/board.ts) stores cells in a `Uint8Array`. A
  board has 20 visible rows and 20 hidden rows above them. It is normally 10
  columns wide, with widths from 4 to 12 supported.
- [pieces.ts](../packages/core/src/pieces.ts) gives each tetromino an ID and
  stores its four rotation shapes as coordinate pairs. Collision checks use
  those coordinates against the board. [kicks.ts](../packages/core/src/kicks.ts)
  supplies SRS+ wall kicks, including 180-degree rotations.
- [rng.ts](../packages/core/src/rng.ts) and [bag.ts](../packages/core/src/bag.ts)
  use a seeded generator and a Fisher–Yates shuffle to put all seven pieces in
  each bag.
- [game.ts](../packages/core/src/game.ts) advances gravity, movement and lock
  timing. [handling.ts](../packages/core/src/handling.ts) defines DAS, ARR and
  soft-drop settings. [rules.ts](../packages/core/src/rules.ts) classifies spins
  and calculates clears and attacks.
- [singleplayer.ts](../packages/core/src/singleplayer.ts) controls Zen and
  Sprint attempts. Zen supports undo; Sprint starts its clock on the first
  gameplay press and finishes at 40 lines or top-out.

For example, a hard drop moves the active piece to the surface and locks it.
The engine classifies the spin, places the cells, clears full rows and calculates
the result. In a match, the settlement callback then handles attacks and incoming
garbage before the next piece spawns. The browser draws the resulting state.

### From input to screen

[gameplay-input.ts](../packages/web/src/gameplay-input.ts) maps keys and touch
controls to game actions. [main.ts](../packages/web/src/main.ts) runs the
`requestAnimationFrame` loop: it advances local play or the online session,
then updates the display. [board-view.ts](../packages/web/src/board-view.ts)
and [tile-renderer.ts](../packages/web/src/tile-renderer.ts) draw boards and
pieces. [skin-loader.ts](../packages/web/src/skin-loader.ts) loads skin artwork;
skins change the presentation, not the simulation rules.

```text
Keyboard / touch
       |
       v
Browser input --> local Game / predicted Game --> Canvas
       |                       ^
       | WebSocket inputs      | checkpoints and reconciliation
       v                       |
Elysia server --> Match --> one Game per player
```

### Multiplayer and replays

[match.ts](../packages/match/src/match.ts) coordinates one `Game` per player,
rounds and scores. [garbage.ts](../packages/match/src/garbage.ts) and
[placement.ts](../packages/match/src/placement.ts) manage incoming queues,
attack cancellation and garbage insertion. The exact timing and cancellation
rules are in the [match rules](../packages/match/RULES.md).

[rooms.ts](../packages/server/src/rooms.ts) owns the authoritative online match.
The browser sends sequenced, timestamped inputs over WebSocket; the server
validates and orders them, advances the match and sends checkpoints. In the
browser, [session.ts](../packages/web/src/session.ts) uses
[prediction.ts](../packages/match/src/prediction.ts) to predict the local board
for responsiveness, then reconciles it with server checkpoints and replays
unresolved inputs. Opponent boards come from server state.

The [replay package](../packages/replay/src/) records the initial configuration,
seeds and ordered operations. Playback and verification run those records through
the shared simulation again and check the result. Sprint replays are kept locally
for the completed attempt; competitive replays can be retrieved by eligible room
participants. They are in memory, not permanent public replay links. Start with
[sprint-recorder.ts](../packages/replay/src/sprint-recorder.ts),
[match-recorder.ts](../packages/replay/src/match-recorder.ts) and
[verify.ts](../packages/replay/src/verify.ts).

## Development and checks

Run these from the repository root:

```sh
bun run dev                              # Server and frontend
bun run test                             # All package tests
bun test packages/core/src/board.test.ts # One test file
bun run check                            # TypeScript checks
bun run build                            # Production frontend in packages/web/dist
```

To try multiplayer locally, open the app in a regular browser window and an
incognito window. Create a room in one, join with its code or invite link in the
other, then ready both players. Separate browser sessions give them separate
guest identities.

PR #5 adds `bun run test:browser` for the Solid 2.0 controls. It requires the
[Playwright Chromium setup](https://github.com/luvcie/transcendence/blob/b8f162e3a15626f9a5a480e01acdc0c3667d34dc/README.md#checks-and-production)
described in that PR; the command is not on `main` yet.

Keep simulation rules in `core` and `match`, independent of rendering, wall
clocks and transport. When changing a simulation contract, update its rules
document and tests as well. This matters for prediction and replay verification,
which need to reproduce the same decisions as the server.

## Technical documentation

- [Architecture](ARCHITECTURE.md): package boundaries, browser views and online
  data flow. PR #5 updates some frontend and replay details in this document.
- [Core rules](../packages/core/RULES.md): movement, timing, clears and snapshots.
- [Match rules](../packages/match/RULES.md): scheduling, garbage and online play.
- [Network diagnostics](NETPLAY-DIAGNOSTICS.md): latency measurements and the
  multiplayer test harness.

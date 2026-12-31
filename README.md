# 42tris

42tris is a Tetris-inspired game developed for the School 42 transcendence project.
It has a shared TypeScript game engine, singleplayer Zen and Sprint 40L, and
server-authoritative multiplayer with competitive sets and online practice.

The monorepo uses Bun workspaces, Elysia for HTTP and WebSockets, Eden for the typed
client, and Vite with a Canvas 2D game. The home chooser and Audio settings
use Solid 2.0, Kobalte 2.0 alpha.5 and UnoCSS with the Wind4 preset.

Accounts, stats and the remaining UI migration are planned. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Packages

| Package | Responsibility |
| --- | --- |
| [core](packages/core/) | Single-board gameplay, seeded pieces, handling, attacks, exact snapshots and Zen history. |
| [match](packages/match/) | Deterministic multiplayer scheduling, garbage, rounds, scores and owner prediction. |
| [protocol](packages/protocol/) | Runtime message schemas, shared transport types and the Eden client entry point. |
| [replay](packages/replay/) | Sprint and competitive match recording, deterministic verification and playback. |
| [server](packages/server/) | Guest sessions, rooms, authoritative matches, reconnect handling and production static serving. |
| [tetraim](packages/tetraim/) | Tetraim arena shooter: shared movement and hitscan simulation, msgpack protocol, prediction/interpolation helpers and the Colyseus room. |
| [web](packages/web/) | Browser input, prediction reconciliation, room UI, settings and Canvas rendering. |

## Setup and development

Install Bun and use a browser with Canvas 2D and WebSocket support. The
[Dockerfile](Dockerfile) uses Bun 1.4.2; the repository does not declare a minimum
Bun version. No database or environment file is required for local development.

Run from the repository root:

```sh
bun install --frozen-lockfile
bun run dev
```

The development script starts the Bun server in watch mode and the Vite frontend.
Open `http://localhost:5173`. Vite proxies `/api` and `/ws` to the server at
`127.0.0.1:3000`. Keep the default backend port when using this proxy, or update
[the Vite configuration](packages/web/vite.config.ts) to match.

The home chooser offers Zen and Sprint 40L. Use Multiplayer in the navigation to
create or join a room. Players ready up, acknowledge the initial state, and enter
a shared countdown before play starts.

## Singleplayer

The logo and Singleplayer navigation open mode selection. No game runs on normal
entry. Settings can be opened during Sprint and the clock keeps running. Invitation URLs (`?room=ABC234`)
and reserved online sessions bypass the homepage and restore the online flow;
invited players still need to ready up themselves.

- **Zen:** endless practice on your saved 4–12 column board (default 10). Ctrl+Z
  rewinds a placement, including hold, pieces and clear/finesse counters. Undo is
  always enabled in this mode, with up to 1,000 placements of history. Top-out
  starts a fresh board automatically. Until its first placement, Ctrl+Z can still
  return to the previous board. R restarts with a fresh seed and clears history.
- **Sprint 40L:** clear at least 40 lines on a 10-column board. The first gameplay
  press starts both gravity and timing; waiting, key releases and menu actions do
  not start the attempt. Sprint cannot be paused; time continues during focus loss
  and abandonment confirmation. Completion or top-out keeps a result with milliseconds,
  lines, pieces and finesse until Retry or Mode selection. Sprint never records
  undo history. Your Zen width preference is preserved.

Both local modes use the existing one-second practice lock profile, including the
shared 15-reset per-piece budget and 3,000ms grounded lifetime, plus handling,
gravity, seeded bags and shared clear rules. Sprint results use the shared
engine's exact winning placement timestamp on a pause-free attempt timeline;
render frequency cannot extend a finished run. Results are local and temporary.

Hold Escape for 0.9 seconds during Zen or Sprint to return directly to mode
selection. A soft red band grows along the top edge and pops as you leave.
Releasing early cancels the exit and keeps the game running.
Holding Escape does not pause Sprint or apply to multiplayer and replays.

Leaving active local play through navigation asks before discarding progress.
Opening the homepage from multiplayer keeps the online session connected and
playing. Return through Multiplayer, or choose a local mode to leave through
the existing acknowledged leave/forfeit flow. Opening settings in an online
match releases local controls without pausing the room.

## Tetraim

Tetraim is a separate 1v1 arena FPS reached from the Arena card on the home
screen (`/tetraim`). Players are blue I tetrominoes with 10 HP. First to 10
frags wins. Invite links look like `/tetraim?room=ABC234`.

Every key can be rebound in the lobby's Controls section (saved in the
browser); the mouse buttons are fixed. Holding right click makes the movement
keys steer the tetris piece, whatever they are bound to.

A match never pauses. Esc frees the mouse, but the keyboard keeps working and
a small hint offers to recapture it; only aiming and shooting need the mouse
captured. A player whose tab is hidden keeps living in the match: the server
simulates them standing still, and their tetris board keeps falling.

Each player also has a tetris board in the bottom-left corner that never
pauses. The arrow keys and Ctrl play it at any time (←/→ move, ↑ rotates,
holding ↓ soft-drops, either Ctrl hard-drops);
holding right click turns WASD into the same keys, plus Space to hard-drop.
Tab (rebindable) does the same as holding right click until it is pressed
again, for playing tetris without holding a button.
A board that tops out loses the match at once. Every line you clear gives
you a new gun, picked by the piece that cleared it: I → I-Gun (one-shot sniper),
T → T-Gun (3-bullet fan), J/L → JJ-Gun (automatic), S/Z → S-Gun, O →
Square-Gun. A tetris (4 lines at once) gives the Quad I-Gun instead: the
I-Gun firing twice as fast, with 4 rounds. Everyone starts and respawns with the J-Gun: dying loses your
upgraded gun. Stats are in
`packages/tetraim/src/weapons.ts`; the models are `packages/tetraim/guns/*.glb`.

- **Arena:** built only from tetrominoes, floor and walls included
  (`packages/tetraim/src/arena.ts`). It is 40 × 40 m. The floor and the 40 m
  walls are black 2 m cubes filled with a seeded random tiling, so every client
  builds the same map. Cover uses the same 2 m cubes, and a jump peaks about 2.45 m up, so one jump gets you onto
  any of it: there are no stairs.
- **Movement:** hold Shift to run at twice the walking speed. Pressing jump
  again in the air beside a wall kicks off it, up and away; not off the same
  side twice before landing, so walls can't be climbed.
- **Scattered pieces:** every match starts with about 24 pieces already lying
  around, low (at most 4 m, two cubes) and clear of the spawn points.
- **Vortex:** a swirl of tetrominoes spins just above the walls as a soft roof,
  three rings at different speeds; it is only drawn, nothing collides with it.
- **Falling pieces:** once a match starts, a tetromino drops from 40 m up every
  1.5 s (`packages/tetraim/src/drops.ts`). It falls a whole row at a time, like
  in tetris, with marks on the floor where it will land, and stays there, so
  the arena slowly fills up (to at most 8 m high). Several fall at once,
  far enough apart that they never meet in the air. The server picks each piece
  and where it lands; its height is a function of the server tick, so clients
  and their physics agree without streaming positions. A piece that lands on
  you crushes you: you die and your opponent scores. Respawns stand on top of
  whatever has piled up.
- **Rendering:** Babylon.js, loaded only on the Tetraim page. The arena is one
  mesh and one draw call with a custom outlined-cube shader; cube faces pressed
  against another cube are left out. Resolution scales
  down automatically when the frame rate drops below 55 fps.
- **Server:** a Colyseus room (`packages/tetraim/src/server`) mounted under
  `/colyseus` on the same Elysia server and port. It runs a fixed 60 Hz
  simulation and sends 30 Hz snapshots. Every message is MessagePack bytes of
  quantised integers, about 30 bytes per player per snapshot. The tetris
  board runs on the server too, on the player's input clock, and is resent to
  its owner when a piece locks.
- **Physics:** a Rapier world holds the arena and hitboxes and does the
  hitscan raycasts. Movement is a deterministic box sweep shared by the
  server and the client.
- **Netcode:** client-side prediction with reconciliation and smoothed
  corrections (movement and the tetris board), entity interpolation with a
  jitter-adaptive delay, and lag
  compensation that rewinds the target up to 250 ms to the tick the shooter
  saw.

## Multiplayer diagnostics

Open with `?diagnostics` and run `__42trisNetDiagnostics.snapshot()` in DevTools
to capture opt-in latency measurements. See the [diagnostics guide](docs/NETPLAY-DIAGNOSTICS.md)
for interpretation, optional `NETPLAY_METRICS=1` server logs, privacy, and the
reproducible 2–8-player harness.

## Checks and production

```sh
bun run test    # All package tests, including local WebSocket integration tests.
bun run check   # TypeScript checks for packages and the development script.
bun run build   # Vite production assets in packages/web/dist.
NODE_ENV=production bun run start
```

The production server runs TypeScript directly with Bun and serves the built web
assets. It defaults to `127.0.0.1:3000`. `HOST` and `PORT` override the listener;
`ALLOWED_ORIGINS` adds comma-separated WebSocket origins. Same-origin WebSocket
connections are accepted. Cross-origin development defaults allow
`http://localhost:5173` and `http://127.0.0.1:5173`.

Tests require permission to bind loopback sockets. The [Dockerfile](Dockerfile)
builds and starts the same application with `HOST=0.0.0.0`; [fly.toml](fly.toml)
contains the Fly.io service configuration.

The chooser, Audio and account browser tests use Node.js 22.12 or newer and
headless Chromium. From the repository root after `bun install --frozen-lockfile`:

```sh
bun run --cwd packages/web playwright install --only-shell chromium
bun run test:browser
```

The browser suite builds the web app and starts Vite preview on
`127.0.0.1:4173`. It runs separately from the package tests and needs no API
server: the account tests answer `/api/auth` themselves with Playwright's
`page.route`. They fail on any error or warning in the browser console, HTTP
error answers included, except the server failures a test chooses. Linux hosts may also need the [Playwright system dependencies](https://playwright.dev/docs/browsers#install-system-dependencies).
To use an installed Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to its path
when running `bun run test:browser`.

## Running with Docker

One command from a fresh clone, with Docker Compose v2:

```sh
docker compose up --build
```

Open `https://localhost:8443`. [Caddy](Caddyfile) serves HTTPS with a certificate
from its own local authority, so the browser shows a certificate warning that has
to be accepted. The game server publishes no port: browsers only reach it through
Caddy, which forwards HTTP and WebSocket traffic over the compose network. The
server runs as the image's `bun` user.

Accounts are kept in the `db` volume and Caddy's authority in `caddy-data`, so
both survive `docker compose down`; `docker compose down -v` deletes them.

No `.env` file is required. To play from other computers on the same network,
copy [.env.example](.env.example) to `.env`, set `PUBLIC_HOST` to this computer's
IP address, run the command again, and open `https://<that address>:8443` on
every computer.

## Marathon+ scenery

Journey has 25 landscapes with six-second crossfades. Crystal Summit
(840 m) leads to Observatory. Its domes appear in the distance in Thin Air.
Venus shines above the observatory and fades into the sunrise. At Edge of
Space (1,190 m) and in Stratosphere it reappears high above the Sun.
Mercury is the smaller, silver light just above and left of the Sun.
The sun stays on the left through Above the Clouds, Sunlit Delta, Edge of
Space and Stratosphere. Layers scroll horizontally as you earn meters.
From Stratosphere (1,260 m) the route passes the Moon (1,350 m), Mars
(1,470 m), Jupiter (1,570 m), Saturn (1,680 m), Uranus (1,790 m) and
Neptune (1,890 m). Try the planets at `/debug?m=1470`. The original
[fictional planets](assets/marathon/original-planets/) are archived as
separate layers and complete scenes.

The final stretch starts at 1,990 m with
Interstellar Void. In The Signal and Contact, up to eight lights gather and
synchronize with the current B2B chain. At 2,500 m, Beyond stays in view for
the rest of the run. Each B2B lights one more bead on the right, starting
at the center and completing rings at 7, 19 and 37. The left torus brightens
at its center. Breaking the chain resets both glows. Lighting all 37 in
Beyond earns Contact established on the results screen, with the distance
where it first happened. Play continues until top-out.
Ice adds snow, cooler light and frost at the edges as rows accumulate.
Shattering ice clears the weather without changing your location. The first
ten-second frost warning can start at 260 m.

Open `/debug` for Marathon+ scenery practice. It starts at Beyond with all 37
lights on. Select a landscape or enter a distance in the header to jump there
without resetting the board. For example, `/debug?m=2499` starts one placement
before Beyond. Move the B2B lights slider to preview a chain or choose Live
to follow your actual chain. Practice changes the scenery only. Difficulty,
the HUD and results use real play, and practice never unlocks landscapes.
The practice result can show a labeled preview of the Contact badge.

The HUD shows distance and pieces per second over the last five seconds of
play. Results show the Grade and average PPS for the entire run. Pauses
do not count toward either rate.

Settings → Backgrounds lets you preview places reached in this browser, toggle scrolling and
board shading or choose Same as gameplay to use your regular background.
Gaussian blur applies to both choices, from 0 to 12 px in 0.25 px steps.
When blur is off, opening Settings temporarily softens the background.
Settings remembers your last tab. Reduced motion stops scrolling.

The game uses cropped and composited layers from [Bongseng’s Winter Night,
Arctic and Ocean pack](https://bongseng.itch.io/wip-winter-night-parallax).
The artwork remains under the creator’s terms. Get the original pack from itch.io.

The later landscapes, weather and preview are pre-rendered. To regenerate
them, run `bun scripts/marathon-art.mjs` with ImageMagick 7 installed.
The game loads the current stop and prepares the next one 16 m ahead.

Each placement earns 1 m without a clear, 2–4 m for ordinary clears, 7 m for
starting B2B or 9 m for extending it. [Combos](packages/core/RULES.md#marathon-distance)
add up to 5 m per clear.

## Multiplayer architecture

The server owns game state, attack routing and results. Clients send sequenced
inputs, not board or attack claims. A deterministic match scheduler commits frames
100ms behind its simulation clock and publishes full checkpoints at a target 20Hz.
The browser predicts only its own board, then replaces that prediction and replays
unresolved inputs on authoritative correction. Opponents render from snapshots.

A disconnect pauses the room and reserves the guest seat for 40 seconds. Reconnect
resumes the live match after preparation and countdown. All server state is in
memory; restarting the process loses rooms, sessions and matches.

## Technical documentation

- [Architecture and package boundaries](docs/ARCHITECTURE.md)
- [Core gameplay, timing and snapshots](packages/core/RULES.md)
- [Match scheduling, garbage, prediction and online lifecycle](packages/match/RULES.md)

Update the relevant rules document alongside changes to simulation contracts.

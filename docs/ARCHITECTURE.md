# Architecture

42tris shares its simulation between the Bun server and browser. Transport and
rendering sit outside that simulation. This keeps gameplay reproducible from seeds,
configuration and ordered inputs while the server decides which inputs are accepted.

## Package boundaries

- **[core](../packages/core/)** owns one board: pieces, movement, rotation, gravity,
  lock timing, clear/attack calculation, snapshots and Zen history. It has no network,
  room, player identity or attack-routing dependency. Its synchronous placement
  settlement callback lets a controller cancel attacks and supply incoming garbage
  before the next piece spawns.
- **[match](../packages/match/)** depends on core. It interleaves all players' deadlines
  and inputs, owns garbage queues and RNG streams, and resolves rounds and sets.
  `OwnerPrediction` advances only the owner's board and known incoming queue using
  the same placement and garbage helpers as authoritative Match.
- **[protocol](../packages/protocol/)** defines client-command validation, server-message
  envelopes and shared types. Its `/client` entry point constructs the Eden client
  with a type-only reference to the server's `App`; it does not import server runtime
  code into the browser. Nested Match checkpoints are trusted simulation output,
  not a complete arbitrary-JSON validation schema.
- **[replay](../packages/replay/)** records, verifies and plays back Sprint attempts
  and competitive sets using the shared game and match simulations.
- **[server](../packages/server/)** connects Elysia WebSockets to rooms and live Match
  instances. It owns guest credentials, input admission and acknowledgements, room
  phases, wall-clock scheduling, reconnect policy and checkpoints. In production it
  also serves the Vite build. State is held in one process with no durable storage
  or coordination between server instances.
- **[web](../packages/web/)** maps physical keys to core inputs and renders Canvas
  boards. Local play uses a standalone Game through the singleplayer controller.
  Online Session owns transport, clock synchronization, pending inputs and
  prediction reconciliation; opponent boards
  come from authoritative snapshots. UI and skin state do not decide game outcomes.

## Gameplay flow

1. The browser timestamps an online input in round-relative frame/subframe time,
   queues its sequence number, and predicts the owner's response immediately.
2. Eden sends batches through `/ws`. Protocol validation bounds their shape; the
   server binds them to the guest seat, checks match/generation/epoch and sequence,
   rejects invalid timing, and assigns authoritative order.
3. The server advances Match through complete frames with a 100ms commit delay.
   Match runs core deadlines before equal-time inputs. At each lock, core calculates
   the clear, Match settles cancellation and incoming rows, and core spawns the next
   piece. Match reconciles crossing outgoing attacks and deaths at frame end.
4. Checkpoints carry Match state, clock data, input dispositions and recent events.
   Session replaces owner prediction and replays only unresolved inputs absent from
   the accepted backlog. Canvas renders that prediction and opponents' snapshots.

Input admission allows frames through
`floor(simulationNow / FRAME_MS) + ceil(MAX_INPUT_LEAD_MS / FRAME_MS) + 2`,
where the protocol constant `MAX_INPUT_LEAD_MS = 250` is an upper admission
allowance in milliseconds. `simulationNow` is the current round-relative server
clock, excluding pauses, rather than the committed Match frame. Inputs below the
committed frame are still rejected, and each seat retains its 128-input pending
cap. Accepted future inputs wait in Match's queue until server-paced advancement
processes their stamped frame; they never execute early or advance the clock.
Clients default to zero additional lead. The `diagnostics` URL parameter enables
opt-in experiments with a numeric `lead` or `lead=auto` on compatible servers.

Preparation and a three-second countdown gate starts and reconnect resumes. During
an active-room disconnect, the server freezes the whole simulation, releases controls
and invalidates queued inputs. Each absent seat has a 40-second reservation. Opening
the online menu releases only local controls and leaves the room playing.

Each 20 Hz checkpoint broadcast builds one detached shared snapshot, including one
`Match.saveState()` call. Per-seat input acknowledgements and globally increasing
server sequences are added separately. Resync, release and input acknowledgements
use the same snapshot builder. Checkpoints retain one ordinary recent event and
the latest relevant current-round `roundEnd` and `setEnd`, in sequence order.
Results survive a paused result countdown and disappear on the next round or
rematch. The room's existing 256-event history, aborted-set filtering and full
competitive recorder journal are unchanged. Input-triggered checkpoints keep
their existing cadence; N2-B3 coalescing is deferred. See the
[checkpoint measurements](NETPLAY-CHECKPOINTS.md) for the retention choice and limits.

## Network instrumentation

Browser diagnostics are opt-in (`?diagnostics`); server metrics require
`NETPLAY_METRICS=1`. They observe clock estimates, received application bytes,
control availability and existing input admission without changing simulation,
recovery, protocol payloads or journals. The fake-time harness supplies transport,
clock and entropy while exercising real Sessions, Rooms, Match and MatchRecorder
for 2–8 players. Measurement scopes and limitations are specified in the
[diagnostics guide](NETPLAY-DIAGNOSTICS.md).

## Invariants for changes

Keep core and match independent of wall clocks, browser APIs and transport arrival
batches. Core timestamps must be finite, nonnegative and monotonic. Match inputs
retain subframe precision; global deadline order and complete-frame delivery affect
garbage and simultaneous deaths. Do not step each board through a whole coarse tick
independently or move attack delivery into the renderer.

The server owns accepted inputs, routing, scores, undo/reset and forfeits. Predicted
outgoing events are informational and never become attack claims. Connection generation
invalidates buffered network controls; board epoch invalidates inputs after undo,
reset or round changes. Reconciliation must respect both, plus match and round identity.
Handling and board width stay frozen for a set. Room settings supply the width to Match, and core and match checkpoints retain it for restoration and prediction.

Exact snapshots preserve simulation clocks, controls and RNG state, but omit Zen undo
history and settlement functions. Restore controllers explicitly and restore their
ledgers together. In-memory reconnect keeps the existing Match and its history;
checkpoint restoration does not recover earlier turns. Match checkpoints are trusted
controller data and must not be accepted as client commands.

Local play uses the one-second practice lock profile. Both competitive and practice
Match use the league lock profile. Both profiles share the same per-piece 15-reset
budget and 3,000ms grounded lifetime; only their normal lock delay differs.
Online practice undo rewinds its board without
retracting sent attacks or restoring the external garbage ledger. These differences
are intentional contracts that contributors need to preserve.

## Browser views

`web/src/app-view.ts` selects the homepage, local gameplay or current room phase.
Normal entry creates no Game. Invitation links and reserved sessions enter online
play directly. The homepage places Tetorisu Editor in a Tools section under the
singleplayer chooser. The editor and Minolens keep their direct URLs. An online
room stays connected when the player moves to the chooser or opens the editor.
The header's account menu shows the signed-in username, or Guest, and offers
Sign in or Log out. Its Profile entry and the disabled community controls show
planned social entry points. Online guest names still come from the session.
Lobby and waiting views hide gameplay. Preparation, countdown, play,
reconnection and results retain the board stage. A lost socket keeps the last
checkpoint visible until the server supplies a replacement or ends the match.

`online-view.ts` keeps scores and next-round or rematch actions above gameplay.
The same player list and room settings nodes appear inline while waiting and in
a Room details dialog during a match. Only the host
can edit room settings, while waiting or after a set. Forms retain their values
and listeners when moved into the dialog. Opening the homepage or editor keeps
the online session alive, even across room phase changes. Starting a local mode
waits for the server's leave acknowledgement before destroying the online session;
active matches retain the existing forfeit prompt.
Leaving an active local game asks for confirmation. Zen pauses during the prompt;
Sprint continues running.

View changes update the navigation and focus the view heading, unless a menu is
open. Native controls retain their keyboard behavior. Closing a gameplay dialog
returns focus to the game. Menus and focus loss release online controls without
pausing the session. Zen pauses, and Sprint keeps running when Settings or the
account dialog opens.
The desktop board zoom setting uses a shared 100% size based on the space for
a duel, including Hold, Next and the music case. Each mode limits further zoom
to its available space. Duels keep both boards equal, groups give the local
board priority and replay grids fit their rows to the available height.

See [core rules](../packages/core/RULES.md) for attacks, lock checkpoints and exact
restoration, and [match rules](../packages/match/RULES.md) for scheduling, garbage,
practice semantics, transport behavior and compatibility limits. The implementation
and existing package tests are the authority when these documents disagree.

## Frontend framework and database

The singleplayer mode select, Audio settings and the account menu and dialog use
Solid 2.0 on Vite. Elysia is the only server. The plan is to build new screens such
as profiles and leaderboards in Solid 2.0 and migrate existing screens over time. The game views,
editor and Minolens use vanilla TypeScript.

Game, Session, SoundPlayer, SkinState and AccountState remain the source of truth. Add an adapter
only where a component reads live state. Subscribe through the class's own events
or callbacks and expose the state the screen reads. Each DOM element has one owner.
The shell manages each Solid container and its visibility. The chooser mounts when
the home view opens and unmounts when it closes. Audio mounts during app setup and
unmounts with the app. Shared actions and state use TypeScript contracts.
[Chooser contract](../packages/web/src/home-contract.ts)

The chooser draws the T for Marathon+, the straight I for Sprint 40L, the
zigzag Z for Blitz, and the square O for Zen. The pieces are decorative.
`SkinState` publishes loaded-skin changes after selection or a successful custom
add. The chooser draws a static preview with the existing tile renderer and
connection masks. It uses Classic colors while loading or if the selected
sheet fails. The Solid component subscribes after mount and releases both its
skin and resolution subscriptions on disposal.
[`onSettled`](https://docs.solidjs.com/reference/solid-js/lifecycle-actions/on-settled/)

`AccountState` holds the signed-in player and calls `/api/auth` through Eden. The
login session is the HttpOnly cookie, which the browser sends: the page never sees
the token. The account menu and dialog subscribe to it. The page asks `/me` on
startup, and a failed request keeps the player it already shows.
What the pages expect comes back as a 2xx answer, not an HTTP error, because
Chrome logs every 4xx in the console, which must stay empty: `/me` answers
`{ user }`, with `null` for a guest, and a wrong password, a taken email or
username, or too many attempts answer `{ error }` (`retryAfter` in seconds for the
last one). HTTP errors are left for what the pages never send: an invalid body,
another site's request, a busy server or a server bug. The dialog checks
each field with the server's own schemas before it sends anything. It shows the
server's answer next to the field it concerns, or above the buttons. The account
dialog is a native `<dialog>` that holds the game like Settings.
[Account views](../packages/web/src/account)

The home chooser is the first Solid screen. The pinned Solid Vite plugin supports
Vite 8 and 9. Keep Vite and the Solid packages pinned to exact versions during the
migration. `bun run check` type-checks TSX. The existing `bun test` setup covers the
shared contract, package logic and extraction of control state styles.
`bun run test:browser` exercises the built chooser, Audio controls and account
menu and dialog in Chromium.
[Browser test setup](../README.md#checks-and-production)

Kobalte 2.0 supplies the chooser's Cards, Buttons, Checkboxes and back-button
Tooltips, and the Audio panel's Switches. The shared controls wrap native buttons
and checkboxes and expose the Audio toggles as switches. Use Kobalte's label,
description and state APIs for compound fields. Icon buttons get an accessible
name even when their tooltip is closed. For a chooser disclosure, make the inactive
face inert and move focus when the active face changes. [Shared controls](../packages/web/src/ui)

Keep Kobalte 2.0 pinned to `2.0.0-alpha.5`. The [public docs](https://kobalte.dev/docs/core/overview/introduction)
cover Kobalte 2.0; check the release's source and shipped declarations for the
exact alpha API. Rerun keyboard, accessibility tree and development diagnostics
checks when upgrading. [Alpha.5 release and source](https://github.com/kobaltedev/kobalte/releases/tag/%40kobalte%2Fcore%402.0.0-alpha.5)

- Audio uses a shared native range field. In Chromium with the pinned alpha,
  Kobalte Slider stayed at its initial value after keyboard or pointer changes,
  including with an uncontrolled slider. Its documented Thumb and Input anatomy
  also exposed two slider nodes per field. The native range supplies one control
  and sets `aria-valuetext` to the actual volume percentage, including boost. [Slider source](https://github.com/kobaltedev/kobalte/tree/e336494b8c2cffa4862eaac1673f54e133338d4e/packages/core/src/slider)
- Settings and game menus use native `<dialog>`. A modal Kobalte Dialog opened
  with alpha.5 ignored Escape and outside clicks in Chromium. Settings uses
  `showModal()` and the application's existing Escape, backdrop and focus-return
  handling. [Kobalte issue #755](https://github.com/kobaltedev/kobalte/issues/755)
- Existing discrete choices use native `<select>`. Standalone Kobalte Select
  supported keyboard selection in Chromium, with a Solid development diagnostic
  on selection. A portalled Select nested in the alpha's modal Dialog opened,
  but the dialog hid its option list from the accessibility tree. [Kobalte issue #766](https://github.com/kobaltedev/kobalte/issues/766)
- Account forms use a shared native text field. TextField worked in Chromium,
  but every field logged Solid development diagnostics. Its root and error
  message read the value and validation state outside a tracking scope when they
  mounted, and an effect relay warning followed each validation change. The
  native field ties its label, hint and error to the input with `for`,
  `aria-describedby` and `aria-invalid`. [TextField source](https://github.com/kobaltedev/kobalte/tree/e336494b8c2cffa4862eaac1673f54e133338d4e/packages/core/src/text-field)

The shared CSS theme defines semantic `--ui-*` values at the root so controls
and portalled popups inherit the same defaults. Wind4 maps those values to named
`u-` color utilities and enables on-demand theme variables and the preset's
utility property defaults. The `u-` prefix makes utilities opt-in across mount
points. The global reset stays off to preserve native controls and the legacy
layout. [CSS theme](../packages/web/src/ui/theme.css), [Wind4 configuration](../packages/web/uno.config.ts), [Wind4 documentation](https://unocss.dev/presets/wind4)

Use complete utility tokens in TSX and Solid's `class` array when forwarding a
caller's class. Use Kobalte's presence attributes for component state, such as
`data-[checked]` for switch alignment. The chooser derives face visibility from
the same `inert` attribute that prevents interaction with the inactive face.
Control CSS handles button variants, focus on the switch's hidden input,
coarse-pointer targets and forced colors.
[Control styles](../packages/web/src/ui/controls.css), [Solid class reference](https://docs.solidjs.com/reference/solid-web/jsx-properties/class/), [UnoCSS extraction](https://unocss.dev/guide/extracting)

The plan is to add accounts and stats with SQLite, Drizzle ORM and `bun:sqlite`
in a new `packages/db`, with Drizzle pinned to an exact version. Authentication
will use an HttpOnly session cookie backed by a sessions table. The WebSocket
upgrade already checks the Origin. The plan is to store server-verified match
results, never client claims. The server has no durable storage today.

Fly is configured with `cdg` as the primary region and HTTPS enforcement. The
repository also has a manual Antideploy workflow. Fly has no database mount in the
current configuration, and persistence on Antideploy still needs verification. A
Fly volume would retain the database across restarts and deploys. It attaches to
one machine, and replication is the application's responsibility. Before real
accounts go live, the team picks an authoritative backend to own the database.
The planned `docker compose` setup will use a named volume. Schema and migrations
in `packages/db` can proceed independently. [Fly volumes](https://fly.io/volumes/)

## Singleplayer modes and Sprint timing

`web/src/singleplayer.ts` owns the selected mode, Game configuration, local clock
and terminal Sprint result. Mode definitions select undo, line target and whether
play waits for input. Zen uses the saved width and enables core history; Sprint
creates a fresh 10-wide Game with history disabled. The obsolete `42tris.zen`
preference is removed on startup. Online practice remains controlled by Session
and Match, independently of local mode selection.

Sprint initializes core at time zero and waits without advancing gravity until
the first gameplay press. Browser samples are mapped to attempt-relative
milliseconds using a clock anchor. Sprint cannot pause; Zen pauses re-anchor its clock
without adding elapsed time.
Core and inputs use that same timeline. Advancement visits `Game.nextStepAt`
deadlines in order and drains events after each step and input. The first lock
whose cumulative lines reach 40 supplies the exact `LockResult.atMs`; advancement
stops there even when a render callback arrives much later. Top-out freezes a
failed result at its input or simulation deadline. Winning clears take precedence
if the following spawn also tops out. No render timestamp becomes the recorded
completion time. Results copy statistics and finesse and remain frozen until an
explicit retry creates a fresh controller and seed.

Both local modes retain the practice lock profile. Sprint records attempts from
this timeline and initial configuration, verifies the recording and offers playback
for the completed attempt in memory. Result persistence and leaderboard validation
remain planned.

Zen automatically restarts after top-out using a new deterministic seed. The
controller retains that board for undo until the replacement's first placement;
undo can restore it with core's existing timer rebasing and released controls.
Explicit restart and mode changes discard both histories. Sprint creates neither
practice history nor a previous-board reference, and its controller rejects undo
before calling core.

## Competitive replay retrieval

`GET /api/rooms/:code/replay` accepts `Authorization: Bearer <resumeToken>`.
Use the token from the WebSocket `welcome` message (the browser session stores it
under `42tris.resume`). Tokens belong in the header, never the URL. There are no
public replay links, cookies, new credentials, or permanent replay storage.

| HTTP | Body | Meaning |
| --- | --- | --- |
| 200 | Original competitive `MatchReplay` JSON | Completed and deterministically verified |
| 202 | `{"status":"pending"}` | Set completed; recorder is still sealing/verifying |
| 409 | `{"status":"failed"}` | Recorder exceeded a resource limit or failed verification |
| 404 | `{"status":"unavailable"}` | No completed artifact, abandoned recording, practice mode, missing/expired room |
| 403 | `{"status":"unauthorized"}` | Missing/invalid session token or ineligible seat |

Every response uses `Cache-Control: no-store` and `Vary: Authorization`. Non-200
status envelopes are described by `ReplayAccessStatusSchema` in the protocol.
Missing credentials always return 403; a recognized session requesting a missing
room receives 404. An unrelated session cannot read an existing room's artifact
or its recording status.

Authorization resolves the existing opaque resume token to its server-owned Seat,
requires that Seat still belong to this Room, and checks its ID against the
current Match's immutable original roster. Room codes, guest profile IDs and
client-supplied player IDs prove nothing. Joining after a set finishes does not
grant access. Reconnect retains the Seat ID and token; disconnected participants
can retrieve during their existing 40-second reservation. Leaving or expiry of
that reservation revokes access. A returning original Seat that rejoins the same
room remains an original participant; a replacement Seat has a new ID and cannot
inherit access. Token secrecy remains the existing guest-session security boundary;
anyone holding a participant's bearer token has that participant's authority.

Retrieval only reads the current recorder's cached JSON, which has already passed
the strict decoder, byte/resource limits and deterministic execution verification.
It does not call `finish`, construct a recorder, or run verification. Incomplete
journals are never returned. Both room configuration and Match mode must be
competitive, so changing the lobby to practice also hides a retained competitive
artifact. Practice never creates a recorder. Replay journals stay out of routine
checkpoints and broadcasts.

A new set replaces the recorder and Match ID during `Rooms.prepare(room, false)`;
completion of an older recorder cannot restore access to its artifact. Existing
room cleanup drops it after 60 seconds empty or 15 minutes idle in a result/lobby
phase. Requests enforce those same room expiry conditions even before the next
scheduler tick. No retrieval extends room or session lifetime.

The browser requests the replay on demand and passes the verified match data to
`MatchPlayback.create`. It uses the same-origin `/api` proxy during Vite development.
`GET /api/rooms/:code/replay/appearance` uses the same authorization and status
codes. It returns the match ID and the roster's names and skin IDs captured in the
non-resume branch of `Rooms.prepare`. The viewer checks that the match ID matches
the replay before using this metadata. Presentation metadata stays outside
MatchState, replay journals and replay digests.

# False Light - Hubbub's hidden-role game

Date: 2026-12-26. Status: design, not built. Working name: **False Light**.
Style guide: `docs/design/false-light-style-guide.html` (needs Joe's approval before any build).

## 1. What it is

A hidden-role social deduction game for 5-10 players on Hubbub: the TV is the harbour board,
each phone is a private hand. Loyal **Keepers** run a chain of lighthouses on a dangerous coast.
Hidden among them are **Wreckers**, who want ships on the rocks, and their secret leader,
**the Wisp**. Each round a Harbourmaster and a Lamplighter are elected, a lamp is chosen from a
secret draft, and it is lit: a True Lamp brings the fleet closer to safe harbour, a False Lamp
lures it toward the rocks and hands the Harbourmaster a power.

It reuses only the generic mechanics of the hidden-government genre (elections, a secret
3-2-1 policy draft, an election tracker, executive powers, a hidden leader). Name, theme, art,
wording and every string are original. No Nazi or fascist imagery, symbols or vocabulary.

### Licensing

Secret Hitler's name, art and rulebook text are CC BY-NC-SA 4.0 (sources: the
`cozuya/secret-hitler` README, https://github.com/cozuya/secret-hitler, and
https://sanglorian.github.io/flow/secret-hitler). The licence covers that expressive material,
not the game mechanics. False Light copies no rulebook wording, no name, no art and no theme,
so none of that licence's terms reach it. Not legal advice; if Hubbub ever goes commercial,
have someone qualified look at it before launch.

## 2. Research: what the current web versions do

Research was thin (rulebook PDF unreadable, several sites refused automated fetches). What was
confirmed:

- **secrethitler.io** (open source, https://github.com/cozuya/secret-hitler) is the main web
  version. Public lobby list, spectating, a **rebalance** option (6p: one fascist policy starts
  enacted; 7p: one fewer fascist policy in the deck; 9p: two fewer), a custom mode (pick powers,
  number of fascists, deck size), and a veto tweak (the chancellor picks a policy before the veto
  question).
- Other versions: secret-hitler.online (fan, up to 10 players), ShrimpCryptid/Secret-Hitler-Online,
  Tabletop Simulator and Vassal modules, a research fork that plays against AI.
- Player sentiment found: secrethitler.io games run fast; Tabletop Simulator lobbies are
  described as hostile; 10 players is a hard cap for big groups.
- UNVERIFIED (no source found, general knowledge only): online versions keep your role and your
  team-mates permanently on screen; long silent waits while one player decides; AFK players
  stalling a game; players losing track of who governed when.

**Joe's own complaint, the design driver:** the standard apps keep your role on your screen and
show the bad team each other on screen, so anyone next to you can see it. False Light never
shows a role at rest (section 6).

What we take from this: the rebalance option, a public government log (fixes "who governed
when"), wait timers that never punish a reconnecting player, and a role that is private by
default.

## 3. Glossary (genre term -> our term)

| Genre term | False Light | Notes |
|---|---|---|
| Liberal | **Keeper** | the majority |
| Fascist | **Wrecker** | know each other |
| Hitler (secret leader) | **the Wisp** | counts as a Wrecker for every check |
| President | **Harbourmaster** | rotates around the seat ring |
| Chancellor | **Lamplighter** | nominated by the Harbourmaster |
| Ja / Nein vote | **Aye / Nay** flag | real signal flags C (Charlie, yes) and N (November, no) |
| Policy | **Lamp**: True Lamp / False Lamp | 6 True, 11 False |
| Liberal track (5) | **the Tower** | 5 True Lamps lit: Keepers win |
| Fascist track (6) | **the Rocks** | 6 False Lamps lit: Wreckers win |
| Election tracker | **Fog** | 3 failed votes: fog rolls in |
| Policy peek | **Spyglass** | |
| Investigate loyalty | **Logbook** | |
| Special election | **Pass the Keys** | |
| Execution | **Set Adrift** | the player rows away and is out |
| Veto | **Douse** | |

## 4. Rules

### Roles by player count

| Players | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|
| Keepers | 3 | 4 | 4 | 5 | 5 | 6 |
| Wreckers (not counting the Wisp) | 1 | 1 | 2 | 2 | 3 | 3 |
| Wisp | 1 | 1 | 1 | 1 | 1 | 1 |

`meta.minPlayers = 5`, `meta.maxPlayers = 10`. Under 5 the lobby keeps the game locked.

### Who knows whom

- Keepers know only themselves.
- Wreckers know every other Wrecker and the Wisp.
- The Wisp knows the Wreckers **only at 5-6 players**. At 7-10 the Wisp knows only itself.

### The lamp deck

17 lamps: 6 True, 11 False, shuffled. When fewer than 3 remain at the start of a draft, the
discard pile is shuffled back in.

### A round

1. **Nominate.** The Harbourmaster picks an eligible Lamplighter on their phone.
   Ineligible: the last *elected* Lamplighter, and the last *elected* Harbourmaster. With 5 or
   fewer players still aboard, only the last Lamplighter is barred. Players set adrift are never
   eligible.
2. **Vote.** Every player aboard (including the nominees) raises Aye or Nay. Votes stay hidden
   until the last one is in, then every flag is revealed on the TV at once. A strict majority of
   Aye passes; a tie fails.
3. **If it fails,** the Fog advances one step. At 3 Fog, the top lamp of the deck is lit blind:
   no power fires, term limits are cleared, and the Fog resets. Then the next Harbourmaster.
4. **If it passes** and 3 or more False Lamps are already lit and the new Lamplighter is the Wisp,
   **Wreckers win** at once. Otherwise:
5. **Draft.** The Harbourmaster privately draws 3 lamps and discards 1. The Lamplighter privately
   receives 2 and lights 1. The discards are never shown. Players may say anything about what
   they saw, true or not; the game never verifies a claim.
6. **Douse (veto).** Once 5 False Lamps are lit, the Lamplighter may propose dousing both lamps.
   If the Harbourmaster agrees, both are discarded and the Fog advances one step (a doused
   government counts as a failed one). If the Harbourmaster refuses, the Lamplighter must light one.
7. **Light.** The lamp goes onto its track. Any lit lamp resets the Fog to 0.
8. **Power.** If a False Lamp landed on a power slot (and was not lit blind by the Fog), the
   Harbourmaster must use that power now.
9. **Rotate.** The Harbourmaster role passes to the next player aboard, in seat order.

### Win conditions

- Keepers: 5 True Lamps lit, **or** the Wisp is set adrift.
- Wreckers: 6 False Lamps lit, **or** the Wisp is elected Lamplighter after 3 or more False Lamps.

### Powers on the Rocks track

| Slot | 5-6 players | 7-8 players | 9-10 players |
|---|---|---|---|
| 1 | - | - | Logbook |
| 2 | - | Logbook | Logbook |
| 3 | Spyglass | Pass the Keys | Pass the Keys |
| 4 | Set Adrift | Set Adrift | Set Adrift |
| 5 | Set Adrift + Douse unlocks | Set Adrift + Douse unlocks | Set Adrift + Douse unlocks |
| 6 | Wreckers win | Wreckers win | Wreckers win |

This is the genre's standard board, written from general knowledge; the rulebook PDF could not
be read this session. UNVERIFIED: confirm slot-by-slot against a second source before the build.

- **Spyglass:** the Harbourmaster privately sees the top 3 lamps, order kept, nothing changes.
- **Logbook:** the Harbourmaster picks a player and privately sees their *team* (Keeper or
  Wrecker; the Wisp reads as Wrecker). A player can be read only once per game. The TV shows
  who was read, never the answer.
- **Pass the Keys:** the Harbourmaster picks any player aboard to be the next Harbourmaster.
  After that special round, rotation resumes from the player after the one who passed the keys.
- **Set Adrift:** the Harbourmaster picks a player aboard; they are out for the rest of the game
  and may not vote, speak (house rule, shown on their phone) or be nominated. If they were the
  Wisp, Keepers win. Otherwise their role stays secret.

### Settings (`SettingsSchema`, all `choice`)

| Key | Label | Options | Default |
|---|---|---|---|
| `rebalance` | Rebalance 6, 7 and 9 players | Off / On | On |
| `talkTimer` | Talk time before the vote opens | Off / 45s / 90s / 2 min | Off |
| `decisionNudge` | Nudge a slow decision after | Off / 30s / 60s | 60s |
| `logOnPhone` | Government log on phones | On / Off | On |

Rebalance, when on: 6 players start with one False Lamp lit (no power fires for it); 7 players
remove one False Lamp from the deck; 9 players remove two.

No auto-play on timeout. A "nudge" only highlights the slow player on the TV; the game never
decides for a human, because a forced random draft decides hidden information.

## 5. Phases and screens

The TV is the shared board. The phone is a private hand and never mirrors the board.
Every phone, in every phase, has the **role check button** (section 6) in the same place.

| Phase | TV | Acting phone(s) | Every other phone |
|---|---|---|---|
| **Deal** | Night falls over the coast; "Check your role in secret". Ready count, avatars tick ready. | All: role check button, a one-time coach mark "Hold to check your role". Ready unlocks after the first check. | - |
| **Nominate** | Harbourmaster's character large, "is choosing a Lamplighter". Barred players dimmed with a reason chip ("last Lamplighter"). | Harbourmaster: a grid of eligible characters, barred ones disabled with the reason. Confirm step. | Waiting card: "{name} is choosing". Government log. |
| **Talk** (if timer on) | The proposed pair, a countdown arc. | - | Waiting card with the pair. |
| **Vote** | The proposed pair. Row of every character; a raised-flag mark appears on each as they vote (who voted, never how). | All aboard: two huge flags, Aye (C) and Nay (N). Tapping one selects it; changeable until the last vote lands. | Adrift players: "You are adrift. You cannot vote." |
| **Vote reveal** | Every flag flips up together under its character, tally, PASSED or FAILED. Fog step animates on failure. | - | Result line. |
| **Draft: Harbourmaster** | Three face-down lamps slide to the Harbourmaster's seat. | Harbourmaster: 3 lamp cards face up. Tap one to discard, confirm. | Waiting card. |
| **Draft: Lamplighter** | Two face-down lamps slide on. | Lamplighter: 2 lamp cards, tap one to light. "Douse both" button when unlocked. | Waiting card. |
| **Douse ask** | "The Lamplighter asks to douse." | Harbourmaster: Agree / Refuse. | Waiting card. |
| **Light** | The lamp flips and lands on the Tower or the Rocks; that newest lamp is the screen's one glow. Power slot announces itself. | - | Result line. |
| **Power** | The power's name and icon, "{Harbourmaster} is using the Spyglass". | Harbourmaster: target picker (Logbook, Pass the Keys, Set Adrift) or the result (Spyglass). Logbook result shows only on this phone, behind the same hold gesture as the role. | Waiting card. |
| **Fog lit** | Fog rolls across, top lamp lit blind, "no power". | - | Result line. |
| **End** | Team banner, then every role revealed in turn as the beam sweeps the seat ring. The platform's end controls (rematch, back to lobby). | All: "Keepers win" / "Wreckers win", own role, full government log. | - |

### The TV board

- **Seat ring:** every player's character across the bottom in seat order, name under it.
  The Harbourmaster carries a brass key mark, the Lamplighter a lamp mark, the last government a
  faint "last term" chip. Adrift players fade to an outline with a small boat.
- **Two tracks:** the Tower (5 slots) on the left, the Rocks (6 slots) on the right. Each Rocks
  slot shows its power icon before it is filled. Filled slots show the lit lamp.
- **Fog:** three pips between the tracks.
- **Deck counts:** lamps left / discarded, as numbers (tabular figures).
- **Government log strip** along the top: the last 5 governments as compact rows
  (Harbourmaster, Lamplighter, Aye count, lamp lit or FAILED). This answers "who governed when",
  the history players lose track of.
- **One glow per screen:** only the newest lit lamp glows. Everything else is flat.

### The phone

- Top: own character and name (identity only, never a role colour).
- Middle: the phase card (an action, or a waiting card).
- Bottom: the role check button, always in the same place so a thumb finds it without looking.
- A collapsible government log (reference detail the TV drops).

## 6. Private role: hold to reveal

The rule: **the phone never shows your role at rest.** At rest every phone looks identical:
your character, your name, and a round button with "Hold to check your role".

1. **Press.** A ring fills around the button over **1200ms** (linear, so the time reads as a
   countdown). A tap or an accidental brush releases before it fills and the ring drains back
   in 150ms. Nothing is revealed.
2. **Revealed** (ring full, still held). The card turns over (240ms) and shows the role: icon,
   name, one line ("Keep the true lights burning" / "Wreck the fleet. Protect the Wisp.").
3. **Team sweep.** Wreckers (and the Wisp at 5-6) then see a strip of the room's characters; a
   lamp beam sweeps across it (900ms) and each fellow Wrecker's character scales up 1.0 -> 1.25
   and back as the beam crosses it, with a "Wrecker" or "Wisp" tag that fades in and stays while
   held.
4. **Release.** The card turns back face down at once (120ms exit, faster than the entrance).
   Releasing at any point ends the reveal.
5. **Hide on leave.** The page also hides instantly on `visibilitychange`, `blur`,
   `pointercancel` and when the finger slides off the button.

### Motion and brightness parity (the anti-peek rule)

A neighbour who cannot read the text must learn nothing from the screen's colour, brightness or
motion:

- Keeper, Wrecker and Wisp cards use the **same layout, size and luminance**; only the icon, the
  word and a hue shift differ, and the hues are matched in lightness (see the style guide).
- **Everyone gets the sweep.** A Keeper's beam (and a 7-10 player Wisp's) sweeps the same strip
  for the same duration and lands on no one: "You know only yourself." Without this, a long
  animation would mark the Wreckers from across the room.
- The strip always shows the same characters in the same order for every phone: every player
  except you.

### Accessibility

- Holding is the only gesture, so screen reader users get a labelled button whose long press
  is the same hold. No tap alternative: a tap alternative is exactly the accidental reveal this
  rule exists to stop.
- Reduced motion: the ring still fills (it is information), the card swaps by fade, the sweep is
  a fade of the highlight tags with the same duration.
- Optional haptic tick on reveal (`navigator.vibrate(10)` where supported).

The Logbook result for the Harbourmaster uses the same hold gesture and the same parity rule.

## 7. Private per-player state: what the platform has and what is missing

### What exists today

- The **screen is authoritative** for every game: `GameLogic.init/onAction` run in the TV
  browser (`packages/sdk/src/types.ts`).
- The screen pushes its whole state with `gameStatePush`, and the relay rebroadcasts it to
  **every** connection unchanged: `packages/relay/src/room.ts:389`,
  `return [{ to: "all", msg: { t: "gameState", gameId, state } }]`.
- A reconnecting phone receives the cached full state: `room.ts:231-234`.
- The controller view gets that same full `state` plus its own `playerId`
  (`packages/sdk/src/bundle.tsx:14-19`).
- There is no per-player message. The only targeted screen -> controller path is `rtcSignal`
  (`room.ts:371`), which is WebRTC signalling, not game state.

**Consequence:** if False Light put roles in its state, every phone would receive every role.
The UI could hide it, but anyone opening dev tools or the WebSocket frames on their phone would
see the whole table. Hiding the role on screen is worthless without hiding it on the wire.

### What to add (platform work, before the game)

1. **SDK: a per-player projection.** Add to `GameLogic`:
   ```ts
   /** What one controller may know. When present, a controller only ever receives this. */
   viewFor?(state: State, playerId: string): unknown;
   ```
   The controller component's `state` prop becomes the projection's type (a second type
   parameter, e.g. `GameLogic<State, Action, View = State>`). Games without `viewFor` are
   unchanged.
2. **Screen runtime.** After every `init`, `onAction`, `onTimeout` and `onPlayersChanged`, if
   the game has `viewFor`, compute one projection per current player and push them with the
   state (below). Skip the push for a player whose projection is deep-equal to the last one sent
   (cheap with the existing state coalescer).
3. **Protocol.** Extend the screen's push:
   ```ts
   z.object({ t: z.literal("gameStatePush"), gameId: z.string(), state: z.unknown(),
              perPlayer: z.record(z.unknown()).optional() })
   ```
   `state` stays the full state for the screen's own reload cache; with `perPlayer` present it
   is never forwarded to a controller.
4. **Relay.** When `perPlayer` is present: send each controller connection
   `{ t: "gameState", state: perPlayer[itsPlayerId] }`, send nothing of `state` to controllers,
   and cache `perPlayer` beside `lastGameState` so a reconnecting phone gets **its own**
   projection only. A phone with no entry (joined mid-game) gets no game state, and the
   controller shows the platform's "game in progress" waiting view. Apply the same rule in
   `apps/worker` (it shares `packages/relay`).
5. **Sandbox bridge.** `packages/sdk/src/bridge.ts` already feeds a controller frame its
   `state`; it carries the projection without a shape change.
6. **Tests** (each fails without the change):
   - relay: with `perPlayer`, controller A's socket never receives B's entry or the full
     `state`; reconnect replays only A's entry.
   - sdk: a game with `viewFor` renders its controller with the projection, not the state.
   - game: for every player count, no Keeper projection contains another player's role, and a
     Wrecker projection contains exactly the right team-mates.

### What stays public, what stays private

| Data | TV | Phone of... |
|---|---|---|
| Seat order, who is aboard, Harbourmaster, Lamplighter, term limits | yes | everyone |
| Who has voted (not how) during the vote | yes | everyone |
| Every vote after the reveal | yes | everyone |
| Tracks, Fog, deck and discard counts, government log | yes | everyone |
| Own role | **never** until the end | that player, behind hold-to-reveal |
| Fellow Wreckers (and the Wisp) | never until the end | Wreckers; the Wisp at 5-6 only |
| Draft lamps | never (face-down only) | Harbourmaster (3), then Lamplighter (2) |
| Spyglass top 3 | never | Harbourmaster that round |
| Logbook result | never (only who was read) | the Harbourmaster who read it, for the rest of the game |

The TV browser holds the full state because it runs the game. That is accepted: the TV laptop
is the table, and a player rummaging in its dev tools is visible to the room. Say so in the
game's help text.

**Randomness:** roles and the deck are dealt in `init()` on the screen. No seed is ever sent to
phones.

## 8. Edge cases

- **A phone drops mid-decision** (draft, nomination, vote, power): the game waits, the TV shows
  "Waiting for {name} to reconnect", and the reconnect token reclaims the seat with that phone's
  own projection. No timeout decides for them.
- **A player leaves for good:** the host can end the game from the phone menu (existing platform
  action). The game never reassigns a role.
- **Someone joins mid-game:** spectator until the next game; their phone gets no game state.
- **Vote changed after submitting:** allowed until the last vote lands; the reveal locks it.
- **Deck runs low:** reshuffle discards when fewer than 3 remain before a draft.
- **Fog lights a lamp on a power slot:** no power. Term limits cleared.
- **Fog lights the 5th True / 6th False lamp:** that team wins.
- **Pass the Keys to a term-limited player:** allowed (the limit is on the Lamplighter seat only).
- **Set Adrift the sitting Lamplighter:** allowed; the power fires after the lamp is lit, so the
  term limit simply has no one to bar next round.
- **Douse at Fog 2:** the Fog reaches 3, the top lamp is lit blind.
- **The Wisp is nominated before 3 False Lamps:** nothing special happens.
- **Duplicate names:** characters carry identity (PRODUCT.md: never colour).
- **Phone locks or switches app while revealing:** hidden on `visibilitychange`.
- **6-player rebalance pre-lit False Lamp:** grants no power and counts toward the 3-lamp Wisp
  check.

## 9. Build notes (for the later round)

- New sibling game repo via `/create-game`, registered in
  `packages/games-manifest/scripts/generate.mjs`. Never edit the generated roster files.
- Platform work in section 7 lands first, in this repo, with its tests.
- Icons: Phosphor, bundled (`@phosphor-icons/react`). Candidate glyphs: `Lighthouse`, `Flag`,
  `Binoculars` (Spyglass), `BookOpen` (Logbook), `Key` (Pass the Keys), `Boat` (Set Adrift),
  `Drop` or `CloudFog` (Fog), `Lightbulb` (lamp). Signal flags are drawn as flat CSS blocks, not
  icons.
- Fonts: the platform's bundled Archivo and Archivo Black, plus **Archivo Narrow** for chart
  labels. Archivo Narrow is not installed yet: run the package safety check before adding
  `@fontsource/archivo-narrow`. No CDN in the game.
- Visuals follow the approved style guide.

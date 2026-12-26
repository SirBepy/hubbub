# Empires v2 for Hubbub - design

Date: 2026-12-26. Status: design only, no game code yet. Style guide: `docs/design/empires-v2-style-guide.html`.

## 1. The original

Source repo: `C:\Users\tecno\Desktop\Projects\empires_guess_the_author` (Joe's own, GitHub Pages PWA, 6 commits, last `427ca9b`).

What the code actually does (`assets/scripts/script.js`, `index.html`):

- One shared device is passed around. Each player types a secret word or phrase and taps **Add Word**. Any number of entries, one per tap, trimmed, empty ignored. The list is never shown, only a count ("5 words added").
- **Done - Start Revealing** shuffles the list (`sort(() => Math.random() - 0.5)`) and shows the words one at a time, big, with Previous / Next and "Word 2 of 5". Anyone can flip back and forth freely.
- **Reset Game** wipes everything. Words persist in `localStorage` (`empiresWords`) so a refresh does not lose a round.

What the code does NOT do: there is no player list, no turn order, no guessing, no matching, no scoring. The app is only a secret-collection and read-aloud aid. The actual game is the classic table game Empires, played verbally around it:

1. Everyone secretly writes a word. The words are read out (classically twice), then never again.
2. A player names another player and a word: "Ana, you wrote *volcano*". If right, Ana and everyone already in Ana's empire join the guesser's empire, and the guesser goes again. If wrong, the turn passes to the person they wrongly named.
3. Captured players stop taking turns but can whisper help to their leader.
4. The last empire leader standing wins.

**Matching in the original:** none. Humans judge, so it is effectively loose: a misremembered word ("the volcano", "volcanoes") is argued out at the table.

**Original look** (what v2 keeps and polishes): the "Void" theme in `index.html` (`--color-background #16151f`, `--color-surface #1e1d2b`, primary violet `#9d7dfc`, secondary periwinkle `#6e8fff`, mint success `#7af0c0`, text `#e2e0f0`, Manrope headings) and the icon, a comedy mask in front of a tragedy mask on a `#667eea -> #764ba2` tile. The reveal screen is one huge word on a violet gradient card. v2 keeps the dark violet night, the masks (the hidden author) and the "one big word" moment.

## 2. What changes in v2

1. **Phones, not a passed device.** Each phone enters its own words privately. The TV runs the reveal and the board.
2. **The guess input exists only on your turn.** A phone shows the target picker and the word field only while it is that player's turn. No phone ever lists the words. This stops a player from typing every revealed word into the field (or reading them off their own phone) to rebuild the whole list; the words live on the TV and in people's heads.
3. **Words are checked by the game** (section 5), with two distinct errors: "no such word on the board" and "wrong author, you chose poorly".
4. **Several words per player, few shown.** Each player submits `wordsPerPlayer` words. Only `startingReveals` of the pool are revealed at the start. Every elimination reveals one new random word from the hidden pool (any player's, not the eliminated player's), so the board refills and captured players' words can still swing the game.
5. **Two scoreboards:** Last Man Standing (survival order) and Overall (points, guesses, correct guesses).
6. **Host settings** for words per player and starting reveals (plus two extras, section 7).

## 3. Core rules (v2)

**Players:** min 3, `meta.maxPlayers` 12 (the board and empire rows are designed for 12; above that the TV switches empire rows to compact mode, see 9.4).

**Empire:** every player starts as the leader of an empire of one. An empire is a leader plus captured members. Only leaders take turns.

**A word on the board** is one of: hidden (not revealed yet, shown only as a count), open (revealed, author unknown, guessable), or claimed (author found, shows the author's avatar, no longer guessable).

**A turn:** the active leader picks a target player and types a word.

- Target picker lists every player who is not in the guesser's own empire (leaders and captured members alike), so a captured member's word is a live target.
- Outcomes, resolved by the screen:
  - **Correct** (an open word matches and its author is the target): the word is claimed. The target's whole empire (its leader and every member) joins the guesser's empire. The guesser goes again. That empire's leader is **eliminated** (stops being a leader). One hidden word is revealed.
  - **Wrong author** (an open word matches, author is not the target): "You chose poorly." The turn passes to the target's leader (classic rule: the person you wrongly accused, or the leader who owns them).
  - **No such word** (nothing open matches): "That word isn't on the board." Private to the guesser's phone, no turn loss, the field stays open with the typed text. After 3 misses in one turn the turn passes to the next leader clockwise (join order), so a stall cannot freeze the room.
  - **Already claimed** (the typed word matches a claimed word): treated as "no such word" with its own copy ("Already found: *volcano* was Ana's") and the same retry budget.
- **Your own word:** if the typed word is the guesser's own open word, or a word by a member of their own empire, it can never be a correct guess (the picker excludes them). It falls through to wrong author against whoever was picked, which is the honest result.

**Elimination reveal:** each capture event reveals exactly one hidden word, chosen uniformly at random from the whole hidden pool. Capturing an empire of 4 is one event, one reveal (its members were already eliminated earlier).

**Forced reveal:** if no open words remain but 2+ leaders remain and hidden words exist, reveal one immediately (no capture needed).

**Game end:**

- One leader remains: they win Last Man Standing.
- Or no word can still be won: every open word is claimed (or none is open), the hidden pool is empty, and 2+ leaders remain. The game ends; Last Man Standing ranks the surviving leaders by empire size, ties share a place.
- An open word written by a member of leader A's empire is still winnable by any other leader, so with 2+ leaders an unclaimed open word always has someone who can win it. The builder adds a test for this invariant.

## 4. Phases

1. **Lobby** - platform-owned.
2. **Configure** - host sets the settings (section 7), platform config phase.
3. **Write** - every phone shows `wordsPerPlayer` input slots. Words are editable until the player taps **Seal my words**. The TV shows each player's avatar with a progress pip per word and a sealed badge. Phase ends when everyone has sealed, or the host taps **Start anyway** (unsealed players' filled slots count, empty slots are dropped; for a player with zero words see edge case 9.3).
4. **Reveal** - the starting words are drawn at random from the pool and shown on the TV one at a time, huge (the original's one-big-word moment), each for `revealSeconds`, read twice (two passes, classic). Phones show "Eyes on the TV" and nothing else.
5. **Play** - turns as in section 3. In memory mode the open words are hidden again after the reveal pass (section 7, `boardMode`).
6. **New-word reveal** (inline in Play) - after a capture, the TV plays the reveal animation for one word, then returns to the board.
7. **Results** - the two scoreboards, then the platform's end controls (play again with same settings).

## 5. Word matching (decided)

The original had no matching; humans argued. v2 must decide automatically, so:

**Decision: normalised exact match with light typo tolerance, open words only.**

Normalise both the stored word and the guess:

1. Unicode NFKD, strip combining marks (so `č` = `c`, `é` = `e`; Croatian rooms type on mixed keyboards).
2. Lowercase, trim, collapse internal whitespace to one space.
3. Strip punctuation and symbols (keep letters, digits, spaces).
4. Strip one leading article `the `, `a `, `an ` (English only; a word that is only an article stays).

Then compare against **open words only**:

- Normalised equal: match.
- Otherwise Damerau-Levenshtein distance (transpositions count as 1): allow 1 edit when the normalised word is 5-8 chars, 2 edits when 9+ chars, 0 below 5 (short words are too easy to collide: `cat`/`car`).
- If more than one distinct open word is within tolerance, the closest wins; a tie at the same distance is "no such word" with copy "Be more exact, that matches more than one word".
- Exact matches always beat fuzzy ones.
- Plurals are not special-cased: `volcanoes` vs `volcano` is 2 edits on a 7-char word, so it misses. The submit-side rule below makes that fair.

**Hidden words never match.** A guess that happens to equal a still-hidden word returns "no such word". Otherwise a player could probe the hidden pool by typing.

**Duplicates:** two players may submit the same word (rejecting it would tell the second player someone else wrote it). A guess matching several identical open words is correct if any copy's author is the target; that copy is claimed.

**Submit-side limits:** 1-24 characters after trim, at most 3 words (spaces) per entry, at least one letter. A player's own entries must be distinct after normalisation (checked on their phone, no information leak).

**Why not loose (semantic) matching:** it cannot be done offline and invites arguments the TV cannot settle. **Why not strict exact:** drunk thumbs on phone keyboards; one transposition must not cost a turn.

## 6. Scoring

Two boards, both on the Results screen.

**Last Man Standing** - ranked by survival. The winner is the final leader. Everyone else ranks by the order they were eliminated, latest eliminated ranks higher. If the game ended on pool exhaustion, surviving leaders rank above all eliminated players, ordered by empire size. Shown as a podium of the top 3 plus the rest as a list. Reported to the platform as `GameResult.standings`.

**Overall** - one table, all players, three columns:

| Column | Counts |
|---|---|
| Points | +1 per player brought into your empire by your correct guesses (capturing an empire of 3 = +3). |
| Guesses | every resolved guess (correct or wrong author; "no such word" retries do not count). |
| Correct | correct guesses. Accuracy (`correct / guesses`) is shown small beside it. |

The Overall board highlights the leader of each column with one marker (a small crown glyph on the cell, no extra glow: the screen's one glow is the Last Man Standing winner). Ties share the marker.

## 7. Settings (host)

Settings are platform `choice` fields (strings, D-pad cyclable, `packages/sdk/src/types.ts` `SettingsField`).

| Key | Label | Options | Default | Notes |
|---|---|---|---|---|
| `wordsPerPlayer` | Words per player | 1, 2, 3, 4, 5 | 3 | Joe's setting. 1 = the classic game. |
| `startingReveals` | Words shown at start | 3, 4, 5, 6, 8, 10, "One per player" | One per player | Joe's setting. Clamped at runtime to the pool size and to at least 2. |
| `boardMode` | Board | Memory, Open | Memory | Extra. Memory: open words show during reveal then turn face-down (count only), the classic "read it, then remember it". Open: open words stay printed on the board, easier and kinder for new groups. |
| `turnTimer` | Turn timer | Off, 45s, 90s | 90s | Extra. On expiry the turn passes clockwise, logged as no guess. |

`revealSeconds` is fixed at 4s per word per pass, not a setting.

The two extras are flagged for Joe's approval; if he drops them, Memory and Off are the fixed behaviour.

## 8. Screens

### 8.1 TV

- **Write:** headline "Write your words", a row of player avatars, under each a pip per word slot (empty / filled / sealed). Sealed players get the mask badge. Host hint on the TV: "Start anyway" is on the host phone.
- **Reveal:** one word at a time, centred, at display size (the original's big word), a quiet "2 / 5 - first read" counter. No author, no board. The second pass uses the same layout with "second read".
- **Board (Play):**
  - Top: the **turn banner** - the active leader's avatar and name, "is guessing", the turn timer as a thin draining bar under it.
  - Centre: the **word board**. Open words as chips (Open mode: the word printed; Memory mode: a face-down mask tile showing a number only). Claimed words show the word plus the author's avatar. Hidden pool as a stacked deck with a count ("9 still hidden").
  - Side / bottom: the **empire rail** - one row per leader: leader avatar, then captured member avatars stacked, empire size number. Eliminated leaders' rows collapse into their captor's.
- **Guess result moments** (2.5s each, then back to the board):
  - Correct: the claimed chip flips to show the author, the captured empire's row slides into the guesser's row (the elimination animation).
  - Wrong author: "{guesser} chose poorly" with the wrongly accused avatar; the turn banner then moves to the new leader.
  - No such word: nothing on the TV beyond a small "thinking" dot on the banner (private to the phone).
- **New-word reveal:** a hidden tile lifts off the deck, flips, and shows the word big for `revealSeconds` (Memory mode: then it turns face-down into the board like the others).
- **Results:** Last Man Standing podium (the screen's one glow on the winner), then Overall table.

### 8.2 Phone

- **Write:** `wordsPerPlayer` text fields, each with a character counter, inline validation (duplicate of your own, too long). **Seal my words** primary button; after sealing, a read-only "Sealed" state with **Edit** until the phase ends.
- **Reveal:** "Eyes on the TV". No words.
- **Not your turn:** your status (Leader of an empire of N / Captured by {leader}), "{leader} is guessing". No input. Captured players also see "Whisper to {leader}".
- **Your turn (the input sheet):**
  1. Target picker: avatar grid of every valid target (section 3). One tap selects.
  2. Word field: single line, autocapitalise off, autocorrect off, spellcheck off (the OS suggestion bar must not reveal anything nor rewrite the word).
  3. **Guess** button, disabled until both a target and a non-empty word exist.
  - Error states, inline on the sheet:
    - No such word: field shakes, red hairline, copy "That word isn't on the board." plus "2 tries left this turn".
    - Ambiguous: "Be more exact, that matches more than one word."
    - Already claimed: "Already found: *volcano* was Ana's."
    - Wrong author (turn over): the sheet is replaced by "You chose poorly. *volcano* isn't Ana's." then the not-your-turn view.
    - Correct: "Got them! Ana's empire is yours." then the sheet resets for the next guess.
  - The typed text is kept after a "no such word" miss so a one-letter fix is fast.
- **Results:** your own line from both boards (rank, points, guesses, correct), since the TV shows the room's outcome.

## 9. Edge cases

1. **Disconnect mid-turn:** the turn timer keeps running; with timer Off, the turn passes after 30s disconnected. A reconnect (platform token) restores the sheet with the typed text cleared.
2. **Player leaves for good:** their open and hidden words stay in the pool (they are still a valid answer); they cannot be the active leader. If they were a leader, their empire's members become leaders of empires of one again (the empire dissolves, nobody is eliminated by it, no reveal).
3. **Player with zero words** (host started anyway): no word is theirs, so no guess naming them can be correct; they are captured only when an empire they belong to is captured, and as a leader they can only lose by being outlasted. They still take turns. Acceptable, because the Write phase TV shows who is missing words before the host overrides.
4. **More than 12 players:** empire rail switches to compact rows (avatars only, no names) and the board chips shrink a step; above 16 the host is warned at Configure.
5. **Pool smaller than `startingReveals`:** clamp to pool size; with a pool of 2 or fewer the game cannot start, Configure says why.
6. **All open words claimed and pool empty with 2+ leaders:** game ends (section 3).
7. **Simultaneous submit:** only the active leader's phone can send `guess`; the screen ignores any other `guess` action and any `guess` after the turn moved.
8. **Turn passes to a captured target:** the turn goes to the target's leader, never to a captured member.
9. **Privacy of words on phones:** UNVERIFIED whether a controller receives the full game state (and so every word) from the relay; would check `packages/relay` and the controller state hook. If it does, a player could read the pool from devtools. Accept for v1 (couch honor system) unless the SDK grows a per-player state projection; the builder must check before Phase 2.

## 10. Build phases

1. **Logic + tests:** state machine, matching (normalise + Damerau-Levenshtein, unit tests with Croatian diacritics, transpositions, ties, hidden-word probe), capture and reveal rules, scoring, `GameResult.standings`. No UI.
2. **Phone controller:** write, wait, input sheet with every error state, results line.
3. **TV screen:** write progress, reveal, board, empire rail, turn banner, result moments, new-word reveal, results.
4. **Polish:** motion from the style guide, Memory vs Open mode, compact mode, reduced-motion fallbacks.

Repo: a new sibling game repo via `/create-game`, registered in `packages/games-manifest/scripts/generate.mjs` (the roster is generated; never edit its output).

## 11. Visual identity (summary; the style guide is the reference)

- **World:** the original Void night: ink-violet ground `#16151f`, violet `#9d7dfc` as the one game accent, mint `#7af0c0` for correct, a warm coral for "chose poorly", periwinkle `#6e8fff` for info. Masks (comedy in front, tragedy behind) are the emblem: an open word is a face-down mask, a claimed word unmasks to its author.
- **Type:** Manrope (the original's heading face) for display and UI, bundled via `@fontsource/manrope` at build time (Offline LAN: no CDN). Tabular numerals on every score.
- **Icons:** Phosphor (`@phosphor-icons/react`, already a dependency of screen and controller).
- **Discipline:** one glow per screen: the active turn banner on the board, the winner on results. Everything else is flat surfaces with soft offset shadows.
- Player identity is the platform avatar plus name, never a colour (PRODUCT.md). Empires are told apart by their leader's avatar, not by hue.

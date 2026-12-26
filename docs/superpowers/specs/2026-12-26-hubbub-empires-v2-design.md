# Whose Word Is It Anyway? (Empires v2) for Hubbub - design

Date: 2026-12-26. Status: design only, no game code yet. Style guide: `docs/design/empires-v2-style-guide.html`.

Working title until now was "Empires v2". Joe renamed it **Whose Word Is It Anyway?** on 2026-12-26: a descriptive, funny name that tells a new player what the game is. Two web searches found no existing game or app with that title; trademark is not checked (it riffs on the improv show's title).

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

**Original look:** the "Void" theme (dark violet, Manrope, a comedy/tragedy mask icon). Joe rejected a polished version of it on 2026-12-26 as "not artistic, not in line with any theme", so v2 drops it for a game-show world (section 11). Nothing visual carries over.

## 2. What changes in v2

1. **Phones, not a passed device.** Each phone enters its own words privately. The TV runs the reveal and the board.
2. **The guess input exists only on your turn.** A phone shows the target picker and the word field only while it is that player's turn. No phone ever lists the board's words. This stops a player from typing every revealed word into the field (or reading them off their own phone) to rebuild the whole list; the words live on the TV and in people's heads.
3. **Words are checked by the game** (section 5), with two distinct errors: "no such word on the board" and "wrong author, you chose poorly".
4. **Several words per player, few shown.** Each player submits `wordsPerPlayer` words. Only `startingReveals` of the pool are revealed at the start. Every capture reveals one new random word from the hidden pool (any player's, not the captured player's), so the board refills and the game lasts longer.
5. **Each of your words is a life** (Joe, 2026-12-26). A found word costs its author one life; losing the last one gets you captured.
6. **Two scoreboards:** Last Man Standing (survival order) and Overall (points, guesses, correct guesses).
7. **Team modes:** solo, plus two pair modes where partners secretly share their own words (section 3.4).
8. **A grumpy game-show host** with a voice reads the words, calls the turns and roasts bad guesses (section 8).
9. **The TV shows the whole room** in turn order, with points, and lives when the host turns that on.
10. **Host settings** (section 7).

## 3. Core rules

**Players:** min 3, `meta.maxPlayers` 20 (raised from 12 on 2026-12-26; how the TV scales is in 13.1).

### 3.1 Empires, lives and words

- **Empire:** every player starts as the leader of an empire of one. An empire is a leader plus captured members. Only leaders take turns (in pair modes, teams take turns: 3.4).
- **Lives:** a player has one life per word they submitted. A found word costs its author one life. A player whose lives reach 0 is **captured**.
- **A word on the board** is one of:
  - **hidden:** not revealed yet, shown only as a count on the deck;
  - **open:** revealed, author unknown, guessable;
  - **found:** author identified, no longer guessable. With `showAnswers` Off (the default) the tile shows the word and its author only during the find moment, then closes to a plain "found" tile (a check mark, no word, no author), so the room has to remember who wrote what. With it On, found tiles keep the word and the author's avatar.
- A player whose remaining words are all still hidden cannot lose a life until one is revealed. That is fine: reveals keep coming (3.3).

### 3.2 A turn

The active leader picks a target player and types a word.

- The **target picker** lists every player not in the guesser's own empire (or team), leaders and captured members alike. A captured member has 0 lives, so naming them is always a wrong author; the picker still lists them so the room's seating stays readable, but greys them with "captured".
- Outcomes, resolved by the screen:
  - **Correct** (an open word matches and its author is the target): the word is found, the target loses a life, and the guesser goes again.
    - If that was the target's last life, the target is **captured**: the target and, if they lead an empire, every member join the guesser's empire. This is a **capture event**: one hidden word is revealed (3.3).
  - **Wrong author** (an open word matches, author is not the target): "You chose poorly." The turn passes to the target's leader (classic rule: the person you wrongly accused, or the leader who owns them). The pair (target, word) is recorded as **ruled out** (3.5).
  - **No such word** (nothing open matches): private to the guesser's phone, no turn loss, the field stays open with the typed text. After 3 misses in one turn the turn passes to the next leader in turn order, so a stall cannot freeze the room.
  - **Already found** (the typed word matches a found word): treated as "no such word" with its own copy and the same retry budget. The copy names the author only when `showAnswers` is On ("Already found: *volcano* was Ana's"); Off, it says only "Already found.", so the phone never repeats an answer the TV has hidden.
- **Your own word** (or a word by someone in your own empire) can never be a correct guess, because the picker excludes those authors. It falls through to wrong author against whoever was picked.

### 3.3 Reveals

- **Capture reveal:** each capture event reveals exactly one hidden word, chosen uniformly at random from the whole hidden pool (any player's). Capturing a leader with 3 members is one event, one reveal.
- **Forced reveal:** if no open (unfound) word remains on the board, 2+ leaders remain and hidden words exist, reveal one immediately.

### 3.4 Team modes

`mode` setting: **Solo** (default), **Pairs: fall together**, **Pairs: fall apart**. Both pair modes were requested by Joe on 2026-12-26. Superseded the same day by `teamSize` + `teamFall` (13.1): everything below holds for a team of any size, "partner" meaning every teammate.

- **Pairing:** random, in a Teams step before Write; the host can re-roll there. Uneven counts: see 13.1.
- **Sharing:** after both partners seal, each partner's phone shows the other's words under "Your partner wrote" (private to that phone, and it stays on the not-your-turn screen). The point is the table talk: partners know which words not to guess and can whisper.
- **Turns:** a team takes one turn slot in turn order. The input sheet goes to the partners alternately, one turn each; the other phone shows "{partner} has the buzzer".
- **Fall together:** a team is one empire with two (or three) members who are all leaders of it. When **any** partner's lives reach 0, the whole team is captured.
- **Fall apart:** each partner is captured separately. A captured partner joins the captor's empire and keeps knowing their old partner's words, so they can now whisper them to their new leader. That betrayal is the mode's point; the host gets a line for it.
- Points and both scoreboards are per player in every mode. Last Man Standing in pair modes ranks teams, with partners sharing a place.

### 3.5 Ruled-out pairs and the host's memory

The screen keeps a set of ruled-out pairs `(target, wordId)` from every wrong-author result, and the set of found words. These change nothing in the rules (a repeat is still a wrong author and still passes the turn) but they drive the host's lines: repeating a ruled-out pair, or guessing a word everyone saw found, gets roasted (section 8.3).

### 3.6 Game end

- One leader (or team) remains: they win Last Man Standing.
- Or no life can still be taken: the hidden pool is empty, every open word is found, and 2+ leaders remain. The game ends; Last Man Standing ranks the surviving leaders by empire size, ties share a place.
- An open word by a member of leader A's empire is still winnable by any other leader, so with 2+ leaders an unfound open word always has someone who can win it. The builder adds a test for this invariant.

## 4. Phases

1. **Lobby** - platform-owned.
2. **Configure** - host sets the settings (section 7), platform config phase.
3. **Write** - every phone shows `wordsPerPlayer` input slots. Words are editable until the player taps **Seal my words**. The TV shows every player's podium with a pip per word slot and a sealed badge; the host reads the stragglers' names ("Marko. We're all waiting. Again."). Phase ends when everyone has sealed, or the host taps **Start anyway** (unsealed players' filled slots count, empty slots are dropped; zero-word players see 10.3). Pair modes: partners see each other's words once both have sealed.
4. **Reveal** - the starting words are drawn at random and shown on the TV's big board one at a time, each for `revealSeconds`, read out by the host, two passes (classic). Phones show "Eyes on the TV" and nothing else.
5. **Play** - turns as in section 3. In Memory mode the open words flip face-down after the reveal pass (section 7, `boardMode`).
6. **New-word reveal** (inline in Play) - after a capture, the TV plays the reveal for one word, the host reads it, then back to the board.
7. **Results** - the two scoreboards, the host's closing line, then the platform's end controls (play again with the same settings).

## 5. Word matching (decided)

The original had no matching; humans argued. v2 must decide automatically, so:

**Decision: normalised exact match with light typo tolerance, open words only.** (Shown to Joe on 2026-12-26; he did not object.)

Normalise both the stored word and the guess:

1. Unicode NFKD, strip combining marks (so `č` = `c`, `é` = `e`; Croatian rooms type on mixed keyboards).
2. Lowercase, trim, collapse internal whitespace to one space.
3. Strip punctuation and symbols (keep letters, digits, spaces).
4. Strip one leading article `the `, `a `, `an ` (English only; a word that is only an article stays).

Then compare against **open words only**:

- Normalised equal: match.
- Otherwise Damerau-Levenshtein distance (transpositions count as 1): allow 1 edit when the normalised word is 5-8 chars, 2 edits when 9+ chars, 0 below 5 (short words collide too easily: `cat`/`car`).
- If more than one distinct open word is within tolerance, the closest wins; a tie at the same distance is "no such word" with copy "Be more exact, that matches more than one word".
- Exact matches always beat fuzzy ones.
- Plurals are not special-cased: `volcanoes` vs `volcano` is 2 edits on a 7-char word, so it misses.

**Hidden words never match.** A guess equal to a still-hidden word returns "no such word". Otherwise a player could probe the hidden pool by typing.

**Duplicates:** two players may submit the same word (rejecting it would tell the second player someone else wrote it). A guess matching several identical open words is correct if any copy's author is the target; that copy is found.

**Submit-side limits:** 1-24 characters after trim, at most 3 words (spaces) per entry, at least one letter. A player's own entries must be distinct after normalisation (checked on their phone, no information leak).

**Why not loose (semantic) matching:** it cannot be done offline and invites arguments the TV cannot settle. **Why not strict exact:** drunk thumbs on phone keyboards; one transposition must not cost a turn.

## 6. Scoring

Two boards, both on the Results screen.

**Last Man Standing** - ranked by survival. The winner is the final leader (or team). Everyone else ranks by capture order, latest captured ranks higher. If the game ended on pool exhaustion, surviving leaders rank above all captured players, ordered by empire size. Shown as a podium of the top 3 plus the rest as a list. Reported to the platform as `GameResult.standings`.

**Overall** - one table, all players, three columns:

| Column | Counts |
|---|---|
| Points | +1 per word you found, +1 per player your captures brought into your empire (capturing a leader with 2 members = +3). |
| Guesses | every resolved guess (correct or wrong author; "no such word" retries do not count). |
| Correct | correct guesses. Accuracy (`correct / guesses`) is shown small beside it. |

Points also show live on each podium during play (always visible; only lives have a visibility setting).

The Overall board marks the leader of each column with a small star on the cell, no glow (the results screen's one glow is the Last Man Standing winner's spotlight). Ties share the star.

## 7. Settings (host)

Settings are platform `choice` fields (strings, D-pad cyclable, `packages/sdk/src/types.ts` `SettingsField`).

| Key | Label | Options | Default | Notes |
|---|---|---|---|---|
| `teamSize` | Players per team (1 = solo) | 1 to 20 | 1 | Replaces `mode` (section 13.1). 1 = solo. |
| `teamFall` | When a teammate is captured | Only they go, Whole team goes | Only they go | Fall apart / fall together from 3.4, for any team size. Ignored when `teamSize` is 1. |
| `wordsPerPlayer` | Words per player | 1 to 30 | 3 | Joe's setting. Also each player's lives. 1 = the classic game. |
| `startingReveals` | Words shown at start | One per player, 2 to 40 | One per player | Joe's setting. Clamped at runtime to the pool size and to at least 2. |
| `showLives` | Show lives on TV | Off, On | Off | Joe, 2026-12-26: hidden by default "because it adds more chaos, people forget how many lives a person has left". Every phone always shows its own lives (and in pair modes the partner's). |
| `showAnswers` | Show found answers | Off, On | Off | Joe, 2026-12-26. Off: a found word shows its word and author only during the find moment, then the tile closes to a plain "found" tile. On: found tiles keep the word and the author's avatar. |
| `host` | Host | Voice and captions, Captions only, Off | Voice and captions | Off silences Barry and hides his bubble; the game plays the same. |
| `boardMode` | Board | Memory, Open | Memory | Extra, shown to Joe 2026-12-26 with no objection. Memory: open words show during reveal then turn face-down (a number only). Open: open words stay printed. |
| `turnTimer` | Turn timer | Off, 45s, 90s | 90s | Extra, same status. On expiry the turn passes, logged as no guess. |

`revealSeconds` is fixed at 4s per word per pass (longer if the host's line for it runs longer), not a setting.

## 8. The host: Barry

### 8.1 Character

Barry is the show's host and he would rather be anywhere else. **Always grumpy** (Joe, 2026-12-26): sarcastic, easily annoyed, sick of all of you. Very rarely a great guess forces reluctant praise out of him, and the rarity is the joke. He never insults a player's word itself (players wrote those, a jab at them kills the fun); he roasts guesses, memory and slowness.

### 8.2 Voice and captions

- **Voice:** a bundled neural voice, Piper, run in the screen app via WebAssembly (Joe's pick on 2026-12-26 over the browser's built-in voice). Only the TV speaks; phones are silent.
  - Size: one Piper voice model is about 60-75 MB per the sources found on 2026-12-26 (approximate). It ships inside the desktop host app and is served from the same origin in cloud mode. Offline LAN: no CDN, the model and the onnx/phonemizer wasm files are local assets.
  - UNVERIFIED risk for cloud mode: whether a 60+ MB file fits the Cloudflare static-asset per-file limit; would check the current Workers static assets limits page. If it does not fit, the model is split into chunks and reassembled in the browser, cached with the Cache API after the first load.
  - Lines with no player text (most of the catalog) are synthesised once per session and cached. Lines that read a player's word are synthesised on demand.
  - If the model fails to load, the host drops to captions only, silently, and the game is unaffected.
- **Captions:** his line is **typed out as he says it**, never shown whole up front (Joe, 2026-12-26). The caption reveals word by word in step with the audio: with Piper, the reveal rate is the clip's duration divided by its characters (exact word timings from Piper are UNVERIFIED; if its output exposes phoneme durations, use those instead). With voice off, the caption types at a fixed reading pace (about 14 characters per second).
- **Never blocks play.** A line starts on the event and the game state moves on underneath. The turn timer pauses while Barry speaks. One line per event; a newer event cuts the current line off mid-word ("Wrong, obviously, and-" is part of his charm). The reveal hold waits for the word's line to finish.

### 8.3 Line catalog (first pass)

Placeholders: `{guesser}`, `{target}`, `{word}`, `{leader}`, `{n}`. Each moment picks a random line, never the same one twice in a row. The builder may add lines; this is the tone reference.

**Game start**
- "Welcome to Whose Word Is It Anyway. I'm Barry. I was told there'd be snacks."
- "Another night, another room full of people who can't remember anything. Let's go."
- "Rules: guess who wrote what. Try not to embarrass yourselves. Too much."

**Write phase, stragglers**
- "{leader}. We're all waiting. Again."
- "It's {n} words, {leader}, not your memoirs."

**Reading a word (reveal)**
- "{word}." (pause) "Somebody wrote that. On purpose."
- "Next word: {word}. Memorise it. I won't say it again. Probably."
- "{word}. Okay."

**Turn start**
- "{guesser}, you're up. Dazzle me. Or don't. You won't."
- "{guesser}. Go on then."
- "It's {guesser}'s turn. Lower your expectations."

**Correct (ordinary)**
- "Yes. {target} wrote {word}. Moving on."
- "Correct. Don't get excited."
- "That's right. {target} loses a life. Thrilling."

**Correct but obvious** (the target was the only author left for that word, or it was the only open word on the board)
- "Oh wow, {target}'s word was {target}'s. Somebody call the papers."
- "Everyone knew that, {guesser}. Everyone."
- "Congratulations on guessing the one thing we all already knew."

**Correct and great** (the word had been wrongly attributed at least twice before, or it is the guesser's third correct in a row) - rare by design
- "...Fine. That was actually good. Don't let it go to your head."
- "Huh. Okay. I'm almost impressed. Almost."
- "{guesser}, that was clever. I hate it."

**Capture**
- "{target} is out of lives. Off you go, you work for {guesser} now."
- "And that's {target} done. {guesser}'s little empire grows. Wonderful."
- "{target}, pack your things. You're on {guesser}'s team now. Condolences."

**New word revealed**
- "Since someone fell, here's a fresh one: {word}. Try to keep up."
- "New word on the board: {word}. You're welcome."

**Wrong author**
- "No. Wrong. Sit down."
- "{word} isn't {target}'s. Nice try. Not really."
- "Bold guess. Bad guess. {target}, it's your turn."

**Repeat of a ruled-out pair**
- "{guesser}. We did this. It was not {target}'s then either."
- "Were you asleep? Someone already tried {target} for {word}."
- "Same guess, same answer. Amazing."

**No such word** (TV-only reaction; the phone has the real message)
- "That word isn't on the board. It isn't anywhere. You made it up."
- "{guesser} is just typing words now. Any words."

**Already found**
- "That one was found ages ago. Keep up." (never names the word or author, so it works with `showAnswers` Off)

**Timer ran out**
- "And {guesser} has frozen solid. Next."

**Pair mode: betrayal** (fall apart, a captured partner's knowledge helps capture their old partner)
- "Ooh, sold out by your own partner. Now that's entertainment."

**Game end**
- "{leader} wins. The rest of you, there's always next time. There isn't."
- "That's the show. {leader} owns the room. I'm going home."

## 9. Screens

### 9.1 TV

The stage: a dark studio set with a spotlight. Layout of the board (Play) screen, top to bottom:

- **Top strip:** the show logo (small), the round's state ("9 words still hidden"), the turn timer as a draining bar.
- **Barry** (left of the board) with his speech bubble, captions typed as he speaks (8.2).
- **The big board** (centre): word tiles in a grid. Hidden words are the deck with a count. Open tiles show the word (Open mode) or a face-down tile with a number (Memory mode). Found tiles show a plain "found" check (`showAnswers` Off, the default) or the word plus the author's avatar (On).
- **The podium row** (bottom), the whole room in **turn order** left to right (join order, wrapping): one podium per leader (per team in pair modes). Each podium: avatar, name plate, points (big), lives as small bulbs when `showLives` is On, captured members as small faces pinned on the podium front. The active podium is under the spotlight (the screen's one glow); the next one up has a small "next" tag.
- **Guess result moments** (about 2.5s, then back to the board):
  - Correct: the tile flips to show the author's avatar; the target's podium bulb goes out (if lives are shown) and a point ticks onto the guesser's podium. With `showAnswers` Off the tile then closes to the plain "found" tile once the moment ends.
  - Capture: the captured podium rolls over and shrinks into a face on the captor's podium; the row closes the gap.
  - Wrong author: a buzzer flash on the guesser's podium; the spotlight swings to the new leader's podium.
  - No such word: the TV shows only Barry's line, never the typed word.
- **New-word reveal:** a card lifts off the deck, flips at reading size centre stage while Barry reads it, then settles into the board (face-down in Memory mode).
- **Results:** Last Man Standing podium (the winner in the spotlight, the screen's one glow), then the Overall table, then Barry's closing line.

### 9.2 Phone

- **Write:** `wordsPerPlayer` text fields with character counters and inline validation (duplicate of your own, too long). **Lock them in**; after locking, a read-only "Locked in" state with **Edit** until the phase ends. Pair modes: then "Your partner wrote" with the partner's words.
- **Reveal:** "Eyes on the TV". No words.
- **Not your turn:** your lives (always, as bulbs, regardless of `showLives`), your status (Leader of an empire of N / Captured by {leader}), "{leader} is guessing". Captured players also see "Whisper to {leader}". Pair modes: the partner's words stay listed here.
- **Your turn (the input sheet):**
  1. Target picker: avatar grid of every valid target (3.2). One tap selects.
  2. Word field: single line, autocapitalise off, autocorrect off, spellcheck off (the OS suggestion bar must not reveal or rewrite anything).
  3. **Guess** button (the buzzer), disabled until both a target and a non-empty word exist.
  - Error states, inline on the sheet:
    - No such word: field shakes, copy "That word isn't on the board." plus "2 tries left this turn".
    - Ambiguous: "Be more exact, that matches more than one word."
    - Already found: "Already found." (`showAnswers` On: "Already found: *volcano* was Ana's.")
    - Wrong author (turn over): the sheet is replaced by "You chose poorly. *volcano* isn't Ana's." then the not-your-turn view.
    - Correct: "Got it! Ana loses a life." (or "Got them! Ana is on your team now." on a capture), then the sheet resets for the next guess.
  - The typed text is kept after a "no such word" miss so a one-letter fix is fast.
- **Results:** your own line from both boards (rank, points, guesses, correct).

## 10. Edge cases

1. **Disconnect mid-turn:** the turn timer keeps running; with timer Off, the turn passes after 30s disconnected. A reconnect (platform token) restores the sheet with the typed text cleared. Pair modes: the sheet moves to the connected partner.
2. **Player leaves for good:** their open and hidden words stay in the pool (still valid answers, still costing the absent player lives); they cannot be the active leader. If they were a leader, their empire's members become leaders of empires of one again (the empire dissolves, nobody is captured by it, no reveal).
3. **Player with zero words** (host started anyway): they have 0 lives but are not captured by that; they can only be captured as part of an empire, and they still take turns. The Write TV shows who is missing words before the host overrides.
4. **More than 12 players:** compact podiums (avatar and points only, no name plate) and board tiles shrink a step; above 16 the host is warned at Configure.
5. **Pool smaller than `startingReveals`:** clamp to pool size; with a pool of 2 or fewer the game cannot start, Configure says why.
6. **Pool exhausted with 2+ leaders:** game ends (3.6).
7. **Simultaneous submit:** only the phone holding the sheet can send `guess`; the screen ignores any other `guess` and any `guess` after the turn moved.
8. **Turn passes to a captured target:** the turn goes to the target's leader, never to a captured member.
9. **Privacy of words on phones:** resolved in the build (section 13). Phones get `publicState` (no words, no authors) plus their own `privateState` (their own words, a partner's words in pair modes), routed to that one phone by the relay.
10. **Voice model still downloading** when the game starts: captions only until it is ready, then Barry starts talking mid-game.

## 11. Visual identity (summary; the style guide is the reference)

- **World:** a cheesy TV quiz show at night. A deep indigo studio, one spotlight, warm stage gold, cream podium fronts with bulb-lit name plates, a big board of word tiles. Lighthearted, a bit retro, never gaudy.
- **Palette:** studio indigo `#140c2b` ground, raised stage `#211543`, podium cream `#f4ead6` with ink `#251a47`, stage gold `#ffc93c` (the accent and the spotlight), ding green `#39d98a` (correct), buzzer red `#ff4f62` (chose poorly), lilac `#b8a5ff` ("huh?", no such word).
- **Type:** Bowlby One for the logo, board tiles and big numbers; Figtree for UI and captions. Bundled at build via Fontsource (`@fontsource/bowlby-one`, `@fontsource/figtree`; package names UNVERIFIED, the builder checks them and runs the package-safety check). Offline LAN: no CDN. Tabular numerals on every score.
- **Icons:** Phosphor (`@phosphor-icons/react`, already a dependency of screen and controller).
- **Barry:** the style guide draws a placeholder in CSS shapes (bald head, heavy-lidded eyes, moustache, bow tie). Real character art is a separate task before the TV build (find or commission, never a recreation of an existing character).
- **Discipline:** one glow per screen, and it is always the spotlight: the active podium during play, the reveal card during a reveal, the winner on results. Bulbs are flat gold dots, not glows.
- Player identity is the platform avatar plus name, never a colour (PRODUCT.md). Podiums all share one colour.

## 12. Build phases

1. **Logic + tests:** state machine, lives, matching (normalise + Damerau-Levenshtein, unit tests with Croatian diacritics, transpositions, ties, hidden-word probe), capture and reveal rules, the three modes, ruled-out pairs and host-event classification (obvious / great / repeat), scoring, `GameResult.standings`. No UI.
2. **Phone controller:** write (with partner reveal), wait, input sheet with every error state, own lives, results line.
3. **TV screen:** write progress, reveal, board, podium row, Barry with typed captions (fixed pace first), result moments, new-word reveal, results.
4. **Voice:** Piper in the screen app, asset hosting (8.2 risk), cache, caption sync, fallback.
5. **Polish:** motion from the style guide, Memory vs Open, compact podiums, reduced-motion fallbacks, Barry's character art.

Repo: a new sibling game repo via `/create-game`, registered in `packages/games-manifest/scripts/generate.mjs` (the roster is generated; never edit its output).

## 13. Build decisions (2026-12-26)

Forks the builder decided with no one to ask, recorded so a later session does not re-open them. Repo: `../hubbub-game-whose-word` (`@hubbub/game-whose-word`, id `whose-word`).

**Platform**
- **Per-player private state is a platform feature now.** `GameLogic.publicState` (sent to every phone) and `privateState(state, playerId)` (sent to one phone) were added to the SDK, relay, protocol and sandbox bridge. The controller gets `privateState` as a prop. Phones never receive another player's words or any author.
- **Host-only actions are gated by the UI**, not the reducer: the host's phone shows Skip turn and Reshuffle, other phones do not.
- **No `result()`.** A non-null result swaps the TV to the platform's single-winner end screen, which has room for neither scoreboard. The game's own results stage is the end screen; the phone's results view carries the platform's rematch controls. The final standings live in `state.final`.
- **No `<form>` in the game UI.** The production sandbox frame has no `allow-forms`, so Chrome blocks a form submit outright. Enter and the Guess button call submit directly. True for every game on the sandbox path.

**Rules**
- **Disconnect with the timer Off:** no automatic 30s pass (edge case 1). The host's phone gets **Skip turn** instead, which keeps the reducer free of a disconnect clock.
- **Barry's grace:** the turn timer starts 2.5s after the turn does (`HOST_GRACE_MS`), standing in for "the timer pauses while Barry speaks", which the reducer cannot see.
- **Reveal:** 4s per word, 2 passes, fixed.
- **Fall-together partners:** a captured partner's words stay guessable.
- **Gone players stay targets:** their words still cost their lives (edge case 2).
- **Reshuffle** of teams happens only in the Teams step, before anyone writes (section 13.1).
- **Late joiners are spectators** until the next game.
- **The capture that ends the show deals no new word:** the card would land on the results screen.
- **No forced reveal when only the holder's own words are open.** Forcing one would leak authorship. The holder passes by a bluff (a wrong-author guess hands the buzzer on) or by the timer.

**Screens**
- **Moments run on the clock.** The TV's find/buzz moment (3.2s) and the phone's verdict are pure, timestamp-driven state (`src/moment.ts`, `src/feedback.ts`), so a fresh state update never restarts or freezes them.
- The results rest list is capped at 5 rows. The board auto-scales from 4 to 8 columns.
- Fonts (Bowlby One, Figtree) are subset and base64-inlined; Phosphor icons 2.1.10 are bundled.

**Voice (Phase 4 deferred)**
- **Barry speaks through the browser's built-in `speechSynthesis` for now, with typed captions.** Piper is not bundled yet. Findings on 2026-12-26: one voice is about 63 MB, over Cloudflare's 25 MiB static-asset file cap (so it needs chunking); the phonemizer espeak-ng is GPL-3; of the English voices, `en_US-joe-medium` is CC0 while alan and ryan are non-commercial. The licence call is Joe's, filed as a todo.

### 13.1 Big rooms: 20 players and any team size (2026-12-26)

Joe asked the same evening for a 14-20 player game where the host picks any team size and any word count. Decided by the builder with no one to ask:

- **`meta.maxPlayers` is 20.** The platform room cap is 32 and the relay's 64 KiB state cap holds 20 players x 30 words with room to spare (tested).
- **The platform's per-IP join limit was the real cap, and it is now 3 x the room cap (96 a minute).** It was 20 a minute, shared with room creation's number: a 20-phone playthrough had its 20th phone refused (the TV's own socket is a join too). In cloud mode every phone on one home WiFi shares the router's public IP, so the same refusal would hit a real party, and a WiFi drop that makes 14 phones rejoin at once comes close. Room creation keeps its own 20 a minute (`ROOM_CREATE_LIMIT_PER_IP`); failed joins per room code keep 10 a minute. Cost: one IP can now try 96 room codes a minute instead of 20, out of about a million.
- **The TV's in-game top bar (`GameTopBar`) shrinks its player chips past about 16 players.** At 20 its fixed-width chips overflowed and the clip fell on the first players, the host included. Chips now narrow (names ellipsize), and any overflow left clips the end of the row.
- **Team size replaces the Solo/Pairs mode.** `teamSize` 1 to 20 plus `teamFall` (only they go / whole team goes). Internally the mode ids stay `solo`, `pairs-apart`, `pairs-together`; the pair rules of 3.4 apply to a team of any size.
- **Uneven counts:** the game makes as many teams as it needs so none is bigger than the chosen size (at least 2 teams), and sizes differ by at most one, so the last teams are the smaller ones. 14 players at size 4 = 4, 4, 3, 3; 20 at size 3 = six teams of 3 and one of 2. A size of half the room or more gives two teams.
- **A Teams step before Write** (team modes only): the TV shows "Find your team" with every team's members, phones show "You're on Team N, with ...", and the host taps **Teams look good** or **Re-roll teams**. Re-rolls stop once writing starts.
- **Words per player 1 to 30, words shown at start 2 to 40 (or one per player).** Every value is clamped when read, so an out-of-range value from an old room still resolves.
- **Partner words are not sent past 40 per phone** (team words x team size): a big team's phone would carry most of the pool in its private state. Small teams keep the 3.4 behaviour.
- **TV scale:** past 10 podiums the row splits into two; a team podium shows the team label plus a line of names; the write progress swaps pips for an "x of y" count past 10 words a podium; the board folds found tiles into one "N found" tile when it runs out of room; the overall scoreboard goes compact past 10 rows; results in team modes list teams (rank, members, total points).
- **Phone writing:** one field that keeps focus, Enter or the add button adds the word as a chip (tap to remove), "x of n" shown, a duplicate is rejected with "You already wrote that one".

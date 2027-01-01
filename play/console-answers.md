# Play Console answers

Prepared answers for the Play Console forms that cannot be filled from CI. Each answer names the
code it rests on, so it can be re-checked when the app changes. Where Google's wording or a policy
detail could not be checked from here, the line says UNVERIFIED: read the form's own help text.

App id: `dev.sirbepy.hubbub`. Default language: English (United States), `en-US`.

## Store settings

| Field | Answer |
| --- | --- |
| App or game | Game |
| Category | Casual (Play's game categories have no "Party"; UNVERIFIED for the current list, pick the closest if it changed) |
| Tags | Party, Multiplayer, Local multiplayer (pick what the tag picker offers) |
| Contact email | Joe's support address (required, shown publicly) |
| Website | `https://hubbub.sirbepy.dev` |
| Free or paid | Free. This cannot be changed to paid later. |

## Store listing

Everything is in `play/listing/en-US/`, in the folder layout `fastlane supply` reads, so it can be
pasted by hand now or pushed by fastlane later:

| Console field | File | Play's limit |
| --- | --- | --- |
| App name | `title.txt` | 30 characters |
| Short description | `short_description.txt` | 80 characters |
| Full description | `full_description.txt` | 4000 characters |
| App icon | `images/icon.png` | 512 x 512 PNG |
| Feature graphic | `images/featureGraphic.png` | 1024 x 500 PNG or JPEG |
| Phone screenshots | `images/phoneScreenshots/*.png` | 2 to 8, each side 320 to 3840 px, at most 2:1 |

`play/listing.test.ts` checks those limits; `play/scripts/capture-store-assets.cjs` regenerates
the images from the running app.

## Privacy policy

Required: the app requests the camera and sends a display name to the server. Draft text:
`apps/web/public/privacy/index.html` (`play/privacy-policy.md` points to it). Enter
`https://hubbub.sirbepy.dev/privacy`; it answers 200 once the web app is deployed.

## App access

Choose **"All or some functionality is restricted"**: every screen after the profile needs a room,
and a room is created by a big screen. Instructions for the reviewer:

> Hubbub's phone app is a controller for a game shown on a second screen. To test it:
> 1. On a computer, open https://hubbub.sirbepy.dev. It shows a four-letter room code and a QR code.
> 2. In the app, tap "Continue as guest", enter any name, tap Continue.
> 3. Type the room code (or tap the QR icon and scan the code on the computer screen) and tap
>    "Join room". The phone is now in the lobby and is the host.
> 4. Tap "Search games", vote for Tic-Tac-Toe, then tap its Play button. For a two-player game,
>    join a second phone or browser tab (https://hubbub.sirbepy.dev on a phone-sized window) with
>    the same code.
> No account or login is needed.

## Ads

No. The app contains no ads (no ad SDK anywhere: `apps/controller-android/package.json` has only
Capacitor, and `apps/` holds no analytics or ad code).

## Content rating (IARC questionnaire)

Category: **Game**. Answers as the app stands today (December 2026):

| Question area | Answer | Why |
| --- | --- | --- |
| Violence (cartoon, fantasy, realistic, blood) | No | Current games: Tic-Tac-Toe, Ultimate Tic-Tac-Toe, Music Guesser, Split Opinions, Whose Word Is It Anyway? None depict violence. |
| Fear / horror | No | |
| Sexuality, nudity | No | |
| Gambling, simulated gambling | No | No betting, chance-based rewards or currency. |
| Crude humour, language | No for built-in content | User-typed text is covered by the interaction question below. |
| Controlled substances (drugs, alcohol, tobacco) | No | |
| Users can interact or exchange content | **Yes** | Players type answers and words that the shared screen shows to everyone in the room (Whose Word Is It Anyway?, Split Opinions). There is no chat and no moderation, but only people with the room code are in the room. |
| Shares the user's location | No | No location permission (`AndroidManifest.xml`). |
| Digital purchases | No | |
| Unrestricted internet / web browser | No | |

Music Guesser plays 30-second song previews from Deezer **on the big screen**, not on the phone.
If the questionnaire asks about licensed music or lyrics, answer for those previews.

**Re-run the questionnaire before shipping any game with violence or mature themes** (the werewolf
and Town of Salem style games being brainstormed would likely change the violence answer).

## Target audience and content

- Target age groups: **13-15, 16-17, 18 and over**. Leave out every under-13 group: choosing one
  puts the app under Google's Families policy, which this app is not built for.
- "Could the app unintentionally appeal to children?": No (party games for groups, no child-themed
  marketing).

## Data safety

Play's definitions, as used here: data is **collected** when it leaves the device for the
developer's servers; it is **shared** when it goes to a third party. Data handled only on the phone
is neither. Cloudflare hosts the cloud relay as a service provider, which Play does not count as
sharing.

| Data type (Play's name) | Collected | Shared | Optional | Purpose | Code |
| --- | --- | --- | --- | --- | --- |
| Personal info > **Name** (the display name, any nickname) | Yes | No | No: every player needs a name to join | App functionality | the join message carries it; the room keeps it (`apps/worker/src/room-do.ts`) |
| App activity > **Other user-generated content** (typed answers, words, votes) | Yes | No | No: it is the gameplay | App functionality | sent as game input through the relay |
| Photos and videos | **No** | No | | | The camera frame is decoded on the phone for the QR code and never sent. |
| Device or other IDs | No | No | | | The rejoin token is a random per-room seat id the server issues (`packages/protocol/src/tokens.ts`, `newToken`), not a device id. UNVERIFIED whether Play wants it declared; its help text decides. |
| Location, contacts, financial, health, messages, files, calendar, web history, app info | No | No | | | No such permission or code. |

Other answers:

- **Is all collected data encrypted in transit?** Yes. Data reaches the developer only in cloud
  mode, over `wss://` and `https://` (`sirbepy.dev` is TLS-only in
  `apps/controller-android/android/app/src/main/res/xml/network_security_config.xml`). Local mode
  sends `ws://` on the user's own network to the user's own computer, which is not collection by
  the developer.
- **Can users request deletion?** There are no accounts. Offer deletion through the privacy
  policy's contact (the public repo's GitHub issues; a room's data also deletes itself, see the
  retention note below); Play only requires an in-app or web deletion path for apps with
  accounts (UNVERIFIED for the current policy wording).
- **Music previews**: a game frame may load audio and cover art from Deezer's and Apple's CDNs
  (`MEDIA_HOSTS` and `IMAGE_HOSTS`, `packages/sandbox/src/csp.ts`), so those hosts see the device's IP.
  The developer collects nothing from it; the privacy page discloses it (UNVERIFIED: whether Play's
  form wants it declared as sharing).
- **IP address**: the cloud rate limiter keys on the client IP (`apps/worker/src/rate-limiter-do.ts`).
  Play's form has no IP data type of its own; it matters only if IP is used to derive location,
  which Hubbub does not do (UNVERIFIED: check the form's help text).
- **Ephemeral processing**: do not tick it for Name or user content. Room state is persisted in the
  room's Durable Object storage and is deleted once nobody has been connected to the room for 10
  minutes (`RoomDO.expire` in `apps/worker/src/room-do.ts`, `ROOM_IDLE_MS` in
  `packages/relay/src/room.ts`); the privacy page says the same.

## Other declarations

| Form | Answer |
| --- | --- |
| News app | No |
| COVID-19 contact tracing / status | No |
| Government app | No |
| Financial features | None |
| Health | None |
| Advertising ID | The app does not use the advertising ID (no ad or analytics SDK). On Android 13+ targets Play asks; answer No. |

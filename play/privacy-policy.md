# Hubbub privacy policy (draft)

> Draft for the Play Console's privacy policy field. It must be published at a public URL before
> the first release; the planned URL is `https://hubbub.sirbepy.dev/privacy` (not served yet, see
> docs/android-play.md). Replace `<CONTACT EMAIL>` and the effective date when publishing.

Effective date: `<DATE>`

Hubbub is an open-source party game platform. A big screen (a TV or a computer) runs the game, and
phones join as controllers through the Hubbub website or the Hubbub Android app. This policy covers
both.

## What Hubbub handles

- **Your display name and avatar.** You choose them when you join. They are sent to the room you
  join so the screen and the other players can see who is playing, and the phone keeps them on the
  device so you do not have to enter them again. Use any nickname; it does not have to be your real
  name.
- **What you type or choose in a game** (an answer, a word, a vote). It is sent to the room so the
  game can be played and shown on the screen.
- **A rejoin token** that the server gives your phone for each room, so a phone that drops off the
  Wi-Fi gets its seat back. It identifies your seat in that room, not you or your device.
- **Your IP address**, which every internet connection reveals, is used by the cloud server to limit
  how often one address can create or join rooms, to keep the service from being abused.

Hubbub has no accounts, no ads, no analytics and no tracking, and sells or shares no data with
anyone.

## The camera

The Android app asks for the camera only to scan a room's QR code. The camera image is read on your
phone and never leaves it.

## Where the data goes

- **Cloud mode** (`hubbub.sirbepy.dev`): rooms run on Cloudflare, which hosts the service. Data
  travels encrypted (HTTPS and secure WebSockets).
- **Local mode** (a Hubbub desktop host on your own network): everything stays between your phone
  and that computer, and nothing reaches the Hubbub cloud.

## How long it is kept

Room data (names, avatars, what was played) belongs to the room it was entered in. `<STATE THE
RETENTION ONCE ROOM CLEANUP SHIPS: docs/android-play.md, "Room data retention">`

## Children

Hubbub is not directed at children under 13.

## Contact

Questions or deletion requests: `<CONTACT EMAIL>`.

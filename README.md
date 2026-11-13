<p align="center">
  <a href="https://hubbub.sirbepy.dev"><img src="docs/readme/banner.png" alt="Hubbub: the TV runs the game, phones are the controllers" width="100%"></a>
</p>

<p align="center">
  <b>An open-source, self-hostable party-game platform: the TV runs the game, phones are the controllers.</b>
</p>

<p align="center">
  <a href="https://hubbub.sirbepy.dev">Play live</a> ·
  <a href="#-how-it-works">How it works</a> ·
  <a href="#-screenshots">Screenshots</a> ·
  <a href="#-getting-started">Getting started</a> ·
  <a href="#-project-layout">Project layout</a>
</p>

<p align="center">
  <a href="https://github.com/SirBepy/hubbub/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/SirBepy/hubbub/checks.yml?branch=main&style=flat-square&label=checks&labelColor=141b13" alt="Checks status"></a>
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=141b13" alt="TypeScript 5">
  <img src="https://img.shields.io/badge/Node-%E2%89%A5%2022-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=141b13" alt="Node 22 or newer">
  <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white&labelColor=141b13" alt="Cloudflare Workers">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-e4b33c?style=flat-square&labelColor=141b13" alt="MIT licence"></a>
  <a href="https://github.com/SirBepy/hubbub/commits/main"><img src="https://img.shields.io/github/last-commit/SirBepy/hubbub?style=flat-square&color=a8e639&labelColor=141b13" alt="Last commit"></a>
</p>

<p align="center">
  <img src="https://skillicons.dev/icons?i=ts,react,vite,nodejs,electron,cloudflare,pnpm&perline=7" alt="TypeScript, React, Vite, Node.js, Electron, Cloudflare, pnpm">
</p>

## What is this?

Hubbub is a Jackbox-style couch game platform you can host yourself. A big screen (a TV or a laptop browser) runs the game, and everyone's phone becomes the controller: scan the QR code or type the four-letter room code and you are in. There is nothing to install and no account to make.

It is a framework, not one game. A game is only three parts (server logic, a screen view and a controller view); Hubbub owns rooms, join and leave, state sync, input routing, reconnection, the lobby, QR joining and the transport.

## ✨ How it works

<table>
<tr>
<td width="33%" valign="top">

**📺 The screen is the game**<br>
The screen app renders everything and is authoritative for every game. The server only relays, tracks membership and handles reconnects.

</td>
<td width="33%" valign="top">

**📱 Phones are dumb controllers**<br>
Controllers are a web app (PWA), not a native one. Input is sent as logical actions like `select`, never raw keys, so a game binds to actions rather than to a device.

</td>
<td width="33%" valign="top">

**🔌 Swappable transport**<br>
Games and the SDK only ever see the transport interface. WebSocket is the default implementation; WebRTC is a planned one behind the same interface.

</td>
</tr>
<tr>
<td width="33%" valign="top">

**🏠 Local LAN or cloud**<br>
Local mode is a zero-cost Electron host app on your own network. Cloud mode is a Cloudflare Worker with Durable Objects. Game code is identical in both.

</td>
<td width="33%" valign="top">

**🔁 WiFi blips are survivable**<br>
Every player holds a reconnect token, so a dropped connection reclaims the same slot instead of kicking them out.

</td>
<td width="33%" valign="top">

**🧑‍🤝‍🧑 No fixed player cap**<br>
Each game declares its own `meta.maxPlayers`, and the framework supplies a default.

</td>
</tr>
</table>

```mermaid
flowchart LR
    P1["📱 Phone<br/>controller"] <-->|"actions / state"| R
    P2["📱 Phone<br/>controller"] <-->|"actions / state"| R
    R["Relay<br/>rooms · reconnect · signaling"] <--> S["📺 Screen<br/>authoritative game state"]
    classDef core fill:#e4b33c,stroke:#e4b33c,color:#0a0d09
    classDef dark fill:#141b13,stroke:#253320,color:#f2ead9
    class S core
    class P1,P2,R dark
```

The relay is the Node server in local mode and a Cloudflare Worker in cloud mode. It is the same room logic either way (`packages/relay`).

## 📸 Screenshots

Captured from the live deployment with invented players.

<table>
<tr>
<td width="68%" valign="top">
<img src="docs/readme/tv-lobby.jpg" alt="The Hubbub TV lobby: game catalogue, room code with QR, and the players at the table"><br>
<sub>The TV lobby: pick a game, join by QR or four-letter code, watch the table fill up.</sub>
</td>
<td width="32%" valign="top">
<img src="docs/readme/phone-lobby.jpg" alt="The host's phone in the lobby with a Play button and game search"><br>
<sub>The host's phone drives the lobby.</sub>
</td>
</tr>
</table>

<table>
<tr>
<td width="68%" valign="top">
<img src="docs/readme/tv-game.jpg" alt="Tap Race on the TV with a live score per player"><br>
<sub>Tap Race on the TV: every phone's taps show up on the big screen.</sub>
</td>
<td width="32%" valign="top">
<img src="docs/readme/phone-game.jpg" alt="Tap Race on a phone: one big TAP button"><br>
<sub>Tap Race on a phone: one big button.</sub>
</td>
</tr>
</table>

## 🚀 Getting started

Needs Node 22 or newer and pnpm (the repo pins `pnpm@10.33.4`; `corepack` provides it).

```sh
corepack pnpm install
pnpm dev:all     # server + web + screen + controller
```

| Service | Default port |
|---|---|
| Local relay server (`apps/server`) | 7787 |
| Combined web app (`apps/web`) | 5175 |

Verify the repo with the same checks CI runs:

```sh
pnpm -w typecheck
pnpm -w test
pnpm -w build
```

To build the portable Windows host app that runs everything over a LAN (no internet needed):

```sh
pnpm host:package
```

## 🗂 Project layout

| Path | What it is |
|---|---|
| `apps/screen` | Big-screen renderer; holds the authoritative game state (Vite, React) |
| `apps/controller` | Phone controller PWA (Vite, React) |
| `apps/web` | Cloud entry point: picks screen or controller from the viewport and room code |
| `apps/server` | Local-LAN Node WebSocket relay |
| `apps/worker` | Cloud relay: a Cloudflare Worker with Durable Objects (`RoomDO`, `RateLimiterDO`) |
| `apps/host-desktop` | Electron host app that bundles screen and controller and serves them over the LAN |
| `apps/sandbox` | Cross-origin sandbox that runs published games in an iframe |
| `packages/protocol` | Transport interface, Zod schemas, reconnect tokens |
| `packages/sdk` | `GameDefinition` runtime: the contract a game implements |
| `packages/sandbox` | Sandbox bridge and content-security-policy helpers used to connect a game running in the sandbox frame |
| `packages/relay` | Transport-agnostic room logic shared by the server and the worker |
| `packages/ui` | Shared components and design tokens |
| `packages/games` | Tic-Tac-Toe and Ultimate Tic-Tac-Toe |
| `packages/games-manifest` | The generated game roster (other games live in their own repositories) |
| `docs/` | Design specs and project notes |

## 🎨 Credits and licence

Character artwork comes from three licensed sets: [game-icons.net](https://game-icons.net) silhouettes (CC BY 3.0), Microsoft Fluent Emoji, flat variant (MIT) and Twemoji (CC BY 4.0). Icons are Phosphor, bundled into the apps so local mode works with no internet.

Released under the [MIT licence](LICENSE).

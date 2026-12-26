# Android controller app

The phone controller also ships as an installable Android app, for phones where a browser is not
an option. It is a [Capacitor](https://capacitorjs.com) wrap of the **same** controller code the
browser runs: `apps/web`'s production build is copied into the APK as-is, and the code notices at
runtime that it is inside the app. There is no Android-only fork of any screen.

## Installing it on a phone

Every green run of `.github/workflows/android-apk.yml` replaces the APK on one fixed release:

- Page: `https://github.com/SirBepy/hubbub/releases/tag/latest-android`
- Direct file: `https://github.com/SirBepy/hubbub/releases/download/latest-android/hubbub-controller.apk`

Open either on the phone, download `hubbub-controller.apk`, and allow installs from that app when
Android asks. Each run is also kept as the `hubbub-controller-apk` workflow artifact. A `v*` tag
additionally attaches the APK to that version's release.

## Using it

- **Typing the room code** and **scanning the TV's QR code** work as in the browser. The camera
  permission is asked the first time the scanner opens.
- **Server:** the join screen shows "Playing on Hubbub cloud · Change". Change opens a Server
  screen with two choices: Hubbub cloud (the default) or a host on this Wi-Fi, by address
  (`192.168.1.20`). Scanning a QR code switches the server by itself: a cloud QR picks the cloud,
  a desktop host's QR (`http://192.168.x.x:7780/?room=CODE`) picks that host.
- **Join links:** `https://hubbub.sirbepy.dev/?room=CODE` opens the app and joins, once App Links
  are set up (see "Making join links open the app" below).
- While the phone is in a room the screen stays awake. The app is locked to portrait; a game whose
  `meta.controllerOrientation` is `"landscape"` turns it while that game runs.

## Decisions

These were open forks when the app was built; each is settled here so nobody re-litigates it.

| Decision | Why |
| --- | --- |
| The project lives in `apps/controller-android/`, outside the pnpm workspace, with its own npm `package-lock.json` | It is not a JS package: it only needs the Capacitor CLI and the native libraries. Keeping it out of the workspace keeps `pnpm-lock.yaml`, turbo's task graph and every `pnpm install` untouched by Android tooling. `pnpm-workspace.yaml` excludes it by name. |
| The APK bundles `apps/web/dist`, not `apps/controller`'s own build | `apps/web` is what the cloud serves and what phones already run, including the welcome, profile and join flow. The native shell forces the controller role (`apps/web/src/App.tsx`). |
| Capacitor **8.7.2**, not 9 | Capacitor 9 needs Node 24; the repo and CI run Node 22. Versions are pinned exactly, and `npm audit` on the resolved tree reported 0 vulnerabilities when added (2026-12-26). |
| **JDK 21** in CI, not 17 | Capacitor 8's Android library compiles with Java 21 and fails on 17. |
| No `@capacitor/*` import in web code | The web bundle calls the native side through the `window.Capacitor` bridge the shell injects (`apps/controller/src/native.ts`), so the browser build carries no Capacitor code and stays identical for both targets. |
| One small local plugin (`HubbubNativePlugin.java`) instead of community plugins | Keep-awake, orientation and the launch/deep-link URL are each a few lines of Android API. Fewer third-party packages to vet and pin. |
| App origin `http://localhost` (`server.androidScheme: "http"`) | `https://localhost` would make every `ws://` relay and `http://` sandbox on a LAN host mixed content, which the WebView blocks. `http://localhost` is still a secure context, so the camera works. The sandbox CSP's `frame-ancestors` therefore lists `http://localhost` (`NATIVE_APP_ORIGIN` in `packages/sandbox/src/csp.ts`) on both the cloud sandbox and the desktop host. |
| Cleartext is allowed app-wide in `network_security_config.xml`, gated in JS | Android's config cannot express "private IP ranges". The app only builds `ws://`/`http://` URLs for addresses `isPrivateLanHost` accepts (RFC 1918, loopback, `.local`, `.lan`, `.home.arpa`; `apps/controller/src/server-address.ts`), and `sirbepy.dev` is pinned to TLS-only in the XML. |
| A LAN host is reached on the desktop host's fixed ports: relay `7787`, sandbox `5176` | Those are `apps/host-desktop`'s defaults, so the user only ever types an address. |
| Screen stays awake for the whole time the phone is in a room, not only mid-game | Lobby and settings are part of a game night too; a phone that sleeps in the lobby misses the start. |
| Debug-signed fallback when none of the keystore secrets exist | The APK still installs by sideload. CI caches the runner's debug keystore under a fixed key, so successive debug builds usually share a signature and update in place. Not always: GitHub scopes a cache to its branch (plus the default branch) and evicts it after 7 unused days, and a new debug key means one uninstall. Only the release key is stable. Setting some but not all four secrets fails the build instead of falling back, so a typo never publishes a debug APK over a release-signed one. |
| CI also reads the private game repos (same GitHub App token as `deploy.yml`) | The host's settings screen on the phone reads every game's settings schema from the bundled manifest. Without the game repos the APK still plays (game views load from the sandbox origin), but those games would show an empty settings screen. A run without the App secrets (a fork) builds the core games only. |
| Nothing is published unless the emulator smoke test passes | A broken APK at the one fixed URL is worse than a stale one. |

## Signing with a stable release key

Without a release key the workflow publishes a debug-signed APK. That is fine for trying the app,
but switching later from the debug key to the release key means uninstalling the app once
(Android refuses an update signed by a different key), and App Links need a release certificate.

Never commit the keystore or any password. Keep the `.jks` file and its password somewhere safe
(a password manager): losing it means every phone has to uninstall and reinstall.

1. Create the keystore (any JDK's `keytool`). PKCS12, the default format, uses one password for
   both the store and the key, so give the same one twice if asked:

   ```
   keytool -genkeypair -v -keystore hubbub-release.jks -alias hubbub -keyalg RSA -keysize 4096 -validity 10000
   ```

2. Add the four repository secrets (Settings > Secrets and variables > Actions, or `gh`). Each
   `gh secret set` without `--body` prompts for the value, so the password never lands in shell
   history:

   ```
   # PowerShell, from the folder holding the keystore
   gh secret set ANDROID_KEYSTORE_BASE64 --body ([Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\hubbub-release.jks")))
   gh secret set ANDROID_KEYSTORE_PASSWORD
   gh secret set ANDROID_KEY_ALIAS --body hubbub
   gh secret set ANDROID_KEY_PASSWORD
   ```

3. Run the workflow (Actions > android-apk > Run workflow). Its summary prints
   `Signed with: release key` and the certificate's SHA-256.

## Making join links open the app

Android only opens `https://hubbub.sirbepy.dev/?room=CODE` in the app, instead of a browser, after
it verifies `https://hubbub.sirbepy.dev/.well-known/assetlinks.json` against the APK's signing
certificate. The worker serves that file from a deploy-time value (`apps/worker/src/asset-links.ts`)
and answers 404 while none is set.

1. Copy the certificate SHA-256 from the android-apk run summary, or from
   `keytool -list -v -keystore hubbub-release.jks -alias hubbub`.
2. Save it as a repository **variable** (it is public, not a secret):

   ```
   gh variable set ANDROID_CERT_SHA256 --body "AA:BB:...:FF"
   ```

   Several fingerprints may be comma-separated, with or without colons.
3. Run the deploy workflow. Phones re-verify on install or update, so reinstall the app once.

Until then a join link opens the browser. In the app, typing the code or scanning the QR code
always works.

## Building locally

Needs JDK 21 and the Android SDK (`ANDROID_HOME`, or `sdk.dir` in
`apps/controller-android/android/local.properties`, which is gitignored).

```
pnpm --filter @hubbub/web build
cd apps/controller-android
npm ci
npx cap sync android
cd android
./gradlew assembleDebug     # gradlew.bat on Windows
```

The APK lands in `apps/controller-android/android/app/build/outputs/apk/debug/app-debug.apk`.
`scripts/smoke.sh` is the same emulator check CI runs:
`ADB=<path to adb> SERIAL=emulator-5554 bash apps/controller-android/scripts/smoke.sh <apk>`.

To try the LAN path against a dev stack from an emulator, `adb reverse tcp:7787 tcp:<relay port>`
and `adb reverse tcp:5176 tcp:<sandbox port>`, then pick "A host on this Wi-Fi" with address
`127.0.0.1`.

## What CI does

`.github/workflows/android-apk.yml` runs on pushes to `develop` and `main` that touch the
controller, web, packages or the Android project, on `v*` tags, and by hand:

1. **build:** installs the platform (plus the private games when the App secrets exist), builds
   `apps/web`, copies it into the Android project, and assembles a release APK plus a signed Play
   app bundle when all four keystore secrets are set, otherwise a debug APK only. The version code
   is the run number (plus the optional `ANDROID_VERSION_CODE_OFFSET` variable).
2. **smoke:** boots an API 35 emulator, installs the APK, waits for the welcome screen, then fires
   the join link and checks the app (not a browser) received it. Screenshots are kept as the
   `smoke-screenshots` artifact.
3. **release:** moves the `latest-android` prerelease to this commit with the new APK, and on a tag
   attaches the APK to that version's release.
4. **play:** on a tag or a manual run, uploads the app bundle to Google Play's internal testing
   track, or skips with a notice while Play is not set up. Setup: [android-play.md](android-play.md).

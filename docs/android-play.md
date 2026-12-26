# Google Play internal testing

The Android controller (`dev.sirbepy.hubbub`, see [android.md](android.md)) can ship through
Google Play's **internal testing** track, so testers install and update it from the Play Store
instead of sideloading an APK.

The pipeline side is done. What is left is account work only Joe can do, listed in order below.
Nothing here needs a code change.

## What CI already does

`.github/workflows/android-apk.yml`:

- **build**: with the four `ANDROID_KEY*` secrets set, one gradle run produces the sideload APK
  **and** a signed app bundle (`bundleRelease`), kept as the `hubbub-controller-aab` artifact.
  Without them there is no bundle (Play refuses a debug-signed one).
- **Version code** = the workflow's run number, which only grows, so Play never sees a repeat.
  If the workflow is ever renamed or recreated (its run numbers restart at 1), set the repository
  variable `ANDROID_VERSION_CODE_OFFSET` to a number above the highest code already uploaded.
- **play** job, after the emulator smoke test passes, on a `v*` tag or a manual run (the "Also
  upload the app bundle to Google Play internal testing" box, on by default): uploads the bundle to
  the internal track with `r0adkll/upload-google-play` (v1.1.5, pinned by commit SHA), signed in as
  the service account in the `PLAY_SERVICE_ACCOUNT_JSON` secret, with the release notes in
  `play/whatsnew/`. Without that secret, or without the release key, the job ends green with a
  "Google Play upload skipped" notice saying which is missing.

Listing text, images, form answers and a draft privacy policy are in [`play/`](../play/README.md).

## Joe's checklist

Steps marked **manual by Google** have no API: Google only offers them in the Play Console or
Cloud Console UI. Menu names are as Claude knew them in 2026; Google moves them now and then, so
follow the closest match.

### 1. Make the release key (if not done yet)

Follow [android.md, "Signing with a stable release key"](android.md#signing-with-a-stable-release-key):
create the keystore and add the four `ANDROID_KEY*` secrets. That key becomes Play's **upload
key**, so keep the `.jks` file and its password in a password manager. Losing it is recoverable
(Play lets you reset an upload key through support) but slow.

### 2. Create the Play developer account (manual by Google)

1. Go to `https://play.google.com/console/signup` with the Google account that should own the app.
2. Choose a **personal** account unless the app should belong to a company (an organisation
   account needs a D-U-N-S number).
3. Pay the one-time **US$25** registration fee.
4. Complete Google's identity verification (government ID; it can take a few days before the
   console unlocks).

### 3. Create the app (manual by Google)

Play Console > **Create app**:

- App name: `Hubbub: Party Game Controller` (from `play/listing/en-US/title.txt`; editable later)
- Default language: English (United States)
- App or game: **Game**
- Free or paid: **Free** (permanent)
- Accept the declarations.

The package name is not typed here: the first uploaded bundle sets it to `dev.sirbepy.hubbub`,
permanently.

### 4. Fill the "Set up your app" tasks

The dashboard lists them. Every answer is prepared in
[`play/console-answers.md`](../play/console-answers.md): store listing (text and images from
`play/listing/en-US/`), app access (reviewer instructions included), ads (no), content rating
questionnaire, target audience (13 and over), data safety, and the other declarations.

The **privacy policy URL** has to be a public page. The text is drafted in
`play/privacy-policy.md` (fill in a contact email and the date); it is not hosted yet. Either host
it anywhere public, or have Claude serve it at `https://hubbub.sirbepy.dev/privacy` (todo pc-0170).

### 5. Run CI once to get a signed bundle

GitHub > Actions > **android-apk** > Run workflow (on `main`). The play job will skip (no Play
secret yet), which is expected. From the run's page, download the **hubbub-controller-aab**
artifact and unzip it to get `hubbub-controller.aab`. The run summary should say
`Signed with: release key`.

### 6. Upload the first release by hand (manual by Google)

The Play API cannot upload to an app that has never had a release (the upload action's own docs:
"make sure you upload a manual apk or aab first through the console").

1. Play Console > the app > **Test and release > Testing > Internal testing** > **Create new
   release**.
2. When asked about app signing, keep **Google-generated app signing key** (Play App Signing).
   The certificate of the bundle you upload is registered as the upload key, so it must be the
   bundle from step 5.
3. Upload `hubbub-controller.aab`, keep the suggested release name, Save, **Review release**, then
   **Start rollout to Internal testing**.

### 7. Add testers (manual by Google)

1. Internal testing > **Testers** tab > **Create email list** (for example "Hubbub testers"),
   add each tester's Google account email (up to 100), save, and tick the list.
2. Copy the **opt-in link** on that tab and send it to the testers. Each one opens it on their
   phone, accepts, then installs Hubbub from the Play Store.
3. A phone that has the sideloaded APK must **uninstall it first**: Play builds are signed with
   Google's app signing key, the sideload APK with the release key, and Android refuses an update
   across keys.

### 8. Create the service account CI signs in with (manual by Google)

1. Google Cloud Console (`https://console.cloud.google.com`): pick or create a project.
2. **APIs & Services > Library**: enable **Google Play Android Developer API**.
3. **IAM & Admin > Service accounts > Create service account**, for example
   `hubbub-play-upload`. It needs no Cloud roles. Copy its email address.
4. On that service account: **Keys > Add key > Create new key > JSON**. A `.json` file downloads.
   It is a credential: never commit it or paste it anywhere but the GitHub secret.
5. Play Console > **Users and permissions > Invite new users**: paste the service account email.
   Under **App permissions**, add Hubbub and grant **Release apps to testing tracks** (leave
   production and admin rights off). Send the invite; a service account needs no acceptance.

Permission changes can take a while to reach the API. If the first upload fails with a permission
error, wait and re-run the job.

### 9. Add the GitHub secret

From Git Bash, in the folder holding the downloaded key (the value never appears in shell history):

```
gh secret set PLAY_SERVICE_ACCOUNT_JSON --repo SirBepy/hubbub < hubbub-play-upload.json
```

Then delete the local `.json` file, or move it into the password manager.

### 10. First CI upload

Run the workflow again (Actions > android-apk > Run workflow), or push a `v*` tag. The play job's
summary says `Uploaded ... to the internal track`, and the release shows under Internal testing.

If it fails with **"Only releases with status draft may be created on draft app"**, the app has
not finished its first publication yet. Set the variable below, re-run, and roll the draft out in
the console; delete the variable once a release has gone out:

```
gh variable set PLAY_RELEASE_STATUS --repo SirBepy/hubbub --body draft
```

### 11. Let join links open the Play build

Play installs are signed with Google's key, so App Links need that certificate too. Play Console >
**Test and release > Setup > App signing**: copy the **App signing key certificate** SHA-256, and
add it next to the release key's fingerprint (comma-separated, see
[android.md](android.md#making-join-links-open-the-app)):

```
gh variable set ANDROID_CERT_SHA256 --repo SirBepy/hubbub --body "<release key SHA-256>,<Play app signing SHA-256>"
```

Then run the deploy workflow.

## Before a wider release

Not needed for internal testing, but fix these before closed or open testing or production:

- **The welcome screen's "Continue with Google" button is a placeholder** that does the same as
  "Continue as guest" (`apps/web/src/welcome.tsx`). A reviewer who taps it sees no Google sign-in,
  and it contradicts the "no account" listing and data safety answers. Hide it in the app until
  Google sign-in exists (todo pc-0168).
- **Room data retention**: a room's stored state (player names, avatars, game input) stays in its
  Durable Object storage with no cleanup yet (`apps/worker/src/room-do.ts`). The privacy policy
  and the data safety form are easier to answer truthfully once empty rooms are deleted after a
  while (todo pc-0111).
- **Promotion beyond internal testing** has its own rules for new personal accounts (a closed test
  with a minimum number of testers over a minimum period before production access): todo pc-0169.

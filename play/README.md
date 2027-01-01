# Google Play assets

Everything the Play Console needs for the Android controller (`dev.sirbepy.hubbub`) that is not
code. The account steps that only Joe can do are in [docs/android-play.md](../docs/android-play.md).

| Path | What |
| --- | --- |
| `listing/en-US/` | Store listing text and images, in the folder layout `fastlane supply --metadata_path play/listing` reads |
| `whatsnew/whatsnew-en-US` | Release notes the CI upload attaches to every internal testing release |
| `console-answers.md` | Answers for app access, content rating, target audience, data safety and the other forms |
| `privacy-policy.md` | Pointer to the privacy policy page, `apps/web/public/privacy/index.html`, served at `/privacy` |
| `scripts/capture-store-assets.cjs` | Regenerates the icon, feature graphic and phone screenshots from the running app |
| `listing.test.ts` | Checks the listing against Play's size and length limits (part of `pnpm -w test`) |

## Regenerating the images

The screenshots are real screens of the app, not mockups. With the dev stack running
(`pnpm dev:all` through the supervisor, web on 5175, relay on 7787):

```
node play/scripts/capture-store-assets.cjs
```

It joins a TV and two phones through the capture skill's join flow, shoots four phone screens at
1080x1920 (profile, room code, game list, a game's controller), builds the feature graphic around
a real TV lobby shot, and renders the store icon from `apps/web/public/favicon.svg`.

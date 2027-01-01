# Hubbub privacy policy

The policy is a static page, not a document kept here: `apps/web/public/privacy/index.html`,
served at **https://hubbub.sirbepy.dev/privacy** (the Play Console's privacy policy URL).

It is the only copy, so the text cannot drift from what Play sees. Edit the page, and re-check
`play/console-answers.md` (data safety) when what the app collects or how long the server keeps it
changes. `apps/web/src/privacy-page.test.ts` fails on a leftover placeholder, a script or an
external asset.

Its contact line is the public repo's GitHub issues (`https://github.com/SirBepy/hubbub/issues`),
chosen so no personal address is published. To publish an email instead, change the Contact section
of the page and the deletion answer in `play/console-answers.md`.

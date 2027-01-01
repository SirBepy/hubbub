# piper-plus spike (2027-01-01, todo pc-0194): no-go

Question: can piper-plus (MIT, own CMUdict G2P, no espeak-ng) give Barry an offline browser voice in Whose Word?

Answer: it runs, the quality does not clear the bar. Joe listened to both English voices and rejected both ("a robotic voice would have been better"). Barry stays on speechSynthesis.

Not shipped code. `server.mjs`, `index.html` and `run.mjs` are the throwaway harness (static server, page using `piper-plus@0.9.1` + `onnxruntime-web@1.31.1`, Playwright driver that goes offline before the last line). To rerun, install those packages in an empty folder outside the repo, download the models below next to them, and run `node run.mjs <model url> <tag>`.

| Model | Licence | Size | 3 s line | Clip |
|---|---|---|---|---|
| kizuna-intelligence/piper-plus-mera-multilingual | Apache-2.0 per card, training data undocumented | 39,414,322 B | 0.8 s | `mera-*.wav` |
| ayousanz/piper-plus-base zs-v1 (rev 3620ed7) | MIT weights | 40,777,457 B | 0.5 s | `zs-v1-*.wav` |

Both models exceed Cloudflare's 25 MiB per-file cap and would need split parts. The `*-offline.wav` clips were synthesized with the browser's network switched off.

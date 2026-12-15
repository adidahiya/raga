# Audio Test Fixtures

This directory contains small, committed **CC0 1.0 (Public Domain)** real music excerpts across common DJ audio formats (`mp3`, `flac`, `m4a`, `wav`) for automated metadata, HTTP streaming/range, waveform, and playback testing.

All committed fixture files are enforced to stay under **1 MiB per file** and **5 MiB total** via `yarn check-fixtures`.

## Committed CC0 Clips

| File                    | Format                                | Duration        | Source                                                                                                                                                                                                       | Author                         | License                                      |
| ----------------------- | ------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | -------------------------------------------- |
| `synth-pop-4otf.mp3`    | MP3 (128 kbps stereo, 44.1 kHz)       | 10s (0:15–0:25) | [Wikimedia Commons: File:Synth pop with 4 on the floor.ogg](https://commons.wikimedia.org/wiki/File:Synth_pop_with_4_on_the_floor.ogg)                                                                       | Mesostic                       | CC0 1.0 Universal (Public Domain Dedication) |
| `ambient-ck61.flac`     | FLAC (mono, 44.1 kHz, level 8)        | 8s (0:10–0:18)  | [Wikimedia Commons: File:Ambient music test, Yamaha CK61.flac](https://commons.wikimedia.org/wiki/File:Ambient_music_test,_Yamaha_CK61.flac)                                                                 | Wilfredo Rodríguez (Wilfredor) | CC0 1.0 Universal (Public Domain Dedication) |
| `synth-hiphop-stem.m4a` | M4A / AAC (128 kbps stereo, 44.1 kHz) | 10s (0:10–0:20) | [Wikimedia Commons: File:Stem 3 from "Friendly Evil Gangsta Synth Hip Hop" for remixing.ogg](https://commons.wikimedia.org/wiki/File:Stem_3_from_%22Friendly_Evil_Gangsta_Synth_Hip_Hop%22_for_remixing.ogg) | Mesostic                       | CC0 1.0 Universal (Public Domain Dedication) |
| `synth-pop-4otf.wav`    | WAV (16-bit PCM mono, 44.1 kHz)       | 5s (0:15–0:20)  | [Wikimedia Commons: File:Synth pop with 4 on the floor.ogg](https://commons.wikimedia.org/wiki/File:Synth_pop_with_4_on_the_floor.ogg)                                                                       | Mesostic                       | CC0 1.0 Universal (Public Domain Dedication) |

## Synthetic Fixtures (Generated On-the-Fly)

Deterministic ground-truth fixtures (exact-BPM click tracks at 120/128 BPM, sine tones, silence, AIFF files, and Swinsian XML plists) are generated on the fly during test setup via `test-fixtures/synthetic.mjs` using FFmpeg, so BPM and conversion assertions have exact ground truth without committing extra binaries.

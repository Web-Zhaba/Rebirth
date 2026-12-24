# Settlement audio

The six `settlement-*.ogg` effects were generated for Rebirth with OpenAI Sound. The axe, hammer, hand saw, cart, footsteps and indistinct crowd murmur were edited separately, mixed down to mono, high-pass filtered, level-matched and crossfaded across the loop boundary. The game positions each 32 kHz Vorbis loop in stereo at runtime.

# Nature audio

These Freesound field recordings are [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The dedication permits commercial use, editing and redistribution, including standalone audio. Credit is voluntary. The recordings remain separate from the code's Apache-2.0 license.

| File in this directory | Recording and author | Source interval in seconds | Edit |
|---|---|---|---|
| `nature-breeze.ogg` | [Soft Wind Trees Moving Ambience.wav by jordir](https://freesound.org/people/jordir/sounds/360568/) | 6–46 | 4 s crossfade |
| `nature-birds.ogg` | [Ambience: German Forest Birds (Stereo) by Sheyvan](https://freesound.org/people/Sheyvan/sounds/518541/) | 4–82 | 6 s crossfade |
| `nature-wind.ogg` | [mountain wind heavy strong gusts Swiss Alps.flac by kyles](https://freesound.org/people/kyles/sounds/454092/) | 2–60 | 5 s crossfade |
| `nature-surf.ogg` | [beach waves binaural.wav by jakobhandersen](https://freesound.org/people/jakobhandersen/sounds/341574/) | 1–47 | 3 s crossfade |
| `nature-gull-1.ogg`, `nature-gull-2.ogg`, `nature-gull-3.ogg` | [Seagulls / gaviotas clean wildtrack.WAV by Soojay](https://freesound.org/people/Soojay/sounds/462462/) | 12.85–16.95, 26.42–30.12, 51.67–56.47 | Short fades on individual calls |

Source material taken from Freesound's high-quality MP3 previews. Each excerpt was filtered, level-matched and peak-controlled, then encoded as 32 kHz stereo Ogg Vorbis. The four loops use equal-power crossfades. The player varies loop offsets and the spacing, stereo position, level and playback rate of the gull calls. All audio is served from the game build.

# Weather audio

`weather-rain.ogg` is sample `1.ogg` from [Rain (loopable) by Ylmir](https://opengameart.org/content/rain-loopable), released by the author under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The original is a field recording made by the author. Rebirth retains the original 27-second stereo loop and re-encodes it as 32 kHz Ogg Vorbis at a lower bitrate for the browser. The recording remains CC0, not Apache-2.0; no attribution is required.

`weather-thunder.ogg` excerpts 44.0–52.5 s from [230405 Thunder DRY rolling distant low rumbles by TRP](https://freesound.org/people/TRP/sounds/717845/), released under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The original is a stereo field recording from Toronto. Filtered to isolate the low rumble, faded and encoded as 24 kHz stereo Ogg Vorbis. No attribution is required.

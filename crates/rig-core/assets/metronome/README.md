# Metronome samples

Web Audio and Rust play the same mono, 48 kHz, 16-bit PCM WAVs. Keep the 44-byte header, silent first and last frames and maximum length of 100 ms. Each voice has separate accent, beat and subdivision levels.

`node scripts/render-metronome.mjs` regenerates only Wood, Click and Bell.

## Claves

All four voices use [CC0](https://creativecommons.org/publicdomain/zero/1.0/) recordings. The hits are trimmed at the onset, faded at the tail and matched by K-weighted energy within each tier.

* **Warm and Low** use [Versilian Studios / Sam Gossner, VSCO 2 Community Edition](https://versilian-studios.com/vsco-community/). The [source WAVs](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e/Percussion) are `Claves1_Hit_v3_rr2_Sum` (accent), `Claves1_Hit_v2_rr1_Sum` (beat) and `Claves1_Hit_v1_rr1_Sum` (subdivision). Resampled down three semitones for Warm and seven for Low.
* **African** uses the second, first and fourth strikes from the high-quality MP3 preview of [African Claves.wav by mattyharm](https://freesound.org/people/mattyharm/sounds/444340/), at their original pitch.
* **Meinl** uses the fourth strike from the high-quality MP3 preview of [Meinl Clave.wav by MirkoMeter84](https://freesound.org/people/MirkoMeter84/sounds/177482/), at its original pitch with three gain levels.

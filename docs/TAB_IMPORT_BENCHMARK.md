# Tab import benchmark

Run `npm test -- src/audio/tabImport/tabImportBenchmark.test.ts` for the offline checks. Set `TAB_IMPORT_REPORT=1` to print the local vector results. The local tests require exact round trips on both generated scores. The offline checks also render the scores, replay reference streams through both provider adapters and test the scorer. They measure no model accuracy.

Vector timing is inferred from spacing. The report lists one-based bar numbers with ambiguous timing and pages with missing staves or unclear boundaries. Empty lists do not guarantee accuracy. A scan’s glyph confidence measures only accepted character predictions.

For a **paid comparison**, set `OPENAI_API_KEY`, `GEMINI_API_KEY` and `TAB_IMPORT_LIVE_BENCHMARK=1` in the current shell, then run the same command. Keep credentials out of files. Live requests are disabled in CI.

Both providers receive identical generated PNG strips and local fret hints. Each uses its own prior-strip context. The benchmark uses Node fetch in place of desktop transport and bypasses local vector import. Expect three requests per provider before retries.

- Two bars of seven-string Drop A cover a low chord, palm muting, hammer-on, pull-off and a cross-bar tie.
- Eight bars of eight-string F standard use the original 17-sixteenth pattern from `displacedRiff`. The fixture adds visible accents and sixteenth-rest symbols omitted by the regular PDF exporter.

Each score counts matching bars in order, including missing or extra bars in the denominator. Onsets and durations use fractions of a bar. Adjacent explicit rests merge, and chord order is immaterial. A bar is exact only when every field matches. Review the individual columns for errors.

The table includes elapsed transcription milliseconds and provider-reported input and output tokens for completed strips. Scores are observations. Request or parsing failures fail the live check.

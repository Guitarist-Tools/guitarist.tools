# Building exercises

Choose **Advanced** in Settings, then **Exercises → New exercise**. Start blank or choose a template. Use folders and tags to organize your library. Choose **Save as template** to reuse this setup.

Choose **Icon** beside the title to pick a Material Symbol. **Automatic** follows the exercise content. New exercises inherit the template’s icon and can change it independently.

Personal exercises and compatible workouts follow the instrument across profiles. Classic keeps its graded trainers. Use the menu next to a title to edit, duplicate, hide or add to a workout. **Show hidden exercises** makes hidden items available to restore.

![New exercise with settings collapsed and all six module buttons visible](screenshots/exercise-editor/new-exercise.png)

## Exercise settings

Open a section to change its defaults. Close it to make room for modules.

**Arrangement** sets the time signature for each bar. **Add bar** copies the last bar. **Accent groups** accepts positive whole numbers that add up to the top number. In 7/8, enter `3,2,2` or `3+2+2` to accent beats 1, 4 and 6. Both display as `3+2+2` when you leave the field. Use `7` for the downbeat alone. Existing tabs keep their own time signatures.

**Tempo note** sets the note value counted by the BPM. For two beats per bar in 6/8, choose a dotted quarter. For two audible clicks, also set **Metronome → Note value** to a dotted quarter. Choose **Custom** for other durations.

**Instrument and fretboard** starts with the tuning from Settings, including custom pitches. Selecting a template keeps the current tuning when the TAB fits. Change string count, preset or individual pitches locally, or choose **Use Settings tuning**. Imported TAB keeps its original fingering and tuning.

**Count-In** defaults to your global **Settings → Count-in on loop** preference (on by default) for looping TAB exercises and tabs, and can be overridden and persisted per exercise or tab via **Count-in on loop** in the Metronome panel (continuous tempo ramps and echo responses stay uninterrupted). Non-TAB exercises count in once when you start so loops continue without a pause, even when the key changes.

**Playback and sequence** sets the starting transposition and the key change between sets of repeats. For example, set **Key change** to 5 semitones up, **Repetitions** to 2 and **Loop** on to play twice in C, twice in F, twice in B♭ and so on. With **Listen and echo**, a call and response count as one repetition.

## Description and notes

**Description** shows the instructions saved in the editor, including existing practice notes.

Open **Notes** while practicing. Edits save automatically to the exercise, including during a linked workout. Notes sync and appear in backups. A duplicate starts with blank notes. Deleting a custom exercise clears its notes.

For TAB, both sections sit above the scrolling score. Expand or collapse each separately. This device remembers your choice per exercise.

## Modules and metronome

A blank exercise starts with no modules, click or count-in. You can save just a title. Under **Modules**, select any combination of rhythms, chords, melody, scale, tabs and metronome. A check marks each active module. Toggle a module off and back on to restore its edits. Only active modules are saved. Use **×** to start fresh or **Undo** to recover a removal.

- Use the **Show** switches in each module to change the preview and player. Hiding a view leaves the music in place.
- In **Rhythm**, **Shift (steps)** moves the repeating pattern against the click. With eighth-note steps, `+1` starts it an eighth later and `-1` an eighth earlier. Steps wrap around.
- **Modules → Metronome** saves the pattern with the exercise. It can be the only module.
- **Tempo ramp** starts at the exercise BPM. Set the increase, the number of bars or loops between increases, and the target BPM. Playback counts in once if enabled, then holds the target when reached. Turn on **Loop** if the exercise ends too soon.
- In the player, select a step on the ramp before pressing **Play** to start partway through. **Stop** returns to the start. TAB loops use whole bars while ramping.
- **Normal** sets the sound for regular beats and subdivisions. **Accent** follows it by default. To hear a different sound on accented pulses, choose **Clave Low** for Normal and **African** for Accent. Choose **Same as normal** to link them again.
- **Click** turns the metronome on or off. The arrow beside it shows or hides the pattern. **Reset** restores the pattern you started with.

Use **Settings → General → Tempo nudge** to set the ± buttons in BPM or percent on this device. The default is 5 BPM. Nudges, **÷2** and **×2** change the base tempo and keep **Speed** at its current percentage.

In **My Tabs**, choose **TAB**, **Staff** or **Both** above the score. The reader and editor remember your choice for all parts of that tab. **Reset practice settings** keeps the view.

In **Reading view**, turn off **Play backing** to silence the written part and its effects. **Click**, count-in and live monitoring work independently.

**Playback rig** defaults to **Follow global**. The part plays clean when the global rig is off and uses the live rig’s settings when it’s on. Choose **Clean** or a preset to override that sound for this tab without changing your live input. If a preset is missing on a paired device, the part plays clean until the preset is available.

Use the arrow beside **Click** to edit pulses or reset practice settings. Paired devices sync the mix, playback rig choice, pattern, accent groups, sound, count-in, loop toggle, BPM and speed for each tab across its parts. The score stays unchanged.

**Accent groups** works the same in **Tools → Metronome**, the tab reader and exercise metronomes. In 7/8, type `3,2,2` or `3+2+2` and press Enter or leave the field. Only pulses 1, 4 and 6 sound. This replaces dot edits for that time signature. An incomplete or invalid grouping leaves playback unchanged.

- `1` gives each written beat its own group. In 7/8, enter `1` and select **Every 3 groups** to accent eighth notes 1, 4 and 7, then 3 and 6, then 2 and 5.
- `x` plays every dot evenly. `0` silences every dot. Both keep the grouping. Press Enter on the displayed grouping to restore the group clicks.
- **Accent pattern** changes emphasis while keeping silent dots off. With `3+2+2`, choose `x` then **Every group** to hear all seven pulses with accents on 1, 4 and 6. **Every 2 groups** accents 1 and 6 in the first bar, then 4 in the next.
- Changing **Note value** resets dot edits across all time signatures and keeps the group sizes.

Tap a note to start there or a bar number to start on its first beat. **Pause** keeps your place. **Stop** returns to the loop start or the beginning. **Go to start** returns to the first bar and keeps any loop for later in the pass. Reopening starts fresh with no range selected.

Choose a note value, accent pattern and sound. Tap a dot to cycle through normal, accented and silent. The click follows the playhead through tempo changes, pauses and loops. Use **Click** and **Play backing** to mute either part independently.

Press **Space** to play or pause an exercise, or to start or stop a standalone click. The workout timer runs independently. In **Call & Response**, Space taps the beat. Press **?** for shortcuts on the current screen.

![Eighth-note metronome and TAB playhead during an alternate picking exercise](screenshots/exercise-modules/metronome.png)

## Choose a fingering

In **Chord progression** or **Chords**, select a chord and open **Find a shape**. In a sequence, you can also use the arrow on an individual chord.

- **Browse** searches the full catalog for the selected chord, bass and spacing. Filter by fret range, note count or allowed strings. Set **From** to 1 to exclude open strings.
- **Copy fingering** slides another chord’s grip on the same strings. For example, moving B♭ up three frets to C♯ takes `x 7 9 x 8 x x` to `x 10 12 x 11 x x` in seven-string B♭ standard.
- **Enter frets** accepts one value per string, low to high. Separate frets with spaces. Use `x` for muted strings and `0` for open strings.

**Apply** changes only the selected chord. Save the exercise or sequence to keep it.

## Chord chart

On phones in portrait mode, open **Controls** first. The chart starts with **Fingerings** and remembers your last choice across exercises, practice sessions, and sequence previews.

Choose **Treble staff** on guitar or **Bass staff** on bass. This option follows the instrument and reads an octave above the sounding notes. **Grand staff** shows concert pitch split at middle C.

Each stack shows the current voicing without rhythm. Accidentals follow the chord spelling, including B♯ in G♯/B♯. Hover for sounding pitches or enable **Chord TAB** for string and fret positions.

## Studies to try

- **Rhythmic Comping** plays Cm7 → F7 → B♭maj7 in 12/8. Count four dotted-quarter beats per bar.
- **Interval Sequences** moves through B♭ melodic minor in thirds over 5/4, grouped `3+2`.
- **Articulation Studies** compares the same eight notes with alternate picking and legato. Match the timing and volume. Toggle **Fingering** to show or hide the finger numbers below the rhythm.
- **Position Studies** moves E♭ Lydian through successive positions in 6/8.
- **Rhythmic Displacement** sets a five-step pattern against 9/8, grouped `2+2+2+3`.
- **Giant Steps · Spread voicings** loops 16 bars at 84 BPM with separate guitar and bass fingerings. The chart follows all 26 changes. On guitar, hold D on the fifth string through D7 → Gmaj7/D → B♭7/D and follow the top voice from A through G to A♭.

### Djent-style 17-step rhythmic displacement cycle

An original TAB study of a repeating figure over 4/4. Count sixteenths in groups of `3+3+2+3+2+4`. Mute the open-string attacks and let the fretted notes stand out. The accent starts on the downbeat and moves one sixteenth later in each bar. Play seven complete cycles and the first nine steps of the eighth. Restart on one. Use **Edit tab** to vary the pitches or rests. The grid follows the TAB.

For related examples, see [Infinite Guitar’s 13/16 exercise](https://www.infiniteguitar.com/guitar-lessons/metal-riff-montage-style-of-meshuggah) and [Olivia Lucas’s analysis of phrase endings on *obZen*](https://mtosmt.org/issues/mto.18.24.3/mto.18.24.3.lucas.html).

### Whole tone · Five against three

Play five notes per quarter in 3/4. The click divides the bar into three groups of five. Accent the first of every three notes to hear five equal pulses. Listen for one bar, then repeat the phrase with only the click. Each pair moves up one semitone, alternating between the two whole-tone collections.

## Guide tones in 7/8

Open **Guide Tones Through Changes** for a working example. To build it from scratch in the browser or desktop app, first save Dm7 → G7 → Cmaj7 in Chords.

1. Start a blank exercise. Name it and set bar 1 to 7/8, grouped `3+2+2`. Add a second bar. Use 80 BPM and a quarter note for **Tempo note**.
2. Add **Rhythm** with 14 eighth-note steps. Select a step to change its accent, rest, tie, attack direction or duration. Durations are fractions of a whole note. A triplet eighth is `1/12`, a dotted eighth is `3/16`.
3. Add **Chord progression** and select the saved sequence. Choose each chord and set its duration to `7/8`, `3/8` and `4/8` respectively. Rhythm and harmony repeat independently.
4. Select strings 2–4, frets 5–12 and chord tones 3 and 7. Set **Key change** to 5 semitones up and enable **Loop**. Show the chart, rhythmic grid and fretboard.
5. Play the preview. Save the exercise, then open it from the library to log practice. Change tempo manually between runs.

Enable **Harmonic Heatmap** before playing to estimate single-note pitch from an input. Review the whole progression or each chord after stopping. A held note contributes time to every chord it crosses. Statistics saves the per-chord summary without audio. Regular practice requires no input.

## Practice in a routine

Linked modular exercises follow the library’s starting BPM. For a slower warm-up, choose **Builder → Configure → Override exercise tempo**. Clear the checkbox to follow the exercise again. Each step keeps its own duration.

Adjust the tempo, click pattern, ramp, count-in, backing or loop during practice. Choose **Save to exercise** to keep those changes in the library. On phones, open **Controls**. The save uses the ramp’s starting BPM and leaves custom step tempos alone. **Log BPM** records practice history separately.

## Reuse and revisions

- Open **Saved modules → Save As New** inside a module. Select it from **Saved modules** in another exercise.
- Saving an exercise preserves its arrangement. Saving a new revision of the source leaves existing exercises unchanged. Use **Update from source**, preview, **Apply update**, then save the exercise.
- A running step keeps its starting revision. Revisit the step to use settings saved during this routine. Deleting an exercise leaves the linked workout playable and keeps its history.
- **Duplicate** creates an independent exercise and practice history. **Reset** restores a built-in study.

## TAB passages

Add TAB and choose **Edit tab** to write a phrase. To import a passage, select a saved tab or upload a document, choose the track and inclusive bar range, then **Use these bars**. The exercise owns a copy. Use the compact score to select a start bar, set the end bar, loop and change speed. Transposition keeps the original strings and moves the passage by octaves when needed to fit the neck. The same score is available in Tabs under **Reading view**.

## Transcription

Open **Exercises → Transcription**. Import a WAV (at least 0.25 seconds, up to 200 MiB) or open a Songs Studio mix or stem on desktop. New passages start with the tuning from Settings.

1. Drag across the waveform to loop a passage. Drag the handles or enter start and end times in seconds. Click to seek. Use **Zoom to selection** for finer edits. Choose a **Speed** preset, drag the slider or enter 25–200% to change speed while preserving pitch.
2. Set the bar count, then choose **Edit tab** to enter notes or change the meter. **Bar timing** lets you pin a downbeat to the playhead. Unpinned bars follow the meter and tempo between pins.
3. Switch between **TAB** and **Notation**. Click a TAB bar or a note on the staff to hear that part. Both views follow the same recording.
4. Choose **Mark complete**, then **Next passage** to continue, or **New at playhead** to start elsewhere. Overlapping sections count once. The project saves your score, position, loop, speed and progress automatically.
5. **Save passage** copies the current passage to **Modules**, a new exercise or My Tabs. Choose **MusicXML** to download a score.

### Passages and markers

Use the pencil beside **Passage** to name the current loop. To keep a riff and a solo in the same project, name the riff, click the start of the solo, then choose **New at playhead** before adjusting its boundaries. Click either name above the waveform to recall its TAB and loop.

Choose **Add marker** to bookmark a single instant. Click its flag to seek. **Passages and markers** lists both in time order. Use the pencil to rename a location or delete a marker.

### Trim an imported WAV

Select a loop and choose **Trim audio**. Set the pre-roll and post-roll, then **Preview clip**. The extra audio sits outside the loop. **Download WAV** saves the selected audio and margins at the original resolution.

- **Replace recording** keeps only the trimmed audio in the project. All passages and markers must fit. The file on your computer stays untouched.
- **Save as new project** copies the active passage, TAB and markers within the clip. The original project keeps the full recording.

Backups and sync include the project. Imported WAVs stay on the device. Keep a copy of the matching WAV, including a download of any trimmed clip, to relink after a reset or on another device. You can edit and export the score without the recording.

### Desktop TAB suggestions

Choose **Suggest TAB → Analyze passage**. The desktop engine downloads the Basic Pitch model on first use and analyzes the selection locally. Try an isolated stem. The limit per selection is 60 seconds, 64 bars and 4,096 grid steps.

Play and correct the draft before choosing **Add suggested notes** or **Discard changes**. Keep the bar count, meter and subdivisions intact during review. Suggestions fill gaps around your notes, sustains and rests. Check pitches and fingerings by ear, especially low bass notes.

Standard notation approximates durations finer than a 128th note and tuplets outside groups of three, five or seven. The TAB grid and playback timing stay intact.

## Desktop MCP

### My Tabs

Use `list_tab_folders` to find a folder by path. Pass its `id` as `folderId`, or use `null` for the root.
`create_tab` saves a standalone score. Give each new tab a unique `requestId` and reuse it on retries.

```json
{
  "requestId": "skips.1", "title": "Seven-string skips", "bpm": 60,
  "midiNotes": [63, 58, 54, 49, 44, 39, 34],
  "bars": [{
    "beats": 7, "beatType": 8,
    "columns": [
      {"notes": [{"stringIndex": 6, "fret": 5}]},
      {"notes": [{"stringIndex": 4, "fret": 5}]},
      {"notes": [{"stringIndex": 2, "fret": 5}]},
      {"notes": [{"stringIndex": 0, "fret": 5}]},
      {"notes": [{"stringIndex": 2, "fret": 5}]},
      {"notes": [{"stringIndex": 4, "fret": 5}]},
      {"restDurationSteps": 1}
    ]
  }]
}
```

Each column is one equal step. Use `{}` for an empty step, `durationSteps` for longer notes and multiple notes in a column for a chord. String 0 is the highest. Omit `midiNotes` to use the active tuning. The app derives pitches from string and fret.

Use the returned `tabId` or a `builder:` ID from `search_library`. For bars 90–93, call `read_tab` with `offset: 89` and `limit: 4`. Send `edit_tab` the same `tabId`, the returned `updatedAt` as `expectedUpdatedAt`, `startBar: 90` and the four edited `bars`. Read again if the version has changed.

Without `startBar`, `bars` replaces the entire track. Changing its length requires `allowResize: true`. Multi-track scores keep their bar counts and meters. Omit `bars` to edit only metadata. Use `tabSource` to copy a saved passage into an exercise.

### Exercises and materials

Use `list_materials` for saved modules and compatible sequences. Set `definition.metronome` to `{}` for meter beats and group accents, or `null` to remove it when editing. `list_exercises` and `read_exercise` expose the current collection. Both material and exercise tools support validation, creation, editing and duplication.

For a tempo ramp, set `definition.metronome.ramp` to `{"startBpm":60,"stepBpm":5,"every":4,"unit":"bars","targetBpm":120}`. Use `"loops"` to count complete passes. Omit exercise `bpm` or match `startBpm`. Set `ramp` to `null` to restore fixed tempo.

In `definition.metronome` and `set_metronome`, use `sound` for normal beats and `accentSound` for accents. Set `accentSound` to `null` to follow `sound`.

The optional `icon` field takes a Material Symbols name from the picker, such as `graph_3`. Send `null` in an edit to restore **Automatic**.

Pass this to `validate_exercise`, replacing the sequence ID with one from `list_materials`. Add a unique `requestId` to the same arguments for `create_exercise`.

```json
{
  "definition": {
    "title": "Guide-tone displacement",
    "meters": [
      {"beats": 7, "unit": 8, "groups": [3, 2, 2]},
      {"beats": 7, "unit": 8, "groups": [3, 2, 2]}
    ],
    "bpm": 80, "beat": [1, 4],
    "harmony": {"sequenceId": "REPLACE_ME", "durations": [[7, 8], [3, 8], [4, 8]]},
    "rhythm": {"steps": [
      {"action": "play", "accent": true, "duration": [1, 8]},
      {"action": "play", "duration": [1, 8]},
      {"action": "rest", "duration": [1, 8]},
      {"action": "play", "duration": [1, 4]},
      {"action": "play", "accent": true, "duration": [1, 4]},
      {"action": "play", "duration": [3, 8]},
      {"action": "play", "duration": [1, 4]},
      {"action": "play", "duration": [1, 4]}
    ]},
    "tones": [3, 7], "strings": [2, 3, 4], "frets": [5, 12],
    "rotation": 5, "views": ["chart", "grid", "fretboard"]
  }
}
```

For a 17-bar variation, find a track with `search_library`. Inspect it with `read_tab_excerpt`, following `nextOffset` until it is null. Pass the full range once to `create_exercise`.

```json
{
  "requestId": "passage.1",
  "definition": {"title": "Passage"},
  "tabSource": {"tabId": "REPLACE_ME", "startBar": 1, "endBar": 17}
}
```

Call `duplicate_exercise` with the returned `id`, its `revision` as `expectedRevision`, a fresh `requestId` and `definition` set to `{"title":"Passage up a tone","transpose":2}`. For fingering changes supply the full edited `tab.bars` array. Use the resulting exercise ID as `libraryExerciseId` in a `create_routine` exercise block.

Reuse a request ID only to retry the same operation. Refresh the source after a stale revision error.

The [schema](../src/domain/studyTypes.ts), [revision API](../src/domain/studies.ts) and [timeline](../src/domain/studyTimeline.ts) are shared by the editor, playback and desktop tools. Web revisions live in IndexedDB. Desktop stores them in `studies.json` alongside `practice.json`. Both are included in backups.

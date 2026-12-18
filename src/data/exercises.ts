import type { ExerciseTemplate } from '../domain/types';

export const EXERCISES: readonly ExerciseTemplate[] = [
  /* ─── WARMUPS (CAGED 5-SHAPE STEPPERS) ─── */
  {
    id: 'warmup-caged-eminor',
    title: 'CAGED Scale Warm-up — E Minor',
    subtitle: 'All 5 CAGED shapes · 1 note per click (or 8ths)',
    category: 'scale-caged',
    mode: 'caged-stepper',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 210,
    subdivision: 1,
    beatsPerBar: 4,
    graduationBpm: 250,
    graduationNote: 'Play all 5 shapes up and down cleanly with zero tension at 250 BPM quarters (125 BPM 8ths).',
    caged: {
      keyIndex: 4, // E
      scaleType: 'minor',
      shapes: ['C', 'A', 'G', 'E', 'D'],
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
    },
    cues: [
      'Step through C → A → G → E → D using strict alternate picking (D-U-D-U).',
      'Keep left-hand fingers hovering close to the fretboard — minimal finger lift.',
      'Start at 210 BPM (1 note/click = 105 BPM 8ths); nudge +2–5 BPM once relaxed.',
    ],
    tab: `E Minor Pentatonic (G-Shape anchor — extend across C-A-G-E-D)
e|---------------------------------7-10-7-------------------------|
B|----------------------------8-10--------10-8--------------------|
G|-----------------------7-9-------------------9-7----------------|
D|------------------7-9----------------------------9-7------------|
A|-------------7-10------------------------------------10-7-------|
E|-------7-10-----------------------------------------------10-7--|`,
  },
  {
    id: 'warmup-caged-ablues',
    title: 'CAGED Scale Warm-up — A Minor Blues',
    subtitle: 'All 5 CAGED shapes · Pentatonic + b5 Blue Note',
    category: 'scale-caged',
    mode: 'caged-stepper',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 120,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 150,
    caged: {
      keyIndex: 9, // A
      scaleType: 'blues',
      shapes: ['C', 'A', 'G', 'E', 'D'],
      showPentatonic: true,
      showChord: true,
      showBluesNote: true,
    },
    cues: [
      'Emphasize the highlighted root & chord tones on strong beats.',
      'Use the blue note (b5) as a passing color tone — never camp on it awkwardly.',
      'Switch between alternate picking and slurred blues slides between boxes.',
    ],
  },
  {
    id: 'warmup-caged-sequences',
    title: 'CAGED 4-Note Scale Sequences — E Minor',
    subtitle: '1-2-3-4 / 2-3-4-5 diatonic groups across all 5 shapes',
    category: 'scale-caged',
    mode: 'caged-stepper',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 95,
    subdivision: 4,
    beatsPerBar: 4,
    graduationBpm: 115,
    caged: {
      keyIndex: 4,
      scaleType: 'minor',
      shapes: ['C', 'A', 'G', 'E', 'D'],
      showPentatonic: false,
      showChord: true,
      showBluesNote: false,
    },
    cues: [
      'Play 4-note ascending groups (1-2-3-4, 2-3-4-5) in 16th notes per shape.',
      'Accent the first note of every 4-note beat to lock your internal grid.',
      'Track clean string crossings; drop 10 BPM immediately if pick catches.',
    ],
  },
  {
    id: 'warmup-caged-diagonal',
    title: 'Full-Neck CAGED Diagonal Connectors',
    subtitle: 'Connecting C → A → G → E → D horizontally in 16ths',
    category: 'scale-caged',
    mode: 'caged-stepper',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 110,
    subdivision: 4,
    beatsPerBar: 4,
    graduationBpm: 130,
    caged: {
      keyIndex: 4,
      scaleType: 'harmonic-minor',
      shapes: ['C', 'A', 'G', 'E', 'D'],
      showPentatonic: false,
      showChord: true,
      showBluesNote: false,
    },
    cues: [
      'Slide smoothly into the next CAGED shape on the G and B strings.',
      'Mix Natural Minor with Harmonic Minor raised 7th (D#) on V-chord tension.',
    ],
  },

  /* ─── STAGE 1 TECHNIQUES (ACTIVE NOW: GALLOP, LEGATO, UNISON BENDS) ─── */
  {
    id: 'tech-nwobhm-gallop',
    title: 'Gallop',
    subtitle: '',
    category: 'gallop',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 135,
    subdivision: 4,
    beatsPerBar: 4,
    graduationBpm: 165,
    graduationNote: 'Hold a tight, even palm-muted gallop at 165 BPM for 2 minutes cleanly.',
    cues: [
      'Picking pattern per beat: Down (8th), then Down-Up (two 16ths) → D · D U | D · D U.',
      'Keep your wrist loose near the bridge saddles for a percussive, non-choked palm mute.',
      'Run 4 bars open-E, then shift across E5 → C5 → D5 → E5 without losing gallop spacing.',
    ],
    tab: `Gallop Grid (PM = Palm Mute, D = Down, U = Up)
  1  & a 2  & a 3  & a 4  & a | 1  & a 2  & a 3  & a 4  & a
  D  D U D  D U D  D U D  D U | D  D U D  D U D  D U D  D U
e|----------------------------|----------------------------|
B|----------------------------|----------------------------|
G|----------------------------|------------5-----------7---|
D|----------------------------|------------5-----------7---|
A|----------------------------|---3-3-3----3---5-5-5---5---|
E|0--0-0-0--0-0-0--0-0-0--0-0-|----------------------------|
  PM . . . . . . . . . . . .     PM . .       PM . .`,
  },
  {
    id: 'tech-gshape-legato',
    title: 'G-Shape Minor Pentatonic Legato',
    subtitle: 'Hammer-ons ascending · Pull-offs descending + Trooper motif',
    category: 'legato',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 105,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 130,
    graduationNote: 'Even volume between picked and hammered/pulled notes at 130 BPM 8ths (65 BPM 16ths).',
    caged: {
      keyIndex: 4,
      scaleType: 'minor-pentatonic',
      shapes: ['G'],
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
    },
    cues: [
      'Ascending: pick ONLY the first note per string, hammer the second note crisply with fingertip.',
      'Descending: pick the higher note, snap slightly downward across the string for a loud pull-off.',
      'Rest 15 seconds if forearm tightens — never grind through cramping.',
    ],
    tab: `G-Shape E Minor Pentatonic Legato Ladder (h = hammer-on, p = pull-off)
e|---------------------------------7h10-10p7-------------------------|
B|---------------------------8h10------------10p8--------------------|
G|----------------------7h9-----------------------9p7----------------|
D|-----------------7h9--------------------------------9p7------------|
A|-----------7h10-----------------------------------------10p7-------|
E|-----7h10----------------------------------------------------10p7--|`,
  },
  {
    id: 'tech-unison-bends',
    title: 'Unison Bends & Pitch Bend Intonation',
    subtitle: 'Run to the Hills style unison bends + whole-step pitch check',
    category: 'bends',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 100,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 120,
    graduationNote: 'Zero pitch wobble on unison bends and dead-on whole-step bends 9/10 times at 120 BPM.',
    cues: [
      'Anchor your index finger on the high string; reinforce the bending ring finger with your middle & index.',
      'Listen for the acoustic "beat wobble" to disappear — when the wave stops pulsing, you are in tune.',
      'Spend the last 3 minutes on single-string whole-step bends (fret target pitch first, then bend to match).',
    ],
    tab: `Unison Bends Climb (E Minor — B/e and G/B string pairs)
e|--12-----12-----15-----15-----17-----17-----|
B|--15b17--15b17--18b20--18b20--20b22--20b22--|
G|--------------------------------------------|
D|--------------------------------------------|
A|--------------------------------------------|
E|--------------------------------------------|

G & B String Unison Bends (Classic Rock / Blues-Metal)
B|--12-----12-----10-----10-----8-----8-----|
G|--14b16--14b16--12b14--12b14--10b12-10b12-|`,
  },

  /* ─── STAGE 2 TECHNIQUES (DOWNPICKING, 16TH ALT PICKING, BLUES VIBRATO) ─── */
  {
    id: 'tech-metallica-downpicking',
    title: 'Metallica Downpicking Stamina',
    subtitle: 'Strict palm-muted 8th-note downstrokes (2-bar burst / 1-bar rest)',
    category: 'rhythm',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 155,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 190,
    graduationNote: 'Tight, relaxed 8th-note downpicking at 190 BPM for 8 consecutive bars.',
    cues: [
      'Angle the pick slightly downward (~30°) so it slices across the low E string with minimal resistance.',
      'Power comes from wrist rotation, NOT a locked elbow or shoulder.',
      'Use 2 bars of continuous downpicking followed by 1 bar of open breathing/reset.',
    ],
    tab: `Thrash Downpicking Pyramid (All Downstrokes — D D D D D D D D)
e|--------------------------------|--------------------------------|
B|--------------------------------|--------------------------------|
G|--------------------------------|--------------------------------|
D|--------2-------3-------4---3---|--------2-------3-------5---4---|
A|--------2-------3-------4---3---|--------2-------3-------5---4---|
E|0-0-0-0-0-0-0-0-1-0-0-0-2-0-1-0-|0-0-0-0-0-0-0-0-1-0-0-0-3-0-2-0-|
  PM. . .   PM. .   PM. .   PM  PM PM. . .   PM. .   PM. .   PM  PM`,
  },
  {
    id: 'tech-16th-alt-picking',
    title: '16th-Note Alternate Picking & String Crossing',
    subtitle: 'Clean D-U-D-U sync on 3NPS & 2-string pentatonic cells',
    category: 'picking',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 75,
    subdivision: 4,
    beatsPerBar: 4,
    graduationBpm: 100,
    graduationNote: 'Synchronized 16th-note alternate picking across strings at 100 BPM cleanly.',
    cues: [
      'Keep pick travel tiny (~2–3 mm past the string). Big pick arcs kill speed.',
      'Practice 6-note and 4-note repeating cells before scaling across all 6 strings.',
      'Focus on clean escape motion when switching from the G to B string.',
    ],
    tab: `3NPS Alternate Picking Cell (Strict D U D U)
e|----------------12-14-15-14-12----------------|
B|-------12-13-15----------------15-13-12-------|
G|-12-14----------------------------------14-12-|
D|----------------------------------------------|`,
  },
  {
    id: 'tech-blues-vibrato',
    title: 'Vocal Blues Vibrato & Double-Stop Bends',
    subtitle: 'B.B. King / Gary Moore controlled wrist vibrato + b3 smears',
    category: 'bends',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 75,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 105,
    graduationNote: 'Even, rhythmic wrist vibrato synced to 8th-note and triplet pulses on both fretted and bent notes.',
    cues: [
      'Pivot from the knuckle at the neck edge (like turning a doorknob) rather than shaking fingers vertically.',
      'Always return to the true pitch at the bottom of each vibrato cycle — never go sharp permanently.',
      'Practice slow, wide singing blues vibrato (70–85 BPM) and urgent rock/metal vibrato (130+ BPM).',
    ],
    tab: `A Minor Blues Vocal Phrasing Study (~~~ = synced wrist vibrato, qb = quarter bend)
e|-----------------------------------------8qb---------|
B|-------------------8~~~------10b12~~~---------10~~~--|
G|------5h7---7b9---------7p5--------------------------|
D|--5h7------------------------------------------------|`,
  },

  /* ─── STAGE 3 TECHNIQUES (212 DOWNPICKING, 3NPS LEGATO, CHORD-TONE SOLOING) ─── */
  {
    id: 'tech-peak-downpicking',
    title: 'Peak Thrash Downpicking & Gallop Switching',
    subtitle: '200–212 BPM downpicking bursts + spider-riff transitions',
    category: 'rhythm',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 185,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 212,
    graduationNote: 'Clean 212 BPM 8th-note downpicking bursts & seamless switches into gallops.',
    cues: [
      'Alternate 2 bars strict downpicking → 2 bars NWOBHM gallop on the exact same pulse.',
      'Watch right shoulder and jaw — drop tension immediately on every bar-1 accent.',
    ],
    tab: `Downpick-to-Gallop Switch Study (185 → 212 BPM)
  Downpicking (D D D D D D D D)   | Gallop (D  D U D  D U D  D U D  D U)
E|0-0-0-0-0-0-0-0-3-0-2-0-1-0-0-0-|0--0-0-0--0-0-0--0-0-3--2-0-|`,
  },
  {
    id: 'tech-3nps-legato',
    title: 'Continuous 3NPS Legato Cascades',
    subtitle: 'Dave Murray / Adrian Smith style 6-note H/P rolls',
    category: 'legato',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 85,
    subdivision: 4,
    beatsPerBar: 4,
    graduationBpm: 115,
    graduationNote: 'Fluid 6-note 3NPS legato rolls across G, B, and e strings at 115 BPM.',
    cues: [
      'Use index finger underside to mute adjacent strings when running high gain.',
      'Practice 1-2-4 and 1-3-4 fingerings evenly to strengthen ring-pinky independence.',
    ],
    tab: `E Minor 3NPS Sextuplet Roll (1 pick per 6 notes)
e|12h14h15p14p12h14-12h14h15p14p12h14-|
B|------------------------------------|12h13h15p13p12h13-|`,
  },
  {
    id: 'tech-chord-tone-soloing',
    title: 'CAGED Chord-Tone Targeting (Metal & Blues)',
    subtitle: 'Landing on 1-3-5 chord tones over Em–C–D and 12-Bar Blues',
    category: 'scale-caged',
    mode: 'caged-stepper',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 95,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 120,
    graduationNote: 'Target chord tones cleanly across all 5 CAGED shapes without getting trapped in Box 1.',
    caged: {
      keyIndex: 9,
      scaleType: 'minor-pentatonic',
      shapes: ['C', 'A', 'G', 'E', 'D'],
      showPentatonic: true,
      showChord: true,
      showBluesNote: true,
    },
    cues: [
      'Highlight triad rings on the fretboard; end every 2-bar phrase on a circled chord tone.',
      'Over Blues IV chord, target the b7 of I (which is the 3rd of IV) for instant pro phrasing.',
    ],
  },

  /* ─── STAGE 4 TECHNIQUES (SHRED BURSTS, LEAD ARTICULATION, SOLO CHAINING) ─── */
  {
    id: 'tech-speed-bursts',
    title: '16th-Note Speed Bursts & Pentatonic Repeaters',
    subtitle: 'Kirk Hammett / Adrian Smith high-speed lead bursts',
    category: 'picking',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 110,
    subdivision: 4,
    beatsPerBar: 4,
    graduationBpm: 135,
    graduationNote: 'Crisp 4-note and 6-note 16th-note bursts at 135 BPM with relaxed recovery.',
    cues: [
      'Burst structure: 1 bar steady 8ths → 1 bar blazing 16th repeater → 1 bar bend + hold.',
      'Push +10% above PB for 60 seconds, then drop back to +4 BPM above PB to lock in.',
    ],
    tab: `Classic Metal 6-Note Pentatonic Repeater (E Minor — 12th pos)
e|12----------------12----------------15b17~~~---|
B|---15p12----12-------15p12----12---------------|
G|---------14----14----------14----14------------|`,
  },
  {
    id: 'tech-lead-articulation',
    title: 'Pinch Harmonics, Rakes & 1.5-Step Bends',
    subtitle: 'Expressive high-gain metal & blues-rock lead fireworks',
    category: 'bends',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 100,
    subdivision: 2,
    beatsPerBar: 4,
    graduationBpm: 125,
    graduationNote: 'On-demand pinch harmonics on G/D strings and dead-accurate 1.5-step bends.',
    cues: [
      'Choke up on the pick so the side of your picking thumb brushes the string immediately after the attack.',
      'Test sweet spots along the pickups on the G string (frets 5, 7, 9, 12).',
      'For 1.5-step bends (minor 3rd), use 3 fingers together and verify pitch against the fret 3 semitones up.',
    ],
  },
  {
    id: 'tech-solo-chaining',
    title: 'Full-Solo Section Chaining & Stamina',
    subtitle: 'Linking solo phrases back-to-back at 85% → 95% → 100%',
    category: 'song-solo',
    mode: 'timer',
    defaultDurationMin: 10,
    quickDurationMin: 5,
    defaultBpm: 120,
    subdivision: 4,
    beatsPerBar: 4,
    graduationBpm: 160,
    graduationNote: 'Chain a complete Maiden or Metallica solo cleanly end-to-end at full tempo.',
    cues: [
      'Practice the transitions (the last bar of Phrase A into the first bar of Phrase B) 5× in isolation.',
      'Never stop after a small slip during a run-through; recover on the next downbeat like a live gig.',
    ],
  },
];

export const EXERCISE_MAP: ReadonlyMap<string, ExerciseTemplate> = new Map(
  EXERCISES.map((ex) => [ex.id, ex]),
);

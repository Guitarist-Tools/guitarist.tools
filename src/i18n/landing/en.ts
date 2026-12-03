/**
 * Canonical English keys for the static landing page (`index.html`).
 * The static HTML already contains the English copy so English visitors
 * download zero translation chunks; this file enforces 100% compile-time
 * and test-time key parity across all 10 non-English landing packs.
 */
export const landingEn = {
  'meta.title': 'guitarist.tools — Free Open-Source Guitar Practice Studio',
  'nav.skip': 'Skip to content',
  'nav.features': 'Features',
  'nav.demo': 'Demo',
  'nav.openSource': 'Open Source',
  'nav.openApp': 'Open App',
  'nav.themeLight': 'Light',
  'nav.themeDark': 'Dark',
  'nav.langAria': 'Select language',

  'hero.eyebrow': 'Free & Open Source · 11 Languages',
  'hero.title': 'Practice guitar and author tabs',
  'hero.subtitle':
    'guitarist.tools is a free, open source practice studio I use for my own daily practice. Separate songs into stems with a smart metronome, write tabs, and play them back with NAM rigs.',
  'hero.ctaWeb': 'Try Web Version',
  'hero.ctaDownload': 'Download Latest Release',
  'hero.ctaHint':
    'The web version runs right in your browser (tabs, neural amps, exercises & tools). Grab the desktop release for macOS, Windows, or Linux to unlock local song track extraction and low-latency native audio.',

  'showcase.tabSongs': 'Track Extraction & Smart Metronome',
  'showcase.tabTabs': 'Tab Authoring & Playback',
  'showcase.tabRigs': 'Neural Amp Rigs',
  'showcase.titleSongs': 'guitarist.tools — Songs Studio',
  'showcase.titleTabs': 'guitarist.tools — Tabs Library & Editor',
  'showcase.titleRigs': 'guitarist.tools — Rig Builder',
  'showcase.badgeDesktop': 'Desktop release',
  'showcase.badgeWebDesktop': 'Web & Desktop',

  'features.kicker': 'What it does',
  'features.title': 'Everything I reach for during daily practice',
  'features.lead':
    'Designed to stay out of your way so you spend less time juggling apps and more time with a guitar in your hands.',

  'feat1.eyebrow': 'Songs Studio',
  'feat1.title': 'Add any song, isolate stems, and play along',
  'feat1.desc':
    'Drop in a song from your library and separate vocals, drums, bass, and lead/rhythm guitar locally on your machine. Mute the guitar to become the guitarist, slow down tricky solos, loop any section, and lock into the groove with a Smart Metronome that follows the track’s real dynamic tempo.',
  'feat1.b1': 'Local AI stem separation into isolated guitar, drum, bass, and vocal tracks',
  'feat1.b2': 'Smart Metronome that tracks dynamic tempo changes bar-by-bar',
  'feat1.b3': 'Variable speed, section looping, synced tabs, and play-along video recording',

  'feat2.eyebrow': 'Tabs Library & Editor',
  'feat2.title': 'Author guitar tabs and hear them played back',
  'feat2.desc':
    'Write multi-track guitar tablature with fast keyboard shortcuts or import existing PDF, Guitar Pro, MusicXML, and ASCII tabs. Capture bends, vibrato, hammer-ons, pull-offs, slides, palm muting, and rhythms — then hit play to hear your riffs through your own configured guitar rigs.',
  'feat2.b1': 'Multi-track tab editor with full articulations, timing, and folder organization',
  'feat2.b2': 'Live playback routed directly through your Neural Amp Modeling rigs',
  'feat2.b3': 'Clean PDF export and portable JSON backups',

  'feat3.eyebrow': 'Rig Builder',
  'feat3.title': 'Configure custom rigs with Neural Amp Modeling',
  'feat3.desc':
    'Dial in clean, crunch, or high-gain tones using real Neural Amp Modeler (NAM) captures, cabinet impulse responses, overdrive pedals, and reverb. Save as many presets as you like and switch rigs seamlessly whenever you play back tabs or practice.',
  'feat3.b1': 'Real-time Neural Amp Modeler (.nam) captures & cabinet IRs in-app',
  'feat3.b2': 'Drag-and-drop signal chain with pre-amp pedals and post-FX loop',
  'feat3.b3': 'Built-in presets ready out of the box plus custom .nam file import',

  'pill1.title': 'Daily Practice Routines',
  'pill1.copy': 'Build structured routines, run timed sessions, and track streaks and BPM personal bests.',
  'pill2.title': 'Technique Drills',
  'pill2.copy': 'Live pitch & rhythm feedback for gallops, bend intonation, legato, and scale heatmaps.',
  'pill3.title': 'Tuner & CAGED Fretboard',
  'pill3.copy': 'Chromatic tuner, standalone metronome, and interactive CAGED shapes for 6, 7, or 8 strings.',
  'pill4.title': 'Local-First & Free Forever',
  'pill4.copy': 'No accounts, no cloud lock-in, no subscriptions. Everything lives locally on your device.',

  'demo.kicker': 'See it in action',
  'demo.title': 'Watch a quick walkthrough',
  'demo.lead':
    'A real look at how I use guitarist.tools to extract stems, follow the smart metronome, edit tabs, and jam through Neural Amp Modeling rigs.',
  'demo.play': 'Play Demo',
  'demo.caption': 'Quick walkthrough of daily practice, track extraction, tab playback, and NAM rigs.',
  'demo.youtube': 'Watch on YouTube',

  'oss.badge': 'MIT Open Source · Built for Fun',
  'oss.title': 'Not a startup. Just a fun hobby project I use every day.',
  'oss.copy':
    'guitarist.tools isn’t a commercial product — there are no accounts, no telemetry, and no subscriptions. I build and polish it whenever I want a better tool for my own daily guitar practice, and everything is shared openly on GitHub in case other guitarists enjoy it too.',
  'oss.browse': 'Browse the source code on GitHub',

  'footer.note': 'Free & open-source guitar practice studio · Available in 11 languages.',
  'footer.webApp': 'Web App',
  'footer.latestRelease': 'Latest Release',

  // Interactive landing app mockups
  'mock.nav.today': 'Today',
  'mock.nav.exercises': 'Exercises',
  'mock.nav.builder': 'Builder',
  'mock.nav.tabs': 'Tabs',
  'mock.nav.stats': 'Statistics',
  'mock.nav.rig': 'Rig Builder',
  'mock.nav.songs': 'Songs',
  'mock.nav.tools': 'Tools',
  'mock.nav.settings': 'Settings',
  'mock.common.play': 'Play',
  'mock.common.pause': 'Pause',
  'mock.common.loop': 'Loop',
  'mock.common.speed': 'Speed',
  'mock.common.interactiveHint': 'Interactive preview — click controls',
  'mock.songs.tracks': '6 stems',
  'mock.songs.countIn': 'Count-In',
  'mock.songs.syncedTabs': 'Synced Tabs',
  'mock.songs.recordVideo': 'Record Video',
  'mock.songs.smartMetronome': 'Smart Metronome',
  'mock.songs.bar': 'Bar',
  'mock.songs.dynamicTempo': 'Dynamic Tempo',
  'mock.songs.loopSection': 'Chorus Loop',
  'mock.songs.stemLead': 'Lead Guitar',
  'mock.songs.stemRhythm': 'Rhythm Guitar',
  'mock.songs.stemVocals': 'Vocals',
  'mock.songs.stemDrums': 'Drums',
  'mock.songs.stemBass': 'Bass',
  'mock.tabs.docTitle': 'Thrash Riff in E Minor',
  'mock.tabs.ramp': 'Ramp',
  'mock.tabs.matchGuitar': 'Match Guitar',
  'mock.tabs.rig': 'Rig',
  'mock.tabs.rhythm': 'Rhythm',
  'mock.tabs.technique': 'Technique',
  'mock.tabs.bend': 'Bend',
  'mock.tabs.slide': 'Slide',
  'mock.tabs.vib': 'Vib',
  'mock.tabs.clickHint': 'Click any note to jump',
  'mock.rig.preset': 'Modern Thrash 5150',
  'mock.rig.namActive': 'NAM WASM Active',
  'mock.rig.signalChain': 'Signal Chain',
  'mock.rig.topRail': 'Amp Head · Cabinet IR · Post FX',
  'mock.rig.bottomRail': 'Front of Amp · Pre-Amp Pedals',
  'mock.rig.ampHead': 'NAM Amp Head',
  'mock.rig.cabIr': 'Cabinet IR',
  'mock.rig.reverb': 'Hall Reverb',
  'mock.rig.gate': 'Noise Gate',
  'mock.rig.overdrive': 'Overdrive',
  'mock.rig.delay': 'Analog Delay',
  'mock.rig.bypassHint': 'Click pedals to toggle',
} as const;

export type LandingTranslationKey = keyof typeof landingEn;
export type LandingDictionary = Readonly<Record<LandingTranslationKey, string>>;

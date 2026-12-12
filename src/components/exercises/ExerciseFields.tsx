import { BARRE_CHORD_PROGRESSIONS, BARRE_CHORDS } from '../../domain/barreChords';
import type { ExerciseDefinition } from '../../domain/exerciseLibrary';
import { NOTES, SCALE_DEFINITIONS, SHAPES } from '../../domain/music';
import { OPEN_CHORD_PROGRESSIONS, OPEN_CHORDS } from '../../domain/openChords';
import { STRUMMING_PATTERNS } from '../../domain/strummingPatterns';
import { useI18n } from '../../i18n/useI18n';
import { BassExerciseFields } from './BassExerciseFields';
import { GuideTonesFields } from './GuideTones';
import { DisplacementFields } from './RhythmicDisplacement';
import styles from './ExerciseActions.module.css';

export function ExerciseFields({ definition, onChange, workout = false }: {
  definition: ExerciseDefinition;
  onChange: (next: ExerciseDefinition) => void;
  workout?: boolean;
}) {
  const { t } = useI18n();
  const { trainer, settings } = definition;
  const select = <T extends string | number,>(
    label: string, value: T, items: readonly T[], change: (item: T) => void,
    caption: (item: T) => string = String,
  ) => (
    <label className={styles.field}>
      {label}
      <select
        value={value}
        onChange={(e) => {
          const item = items.find((candidate) => String(candidate) === e.target.value);
          if (item !== undefined) change(item);
        }}
      >
        {items.map((item) => <option key={item} value={item}>{caption(item)}</option>)}
      </select>
    </label>
  );
  const check = (label: string, checked: boolean, change: (next: boolean) => void) => (
    <label className={styles.check}>
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />{label}
    </label>
  );
  const tempo = (bpm: number, change: (next: number) => void) => !workout && (
    <label className={styles.field}>
      {t('builder.tempo')}
      <input type="number" required min={40} max={trainer === 'call-response' ? 240 : 200}
        value={bpm || ''} onChange={(e) => change(Number(e.target.value))} />
    </label>
  );
  const progression = (barre: boolean, selected: string, change: (id: string) => void) => {
    const choices = barre ? BARRE_CHORD_PROGRESSIONS : OPEN_CHORD_PROGRESSIONS;
    return select(t('exercises.library.progression'), selected, choices.map((p) => p.id), change,
      (id) => choices.find((p) => p.id === id)!.chords.join(' → '));
  };

  switch (trainer) {
    case 'guide-tones':
      return <GuideTonesFields value={settings} onChange={(settings) => onChange({ ...definition, settings })} />;
    case 'rhythmic-displacement':
      return <DisplacementFields value={settings} onChange={(settings) => onChange({ ...definition, settings })} />;
    case 'call-response': {
      const update = (patch: Partial<typeof settings>) => onChange({ ...definition, settings: { ...settings, ...patch } });
      return (
        <>
          {select(t('exercises.library.level'), settings.difficulty, ['beginner', 'intermediate', 'advanced'] as const,
            (difficulty) => update({ difficulty }), (item) => t(`callResp.${item}`))}
          {select(t('rhythm.playBars'), settings.bars, [1, 2] as const, (bars) => update({ bars }))}
          {tempo(settings.bpm, (bpm) => update({ bpm }))}
          {check(t('callResp.clickPulse'), settings.clickEnabled, (clickEnabled) => update({ clickEnabled }))}
          {check(t('callResp.earMode'), settings.earMode, (earMode) => update({ earMode }))}
          {check(t('common.loop'), settings.autoLoop, (autoLoop) => update({ autoLoop }))}
        </>
      );
    }
    case 'open-chords':
    case 'barre-chords': {
      const update = (patch: Partial<typeof settings>) => onChange({ ...definition, settings: { ...settings, ...patch } });
      return (
        <>
          {progression(trainer === 'barre-chords', settings.progressionId, (progressionId) => update({ progressionId }))}
          {select(t('exercises.library.beats'), settings.beatsPerChord, [1, 2, 4] as const,
            (beatsPerChord) => update({ beatsPerChord }))}
          {tempo(settings.bpm, (bpm) => update({ bpm }))}
        </>
      );
    }
    case 'strumming': {
      const update = (patch: Partial<typeof settings>) => onChange({ ...definition, settings: { ...settings, ...patch } });
      const barre = settings.chordStyle === 'barre';
      return (
        <>
          {select(t('builder.pattern'), settings.patternId, STRUMMING_PATTERNS.map((p) => p.id),
            (patternId) => update({ patternId }), (id) => STRUMMING_PATTERNS.find((p) => p.id === id)!.name)}
          {select(t('chords.transpose.mode'), settings.practiceMode, ['muted', 'single', 'progression'] as const,
            (practiceMode) => update({ practiceMode }), (mode) => t(mode === 'muted' ? 'chords.editor.muted'
              : mode === 'single' ? 'chords.editor.chord' : 'exercises.library.progression'))}
          {settings.practiceMode !== 'muted' && select(t('nav.chords'), settings.chordStyle, ['open', 'barre'] as const,
            (chordStyle) => update({
              chordStyle,
              progressionId: (chordStyle === 'open' ? OPEN_CHORD_PROGRESSIONS : BARRE_CHORD_PROGRESSIONS)[0]!.id,
              singleChordId: chordStyle === 'open' ? 'G' : 'F',
            }), (style) => t(style === 'open' ? 'exercises.tab.openChords' : 'exercises.tab.barreChords'))}
          {settings.practiceMode === 'single' && select(t('chords.editor.chord'), settings.singleChordId,
            Object.keys(barre ? BARRE_CHORDS : OPEN_CHORDS), (singleChordId) => update({ singleChordId }))}
          {settings.practiceMode === 'progression' && progression(barre, settings.progressionId,
            (progressionId) => update({ progressionId }))}
          {tempo(settings.bpm, (bpm) => update({ bpm }))}
        </>
      );
    }
    case 'classic-heatmap':
    case 'caged-shapes': {
      const update = (patch: Partial<typeof settings>) => onChange({ ...definition, settings: { ...settings, ...patch } });
      return (
        <>
          {select(t('tools.key'), settings.keyIndex, NOTES.map((_, i) => i), (keyIndex) => update({ keyIndex }),
            (i) => NOTES[i]!)}
          {select(t('tools.scale'), settings.scaleType, Object.keys(SCALE_DEFINITIONS) as (typeof settings.scaleType)[],
            (scaleType) => update({ scaleType }), (scale) => t(`builder.scale.${scale}`))}
          {trainer === 'classic-heatmap'
            ? select(t('explorer.position'), settings.heatmapScope, ['ALL', ...SHAPES] as const,
              (heatmapScope) => update({ heatmapScope }), (shape) => shape === 'ALL' ? t('explorer.mask.fullNeck') : shape)
            : check(t('builder.autoNext'), settings.autoAdvance, (autoAdvance) => update({ autoAdvance }))}
          {check(t('tools.pentatonic'), settings.showPentatonic, (showPentatonic) => update({ showPentatonic }))}
          {check(t('tools.triads'), settings.showChord, (showChord) => update({ showChord }))}
          {check(t('tools.blueNote'), settings.showBluesNote, (showBluesNote) => update({ showBluesNote }))}
        </>
      );
    }
    case 'gallop-sync':
    case 'bending':
    case 'legato':
    case 'heatmap-bass':
    case 'scale-heatmap':
      return null; // These use the existing workout widget fields.
    default:
      return <BassExerciseFields value={settings} trainer={trainer} onChange={(settings) => onChange({ ...definition, settings })} />;
  }
}

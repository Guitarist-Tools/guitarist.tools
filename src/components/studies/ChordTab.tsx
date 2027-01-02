import { memo, useMemo, useState } from 'react';
import type { Study } from '../../domain/studies';
import { copyChordTabExercise, projectChordTab } from '../../domain/studyChordTab';
import type { StudyTimeline } from '../../domain/studyTimeline';
import { useI18n } from '../../i18n/useI18n';
import { CreateTabExerciseDialog } from '../exercises/CreateTabExerciseDialog';
import { Button } from '../ui/Primitives';
import { CompactTab } from './CompactTab';
import styles from './Study.module.css';

interface Props {
  study: Study;
  timeline: StudyTimeline;
  playingBar?: number;
  isPlaying?: boolean;
  occurrence?: number;
  countIn: boolean;
  selected: number;
  tempo: number;
}

// Do not repaint a long score on unrelated beat, pulse or metronome ticks.
export const ChordTab = memo(function ChordTab({
  study, timeline, playingBar, isPlaying = playingBar !== undefined, occurrence, countIn, selected, tempo,
}: Props) {
  const { t } = useI18n();
  const [copy, setCopy] = useState<Study>();
  const score = useMemo(() => projectChordTab(study, timeline), [study, timeline]);
  const index = occurrence ?? timeline.occurrences.findIndex(item => item.index === selected);
  const position = score?.positions[index];
  const bar = playingBar === undefined ? position?.bar ?? 0 : playingBar - timeline.bars[0]!.index;
  const step = countIn ? -1 : position?.bar === bar ? position.step : playingBar !== undefined ? 0 : -1;

  return <>
    {score ? <CompactTab tab={score.tab} label={t('study.chordTab')} bar={bar} step={step} isPlaying={isPlaying} headerTools={<>
      <strong>{t('study.chordTab')}</strong>
      <Button size="sm" icon="content_copy" aria-haspopup="dialog" disabled={!!score.missing.length}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          setCopy(copyChordTabExercise(study, timeline, score, tempo));
        }}>{t('study.copyChordTab')}</Button>
      {!!score.missing.length && <span role="status">
        {t('study.chordTabMissing', { chords: score.missing.join(' · ') })}
      </span>}
    </>} /> : <p role="status" className={styles.note}>{t('tabs.meterTooDense')}</p>}
    {copy && <CreateTabExerciseDialog study={copy} part={t('study.chordTab')} close={() => setCopy(undefined)} />}
  </>;
});

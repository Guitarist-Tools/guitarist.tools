import { useMemo, useState } from 'react';
import { deleteStudy, reviseStudy, studyCollection, type MetronomeMaterial, type Study } from '../../domain/studies';
import { initialStudySettings, studySettingsPatch, type StudyPracticeSettings } from '../../domain/studyPracticeSettings';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { metronomeSoundLabel } from '../metronome/metronomeSoundLabel';
import { showAppToast } from '../ui/AppToast';
import styles from './StudyToolbar.module.css';

interface Baseline {
  study: Study;
  settings: StudyPracticeSettings;
}

/** The playing revision stays pinned. Only the baseline for subsequent saves moves. */
export function useRoutineStudySave(
  source: Study, defaults: MetronomeMaterial, customBpm: number | undefined,
  settings: StudyPracticeSettings, onSaved?: (study: Study) => void,
) {
  const { data, saveStudies } = usePractice();
  const { t } = useI18n();
  const [saved, setSaved] = useState<Baseline>();
  const [undo, setUndo] = useState<Baseline>();
  const [saving, setSaving] = useState(false);
  const baseline = useMemo(() => saved ?? {
    study: source, settings: initialStudySettings(source, defaults, customBpm),
  }, [saved, source, defaults, customBpm]);
  const patch = useMemo(() => onSaved ? studySettingsPatch(baseline.study, baseline.settings, settings) : {},
    [baseline, settings, onSaved]);
  if (!onSaved) return null;

  const { study } = baseline;
  const dirty = Object.keys(patch).length > 0;
  const previous = !dirty ? undo : undefined;
  const summary = [
    patch.bpm && `${study.bpm} → ${patch.bpm} BPM`,
    patch.metronome && (patch.metronome.sound !== baseline.settings.metronome.sound
      ? metronomeSoundLabel(patch.metronome.sound, t) : t('tools.metronome')),
    patch.click !== undefined && t('metronome.click'),
    patch.backing !== undefined && t('study.backing'),
    patch.countIn !== undefined && t('songs.countIn'),
    patch.loop !== undefined && t('common.loop'),
  ].filter(Boolean).join(' · ');

  const persist = async () => {
    if (saving) return;
    const library = data.studies ?? [];
    const head = library.find(row => row.id === study.id);
    // A reset template has a tombstone and resolves back to its built-in revision.
    const current = head?.value ?? studyCollection(study.instrument, t).find(item => item.id === study.id);
    if (current?.revision !== study.revision) {
      showAppToast({ tone: 'danger', message: t('study.saveConflict') });
      return;
    }
    setSaving(true);
    try {
      const next = previous?.study ?? { ...study, ...patch };
      const restoreTemplate = previous && next.template && !library.some(row => row.revision === next.revision);
      const row = restoreTemplate ? deleteStudy(study.id, library) : reviseStudy(next, library);
      if (!await saveStudies([row], undefined, head?.revision ?? null)) {
        showAppToast({ tone: 'danger', message: t('study.saveFailed') });
        return;
      }
      const result = row.value?.kind === 'study' ? row.value : next;
      setSaved({ study: result, settings: previous?.settings ?? settings });
      setUndo(previous ? undefined : baseline);
      onSaved(result);
    } catch {
      showAppToast({ tone: 'danger', message: t('study.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  if (!dirty && !previous && customBpm === undefined && !saving) return null;
  return (
    <div className={styles.exerciseSave}>
      <span className={styles.saveSummary} aria-live="polite">
        {previous ? t('study.savedToExercise') : summary}
        {customBpm !== undefined && <span>{t(patch.bpm ? 'study.saveTempoHint' : 'study.tempoOverride', { bpm: customBpm })}</span>}
      </span>
      {(dirty || previous || saving) && (
        <button type="button" aria-disabled={saving} onClick={persist}
          className={`${styles.tbBtn} ${previous ? '' : styles.saveButton}`}>
          <span className="material-symbols-outlined" aria-hidden="true">{previous ? 'undo' : 'save'}</span>
          {t(saving ? 'common.saving' : previous ? 'common.undo' : 'study.saveToExercise')}
        </button>
      )}
    </div>
  );
}

import { useId, useMemo, useState } from 'react';
import { indexOrganization } from '../../domain/exerciseOrganization';
import { reviseStudy, validateStudy, type Study } from '../../domain/studies';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import { ExerciseFolderPicker } from './ExerciseOrganization';
import styles from './ExerciseOrganization.module.css';

const LAST_FOLDER = 'guitarist_tools_tab_exercise_folder';

function lastFolder() {
  try { return localStorage.getItem(LAST_FOLDER) ?? ''; }
  catch { return ''; }
}

export function CreateTabExerciseDialog({ study, part, close }: {
  study: Study; part: string; close: () => void;
}) {
  const { t } = useI18n();
  const { data, saveStudies } = usePractice();
  const form = useId();
  const folderSelectId = useId();
  const tab = study.tab!;
  const first = tab.bars[0]!;
  const start = first.barNumber ?? 1;
  const end = tab.bars.at(-1)!.barNumber ?? start + tab.bars.length - 1;
  const scope = tab.bars.length === 1
    ? t('tabs.barScopeSingle', { bar: start })
    : t('tabs.barScopeRange', { start, end });
  const instrument = t(study.instrument === 'bass' ? 'settings.workspace.bass' : 'settings.workspace.guitar');
  const [title, setTitle] = useState(() => {
    const section = tab.bars.some((bar, i) => i > 0 && bar.section?.trim())
      ? undefined
      : first.section?.trim();
    const name = [study.title, section].filter(Boolean).join(' · ');
    const suffix = ' · ' + scope;
    return name.slice(0, Math.max(0, 100 - suffix.length)).trimEnd() + suffix;
  });
  const [folder, setFolder] = useState(lastFolder);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const index = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const folderId = index.canonical.get(folder)?.id;
  const target = index.folders.find(item => item.id === folderId);
  const valid = useMemo(() => validateStudy(study), [study]);
  const save = async () => {
    if (!valid || saving || !title.trim()) return;
    setFailed(false);
    setSaving(true);
    const row = reviseStudy({ ...study, title: title.trim() }, data.studies);
    const ok = await saveStudies([row], target ? { action: 'assign', id: study.id, folderId: target.id } : undefined);
    if (!ok) {
      setFailed(true);
      setSaving(false);
      return;
    }
    try { localStorage.setItem(LAST_FOLDER, target?.id ?? ''); }
    catch { /* Remembering a preference is optional. */ }
    showAppToast({ tone: 'success', message: t('tabs.saved', { name: title.trim() }) });
    close();
  };

  return <ModalDialog open title={t('tabs.createExercise')} onClose={close} dismissible={!saving} footer={<>
    <Button disabled={saving} onClick={close}>{t('common.cancel')}</Button>
    <Button type="submit" form={form} variant="primary" disabled={!valid || !title.trim() || saving}>
      {t('common.save')}
    </Button>
  </>}>
    <div className={styles.stack}>
      <span className={styles.hint}>{part || instrument} · {scope}</span>
      <form id={form} className={styles.stack} onSubmit={event => { event.preventDefault(); void save(); }}>
        <label className={styles.field}>{t('builder.exerciseTitle')}
          <input type="text" autoFocus={typeof window !== 'undefined' && !window.matchMedia?.('(pointer: coarse)').matches} required maxLength={100} value={title} disabled={saving}
            onChange={event => setTitle(event.target.value)} />
        </label>
      </form>
      <label htmlFor={folderSelectId} className={styles.hint}>{t('ui.folderPath')}</label>
      <ExerciseFolderPicker selectId={folderSelectId} folders={index.folders} value={target?.id ?? ''} onChange={setFolder} disabled={saving} />
      {!tab.source && <span className={styles.hint}>{t('tabs.exerciseCopy')}</span>}
      {!valid && <p role="alert">{t('study.invalid')}</p>}
      {failed && <p role="alert">{t('study.saveFailed')}</p>}
    </div>
  </ModalDialog>;
}

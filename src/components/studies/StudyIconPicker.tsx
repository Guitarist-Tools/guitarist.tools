import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Study } from '../../domain/studies';
import { STUDY_ICONS, studyIcon, type StudyIcon } from '../../domain/studyIcons';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import { Button, ModalDialog } from '../ui/Primitives';
import { resolveStudyIconGridNextIndex } from './studyIconGrid';
import styles from './StudyIconPicker.module.css';

const ICON_LABEL_KEYS: Record<StudyIcon, TranslationKey> = {
  mist: 'study.icon.mist',
  graph_3: 'study.icon.graph_3',
  key_visualizer: 'study.icon.key_visualizer',
  tune: 'study.icon.tune',
  '360': 'study.icon.360',
  motion_mode: 'study.icon.motion_mode',
  tactic: 'study.icon.tactic',
  earthquake: 'study.icon.earthquake',
  music_note: 'study.icon.music_note',
  piano: 'study.icon.piano',
  grid_on: 'study.icon.grid_on',
  graphic_eq: 'study.icon.graphic_eq',
  album: 'stats.source.song',
};

interface Props {
  study: Study;
  onChange: (icon?: StudyIcon) => void;
}

export function StudyIconPicker({ study, onChange }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const label = (icon?: StudyIcon) => icon ? t(ICON_LABEL_KEYS[icon]) : t('study.autoIcon');
  const automatic = studyIcon({ ...study, icon: undefined });

  useEffect(() => {
    if (open) grid.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
  }, [open]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const options = [...event.currentTarget.querySelectorAll('button')];
    const index = options.indexOf(event.target as HTMLButtonElement);
    const next = resolveStudyIconGridNextIndex(event.key, index, options.length - 1);
    if (next === null) return;
    event.preventDefault();
    options[next]?.focus();
  }

  const choice = (icon?: StudyIcon) => (
    <button key={icon ?? 'auto'} type="button" aria-pressed={study.icon === icon}
      title={label(icon)} aria-label={icon ? label(icon) : undefined}
      onClick={() => { onChange(icon); setOpen(false); }}>
      <span className="material-symbols-outlined" aria-hidden="true">{icon ?? automatic}</span>
      {!icon && t('study.autoIcon')}
    </button>
  );

  return <>
    <div className={styles.field}>
      {t('study.icon')}
      <Button icon={studyIcon(study)} aria-label={t('study.icon')} aria-description={label(study.icon)}
        title={label(study.icon)} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="material-symbols-outlined" aria-hidden="true">expand_more</span>
      </Button>
    </div>
    <ModalDialog open={open} title={t('study.icon')} dialogClassName={styles.dialog} onClose={() => setOpen(false)}>
      <div className={styles.grid} ref={grid} onKeyDown={navigate}>
        {choice()}
        {STUDY_ICONS.map(choice)}
      </div>
    </ModalDialog>
  </>;
}

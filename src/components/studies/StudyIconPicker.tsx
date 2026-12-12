import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Study } from '../../domain/studies';
import { STUDY_ICONS, studyIcon, type StudyIcon } from '../../domain/studyIcons';
import { useI18n } from '../../i18n/useI18n';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './StudyIconPicker.module.css';

interface Props {
  study: Study;
  onChange: (icon?: StudyIcon) => void;
}

export function StudyIconPicker({ study, onChange }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const label = (icon?: StudyIcon) => icon?.replaceAll('_', ' ') ?? t('study.autoIcon');
  const automatic = studyIcon({ ...study, icon: undefined });

  useEffect(() => {
    if (open) grid.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
  }, [open]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const options = [...event.currentTarget.querySelectorAll('button')];
    const index = options.indexOf(event.target as HTMLButtonElement);
    const last = options.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = index - 1; break;
      case 'ArrowRight': next = index + 1; break;
      case 'ArrowUp': next = Math.max(0, index - 4); break;
      case 'ArrowDown': next = index === 0 ? 1 : index + 4; break;
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      default: return;
    }
    event.preventDefault();
    options[next]?.focus();
  }

  const choice = (icon?: StudyIcon) => (
    <button key={icon ?? 'auto'} type="button" aria-pressed={study.icon === icon}
      title={label(icon)} aria-label={label(icon)}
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

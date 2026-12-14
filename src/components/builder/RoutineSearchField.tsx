import type { ComponentProps } from 'react';
import { useI18n } from '../../i18n/useI18n';
import styles from './RoutineSwitcher.module.css';

export function RoutineSearchField(props: ComponentProps<'input'>) {
  const { t } = useI18n();
  return (
    <label className={styles.search}>
      <span className="material-symbols-outlined" aria-hidden="true">search</span>
      <input
        type="search"
        autoComplete="off"
        spellCheck={false}
        aria-label={t('builder.searchRoutines')}
        title={t('builder.searchRoutines')}
        placeholder={t('builder.routineSearchHint')}
        {...props}
      />
    </label>
  );
}

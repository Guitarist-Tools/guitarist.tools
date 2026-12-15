import type { Study } from '../../domain/studies';
import { moduleKinds, moduleLabels } from '../../domain/studyModules';
import { useI18n } from '../../i18n/useI18n';
import styles from './ModuleBadges.module.css';

export function ModuleBadges({ study, idFor }: { study: Study; idFor?: (kind: string) => string }) {
  const { t } = useI18n();
  const attached = moduleKinds.filter(kind => study[kind]);
  if (!attached.length) return null;
  return <span className={styles.badges} role="group" aria-label={t('study.materials')}>
    {attached.map(kind => <span key={kind} id={idFor?.(kind)} title={study[kind]?.title}>{t(moduleLabels[kind])}</span>)}
  </span>;
}

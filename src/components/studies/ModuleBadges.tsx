import type { Study } from '../../domain/studies';
import { moduleKinds, moduleLabels } from '../../domain/studyModules';
import { useI18n } from '../../i18n/useI18n';
import styles from './ModuleBadges.module.css';

export function ModuleBadges({ study, id }: { study: Study; id?: string }) {
  const { t } = useI18n();
  const attached = moduleKinds.filter(kind => study[kind]);
  if (attached.length < 2) return null;
  return <span id={id} className={styles.badges} role="group" aria-label={t('study.materials')}>
    {attached.map(kind => <span key={kind} title={study[kind]?.title}>{t(moduleLabels[kind])}</span>)}
  </span>;
}

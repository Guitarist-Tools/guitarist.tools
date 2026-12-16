import { useI18n } from '../../i18n/useI18n';
import type { TabSectionAnchor } from './TabBuilderToolbar';
import styles from './TabBuilder.module.css';

export interface MobileSectionNavigatorProps {
  readonly sections: readonly TabSectionAnchor[];
  readonly activeBarIndex: number;
  readonly onJumpToSection: (barIndex: number) => void;
}

/**
 * Resolves the index of the section governing `activeBarIndex` (the last section
 * whose `barIndex <= activeBarIndex`, falling back to `0`), or `-1` when empty.
 */
function resolveActiveSectionIndex(
  sections: readonly TabSectionAnchor[],
  activeBarIndex: number,
): number {
  if (sections.length === 0) return -1;
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    if (sections[i]!.barIndex <= activeBarIndex) {
      return i;
    }
  }
  return 0;
}

/**
 * Mobile section-navigation strip with previous/next steppers and a direct
 * jump dropdown inside the Playback drawer. Renders only when the active tab
 * defines at least one named section.
 */
export function MobileSectionNavigator({
  sections,
  activeBarIndex,
  onJumpToSection,
}: MobileSectionNavigatorProps) {
  const { t } = useI18n();
  const activeIdx = resolveActiveSectionIndex(sections, activeBarIndex);
  if (activeIdx < 0) return null;

  const activeSection = sections[activeIdx]!;
  const prevSection = activeIdx > 0 ? sections[activeIdx - 1] : null;
  const nextSection = activeIdx < sections.length - 1 ? sections[activeIdx + 1] : null;

  return (
    <div
      className={styles.mobileSectionBar}
      role="group"
      aria-label={t('tabStrip.sectionLabel')}
      data-mobile-section-nav="true"
    >
      <button
        type="button"
        className={`${styles.tbBtn} ${styles.mobileSectionStepBtn}`}
        disabled={!prevSection}
        aria-label={t('tabStrip.prevSectionAria')}
        title={
          prevSection
            ? `${t('tabStrip.prevSectionAria')}: ${prevSection.label}`
            : t('tabStrip.prevSectionAria')
        }
        onClick={() => prevSection && onJumpToSection(prevSection.barIndex)}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          chevron_left
        </span>
      </button>

      <select
        className={styles.mobileSectionSelect}
        value={activeSection.barIndex}
        aria-label={t('tabStrip.jumpSectionAria')}
        onChange={(e) => onJumpToSection(Number(e.target.value))}
      >
        {sections.map((sec) => (
          <option key={`${sec.barIndex}-${sec.label}`} value={sec.barIndex}>
            {t('tabStrip.barNumberInline', { label: sec.label, bar: sec.barNumber })}
          </option>
        ))}
      </select>

      <button
        type="button"
        className={`${styles.tbBtn} ${styles.mobileSectionStepBtn}`}
        disabled={!nextSection}
        aria-label={t('tabStrip.nextSectionAria')}
        title={
          nextSection
            ? `${t('tabStrip.nextSectionAria')}: ${nextSection.label}`
            : t('tabStrip.nextSectionAria')
        }
        onClick={() => nextSection && onJumpToSection(nextSection.barIndex)}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          chevron_right
        </span>
      </button>
    </div>
  );
}

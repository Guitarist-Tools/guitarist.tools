import type { ReactNode } from 'react';
import { useIsPhone } from '../../hooks/useIsPhone';
import styles from './MobileDisclosure.module.css';

export interface MobileDisclosureProps {
  /** Short, scannable trigger label shown on phone viewports (never contains heading elements). */
  label: string;
  /** Optional compact status or count pill displayed next to the label (e.g. "4 options", "+25 ms"). */
  summaryHint?: string;
  /** Material icon name or custom icon shown alongside the label. */
  icon?: ReactNode;
  /** Whether the disclosure starts expanded on phone (defaults to `false`). */
  defaultOpen?: boolean;
  /** Optional extra className on the `<details>` container when rendered on phone. */
  className?: string;
  children: ReactNode;
}

/**
 * Progressive disclosure wrapper optimized for phone screens (`<= 640px`).
 *
 * On desktop and tablet viewports (`> 640px`), renders `children` directly with zero wrapper chrome.
 * On phone viewports, collapses secondary actions/options inside a semantic `<details>` element
 * so essential information stays above the fold and extra controls expand on demand.
 */
export function MobileDisclosure({
  label,
  summaryHint,
  icon,
  defaultOpen = false,
  className = '',
  children,
}: MobileDisclosureProps) {
  const isPhone = useIsPhone();

  if (!isPhone) {
    return <>{children}</>;
  }

  return (
    <details className={`${styles.disclosure} ${className}`} open={defaultOpen || undefined}>
      <summary className={styles.summary}>
        <span className={`material-symbols-outlined ${styles.chevron}`} aria-hidden="true">
          expand_more
        </span>
        {typeof icon === 'string' ? (
          <span className={`material-symbols-outlined ${styles.leadIcon}`} aria-hidden="true">
            {icon}
          </span>
        ) : icon}
        <span className={styles.label}>{label}</span>
        {summaryHint && <span className={styles.hint}>{summaryHint}</span>}
      </summary>
      <div className={styles.content}>{children}</div>
    </details>
  );
}

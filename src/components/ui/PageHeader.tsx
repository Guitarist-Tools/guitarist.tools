import type { ReactNode } from 'react';
import styles from './PageHeader.module.css';

interface PageHeaderProps {
  readonly title: string;
  readonly subtitle: string;
  readonly leading?: ReactNode;
  readonly badges?: ReactNode;
  readonly actions?: ReactNode;
  readonly stackActionsOnPhone?: boolean;
}

export function PageHeader({
  title,
  subtitle,
  leading,
  badges,
  actions,
  stackActionsOnPhone,
}: PageHeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.heading}>
        {leading}
        <h1>{title}</h1>
        {badges}
      </div>
      <p className={styles.subtitle}>{subtitle}</p>
      {actions && (
        <div className={stackActionsOnPhone ? styles.stackedActions : styles.actions}>
          {actions}
        </div>
      )}
    </header>
  );
}

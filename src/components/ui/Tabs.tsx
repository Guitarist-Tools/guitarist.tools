import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { scrollElementIntoHorizontalContainer } from '../../utils/scrollIntoContainer';
import styles from './Tabs.module.css';

export interface TabOption<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly icon?: string;
}

export interface TabsProps<T extends string> {
  readonly ariaLabel: string;
  readonly tabs: readonly TabOption<T>[];
  readonly activeTab: T;
  readonly onChange: (nextTab: T) => void;
  /**
   * - `automatic`: arrow keys move focus and immediately select the focused tab.
   * - `manual`: arrow keys move focus; Enter/Space/click activates the tab (preferred when switching
   *   tabs starts media/audio hardware or updates URL history).
   */
  readonly activationMode?: 'automatic' | 'manual';
  readonly children: ReactNode;
}

function resolveNextTabIndex(
  key: string,
  currentIndex: number,
  total: number,
  isRtl: boolean,
): number | null {
  if (total <= 0) return null;
  const forwardKey = isRtl ? 'ArrowLeft' : 'ArrowRight';
  const backwardKey = isRtl ? 'ArrowRight' : 'ArrowLeft';

  if (key === forwardKey) return (currentIndex + 1) % total;
  if (key === backwardKey) return (currentIndex - 1 + total) % total;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  return null;
}

function scrollTabIntoView(
  tablist: HTMLDivElement | null,
  button: HTMLButtonElement | undefined,
): void {
  // Clear `--tab-fade-size` (2.5rem / 40px) so newly revealed tabs sit outside edge fade masks.
  scrollElementIntoHorizontalContainer(tablist, button ?? null, 40);
}

function useTabOverflowFade(scrollerRef: RefObject<HTMLDivElement | null>, tabCount: number): void {
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof IntersectionObserver === 'undefined') return;
    if (
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('animation-timeline', 'scroll()')
    ) {
      return;
    }

    const first = scroller.firstElementChild;
    const last = scroller.lastElementChild;
    const moreStartClass = styles.tablistMoreStart;
    const moreEndClass = styles.tablistMoreEnd;
    if (!first || !last || !moreStartClass || !moreEndClass) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          const isOverflowed = intersectionRatio < 1;
          if (target === first) scroller.classList.toggle(moreStartClass, isOverflowed);
          if (target === last) scroller.classList.toggle(moreEndClass, isOverflowed);
        }
      },
      { root: scroller, threshold: 1, rootMargin: '1px' },
    );

    observer.observe(first);
    if (last !== first) observer.observe(last);

    return () => {
      observer.disconnect();
      scroller.classList.remove(moreStartClass, moreEndClass);
    };
  }, [scrollerRef, tabCount]);
}

/**
 * Accessible horizontal tab bar with single-row scrolling, scroll-fade overflow hints
 * (with IntersectionObserver fallback), roving tabindex, and non-color active indicator.
 */
export function Tabs<T extends string>({
  ariaLabel,
  tabs,
  activeTab,
  onChange,
  activationMode = 'automatic',
  children,
}: TabsProps<T>) {
  const baseId = useId();
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const getTabDomId = (id: T) => `${baseId}-tab-${id}`;

  useEffect(() => {
    scrollTabIntoView(tablistRef.current, tabRefs.current.get(activeTab));
  }, [activeTab]);

  useTabOverflowFade(tablistRef, tabs.length);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const isRtl =
      tablistRef.current !== null && getComputedStyle(tablistRef.current).direction === 'rtl';
    const nextIndex = resolveNextTabIndex(event.key, currentIndex, tabs.length, isRtl);
    if (nextIndex === null) return;

    event.preventDefault();
    const targetTab = tabs[nextIndex];
    if (!targetTab) return;

    const targetButton = tabRefs.current.get(targetTab.id);
    targetButton?.focus({ preventScroll: true });
    scrollTabIntoView(tablistRef.current, targetButton);
    if (activationMode === 'automatic') onChange(targetTab.id);
  };

  return (
    <div className={styles.tabsRoot}>
      <div className={styles.tablistBar}>
        <div ref={tablistRef} className={styles.tablist} role="tablist" aria-label={ariaLabel}>
          {tabs.map((tab, index) => {
            const isSelected = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                ref={(node) => {
                  if (node) tabRefs.current.set(tab.id, node);
                  else tabRefs.current.delete(tab.id);
                }}
                type="button"
                id={getTabDomId(tab.id)}
                role="tab"
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                className={styles.tab}
                onClick={() => onChange(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
              >
                {tab.icon && (
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {tab.icon}
                  </span>
                )}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className={styles.panel} role="tabpanel" aria-labelledby={getTabDomId(activeTab)}>
        <div className={styles.panelInner}>{children}</div>
      </div>
    </div>
  );
}

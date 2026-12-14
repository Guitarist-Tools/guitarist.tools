import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import { useViewportClearanceMaxHeight } from '../../utils/useViewportClearanceMaxHeight';
import {
  computeActiveSettingsSection,
  createScrollspyScheduler,
  SETTINGS_SECTION_IDS,
  type SettingsSectionId,
  type SettingsSectionTarget,
} from './settingsScrollspy';
import styles from './SettingsSections.module.css';

const sectionIds = SETTINGS_SECTION_IDS;
type SectionId = SettingsSectionId;

function sectionTargets(
  nav: HTMLElement,
  trigger: HTMLButtonElement,
  subheading?: HTMLElement | null,
): SettingsSectionTarget[] {
  const headings = sectionIds.flatMap((id) => {
    const title = document.getElementById(`settings-${id}`);
    if (!title) return [];
    const heading = subheading && title.parentElement?.contains(subheading) ? subheading : title;
    return [{ id, heading }];
  });
  const stickyTop = Number.parseFloat(window.getComputedStyle(nav).top) || 0;
  const inset = trigger.offsetHeight ? stickyTop + nav.offsetHeight + 8 : 20;
  const end = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  // Reserve separate stops for short groups near the end of the page. Otherwise
  // both AI and Data can land at the scroll limit and AI never becomes current.
  const spacing = headings.length > 0 ? Math.min(96, window.innerHeight / 8, end / headings.length) : 0;
  return headings.map(({ id, heading }, i) => {
    const natural = window.scrollY + heading.getBoundingClientRect().top - inset;
    const latest = end - (headings.length - i - 1) * spacing;
    const top = Math.min(natural, latest);
    // Highlight as the heading approaches its stop, without requiring pixel-perfect scrolling.
    return { id, heading, natural, top, activeFrom: top - spacing / 2 };
  });
}

export function SettingsSections(content: Record<SectionId, ReactNode>) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const openGemini = useLocation().hash === '#gemini';
  const sections = sectionIds.filter((id) => content[id]);
  const sectionKey = sections.join(',');
  const [active, setActive] = useState<SectionId>('general');
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState({ ai: openGemini, data: false });
  const [prevOpenGemini, setPrevOpenGemini] = useState(openGemini);
  if (openGemini !== prevOpenGemini) {
    setPrevOpenGemini(openGemini);
    if (openGemini && !expanded.ai) {
      setExpanded((prev) => ({ ...prev, ai: true }));
    }
  }
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const groups = useRef<HTMLDivElement>(null);

  useViewportClearanceMaxHeight({
    active: menuOpen,
    scrollContainerRef: list,
    stickyHostRef: nav,
    gapPx: 12,
  });

  function positionSection(
    id: SectionId,
    options?: { subheading?: HTMLElement | null; moveFocus?: boolean },
  ) {
    const target = sectionTargets(nav.current!, trigger.current!, options?.subheading).find(
      (item) => item.id === id,
    );
    if (!target) return;
    if (options?.moveFocus) {
      target.heading.focus({ preventScroll: true });
    }
    window.scrollTo({ top: target.top, behavior: 'instant' });
  }

  // Tab import links directly to the key, below the desktop model manager.
  useLayoutEffect(() => {
    if (!openGemini) return;
    const heading = document.getElementById('gemini');
    if (!heading) return;
    positionSection('ai', { subheading: heading, moveFocus: true });
    if (typeof ResizeObserver === 'undefined' || !groups.current) return;
    // Native audio and model details can load after the initial jump. Keep the
    // link on target until the user scrolls or moves focus.
    let position = window.scrollY;
    const observer = new ResizeObserver(() => {
      if (document.activeElement !== heading || Math.abs(window.scrollY - position) > 1) {
        observer.disconnect();
        return;
      }
      positionSection('ai', { subheading: heading, moveFocus: true });
      position = window.scrollY;
    });
    observer.observe(groups.current);
    return () => observer.disconnect();
  }, [openGemini]);

  useLayoutEffect(() => {
    const groupList = groups.current;
    if (!groupList || !nav.current || !trigger.current) return;

    let disposed = false;

    function update() {
      if (!nav.current || !trigger.current) return;
      const next = computeActiveSettingsSection({
        targets: sectionTargets(nav.current, trigger.current),
        scrollY: window.scrollY,
        innerHeight: window.innerHeight,
        scrollHeight: document.documentElement.scrollHeight,
      });
      setActive(next);
    }

    const scheduler = createScrollspyScheduler(
      update,
      (cb) => window.requestAnimationFrame(cb),
      (id) => window.cancelAnimationFrame(id),
    );

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduler.schedule) : null;
    if (observer) {
      observer.observe(document.documentElement);
      if (document.body) observer.observe(document.body);
      if (groupList.parentElement) observer.observe(groupList.parentElement);
      for (const section of groupList.children) observer.observe(section);
    }
    window.addEventListener('scroll', scheduler.schedule, { passive: true });
    window.addEventListener('resize', scheduler.schedule);
    void document.fonts?.ready?.then(() => {
      if (!disposed) update();
    });
    update();
    return () => {
      disposed = true;
      scheduler.cancel();
      observer?.disconnect();
      window.removeEventListener('scroll', scheduler.schedule);
      window.removeEventListener('resize', scheduler.schedule);
    };
  }, [sectionKey]);

  useEffect(() => {
    if (!menuOpen) return;
    function closeOutside(event: Event) {
      if (!nav.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [menuOpen]);

  function jump(id: SectionId) {
    // Measure after expanding the destination so scrolling uses the new page height.
    flushSync(() => {
      if (isPhone && (id === 'ai' || id === 'data')) {
        setExpanded((prev) => ({ ...prev, [id]: true }));
      }
      setMenuOpen(false);
      setActive(id);
    });
    positionSection(id, { moveFocus: true });
  }

  function toggleCollapsible(id: 'ai' | 'data') {
    if (expanded[id]) {
      setExpanded((prev) => ({ ...prev, [id]: false }));
      return;
    }
    // Expand and scroll without pulling focus off the disclosure button onto <h2 tabIndex={-1}>.
    flushSync(() => {
      setExpanded((prev) => ({ ...prev, [id]: true }));
      setMenuOpen(false);
      setActive(id);
    });
    positionSection(id, { moveFocus: false });
  }

  return (
    <div className={styles.layout}>
      <nav
        ref={nav}
        className={styles.index}
        aria-label={t('settings.sections.label')}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && menuOpen) {
            event.preventDefault();
            setMenuOpen(false);
            trigger.current?.focus();
          }
        }}
      >
        <button
          ref={trigger}
          type="button"
          className={styles.trigger}
          aria-expanded={menuOpen}
          aria-controls="settings-index"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <span className="material-symbols-outlined" aria-hidden="true">toc</span>
          {t(`settings.sections.${active}`)}
          <span className="material-symbols-outlined" aria-hidden="true">
            {menuOpen ? 'expand_less' : 'expand_more'}
          </span>
        </button>
        <div ref={list} id="settings-index" className={styles.list}>
          {sections.map((id) => (
            <button
              type="button"
              key={id}
              aria-current={id === active ? 'location' : undefined}
              onClick={() => jump(id)}
            >
              {t(`settings.sections.${id}`)}
            </button>
          ))}
        </div>
      </nav>

      <div ref={groups} className={styles.groups}>
        {sections.map((id) => {
          const label = t(`settings.sections.${id}`);
          const collapsible = isPhone && (id === 'ai' || id === 'data');
          const open = !collapsible || expanded[id];
          return (
            <section key={id} aria-labelledby={`settings-${id}`}>
              <h2 id={`settings-${id}`} className={styles.heading} tabIndex={-1}>
                {collapsible ? (
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`settings-${id}-cards`}
                    onClick={() => toggleCollapsible(id)}
                  >
                    {label}
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {open ? 'expand_less' : 'expand_more'}
                    </span>
                  </button>
                ) : label}
              </h2>
              <div className={styles.cards} id={`settings-${id}-cards`} hidden={!open}>
                {content[id]}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

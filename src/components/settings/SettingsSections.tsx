import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useIsPhone } from '../../hooks/useIsPhone';
import { useI18n } from '../../i18n/useI18n';
import styles from './SettingsSections.module.css';

const sectionIds = ['general', 'instrument', 'audio', 'sync', 'ai', 'data'] as const;
type SectionId = (typeof sectionIds)[number];

function sectionTargets(nav: HTMLElement, trigger: HTMLButtonElement) {
  const headings = sectionIds.flatMap((id) => {
    const heading = document.getElementById(`settings-${id}`);
    return heading ? [{ id, heading }] : [];
  });
  const inset = trigger.offsetHeight ? nav.offsetHeight + 8 : 20;
  const end = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  // Reserve separate stops for short groups near the end of the page. Otherwise
  // both AI and Data can land at the scroll limit and AI never becomes current.
  const spacing = Math.min(96, end / headings.length);
  return headings.map(({ id, heading }, i) => {
    const natural = window.scrollY + heading.getBoundingClientRect().top - inset;
    const latest = end - (headings.length - i - 1) * spacing;
    const top = Math.min(natural, latest);
    // Highlight as the heading approaches its stop, without requiring pixel-perfect scrolling.
    return { id, heading, top, activeFrom: top - spacing / 2 };
  });
}

export function SettingsSections(content: Record<SectionId, ReactNode>) {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const sections = sectionIds.filter((id) => content[id]);
  const [active, setActive] = useState<SectionId>('general');
  const [menuOpen, setMenuOpen] = useState(false);
  const [expanded, setExpanded] = useState({ ai: false, data: false });
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const groups = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const groupList = groups.current!;

    function update() {
      if (document.documentElement.scrollHeight <= window.innerHeight) return;
      let current: SectionId = 'general';
      for (const { id, activeFrom } of sectionTargets(nav.current!, trigger.current!)) {
        if (activeFrom > window.scrollY) break;
        current = id;
      }
      setActive(current);
    }

    const observer = new ResizeObserver(update);
    for (const section of groupList.children) observer.observe(section);
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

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
    const target = sectionTargets(nav.current!, trigger.current!).find((item) => item.id === id);
    if (target) {
      target.heading.focus({ preventScroll: true });
      window.scrollTo({ top: target.top, behavior: 'instant' });
    }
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
        <div id="settings-index" className={styles.list}>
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
                    onClick={() => setExpanded((prev) => ({ ...prev, [id]: !open }))}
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

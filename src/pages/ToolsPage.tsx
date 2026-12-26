import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import { FretboardExplorer } from '../components/fretboard/FretboardExplorer';
import { MetronomeDeck } from '../components/metronome/MetronomeDeck';
import { ChromaticTuner } from '../components/tuner/ChromaticTuner';
import { Button, SegmentedControl } from '../components/ui/Primitives';
import { STUDIO_PANELS, type ToolsPanelId } from '../domain/exercisePrefs';
import { subdivisionForStudioNote, type StudioMetronomePattern } from '../domain/studioMetronome';
import { parseToolParam } from '../domain/toolsNav';
import { useIsPhone } from '../hooks/useIsPhone';
import { useI18n } from '../i18n/useI18n';
import { usePractice } from '../state/store';
import { useWorkspaceMode } from '../state/useWorkspaceMode';
import { releasePointerFocus } from '../utils/keyboardShortcuts';
import { PageHeader } from '../components/ui/PageHeader';
import styles from './ToolsPage.module.css';

export default function ToolsPage() {
  const { t } = useI18n();
  const isPhone = useIsPhone();
  const { data, setMetronomeSound, setMetronomeSubdivision, updateExercisePrefs } = usePractice();
  const mode = useWorkspaceMode();
  const [searchParams, setSearchParams] = useSearchParams();
  const tools = data.exercisePrefs.tools;

  const requestedPanel = parseToolParam(searchParams.get('tool'));
  const [prevRequestedPanel, setPrevRequestedPanel] = useState<ToolsPanelId | null>(requestedPanel);
  const [phonePanel, setPhonePanel] = useState<ToolsPanelId>(
    () => requestedPanel ?? 'tuner',
  );
  if (requestedPanel !== prevRequestedPanel) {
    setPrevRequestedPanel(requestedPanel);
    if (requestedPanel !== null) {
      setPhonePanel(requestedPanel);
    }
  }
  const activePhonePanel: ToolsPanelId = requestedPanel ?? phonePanel;

  const visiblePanels = isPhone
    ? [activePhonePanel]
    : requestedPanel && !tools.visiblePanels.includes(requestedPanel)
      ? [...tools.visiblePanels, requestedPanel]
      : tools.visiblePanels;

  useEffect(() => {
    if (!isPhone && requestedPanel) {
      document.getElementById(`studio-${requestedPanel}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [isPhone, requestedPanel]);

  const labels = {
    fretboard: mode.profile.enableExtendedScaleFamilies
      ? t('exercises.cat.fretboard')
      : mode.state.instrument === 'bass' ? t('tools.bassPatterns') : t('tools.cagedFretboard'),
    metronome: t('tools.metronome'),
    tuner: t('tools.tuner'),
  };

  const setStudioPattern = (metronomePattern: StudioMetronomePattern) => {
    if (metronomePattern.note !== tools.metronomePattern.note) {
      const shared = subdivisionForStudioNote(metronomePattern.note);
      if (shared) setMetronomeSubdivision(shared);
    }
    updateExercisePrefs('tools', { metronomePattern });
  };

  const togglePanel = (panel: ToolsPanelId) => {
    if (isPhone) {
      setPhonePanel(panel);
      if (isTauriRuntime() || searchParams.has('tool')) {
        const next = new URLSearchParams(searchParams);
        next.set('tool', panel);
        setSearchParams(next, { replace: true });
      }
      return;
    }
    const nextPanels = visiblePanels.includes(panel)
      ? visiblePanels.filter((id) => id !== panel)
      : [...visiblePanels, panel];
    updateExercisePrefs('tools', { visiblePanels: nextPanels });
    if (searchParams.has('tool')) {
      const next = new URLSearchParams(searchParams);
      next.delete('tool');
      setSearchParams(next, { replace: true });
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader
        title={t('tools.title')}
        subtitle={t('tools.subtitle')}
        stackActionsOnPhone
        actions={
          isPhone ? (
            <div className={styles.phoneSegmented}>
              <SegmentedControl<ToolsPanelId>
                ariaLabel={t('tools.title')}
                value={activePhonePanel}
                onChange={togglePanel}
                options={STUDIO_PANELS.map((panel) => ({
                  value: panel,
                  label: labels[panel],
                }))}
              />
            </div>
          ) : (
            <div className={styles.panelToggles} role="group" aria-label={t('tools.title')}>
              {STUDIO_PANELS.map((panel) => {
                const visible = visiblePanels.includes(panel);
                return (
                  <Button
                    key={panel}
                    size="sm"
                    variant={visible ? 'primary' : 'secondary'}
                    aria-pressed={visible}
                    aria-controls={visible ? `studio-${panel}` : undefined}
                    onClick={event => {
                      if (panel === 'metronome' && !visible) releasePointerFocus(event);
                      togglePanel(panel);
                    }}
                  >
                    {labels[panel]}
                  </Button>
                );
              })}
            </div>
          )
        }
      />

      {visiblePanels.length === 0 && <p className={styles.empty}>{t('tools.emptyLayout')}</p>}
      {visiblePanels.includes('fretboard') && (
        <section id="studio-fretboard" aria-label={labels.fretboard}>
          <FretboardExplorer />
        </section>
      )}

      {(visiblePanels.includes('metronome') || visiblePanels.includes('tuner')) && (
        <div className={styles.instruments}>
          {visiblePanels.includes('metronome') && (
            <section id="studio-metronome" aria-label={labels.metronome}>
              <MetronomeDeck
                title={labels.metronome}
                bpm={tools.metronomeBpm}
                studioPattern={tools.metronomePattern}
                onStudioPatternChange={setStudioPattern}
                subdivision={data.metronomeSubdivision}
                soundType={data.metronomeSound}
                accentSound={data.metronomeAccentSound}
                onBpmChange={(metronomeBpm) => updateExercisePrefs('tools', { metronomeBpm })}
                onSubdivisionChange={setMetronomeSubdivision}
                onSoundChange={setMetronomeSound}
              />
            </section>
          )}
          {visiblePanels.includes('tuner') && (
            <section id="studio-tuner" aria-label={labels.tuner}>
              <ChromaticTuner />
            </section>
          )}
        </div>
      )}
    </div>
  );
}

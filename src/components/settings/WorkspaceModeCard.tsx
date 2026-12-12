import type { FretCountOption, InstrumentFamily, PracticeProfileId } from '../../domain/modes/types';
import { resolveEffectiveFretCount } from '../../domain/modes/specs';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { Card, SegmentedControl } from '../ui/Primitives';
import settingsStyles from '../../pages/SettingsPage.module.css';

interface WorkspaceModeCardProps {
  /** Exposes the Guitar | Bass instrument selector once full bass DSP & drills are live. */
  readonly showInstrumentSelector?: boolean;
}

type FretSpanChoice = 'auto' | '22' | '24';

/**
 * Settings card controlling orthogonal Practice Mode (`Classic` | `Advanced`),
 * optional Instrument (`Guitar` | `Bass`), and Fretboard Span (`Auto` | `22` | `24`).
 */
export function WorkspaceModeCard({ showInstrumentSelector = false }: WorkspaceModeCardProps) {
  const { t } = useI18n();
  const { data, setWorkspaceInstrument, setPracticeProfile, setFretCountOverride } = usePractice();
  const mode = useWorkspaceMode();

  const autoFretCount = resolveEffectiveFretCount(mode.state, data.guitarTuning);
  const fretChoice: FretSpanChoice =
    data.fretCountOverride === 22 ? '22' : data.fretCountOverride === 24 ? '24' : 'auto';

  const handleFretChoice = (next: FretSpanChoice) => {
    const parsed: FretCountOption | undefined = next === 'auto' ? undefined : (Number(next) as FretCountOption);
    setFretCountOverride(parsed);
  };

  return (
    <Card className={settingsStyles.section}>
      <div>
        <h3 className={settingsStyles.sectionTitle}>{t('settings.workspace.title')}</h3>
        <p className={settingsStyles.sectionSub}>
          {mode.state.profile === 'advanced' ? t('settings.workspace.advancedSub') : t('settings.workspace.sub')}
        </p>
      </div>

      {showInstrumentSelector && (
        <div className={settingsStyles.rowBetween}>
          <span className={settingsStyles.sectionSub}>{t('settings.workspace.instrument')}</span>
          <SegmentedControl<InstrumentFamily>
            ariaLabel={t('settings.workspace.instrument')}
            value={mode.state.instrument}
            onChange={setWorkspaceInstrument}
            options={[
              { value: 'guitar', label: t('settings.workspace.guitar') },
              { value: 'bass', label: t('settings.workspace.bass') },
            ]}
          />
        </div>
      )}

      <div className={settingsStyles.rowBetween}>
        <span className={settingsStyles.sectionSub}>{t('settings.workspace.profile')}</span>
        <SegmentedControl<PracticeProfileId>
          ariaLabel={t('settings.workspace.profile')}
          value={mode.state.profile}
          onChange={setPracticeProfile}
          options={[
            { value: 'classic', label: t('settings.workspace.classic') },
            { value: 'advanced', label: t('settings.workspace.advanced') },
          ]}
        />
      </div>

      <div className={settingsStyles.rowBetween}>
        <span className={settingsStyles.sectionSub}>{t('settings.workspace.frets')}</span>
        <SegmentedControl<FretSpanChoice>
          ariaLabel={t('settings.workspace.frets')}
          value={fretChoice}
          onChange={handleFretChoice}
          options={[
            {
              value: 'auto',
              label: t('settings.workspace.fretsAuto', { count: autoFretCount }),
            },
            { value: '22', label: '22' },
            { value: '24', label: '24' },
          ]}
        />
      </div>
    </Card>
  );
}

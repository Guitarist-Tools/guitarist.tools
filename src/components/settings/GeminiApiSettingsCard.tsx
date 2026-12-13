import { useId, useState, type FormEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { Badge, Button, Card } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import styles from '../../pages/SettingsPage.module.css';

/**
 * Manages the user's local Gemini API key used by Voice Routine Specification
 * and visual PDF tab importing. Stored strictly locally (localStorage / Desktop practice.json).
 */
export function GeminiApiSettingsCard() {
  const { t } = useI18n();
  const { data, setGeminiApiKey } = usePractice();
  const [draft, setDraft] = useState(data.geminiApiKey ?? '');
  const [isVisible, setIsVisible] = useState(false);

  const inputId = useId();
  const helpId = useId();

  const savedKey = data.geminiApiKey?.trim() ?? '';
  const isConfigured = savedKey.length > 0;
  const hasChanges = draft.trim() !== savedKey;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = draft.trim();
    setGeminiApiKey(cleaned);
    setDraft(cleaned);
    showAppToast({
      tone: 'success',
      message: cleaned ? t('settings.gemini.savedToast') : t('settings.gemini.removedToast'),
    });
  };

  const handleClear = () => {
    setDraft('');
    setGeminiApiKey('');
    showAppToast({ tone: 'success', message: t('settings.gemini.clearedToast') });
  };

  return (
    <Card className={styles.section}>
      <div className={styles.rowBetween}>
        <div>
          <h3 id="gemini" tabIndex={-1} className={styles.sectionTitle}>
            {t('settings.gemini.title')}
          </h3>
          <p id={helpId} className={styles.sectionSub}>
            {t('settings.gemini.sub')}
          </p>
        </div>
        <Badge tone={isConfigured ? 'success' : 'neutral'}>
          {isConfigured ? t('common.configured') : t('common.notSet')}
        </Badge>
      </div>

      <form className={styles.apiKeyForm} aria-labelledby="gemini" onSubmit={handleSubmit}>
        <div className={styles.apiKeyField}>
          <label htmlFor={inputId} className={styles.apiKeyLabel}>
            {t('settings.gemini.apiKey')}
          </label>
          <div className={styles.apiKeyRow}>
            <input
              id={inputId}
              name="geminiApiKey"
              type={isVisible ? 'text' : 'password'}
              value={draft}
              data-unsaved={hasChanges || undefined}
              onChange={(e) => setDraft(e.target.value)}
              aria-describedby={helpId}
              autoComplete="current-password"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              placeholder={t('settings.gemini.placeholder')}
              className={`${styles.apiKeyInput} mono-tabular`}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={isVisible ? 'visibility_off' : 'visibility'}
              aria-pressed={isVisible}
              onClick={() => setIsVisible((prev) => !prev)}
            >
              {isVisible ? t('common.hide') : t('common.show')}
              <span className="sr-only"> {t('settings.gemini.apiKey')}</span>
            </Button>
            <Button type="submit" variant="primary" size="sm" icon="save" disabled={!hasChanges}>
              {t('settings.gemini.saveKey')}
            </Button>
            {isConfigured && (
              <Button type="button" variant="ghost" size="sm" icon="delete" onClick={handleClear}>
                {t('common.clear')}
              </Button>
            )}
          </div>
        </div>
      </form>
    </Card>
  );
}

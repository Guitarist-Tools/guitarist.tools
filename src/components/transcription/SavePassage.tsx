import { useState } from 'react';
import { duplicateStudy, reviseStudy, validateStudy, type TabMaterial } from '../../domain/studies';
import { downloadTextFile, exportTabDocumentToMusicXml } from '../../domain/tabExporters';
import { passageDocument, passageStudy } from '../../domain/transcription';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { showAppToast } from '../ui/AppToast';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './Transcription.module.css';

export function SavePassage({tab, title, close}: {tab:TabMaterial; title:string; close:()=>void}) {
  const { t } = useI18n();
  const { data, saveStudies } = usePractice();
  const { upsertTab } = useTabLibrary();
  const [name, setName] = useState(title);
  const [target, setTarget] = useState('material');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    const copy = duplicateStudy(tab, name.trim());
    setPending(true);
    try {
      if (target === 'xml') {
        const file = copy.title.replace(/[^\p{L}\p{N} ._-]/gu, '_') + '.musicxml';
        downloadTextFile(file, exportTabDocumentToMusicXml(passageDocument(copy)), 'application/vnd.recordare.musicxml+xml');
      } else if (target === 'tab') {
        upsertTab(passageDocument(copy));
      } else {
        const item = target === 'exercise' ? passageStudy(copy) : copy;
        if (item.kind === 'study' && !validateStudy(item)) throw new Error('Invalid study');
        if (!await saveStudies([reviseStudy(item, data.studies)])) throw new Error('Save failed');
      }
      if (target !== 'xml') showAppToast({tone:'success', message: t('tabs.saved', {name:copy.title})});
      close();
    } catch {
      setFailed(true);
      setPending(false);
    }
  };
  return <ModalDialog open title={t('transcription.save')} onClose={close} footer={<>
    <Button disabled={pending} onClick={close}>{t('common.cancel')}</Button>
    <Button variant="primary" disabled={pending || !name.trim()} onClick={() => void save()}>
      {t(target === 'xml' ? 'common.export' : 'common.save')}
    </Button>
  </>}>
    <div className={styles.stack}>
      <label className={styles.field}>{t('tabs.titleInput')}
        <input value={name} maxLength={200} onChange={e => setName(e.target.value)} />
      </label>
      <label className={styles.field}>{t('transcription.destination')}
        <select value={target} onChange={e => setTarget(e.target.value)}>
          <option value="material">{t('study.materials')}</option>
          <option value="exercise">{t('study.new')}</option>
          <option value="tab">{t('tabs.myTabs')}</option>
          <option value="xml">MusicXML</option>
        </select>
      </label>
      {failed && <p role="alert">{t('study.saveFailed')}</p>}
    </div>
  </ModalDialog>;
}

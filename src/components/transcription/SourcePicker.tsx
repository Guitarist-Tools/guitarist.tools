import { useEffect, useRef, useState } from 'react';
import { isTauriRuntime } from '../../audio/nativeRhythmBridge';
import { useI18n } from '../../i18n/useI18n';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import {
  importTranscriptionWav, loadTranscriptionAudio, RecordingDurationError, RecordingStorageError,
  type TranscriptionAudio, type TranscriptionRelink, type TranscriptionSource,
} from '../../tracks/transcriptionAudio';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import { Button } from '../ui/Primitives';
import styles from './SourcePicker.module.css';

interface Props {
  onLoad: (audio: TranscriptionAudio) => void;
  relink?: TranscriptionRelink;
}

function SongPicker({ disabled, onSelect }: { disabled: boolean; onSelect: (source: TranscriptionSource) => void }) {
  const { t } = useI18n();
  const { extractedJobs, isLoading, engineError, refresh } = useAvailableSongs(true);
  const [jobId, setJobId] = useState('');
  const [stemId, setStemId] = useState('');
  const job = extractedJobs.find(item => item.id === jobId);
  if (isLoading) return <span role="status">{t('songs.loadingLibrary')}</span>;
  if (engineError) return <>
    <span role="alert">{t('songs.engineError')}</span>
    <Button size="sm" onClick={() => void refresh()}>{t('common.retry')}</Button>
  </>;
  if (!extractedJobs.length) return <span>{t('ui.noStems')}</span>;
  return <>
    <label>{t('stats.cat.songs')}
      <select value={jobId} disabled={disabled} onChange={e => { setJobId(e.target.value); setStemId(''); }}>
        <option value="" disabled>{t('builder.chooseSong')}</option>
        {extractedJobs.map(item => {
          const { title, artist } = getTrackDisplayMetadata(item);
          return <option key={item.id} value={item.id}>{[artist, title].filter(Boolean).join(' · ')}</option>;
        })}
      </select>
    </label>
    {job && <>
      <label>{t('transcription.stem')}
        <select value={stemId} disabled={disabled} onChange={e => setStemId(e.target.value)}>
          <option value="">{t('builder.fullSong')}</option>
          {job.stems.map(stem => <option key={stem.id} value={stem.id}>{stem.label}</option>)}
        </select>
      </label>
      <Button disabled={disabled} onClick={() => {
        const { title } = getTrackDisplayMetadata(job);
        const stem = job.stems.find(item => item.id === stemId);
        onSelect({ kind: 'song', jobId, stemId: stemId || null, name: stem ? title + ' · ' + stem.label : title });
      }}>{t('songs.open')}</Button>
    </>}
  </>;
}

export function SourcePicker({ onLoad, relink }: Props) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'transcription.storageError' | 'transcription.audioError' | 'transcription.mismatch'>();
  useEffect(() => () => active.current?.abort(), []);

  const open = async (item: File | TranscriptionSource) => {
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setError(undefined);
    setBusy(true);
    try {
      const audio = item instanceof File
        ? await importTranscriptionWav(item, controller.signal, relink)
        : await loadTranscriptionAudio(item, controller.signal, relink?.duration);
      if (!controller.signal.aborted) onLoad(audio);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof RecordingDurationError ? 'transcription.mismatch'
          : err instanceof RecordingStorageError ? 'transcription.storageError' : 'transcription.audioError');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return <div className={styles.picker}>
    <input type="file" hidden accept=".wav,audio/wav,audio/x-wav" ref={input} onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) void open(file);
    }} />
    <Button variant="primary" icon="upload" disabled={busy} onClick={() => input.current?.click()}>
      {t(relink ? 'transcription.relinkWav' : 'transcription.importWav')}
    </Button>
    {isTauriRuntime() && <SongPicker disabled={busy} onSelect={open} />}
    {busy && <span role="status">{t('ui.importing')}</span>}
    {error && <span role="alert">{t(error)}</span>}
  </div>;
}

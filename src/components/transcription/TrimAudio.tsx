import { useEffect, useRef, useState } from 'react';
import { getSharedAudioContext, unlockAudioContextSynchronously } from '../../audio/audioContext';
import { clipProject, fitsClip, validProject, type Transcription } from '../../domain/transcription';
import type { TranslationKey } from '../../i18n/locales/en';
import { useI18n } from '../../i18n/useI18n';
import {
  deleteTranscriptionAudio, isTranscriptionSource, recordingBytes, RecordingStorageError,
  storeClip, type TranscriptionAudio,
} from '../../tracks/transcriptionAudio';
import { trimWav } from '../../tracks/trimWav';
import { downloadBlobFile } from '../../utils/blobDownload';
import { Button, ModalDialog } from '../ui/Primitives';
import { time } from './locationsModel';
import styles from './Transcription.module.css';

export type SaveClip = (next: Transcription, audio: TranscriptionAudio) => boolean;

function parseMargin(raw: string): number | null {
  if (!raw.trim()) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function TrimAudio({project, buffer, save, close}: {
  project: Transcription; buffer: AudioBuffer; save: SaveClip; close: () => void;
}) {
  const {t} = useI18n();
  const [original] = useState(project);
  const {source, duration, passages, active} = original;
  const passage = passages[active]!;
  const [before, setBefore] = useState(String(Math.min(2,passage.start).toFixed(3)));
  const [after, setAfter] = useState(String(Math.min(2,duration-passage.end).toFixed(3)));
  const beforeSec = parseMargin(before);
  const afterSec = parseMargin(after);
  const marginsValid = beforeSec !== null && afterSec !== null;
  const start = Math.max(0, passage.start - (beforeSec ?? 0));
  const end = Math.min(duration, passage.end + (afterSec ?? 0));
  const outside = marginsValid && !fitsClip(original, start, end);
  const [preferCopy, setPreferCopy] = useState(() => !fitsClip(
    original,
    Math.max(0, passage.start - Math.min(2, passage.start)),
    Math.min(duration, passage.end + Math.min(2, duration - passage.end)),
  ));
  const copy = outside || preferCopy;
  const [title,setTitle] = useState((original.title + ' · ' + (passage.name || time(passage.start))).slice(0,200));
  const [error, setError] = useState<TranslationKey>();
  const [busy,setBusy] = useState(false);
  const [preview, setPreview] = useState<AudioBufferSourceNode>();
  const mounted = useRef(true);
  const stale = project.passages !== original.passages || project.source !== original.source
    || project.markers !== original.markers || project.active !== active;
  const whole = marginsValid && start === 0 && end === duration;
  const invalid = stale || busy || !marginsValid || !Number.isFinite(end - start);
  const suggested = (copy ? title.trim() : passage.name || original.title) || original.title;
  const filename = suggested.replace(/[^\p{L}\p{N} ._-]/gu, '_') + '-clip.wav';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => {
    if (preview) {
      preview.onended = null;
      try {
        preview.stop();
      } catch {
        // Ignore InvalidStateError if preview playback already ended.
      }
      preview.disconnect();
    }
  }, [preview]);

  function listen() {
    if (preview) return setPreview(undefined);
    const clipEnd = Math.min(end, buffer.duration);
    if (clipEnd <= start) return;
    const ctx = getSharedAudioContext();
    unlockAudioContextSynchronously(ctx);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    node.onended = () => setPreview(undefined);
    try {
      node.start(0, start, clipEnd - start);
      setError(undefined);
      setPreview(node);
    } catch {
      node.onended = null;
      node.disconnect();
      setPreview(undefined);
      setError('transcription.audioError');
    }
  }

  async function apply(exportOnly: boolean) {
    if (invalid || source.kind !== 'wav') return;
    setPreview(undefined);
    setBusy(true);
    setError(undefined);
    let pending: TranscriptionAudio | undefined;
    try {
      const bytes = await recordingBytes(source.id);
      const clip = trimWav(bytes,start,end);
      if (!mounted.current) return;
      if (exportOnly) return downloadBlobFile(new Blob([clip.bytes], { type: 'audio/wav' }), filename, 10_000);
      pending = await storeClip(clip.bytes,filename);
      if (!mounted.current) return;
      // decodeAudioData may resample the last frame. Preserve a passage ending at EOF.
      const next = clipProject(original,pending.source,clip.start,
        end === duration ? duration : clip.end,copy,copy ? title.trim() : original.title);
      if (!validProject(next,isTranscriptionSource)) throw new Error('Invalid clip');
      if (!save(next,pending)) return setError('study.stale');
      pending = undefined;
      close();
    } catch (err) {
      setError(err instanceof RecordingStorageError ? 'transcription.storageError' : 'transcription.trimError');
    } finally {
      if (pending) await deleteTranscriptionAudio(pending.source).catch(() => {});
      if (mounted.current) setBusy(false);
    }
  }

  return <ModalDialog open title={t('transcription.trim')} dismissible={!busy} onClose={() => {if (!busy) close();}}
    footer={<>
      <Button disabled={busy} onClick={close}>{t('common.cancel')}</Button>
      <Button variant={copy ? 'primary' : 'danger'} disabled={invalid || whole || (copy && !title.trim())}
        onClick={() => void apply(false)}>
        {t(busy ? 'common.loading' : copy ? 'transcription.saveClip' : 'transcription.replace')}
      </Button>
    </>}>
    <div className={styles.stack}>
      <strong>{passage.name || t('transcription.passage') + ' ' + (active+1)} · {time(passage.start)} – {time(passage.end)}</strong>
      <div className={styles.fieldGrid}>
        <label className={styles.field}>
          <span>{t('transcription.before')}</span>
          <input type="number" min="0" max={passage.start} step="0.001" disabled={busy} value={before}
            onChange={e => {setPreview(undefined); setBefore(e.target.value);}}/>
        </label>
        <label className={styles.field}>
          <span>{t('transcription.after')}</span>
          <input type="number" min="0" max={duration-passage.end} step="0.001" disabled={busy} value={after}
            onChange={e => {setPreview(undefined); setAfter(e.target.value);}}/>
        </label>
      </div>
      <div className={styles.clip} aria-hidden="true">
        <span style={{left:start/duration*100+'%',width:(end-start)/duration*100+'%'}}/>
        <b style={{left:passage.start/duration*100+'%',width:(passage.end-passage.start)/duration*100+'%'}}/>
      </div>
      <output>{time(start)} – {time(end)} · {time(end-start)}</output>
      <div className={styles.row}>
        <Button size="sm" icon={preview ? 'stop' : 'play_arrow'} disabled={invalid} onClick={listen}>
          {t(preview ? 'common.stop' : 'transcription.preview')}
        </Button>
        <Button size="sm" disabled={invalid} icon="download" onClick={() => void apply(true)}>{t('transcription.download')}</Button>
      </div>
      <label className={styles.field}>{t('transcription.destination')}
        <select disabled={busy} value={copy ? 'copy' : 'replace'}
          onChange={e => setPreferCopy(e.target.value === 'copy')}>
          <option value="replace" disabled={outside}>{t('transcription.replace')}</option>
          <option value="copy">{t('transcription.newClip')}</option>
        </select>
      </label>
      {copy && <label className={styles.field}>{t('transcription.clipName')}
        <input value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)}/>
      </label>}
      <p className={styles.muted}>{t(copy ? 'transcription.newClipInfo' : 'transcription.replaceInfo')}</p>
      {(whole || outside) && <p role="status">{t(whole ? 'transcription.noTrim' : 'transcription.outside')}</p>}
      {(error || stale) && <p role="alert">{t(stale ? 'study.stale' : error!)}</p>}
    </div>
  </ModalDialog>;
}

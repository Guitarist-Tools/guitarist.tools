import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  completion, newTranscription, validProject, type Transcription as Project, type TranscriptionRecord,
} from '../../domain/transcription';
import { useI18n } from '../../i18n/useI18n';
import { usePractice } from '../../state/store';
import { useTabLibrary, verifyTranscriptionAudio } from '../../state/tabLibraryDb';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import {
  deleteTranscriptionAudio, isTranscriptionSource, loadTranscriptionAudio,
  type TranscriptionAudio, type TranscriptionSource,
} from '../../tracks/transcriptionAudio';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import { PageHeader } from '../ui/PageHeader';
import { showAppToast } from '../ui/AppToast';
import { SourcePicker } from './SourcePicker';
import { Workspace } from './Workspace';
import type { SaveClip } from './TrimAudio';
import styles from './Transcription.module.css';

const route = '/exercises?transcription';

export default function Transcription({id}: {id: string}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data } = usePractice();
  const { instrument } = useWorkspaceMode();
  const { library, isLoaded, commit } = useTabLibrary();
  const [remove, setRemove] = useState<Project>();
  const [loaded, setLoaded] = useState<{id: string; audio: TranscriptionAudio}>();
  const [prevId, setPrevId] = useState(id);
  if (prevId !== id) {
    setPrevId(id);
    if (loaded && loaded.id !== id) setLoaded(undefined);
  }
  const records = library.transcriptions;
  const projects = useMemo(() => Array.isArray(records) ? records.filter((record): record is Project =>
    validProject(record, isTranscriptionSource) && record.passages[0]!.tab.instrument === instrument.id)
    .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)) : [], [records, instrument.id]);
  const project = projects.find(item => item.id === id);

  // Edits and transport checkpoints are discrete. Start the serialized write
  // immediately so a desktop reload can't race the tab library's debounce.
  const write = useCallback((entry: TranscriptionRecord) => {
    let committed = false;
    commit(prev => {
      const rows = Array.isArray(prev.transcriptions) ? prev.transcriptions : [];
      const old = rows.find(row => row?.id === entry.id);
      // A disk reload or device sync can supersede an open project.
      if (old && old.updatedAt !== entry.updatedAt) return prev;
      const updatedAt = new Date(Math.max(Date.now(), Date.parse(entry.updatedAt) + 1)).toISOString();
      const listening = old && !('deleted' in old) && !('deleted' in entry)
        && old.passages === entry.passages && old.markers === entry.markers && old.source === entry.source;
      const record = 'deleted' in entry ? {...entry, updatedAt} :
        {...entry, updatedAt, editedAt: listening ? entry.editedAt : updatedAt};
      committed = true;
      return {...prev, transcriptions: [record, ...rows.filter(row => row?.id !== entry.id)]};
    }, true);
    return committed;
  }, [commit]);

  const saveClip: SaveClip = (next, audio) => {
    if (!project || project.source.kind !== 'wav' || next.source.kind !== 'wav') return false;
    const previous = project.source;
    const replace = next.id === project.id;
    let accepted = false;
    commit(prev => {
      const rows = Array.isArray(prev.transcriptions) ? prev.transcriptions : [];
      const old = rows.find(row => row?.id === project.id);
      if (!old || 'deleted' in old || old.editedAt !== project.editedAt) return prev;
      const now = new Date(Math.max(Date.now(), Date.parse(old.updatedAt)+1)).toISOString();
      accepted = true;
      return {...prev, transcriptions:[{...next,updatedAt:now,editedAt:now}, ...rows.filter(row => row?.id !== next.id)]};
    },true);
    if (!accepted) return false;
    setLoaded({id:next.id, audio});
    if (!replace) navigate(route + '=' + next.id);
    void verifyTranscriptionAudio(next.id, next.source.id, replace ? previous.id : undefined).then(verified => {
      if (!verified) showAppToast({tone:'danger', message:t('transcription.kept')});
      else if (replace) return deleteTranscriptionAudio(previous);
    }).catch(() => showAppToast({tone:'danger', message:t('transcription.storageError')}));
    return true;
  };

  if (!isLoaded) return <p role="status">{t('common.loading')}</p>;
  if (project) return <OpenProject key={project.id + (project.source.kind === 'wav' ? project.source.id : '')}
    project={project} write={write} saveClip={saveClip}
    initialAudio={loaded?.id === project.id ? loaded.audio : undefined}
    close={() => { setLoaded(undefined); navigate(route); }} />;

  return <div className={styles.stack}>
    <PageHeader title={t('transcription.title')} subtitle={t('transcription.intro')}
      leading={<Button variant="ghost" icon="chevron_left" aria-label={t('exercises.library.back')}
        onClick={() => navigate('/exercises')}/>} />
    <Card className={styles.stack}>
      <SourcePicker onLoad={audio => {
        const next = newTranscription(audio.source, audio.buffer.duration, instrument.id, data.guitarTuning, audio.bpm);
        write(next);
        setLoaded({id: next.id, audio});
        navigate(route + '=' + next.id);
      }}/>
      <p className={styles.muted}>{t('transcription.local')}</p>
    </Card>
    {projects.length > 0 && <section className={styles.stack}>
      <h2>{t('transcription.resume')}</h2>
      <ul className={styles.projects}>
        {projects.map(item => <li key={item.id}>
          <button type="button" className={styles.resume} onClick={() => navigate(route + '=' + item.id)}>
            <span className="material-symbols-outlined" aria-hidden="true">voicemail_2</span>
            <strong>{item.title}</strong>
            <progress aria-label={t('ui.progress')} value={completion(item)} max={1}/>
            <span>{Math.floor(completion(item)*100)}%</span>
          </button>
          <Button variant="ghost" icon="delete" aria-label={t('common.delete') + ' ' + item.title}
            onClick={() => setRemove(item)} />
        </li>)}
      </ul>
    </section>}
    {remove && <ModalDialog open title={t('common.delete')} onClose={() => setRemove(undefined)}
      footer={<>
        <Button autoFocus onClick={() => setRemove(undefined)}>{t('common.cancel')}</Button>
        <Button variant="danger" onClick={() => {
          const {source} = remove;
          const deleted = write({id: remove.id, updatedAt: remove.updatedAt, deleted: true});
          const shared = source.kind === 'wav' && records?.some(row => row && row.id !== remove.id
            && !('deleted' in row) && row.source?.kind === 'wav' && row.source.id === source.id);
          if (!deleted) showAppToast({tone:'danger', message:t('study.stale')});
          if (deleted && source.kind === 'wav' && !shared) {
            void verifyTranscriptionAudio(remove.id, null, source.id).then(verified => {
              if (verified) return deleteTranscriptionAudio(source);
              showAppToast({tone:'danger', message:t('transcription.storageError')});
            }).catch(() => showAppToast({tone:'danger', message:t('transcription.storageError')}));
          }
          setRemove(undefined);
          if (loaded?.id === remove.id) setLoaded(undefined);
        }}>{t('common.delete')}</Button>
      </>}>
      {t('transcription.delete', {title: remove.title})}
    </ModalDialog>}
  </div>;
}

function sameRecording(a: TranscriptionSource | undefined, b: TranscriptionSource) {
  return b.kind === 'wav' ? a?.kind === 'wav' && a.id === b.id
    : a?.kind === 'song' && a.jobId === b.jobId && a.stemId === b.stemId;
}

function OpenProject({project, initialAudio, write, close, saveClip}: {
  project: Project;
  initialAudio?: TranscriptionAudio;
  write: (project: Project) => void;
  close: () => void;
  saveClip: SaveClip;
}) {
  const [audio, setAudio] = useState<TranscriptionAudio | null | undefined>(initialAudio);
  const { t } = useI18n();
  const source = project.source;

  useEffect(() => {
    if (sameRecording(audio?.source, source)) return;
    const controller = new AbortController();
    void loadTranscriptionAudio(source, controller.signal).then(result => {
      if (!controller.signal.aborted) setAudio(result);
    }).catch(() => {
      if (!controller.signal.aborted) setAudio(null);
    });
    return () => controller.abort();
  }, [source, audio?.source]);

  if (audio === undefined) return <p role="status">{t('common.loading')}</p>;
  const matches = (next: TranscriptionAudio) => Math.abs(next.buffer.duration - project.duration) < 0.05;
  const available = audio && sameRecording(audio.source, source) && matches(audio);
  return <Workspace project={project} buffer={available ? audio.buffer : null} write={write} close={close} saveClip={saveClip}
    missing={!available && <Card className={styles.stack}>
      <p>{t('transcription.missing', {name: source.name})}</p>
      <SourcePicker relink={{source, duration: project.duration}} onLoad={next => {
        if (!sameRecording(next.source, source)) write({...project, source: next.source});
        setAudio(next);
      }}/>
    </Card>}/>;
}

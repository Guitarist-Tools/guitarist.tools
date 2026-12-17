import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Transcription } from '../../domain/transcription';
import { useI18n } from '../../i18n/useI18n';
import { addSongMarkerAtTime, updateSongMarkerMeta } from '../../tracks/songMarkersMath';
import { Button, ModalDialog } from '../ui/Primitives';
import { time, type Location } from './locationsModel';
import styles from './Locations.module.css';

function timing(row: Location) {
  return time(row.start) + (row.end === undefined ? '' : ' – ' + time(row.end));
}

interface Navigation {
  rows: Location[];
  jump: (row: Location) => void;
}

/** Stagger nearby labels rather than covering a short riff with the next marker. */
export function LocationStrip({rows, jump, left, right}: Navigation & {left: number; right: number}) {
  const {t} = useI18n();
  const strip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const node = strip.current!;
    const observer = new ResizeObserver(() => {
      const nextWidth = node.clientWidth || 600;
      setWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const bands = useMemo(() => {
    const ends: number[] = [];
    return rows.flatMap(row => {
      if (row.start > right || (row.end ?? row.start) < left) return [];
      const min = Math.min(1, Math.min(160, 42 + row.title.length * 7) / width);
      const start = Math.min(1-min, Math.max(0,(row.start - left)/(right-left)));
      const end = Math.min(1,((row.end ?? row.start)-left)/(right-left));
      const lane = ends.findIndex(at => at <= start);
      const track = lane < 0 ? ends.length : lane;
      const stop = Math.max(start + min, end);
      ends[track] = stop;
      return [{row, start, end:stop, track}];
    });
  }, [rows, left, right, width]);
  return <div ref={strip} className={styles.strip} dir="ltr">
    {bands.map(({row, start, end, track}) => <button type="button" key={row.id}
      aria-label={t('markers.jump',{name:row.title})} title={row.title + ' · ' + timing(row)}
      className={row.index === undefined ? styles.flag : styles.region}
      aria-current={row.active || undefined} data-complete={row.complete}
      style={{gridRow:track+1, marginLeft:start*100 + '%', width:(end-start)*100 + '%'}}
      onClick={() => jump(row)}>
      {row.index === undefined && <span aria-hidden="true" className="material-symbols-outlined">flag</span>}
      {row.title}
    </button>)}
  </div>;
}

export type EditLocation = {kind:'add'; start:number} | {kind:'edit'; row:Location};

export function LocationEditor({project, edit, close, update}: {
  project: Transcription; edit: EditLocation; close: () => void; update: (change: Partial<Transcription>) => void;
}) {
  const {t} = useI18n();
  const row = edit.kind === 'edit' ? edit.row : undefined;
  const [name,setName] = useState(row?.name ?? '');
  const title = row ? t('markers.edit',{name:row.title}) : t('shortcuts.markerAdd');
  const markers = project.markers ?? [];
  function save() {
    if (edit.kind === 'add') {
      const result = addSongMarkerAtTime(markers, edit.start, project.duration, {label:name});
      update({markers:result.markers.map(m => m.time > project.duration ? {...m,time:project.duration} : m)});
    } else if (edit.row.index === undefined) {
      update({markers:updateSongMarkerMeta(markers, edit.row.id, {label:name})});
    } else {
      update({passages:project.passages.map(p => p.id === edit.row.id ? {...p, name:name.trim() || undefined} : p)});
    }
    close();
  }
  return <ModalDialog open title={title} onClose={close} footer={<>
    {row && row.index === undefined && <Button variant="danger" icon="delete" onClick={() => {
      update({markers:markers.filter(m => m.id !== row.id)});
      close();
    }}>{t('common.delete')}</Button>}
    <Button onClick={close}>{t('common.cancel')}</Button>
    <Button variant="primary" onClick={save}>{t('common.save')}</Button>
  </>}>
    <form onSubmit={e => { e.preventDefault(); save(); }}>
      <label className={styles.field}>
        {t(row?.index === undefined ? 'markers.name' : 'transcription.name')}
        <input autoFocus value={name} onChange={e => setName(e.target.value)} onFocus={e => e.target.select()}
          maxLength={row?.index === undefined ? 64 : 80} placeholder={row?.title}/>
      </label>
      <small>{edit.kind === 'add' ? time(edit.start) : timing(edit.row)}</small>
    </form>
  </ModalDialog>;
}

export function LocationList({rows,jump,edit}: Navigation & {edit: (row: Location) => void}) {
  const {t} = useI18n();
  if (rows.length < 2) return null;
  return <details className={styles.list}>
    <summary>{t('transcription.locations')} · {rows.length}</summary>
    <ol>
      {rows.map(row => <li key={row.id}>
        <button type="button" className={styles.select} aria-current={row.active || undefined} onClick={() => jump(row)}>
          <span className="material-symbols-outlined" aria-hidden="true">
            {row.index === undefined ? 'flag' : row.complete ? 'check_circle' : 'repeat'}
          </span>
          <strong>{row.title}</strong>
          <span>{timing(row)}</span>
          <span>{row.status}</span>
        </button>
        <Button size="sm" variant="ghost" icon="edit" aria-label={t('markers.edit',{name:row.title})}
          onClick={() => edit(row)}/>
      </li>)}
    </ol>
  </details>;
}

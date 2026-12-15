import { lazy, Suspense, useMemo, useState } from 'react';
import { validateMaterial, type Study, type TabMaterial } from '../../domain/studies';
import { tabFromDocument, visibleTabLibrary } from '../../domain/studyTab';
import type { CustomTabDocument } from '../../domain/tabBuilder';
import { retuneTab } from '../../domain/studyTuning';
import { getDocumentTracks, resolveTrackInstrument } from '../../domain/tabTracks';
import { useI18n } from '../../i18n/useI18n';
import { useTabLibrary } from '../../state/tabLibraryDb';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { extractTabSectionSpans } from '../../tracks/songSectionMath';
import { TabTuningControl } from '../tabs/TabTuningControl';
import { Button, ModalDialog } from '../ui/Primitives';
import { StudyPlayer } from './StudyPlayer';
import styles from './TabFields.module.css';

const TabBuilderEditor = lazy(() => import('../tabBuilder/TabBuilderEditor').then(m => ({ default: m.TabBuilderEditor })));
const UploadTabModal = lazy(() => import('../tabs/UploadTabModal').then(m => ({ default: m.UploadTabModal })));

interface Props {
  study: Study;
  onChange: (tab: TabMaterial) => void;
}

function tracksFor(doc: CustomTabDocument, study: Study) {
  return getDocumentTracks(doc).filter(track =>
    track.bars.length > 0 && resolveTrackInstrument(track, doc.tuning) === study.instrument);
}

export function TabFields({ study, onChange }: Props) {
  const { t } = useI18n();
  const { profile } = useWorkspaceMode();
  const { library, upsertTab } = useTabLibrary();
  const { tabs, folders } = useMemo(() => visibleTabLibrary(library, profile.id), [library, profile.id]);
  const [upload, setUpload] = useState(false);
  const [needsStrings, setNeedsStrings] = useState(false);
  const [draft, setDraft] = useState<TabMaterial>();
  const [maximized, setMaximized] = useState(false);
  const sizeLabel = t(maximized ? 'studyTab.restore' : 'studyTab.maximize');
  const [pending, setPending] = useState<TabMaterial>();
  const [selection, setSelection] = useState<TabMaterial['source']>();
  const tab = study.tab;
  const range = selection ?? tab?.source;
  const doc = tabs.find(item => item.id === range?.id);
  const tracks = doc ? tracksFor(doc, study) : [];
  const track = tracks.find(item => item.id === range?.trackId);
  const from = range?.from ?? 1;
  const to = range?.to ?? 1;
  const sections = extractTabSectionSpans(track?.bars ?? []);
  const selectedSection = sections.find(s => s.startBarIdx + 1 === from && s.endBarIdx + 1 === to);
  const wholePart = from === 1 && to === track?.bars.length;
  const updating = doc && tab?.source?.id === doc.id;
  const valid = !!track && Number.isInteger(from) && Number.isInteger(to)
    && from >= 1 && from <= to && to <= track.bars.length;
  const choose = (item: CustomTabDocument, id = item.activeTrackId) => {
    const matches = tracksFor(item, study);
    const part = matches.find(t => t.id === id) ?? matches[0];
    setSelection({ id: item.id, trackId: part?.id, from: 1, to: part?.bars.length ?? 1, updatedAt: item.updatedAt });
  };

  if (!tab) return null;
  return <div className={styles.stack}>
    <div className={styles.actions}>
      <Button size="sm" icon="edit" onClick={() => {
        setNeedsStrings(false);
        setMaximized(false);
        setDraft(tab);
      }}>{t('ui.editTab')}</Button>
      <Button size="sm" icon="upload" onClick={() => setUpload(true)}>{t('tabs.uploadTab')}</Button>
    </div>
    {tabs.length > 0 && <div className={styles.fieldGrid}>
      <label className={`${styles.field} ${styles.fieldWideCompact}`}>
        <span>{t('tabs.myTabs')}</span>
        <select value={doc?.id ?? ''} onChange={e => {
          const item = tabs.find(t => t.id === e.target.value);
          if (item) choose(item);
        }}>
          <option value="" disabled>—</option>
          {tabs.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
    </div>}

    {doc && !!tracks.length && <>
      <div className={`${styles.fieldGrid} ${sections.length ? styles.withSections : ''}`}>
        <label className={`${styles.field} ${styles.fieldWideCompact}`}>
          <span>{t('ui.trackPart')}</span>
          <select value={track?.id ?? ''} onChange={e => choose(doc, e.target.value)}>
            <option value="" disabled>—</option>
            {tracks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {track && <>
          {sections.length > 0 && <label className={`${styles.field} ${styles.fieldWideCompact}`}>
            <span>{t('markers.section')}</span>
            <select value={selectedSection ? String(selectedSection.startBarIdx) : (wholePart ? 'all' : 'custom')}
              onChange={e => {
                const section = e.target.value === 'all'
                  ? undefined
                  : sections.find(s => String(s.startBarIdx) === e.target.value);
                setSelection({
                  ...range!,
                  from: section ? section.startBarIdx + 1 : 1,
                  to: section ? section.endBarIdx + 1 : track.bars.length,
                });
              }}>
              {(sections.length > 1 || sections[0]?.startBarIdx !== 0) &&
                <option value="all">{t('studyTab.allBars')}</option>}
              {!wholePart && !selectedSection && <option value="custom" disabled>{t('studyTab.customRange')}</option>}
              {sections.map(({ label, startBarIdx, endBarIdx }) =>
                <option key={startBarIdx} value={startBarIdx}>
                  {label} · {startBarIdx === endBarIdx
                    ? t('tabs.barScopeSingle', { bar: startBarIdx + 1 })
                    : t('tabs.barScopeRange', { start: startBarIdx + 1, end: endBarIdx + 1 })}
                </option>)}
            </select>
          </label>}
          <label className={styles.field}>
            <span>{t('markers.from')}</span>
            <input type="number" min={1} max={to} value={from || ''}
              onChange={e => setSelection({ ...range!, from: Number(e.target.value) })} />
          </label>
          <label className={styles.field}>
            <span>{t('markers.to')}</span>
            <input type="number" min={from} max={track.bars.length} value={to || ''}
              onChange={e => setSelection({ ...range!, to: Number(e.target.value) })} />
          </label>
        </>}
      </div>
      {track && <div className={styles.actions}>
        <Button size="sm" disabled={!valid} onClick={() => {
          const next = tabFromDocument(doc, track, from, to);
          if (updating) {
            setPending({ ...next, id: tab.id, revision: tab.revision, basedOnRevision: tab.basedOnRevision, title: tab.title });
          } else {
            onChange(next);
            setSelection(undefined);
          }
        }}>{t(updating ? 'study.update' : 'studyTab.use')}</Button>
      </div>}
    </>}
    {doc && !tracks.length && <small role="status">{t('studyTab.noTrack')}</small>}
    {updating && doc.updatedAt !== tab.source?.updatedAt && <small role="status">{t('studyTab.changed')}</small>}

    {pending && <ModalDialog open size="xl" title={t('study.update')} onClose={() => setPending(undefined)}
      footer={<>
        <Button onClick={() => setPending(undefined)}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => {
          onChange(pending);
          setPending(undefined);
          setSelection(undefined);
        }}>{t('study.apply')}</Button>
      </>}>
      <StudyPlayer study={{ ...study, tab: pending, tuning: pending.tuning, views: ['tab'],
        strings: pending.tuning.midiNotes.map((_, i) => i + 1),
        bpm: study.bpm === tab.bpm ? pending.bpm : study.bpm }} preview />
    </ModalDialog>}

    <Suspense fallback={t('common.loading')}>
      {upload && <UploadTabModal open defaultFolderId={null} folders={folders}
        onClose={() => setUpload(false)} onImported={item => { upsertTab(item); choose(item); }} />}
      {draft && <ModalDialog open size="xl" title={t('ui.editTab')}
        onClose={() => { setMaximized(false); setDraft(undefined); }}
        onCancel={(event) => {
          if (maximized) {
            event.preventDefault();
            setMaximized(false);
          }
        }}
        dialogClassName={maximized ? styles.maximized : styles.editorDialog}
        headerActions={<Button size="sm" variant="ghost" icon={maximized ? 'fit_screen' : 'open_in_full'}
          className={styles.sizeToggle} aria-label={sizeLabel} title={sizeLabel}
          onClick={() => setMaximized(value => !value)}>
          <span className={styles.sizeText}>{sizeLabel}</span>
        </Button>}
        footer={<>
          <Button onClick={() => { setMaximized(false); setDraft(undefined); }}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!validateMaterial(draft)} onClick={() => {
            onChange(draft);
            setMaximized(false);
            setDraft(undefined);
          }}>{t('study.apply')}</Button>
        </>}>
        <div className={styles.stack}>
          <TabTuningControl value={draft.tuning} instrument={draft.instrument} lockInstrument onChange={tuning => {
            const next = retuneTab(draft, tuning);
            setNeedsStrings(!next);
            if (next) setDraft(next);
          }} />
          {needsStrings && <span role="alert">{t('study.tabNeedsStrings')}</span>}
          {!validateMaterial(draft) && <span role="alert">{t('study.invalid')}</span>}
          <TabBuilderEditor compact="study" bars={draft.bars} activeTrackInstrument={draft.instrument}
            capo={draft.capo} bpm={draft.bpm} tuning={draft.tuning}
            onChangeBars={bars => setDraft(prev => prev && { ...prev, bars })}
            onChangeBpm={bpm => setDraft(prev => prev && { ...prev, bpm })}
            onChangeCapo={capo => setDraft(prev => prev && { ...prev, capo })} />
        </div>
      </ModalDialog>}
    </Suspense>
  </div>;
}

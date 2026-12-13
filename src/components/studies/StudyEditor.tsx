import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { normalizeAdvancedHeatmapSettings } from '../../domain/advancedHeatmap';
import { DEFAULT_CHORD_SPEC } from '../../domain/chordCatalog';
import {
  deleteStudy, duplicateStudy, getMaterials, makeMetronome, makeRhythm, materialHeader, newId,
  reviseStudy, validateMaterial, validateStudy, type Material, type Meter, type Study, type StudyRevision, type View,
} from '../../domain/studies';
import { blankTab } from '../../domain/studyTab';
import { validMeter } from '../../domain/studyValidation';
import { retuneStudy } from '../../domain/studyTuning';
import { useI18n } from '../../i18n/useI18n';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { TuningControls } from '../settings/GuitarTuningCard';
import { AdvancedHeatmapFields } from '../exercises/AdvancedHeatmap';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import { dismissAppToast, showAppToast } from '../ui/AppToast';
import { Duration, HarmonyFields, MelodyFields, NumberField, RhythmFields } from './StudyFields';
import { indexOrganization, tagChanges, type OrganizationChange } from '../../domain/exerciseOrganization';
import { TagPicker } from '../exercises/ExerciseOrganization';
import { detachModuleViews, moduleKinds as kinds, moduleLabels as types, moduleViews, newBlankStudy } from '../../domain/studyModules';
import { ModuleBadges } from './ModuleBadges';
import { StudyIconPicker } from './StudyIconPicker';
import { StudyMetronomeEditor } from './StudyMetronome';
import { StudyPlayer } from './StudyPlayer';
import { TabFields } from './TabFields';
import styles from './Study.module.css';

type Kind = Material['kind'];
const displays = { chart: 'study.chart', grid: 'study.grid', fretboard: 'exercises.cat.fretboard', tab: 'tabs.title' } as const;
const toggle = <T,>(values: T[], item: T) => values.includes(item) ? values.filter(v => v !== item) : [...values,item];

function MeterField({ meter, index, change, remove }: {
  meter: Meter; index: number; change: (meter: Meter) => void; remove?: () => void;
}) {
  const { t } = useI18n();
  const [groups,setGroups] = useState<string>();
  return <div className={styles.row}>
    <NumberField label={t('ramp.bar') + ' ' + (index+1)} min={1} max={128} value={meter.beats}
      onChange={beats => change({ ...meter, beats, groups: [beats] })}/>
    <span aria-hidden="true">/</span>
    <select value={meter.unit} aria-label={t('metronome.meter') + ' ' + (index+1)}
      onChange={e => change({ ...meter, unit: Number(e.target.value) })}>
      {[1,2,4,8,16,32].map(unit => <option key={unit}>{unit}</option>)}
    </select>
    <label>{t('study.group')}
      <input className={styles.small} value={groups ?? meter.groups.join('+')} placeholder="3+2+2"
        aria-invalid={!validMeter(meter)}
        onChange={e => {
          setGroups(e.target.value);
          change({ ...meter, groups: e.target.value.split('+').map(Number) });
        }} onBlur={() => { if (validMeter(meter)) setGroups(undefined); }} />
    </label>
    {remove && <Button variant="ghost" icon="close" aria-label={t('common.delete')} onClick={remove}/>}
  </div>;
}

interface EditorProps { source?: Study; studies: Study[]; duplicate: boolean }

export default function StudyEditor({ source, studies, duplicate }: EditorProps) {
  const { t } = useI18n();
  const { setGuard, guardAction } = useNavigationGuard();
  const { data, saveStudies, organize } = usePractice();
  const { instrument } = useWorkspaceMode();
  const navigate = useNavigate();
  const stringsGroupId = useId();
  const tonesGroupId = useId();
  const addModuleTrayId = useId();
  const addModuleButtonRef = useRef<HTMLButtonElement>(null);
  const moduleHeadingRefs = useRef<Partial<Record<Kind, HTMLHeadingElement | null>>>({});
  const pendingFocusRef = useRef<{ type: 'module'; kind: Kind } | { type: 'add' } | null>(null);
  const detachToastIdsRef = useRef<number[]>([]);
  const blank = (): Study => ({ ...newBlankStudy(instrument.id), tuning: data.guitarTuning,
    strings: data.guitarTuning.midiNotes.map((_,i) => i+1) });
  const initialStudy = useMemo<Study>(
    () => !source ? blank() : duplicate
      ? { ...duplicateStudy(source, t('exercises.library.copy', { title: source.title }).slice(0,100)), template: false } : source,
    // Initialize once for this editor instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [study,setStudy] = useState<Study>(initialStudy);
  const meterSeqRef = useRef(initialStudy.meters.length);
  const [meterKeys, setMeterKeys] = useState<number[]>(() => initialStudy.meters.map((_, idx) => idx));
  const [needsStrings, setNeedsStrings] = useState(false);
  const [template,setTemplate] = useState('');
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  const [remove,setRemove] = useState<Material>();
  const [adding, setAdding] = useState(false);
  const [pending,setPending] = useState<Material>();
  const [saving,setSaving] = useState(false);
  const [failed,setFailed] = useState(false);
  const [baselineJson, setBaselineJson] = useState(() => JSON.stringify(initialStudy));
  const organization = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [originalIds, setInitialTags] = useState(() => organization.tagsOf(source?.id ?? study.id).map(tag => tag.id));
  const [selectedIds, setTags] = useState(originalIds);
  const initialTags = useMemo(() => organization.canonicalTags(originalIds), [organization, originalIds]);
  const tags = useMemo(() => organization.canonicalTags(selectedIds), [organization, selectedIds]);
  const musicChanged = useMemo(() => JSON.stringify(study) !== baselineJson, [baselineJson, study]);
  const dirty = musicChanged || initialTags.length !== tags.length || tags.some(id => !initialTags.includes(id));
  const persist = useCallback(async (row: StudyRevision, assignment?: OrganizationChange) => {
    setSaving(true);
    const success = await saveStudies([row], assignment);
    setFailed(!success);
    setSaving(false);
    return success;
  }, [saveStudies]);
  const [warning,setWarning] = useState(false);
  const library = useMemo(() => data.studies ?? [], [data.studies]);
  const saved = getMaterials(library, instrument.id);
  const templates = studies.filter(s => s.template && !data.exerciseVisibility.find(v => v.id === s.id)?.hidden);
  const update = (patch: Partial<Study>) => setStudy({ ...study, ...patch });
  const stale = !duplicate && !!source && source.revision !== study.revision;
  const valid = validateStudy({ ...study, title: study.title || '…' });
  const close = useCallback(() => {
    setGuard(null);
    navigate('/exercises', { replace: true });
  }, [navigate, setGuard]);
  const saveStudy = useCallback(async (asCopy = false, closeAfter = true) => {
    if (!valid || !study.title.trim()) { setWarning(true); return false; }
    const copy = asCopy || duplicate || !source;
    const value = asCopy ? duplicateStudy(study,study.title) : study;
    const assignment = tagChanges(value.id, copy ? [] : initialTags, tags);
    if (!copy && !musicChanged) {
      organize(assignment);
    } else {
      // Never revive a historical free-text category when copying a template.
      const row = reviseStudy(copy ? { ...value, category: '' } : value, library);
      if (!await persist(row, assignment)) return false;
    }
    setInitialTags(tags);
    setBaselineJson(JSON.stringify(study));
    if (closeAfter) close();
    return true;
  }, [close, duplicate, initialTags, library, musicChanged, organize, persist, source, study, tags, valid]);
  const commit = useCallback((asCopy = false) => saveStudy(asCopy, true), [saveStudy]);

  useEffect(() => {
    if (!dirty) {
      setGuard(null);
      return;
    }
    setGuard({
      isDirty: true,
      title: t('study.unsavedTitle'),
      message: t('study.unsavedMessage'),
      onSave: () => saveStudy(stale, false),
      onDiscard: () => {
        setTags(initialTags);
        setBaselineJson(JSON.stringify(study));
      },
    });
    return () => setGuard(null);
  }, [dirty, initialTags, saveStudy, setGuard, stale, study, t]);

  useEffect(() => () => {
    for (const id of detachToastIdsRef.current) dismissAppToast(id);
    detachToastIdsRef.current = [];
  }, []);

  useLayoutEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target.type === 'module') {
      moduleHeadingRefs.current[target.kind]?.focus({ preventScroll: true });
    } else {
      addModuleButtonRef.current?.focus({ preventScroll: true });
    }
  }, [study]);

  const applyTemplateSelection = (nextTemplateId: string) => {
    setTemplate(nextTemplateId);
    const base = templates.find(s => s.id === nextTemplateId);
    const cloned = base ? duplicateStudy(base, study.title) : blank();
    setTags(base ? organization.tagsOf(base.id).map(tag => tag.id) : []);
    const draft: Study = { ...cloned, id: study.id, title: study.title, revision: study.revision, template: false };
    const tuned = retuneStudy(draft, study.tuning);
    const applied = tuned ?? draft;
    setNeedsStrings(!tuned);
    setStudy(applied);
    const startKey = meterSeqRef.current;
    meterSeqRef.current += applied.meters.length;
    setMeterKeys(applied.meters.map((_, idx) => startKey + idx));
  };
  const create = (kind: Kind): Material => {
    const title = t(types[kind]);
    const header = materialHeader(instrument.id, title);
    switch (kind) {
      case 'rhythm': return makeRhythm(study,title);
      case 'harmony': return { ...header, kind, durations: [[study.meters[0]!.beats,study.meters[0]!.unit]],
        sequence: { id: newId('sequence'), name: title, tuning: study.tuning, key: null,
          chords: [{ id: newId('chord'), spec: DEFAULT_CHORD_SPEC, frets: null, overlay: null }] } };
      case 'melody': return { ...header, kind, mode: 'degrees', values: [1,2,3,5] };
      case 'scale': return { ...header, kind, settings: normalizeAdvancedHeatmapSettings(data.exercisePrefs.scaleExplorer) };
      case 'tab': return blankTab(study,title);
      case 'metronome': return makeMetronome(instrument.id, title, data.metronomeSound);
    }
  };
  const attach = (material: Material) => {
    const kind = material.kind;
    const isNewAttachment = !study[kind];
    setAdding(false);
    const next: Partial<Study> = { [kind]: material };
    const view = moduleViews[kind];
    if (view && isNewAttachment && !study.views.includes(view)) next.views = [...study.views,view];
    if (kind === 'metronome' && isNewAttachment) next.click = true;
    if (kind === 'tab' && (study.tab?.id !== material.id || study.bpm === study.tab?.bpm)) {
      next.bpm = Math.max(20, Math.min(400, material.bpm));
    }
    // Imported TAB keeps its original fingering. Attaching chords must never
    // change the tuning of an existing TAB or discard any strings.
    if (kind === 'tab' || kind === 'harmony') {
      const tuning = kind === 'tab' ? material.tuning : study.tab?.tuning ?? material.sequence.tuning;
      const tuned = retuneStudy({ ...study, ...next }, tuning);
      setNeedsStrings(!tuned);
      if (tuned) {
        if (isNewAttachment) pendingFocusRef.current = { type: 'module', kind };
        setStudy(tuned);
      }
    } else {
      if (isNewAttachment) pendingFocusRef.current = { type: 'module', kind };
      update(next);
    }
  };
  const detach = (kind: Kind) => {
    const removed = study[kind];
    if (!removed) return;
    const nextViews = detachModuleViews(study, kind);
    const removedViews = study.views.filter(view => !nextViews.includes(view));
    const prevClick = study.click;
    const attached = kinds.filter(k => study[k]);
    const idx = attached.indexOf(kind);
    const adjacentKind = attached[idx + 1] ?? attached[idx - 1];
    pendingFocusRef.current = adjacentKind ? { type: 'module', kind: adjacentKind } : { type: 'add' };
    update({ [kind]: undefined, views: nextViews, ...(kind === 'metronome' ? { click: false } : {}) });
    const toastId = showAppToast({
      message: `${t('settings.models.remove')} · ${t(types[kind])}`,
      tone: 'info',
      durationMs: 6000,
      action: {
        label: t('common.undo'),
        onClick: () => {
          pendingFocusRef.current = { type: 'module', kind };
          setStudy(current => ({
            ...current,
            [kind]: removed,
            views: Array.from(new Set([...current.views, ...removedViews])),
            ...(kind === 'metronome' ? { click: prevClick } : {}),
          }));
        },
      },
    });
    detachToastIdsRef.current.push(toastId);
  };
  const saveMaterial = async (m: Material, copy: boolean) => {
    const row = reviseStudy(copy ? duplicateStudy(m, m.title) : m, library);
    if (await persist(row)) attach(row.value as Material);
  };
  const materialFields = (m: Material) => {
    switch (m.kind) {
      case 'rhythm': return <RhythmFields value={m} onChange={attach}/>;
      case 'harmony': return <HarmonyFields study={study} value={m} onChange={attach} preview={setPending}/>;
      case 'melody': return <MelodyFields value={m} onChange={attach}/>;
      case 'tab': return <TabFields study={study} onChange={attach}/>;
      case 'metronome': return <StudyMetronomeEditor study={study} value={m} onChange={attach} />;
      case 'scale': return <AdvancedHeatmapFields value={m.settings} onChange={settings => attach({ ...m,settings })}/>;
    }
  };
  const materialEditor = (kind: Kind) => {
    const m = study[kind];
    if (!m) return null;
    const head = saved.find(other => other.id === m.id && other.kind === kind);
    const changed = head && head.revision !== (m.basedOnRevision ?? m.revision);
    return <Card key={kind} className={styles.stack}>
      <div className={styles.section}>
        <h2 tabIndex={-1} ref={el => { moduleHeadingRefs.current[kind] = el; }}>{t(types[kind])}</h2>
        <Button size="sm" variant="ghost" icon="close" aria-label={t('settings.models.remove') + ' · ' + t(types[kind])}
          onClick={() => detach(kind)} />
      </div>
      {materialFields(m)}
      <details>
        <summary>{t('study.saved')}{head ? ' · ' + head.title : ''}</summary>
        <div className={styles.row}>
          <label className={styles.field}>{t(types[kind])}
            <input maxLength={100} value={m.title} onChange={e => attach({ ...m, title: e.target.value })}/>
          </label>
          <Button disabled={saving || !validateMaterial(m)} onClick={() => saveMaterial(m,true)}>{t('rig.saveAsNew')}</Button>
          {head && !changed && <Button disabled={saving || !validateMaterial(m)} onClick={() => saveMaterial(m,false)}>{t('common.save')}</Button>}
          {head && <Button icon="delete" aria-label={t('common.delete') + ' · ' + head.title} onClick={() => setRemove(head)}/>}
        </div>
      </details>
      {changed && <Button onClick={() => setPending(head)}>{t('study.update')} · {head.title}</Button>}
    </Card>;
  };
  return <div className={styles.stack}>
    <div className={styles.section}>
      <div className={styles.row}>
        <h1>{t(duplicate ? 'exercises.library.duplicate' : source ? 'common.edit' : 'study.new')}</h1>
        <ModuleBadges study={study} />
      </div>
      <div className={styles.row}>
        <Button onClick={() => guardAction(close)}>{t('common.cancel')}</Button>
        <Button variant="primary" icon="check" disabled={saving} onClick={() => void commit(stale)}>{t(stale ? 'rig.saveAsNew' : 'common.save')}</Button>
      </div>
    </div>
    {stale && <p role="alert">{t('study.stale')}</p>}
    {failed && <p role="alert">{t('study.saveFailed')}</p>}
    {(!valid || (warning && !study.title.trim())) && <p role="alert">{t('study.invalid')}</p>}
    <div className={styles.editor}>
      <div className={styles.stack}>
        <Card className={styles.stack}>
          {!source && <label className={styles.field}>{t('study.template')}
            <select value={template} onChange={e => {
              const nextId = e.target.value;
              if (dirty) {
                setPendingTemplateId(nextId);
              } else {
                applyTemplateSelection(nextId);
              }
            }}>
              <option value="">{t('study.blank')}</option>
              {templates.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>}
          <div className={styles.row}>
            <StudyIconPicker study={study} onChange={icon => update({ icon })} />
            <label className={styles.field}>{t('builder.exerciseTitle')}
              <input required maxLength={100} value={study.title} onChange={e => update({ title: e.target.value })} />
            </label>
          </div>
          <details>
            <summary>{t('organize.tags')} · {tags.map(id => organization.canonical.get(id)?.name).filter(Boolean).join(', ') || t('organize.untagged')}</summary>
            <TagPicker selected={tags} change={setTags} />
          </details>
          <label><input type="checkbox" checked={study.template} onChange={e => update({ template: e.target.checked })} />{t('study.saveAsTemplate')}</label>
          <details>
            <summary>{t('builder.cues')}</summary>
            <label className={styles.field}>{t('builder.cues')}
              <textarea rows={2} maxLength={1000} value={study.cues} onChange={e => update({ cues: e.target.value })}/>
            </label>
          </details>
          <div className={styles.section}>
            <h2>{t('study.materials')}</h2>
            {kinds.some(k => !study[k]) && <Button ref={addModuleButtonRef} size="sm" icon="add"
              aria-expanded={adding && kinds.some(k => !study[k])}
              aria-controls={adding && kinds.some(k => !study[k]) ? addModuleTrayId : undefined}
              onKeyDown={e => {
                if (adding && e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setAdding(false);
                }
              }}
              onClick={() => setAdding(!adding)}>{t('study.addModule')}</Button>}
          </div>
          {adding && kinds.some(k => !study[k]) && <div id={addModuleTrayId} className={styles.row}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setAdding(false);
                addModuleButtonRef.current?.focus({ preventScroll: true });
              }
            }}>
            {kinds.filter(k => !study[k]).map(kind =>
              <Button size="sm" key={kind} onClick={() => { attach(create(kind)); setAdding(false); }}>
                {t(types[kind])}
              </Button>)}
          </div>}
          {!!saved.length && <label className={styles.field}>{t('study.saved')}
            <select value="" onChange={e => {
              const item = saved.find(s => s.id === e.target.value);
              if (item) attach(item);
            }}>
              <option disabled value="">—</option>
              {saved.map(item => <option key={item.id} value={item.id}>{t(types[item.kind])} · {item.title}</option>)}
            </select>
          </label>}
        </Card>
        <Card className={styles.stack}>
          <div className={styles.section}>
            <h2>{t('study.arrange')}</h2>
            <Button size="sm" icon="add" onClick={() => {
              const nextKey = meterSeqRef.current++;
              setMeterKeys(keys => [...keys, nextKey]);
              update({ meters: [...study.meters,study.meters.at(-1)!] });
            }}>{t('ramp.bar')}</Button>
          </div>
          {study.meters.map((meter,i) => <MeterField key={meterKeys[i] ?? i} index={i} meter={meter}
            remove={study.meters.length > 1 ? () => {
              setMeterKeys(keys => keys.filter((_,k) => k!==i));
              update({ meters: study.meters.filter((_,k) => k!==i) });
            } : undefined}
            change={m => update({ meters: study.meters.map((v,k) => k===i ? m : v) })} />)}
          <div className={styles.row}>
            <NumberField label={t('common.tempo')} min={20} max={400} value={study.bpm} onChange={bpm => update({bpm})}/>
            <Duration label={t('study.beat')} value={study.beat} onChange={beat => update({beat})}/>
          </div>
          {study.rhythm && <NumberField label={t('study.shift')} min={-4096} max={4096}
            value={study.displacement} onChange={displacement => update({displacement})}/>}
        </Card>
        {kinds.map(materialEditor)}
        <Card className={styles.stack}>
          <h2>{t('settings.workspace.title')}</h2>
          <TuningControls
            tuning={study.tuning}
            defaultTuning={data.guitarTuning}
            description={t('study.localTuning')}
            resetLabel={t('study.settingsTuning')}
            onChange={tuning => {
              const tuned = retuneStudy(study, tuning);
              setNeedsStrings(!tuned);
              if (tuned) setStudy(tuned);
            }}
          />
          {needsStrings && study.tab && <p role="alert">{t('study.tabNeedsStrings')}</p>}
          <div className={styles.row + ' ' + styles.choices} role="group" aria-labelledby={stringsGroupId}>
            <span id={stringsGroupId}>{t('builder.strings')}</span>
            {study.tuning.midiNotes.map((_,i) => <button key={i} type="button" aria-pressed={study.strings.includes(i+1)}
              aria-label={`${t('bass.drill.stringLabel')} ${i+1}`}
              onClick={() => update({ strings: toggle(study.strings,i+1) })}>{i+1}</button>)}
          </div>
          <div className={styles.row}>
            <NumberField label={t('builder.baseFret')} min={0} max={24} value={study.frets[0]} onChange={n => update({ frets: [n,study.frets[1]] })}/>
            <NumberField label={t('heatmap.lastFret')} min={0} max={24} value={study.frets[1]} onChange={n => update({ frets: [study.frets[0],n] })}/>
          </div>
          {study.harmony && <div className={styles.row + ' ' + styles.choices} role="group" aria-labelledby={tonesGroupId}>
            <span id={tonesGroupId}>{t('study.tones')}</span>
            {[1,3,5,7,9,11,13].map(n => <button key={n} type="button" aria-pressed={study.tones.includes(n)}
              aria-label={`${t('study.tones')} ${n}`}
              onClick={() => update({ tones: toggle(study.tones,n) })}>{n}</button>)}
          </div>}
        </Card>
        <Card className={styles.stack}>
          <h2>{t('study.sequence')}</h2>
          <div className={styles.row}>
            <NumberField label={t('songs.countIn') + ' · ' + t('ramp.bars')} min={0} max={8} value={study.countIn} onChange={countIn => update({countIn})}/>
            <NumberField label={t('harmonic.reps')} min={1} max={999} value={study.repeats} onChange={repeats => update({repeats})}/>
            <NumberField label={t('chords.transpose.title')} min={-24} max={24} value={study.transpose} onChange={transpose => update({transpose})}/>
            <label>{t('study.rotation')}
              <select value={study.rotation} onChange={e => update({ rotation: Number(e.target.value) })}>
                {Array.from({length:25}, (_,i) => i-12).map(n => <option key={n} value={n}>{n === 5 ? t('study.fourths') : n}</option>)}
              </select>
            </label>
          </div>
          <div className={styles.row}>
            {([['loop','common.loop'],['click','metronome.click'],['backing','study.backing'],['echo','displacement.echo'],
              ['advancePosition','study.advance'],['random','bend.random']] as const).map(([key,label]) =>
              (key !== 'random' || study.melody) && <label key={key}><input type="checkbox" checked={study[key]}
                onChange={e => update({ [key]: e.target.checked })}/>{t(label)}</label>)}
          </div>
          <h2>{t('study.display')}</h2>
          <div className={styles.row}>
            {(Object.keys(displays) as View[]).map(view => <label key={view}><input type="checkbox"
              checked={study.views.includes(view)} onChange={() => update({ views: toggle(study.views,view) })}/>{t(displays[view])}</label>)}
          </div>
        </Card>
      </div>
      <aside className={styles.stack + ' ' + styles.preview}>
        <h2>{t('ui.tonePreview')}</h2>
        {valid && <StudyPlayer study={study} onMetronomeChange={attach} preview />}
      </aside>
    </div>
    {pending && <ModalDialog open title={t('study.update')} onClose={() => setPending(undefined)}
      footer={<><Button onClick={() => setPending(undefined)}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => { attach(pending); setPending(undefined); }}>{t('study.apply')}</Button></>}>
      <StudyPlayer study={{ ...study, [pending.kind]: pending }} preview />
    </ModalDialog>}
    {pendingTemplateId !== null && <ModalDialog open title={t('study.template')} onClose={() => setPendingTemplateId(null)}
      footer={<><Button onClick={() => setPendingTemplateId(null)}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => { applyTemplateSelection(pendingTemplateId); setPendingTemplateId(null); }}>{t('study.apply')}</Button></>}>
      <p>{t('study.replaceTemplateMessage')}</p>
    </ModalDialog>}
    {remove && <ModalDialog open title={t('ui.deleteItem',{ name: remove.title })} onClose={() => setRemove(undefined)}
      footer={<><Button onClick={() => setRemove(undefined)}>{t('common.cancel')}</Button>
        <Button variant="danger" disabled={saving} onClick={async () => { await persist(deleteStudy(remove.id,library)); setRemove(undefined); }}>{t('common.delete')}</Button></>}>
      <p>{t('exercises.library.keep')}</p>
    </ModalDialog>}
  </div>;
}

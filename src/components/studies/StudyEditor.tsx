import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { normalizeAdvancedHeatmapSettings } from '../../domain/advancedHeatmap';
import { DEFAULT_CHORD_SPEC } from '../../domain/chordCatalog';
import {
  deleteStudy, duplicateStudy, getMaterials, makeMetronome, makeRhythm, makeSong, materialHeader, newId,
  reviseStudy, validateMaterial, validateStudy, type Material, type Study, type StudyRevision, type View,
} from '../../domain/studies';
import { createStudyBlock } from '../../domain/linkedWorkouts';
import { blankTab } from '../../domain/studyTab';
import { retuneStudy } from '../../domain/studyTuning';
import { useI18n } from '../../i18n/useI18n';
import { useNavigationGuard } from '../../state/navigationGuard';
import { usePractice } from '../../state/store';
import { useWorkspaceMode } from '../../state/useWorkspaceMode';
import { StudySettings } from './StudySettings';
import { AdvancedHeatmapFields } from '../exercises/AdvancedHeatmap';
import { Button, Card, ModalDialog } from '../ui/Primitives';
import { dismissAppToast, showAppToast } from '../ui/AppToast';
import { HarmonyFields, MelodyFields, NumberField, RhythmFields } from './StudyFields';
import { indexOrganization, tagChanges, type OrganizationChange } from '../../domain/exerciseOrganization';
import { ExerciseFolderPicker, TagPicker } from '../exercises/ExerciseOrganization';
import {
  attachModuleViews, detachModuleViews, moduleActiveViews, moduleKinds as kinds, moduleLabels as types,
  newBlankStudy, savedViewChoices, viewOwner, type ViewChoices,
} from '../../domain/studyModules';
import { ModuleBadges } from './ModuleBadges';
import { StudyIconPicker } from './StudyIconPicker';
import { StudyMetronomeEditor } from './StudyMetronome';
import { SequenceVoicings } from '../chords/SequenceVoicings';
import { StudyPlayer, type StudyPlayerControls } from './StudyPlayer';
import { withRampStart } from '../../domain/studyTempoRamp';
import { SongFields } from './SongFields';
import { TabFields } from './TabFields';
import styles from './Study.module.css';

type Kind = Material['kind'];
const displays = {
  chart: 'study.showChart', grid: 'study.showGrid', fretboard: 'study.showFretboard', tab: 'study.showTab',
} as const;

interface DetachedModule {
  material: Material;
  settings: Partial<Pick<Study, 'displacement' | 'random'>>;
  views: View[];
  edited: boolean;
}

function draftSnapshot(
  material: Material,
  settings: Partial<Pick<Study, 'displacement' | 'random'>>,
  click?: boolean,
): string {
  return JSON.stringify({ material, settings, click });
}

function defaultModuleSettings(kind: Kind): Partial<Pick<Study, 'displacement' | 'random'>> {
  if (kind === 'rhythm') return { displacement: 0 };
  if (kind === 'melody') return { random: false };
  return {};
}

// View order is incidental. The player renders each view in a fixed position.
function snapshot(study: Study) {
  return JSON.stringify({ ...study, views: [...study.views].sort() });
}

interface EditorProps {
  source?: Study;
  studies: Study[];
  duplicate: boolean;
  addToRoutineId?: string;
  returnToRoutineId?: string;
  initialTitle?: string;
}

export default function StudyEditor({
  source,
  studies,
  duplicate,
  addToRoutineId,
  returnToRoutineId,
  initialTitle,
}: EditorProps) {
  const { t } = useI18n();
  const folderSelectId = useId();
  const { setGuard, guardAction } = useNavigationGuard();
  const { data, saveStudies, organize, upsertCustomWorkout } = usePractice();
  const { instrument } = useWorkspaceMode();
  const navigate = useNavigate();
  const routineId = addToRoutineId ?? returnToRoutineId;
  const targetRoutine = routineId ? data.customWorkouts.find((w) => w.id === routineId) : undefined;
  const moduleButtons = useRef<Partial<Record<Kind, HTMLButtonElement | null>>>({});
  const [paused, setPaused] = useState<Partial<Record<Kind, DetachedModule>>>({});
  const freshSnapshots = useRef<Partial<Record<Kind, string>>>({});
  const undoToasts = useRef(new Map<Kind, number>());
  const previewControls = useRef<StudyPlayerControls>(null);
  const focusModule = useRef<Kind | null>(null);
  const blank = (): Study => ({
    ...newBlankStudy(instrument.id),
    title: initialTitle ? initialTitle.slice(0, 100) : '',
    tuning: data.guitarTuning,
    strings: data.guitarTuning.midiNotes.map((_,i) => i+1),
  });
  const initialStudy = useMemo<Study>(
    () => !source ? blank() : duplicate
      ? { ...duplicateStudy(source, t('exercises.library.copy', { title: source.title }).slice(0,100)), template: false } : source,
    // Initialize once for this editor instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [study,setStudy] = useState<Study>(initialStudy);
  const choices = useRef<ViewChoices & { click?: boolean }>(savedViewChoices(initialStudy));
  const [needsStrings, setNeedsStrings] = useState(false);
  const [template,setTemplate] = useState('');
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  const [remove,setRemove] = useState<Material>();
  const [pending,setPending] = useState<Material>();
  const [saving,setSaving] = useState(false);
  const [failed,setFailed] = useState(false);
  const [baselineJson, setBaselineJson] = useState(() => snapshot(initialStudy));
  const organization = useMemo(() => indexOrganization(data.exerciseOrganization), [data.exerciseOrganization]);
  const [originalFolderId, setInitialFolderId] = useState(() => organization.locations.get(source?.id ?? study.id)?.id ?? '');
  const [selectedFolderId, setSelectedFolderId] = useState(originalFolderId);
  const initialFolderId = organization.canonical.get(originalFolderId)?.id ?? '';
  const folderId = organization.canonical.get(selectedFolderId)?.id ?? '';
  const [originalIds, setInitialTags] = useState(() => organization.tagsOf(source?.id ?? study.id).map(tag => tag.id));
  const [selectedIds, setTags] = useState(originalIds);
  const initialTags = useMemo(() => organization.canonicalTags(originalIds), [organization, originalIds]);
  const tags = useMemo(() => organization.canonicalTags(selectedIds), [organization, selectedIds]);
  const musicChanged = useMemo(() => snapshot(study) !== baselineJson, [baselineJson, study]);
  const hasPausedEdits = useMemo(() => Object.values(paused).some(entry => entry?.edited), [paused]);
  const folderChanged = initialFolderId !== folderId;
  const dirty = musicChanged || hasPausedEdits || folderChanged
    || initialTags.length !== tags.length || tags.some(id => !initialTags.includes(id));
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
  const update = useCallback((patch: Partial<Study>) => {
    setStudy(current => ({ ...current, ...patch }));
  }, []);
  const updateSettings = (patch: Partial<Study>) => {
    if (patch.click !== undefined) choices.current.click = patch.click;
    if (patch.bpm !== undefined && study.metronome?.ramp) {
      previewControls.current?.stop();
      const ramp = withRampStart(study.metronome.ramp, patch.bpm);
      patch = { ...patch, bpm: ramp.startBpm, metronome: { ...study.metronome, ramp } };
    }
    update(patch);
  };
  const dismissUndos = useCallback(() => {
    for (const toast of undoToasts.current.values()) dismissAppToast(toast);
    undoToasts.current.clear();
  }, []);
  useEffect(() => dismissUndos, [dismissUndos]);
  const stale = !duplicate && !!source && source.revision !== study.revision;
  const valid = validateStudy({ ...study, title: study.title || '…' });
  const close = useCallback(() => {
    setGuard(null);
    if (routineId && targetRoutine) {
      navigate(`/workouts?id=${encodeURIComponent(routineId)}`, { replace: true });
    } else {
      navigate('/exercises', { replace: true });
    }
  }, [navigate, routineId, setGuard, targetRoutine]);
  const saveStudy = useCallback(async (asCopy = false, closeAfter = true) => {
    if (!valid || !study.title.trim()) { setWarning(true); return false; }
    const copy = asCopy || duplicate || !source;
    const value = asCopy ? duplicateStudy(study,study.title) : study;
    const baseTags = tagChanges(value.id, copy ? [] : initialTags, tags);
    const assignment: OrganizationChange = {
      ...baseTags,
      ...(folderChanged || (copy && folderId) ? { folderId: folderId || null } : {}),
    };
    let savedStudyValue: Study = value;
    if (!copy && !musicChanged) {
      organize(assignment);
    } else {
      // Never revive a historical free-text category when copying a template.
      const row = reviseStudy(copy ? { ...value, category: '' } : value, library);
      if (!await persist(row, assignment)) return false;
      if (row.value?.kind === 'study') savedStudyValue = row.value;
    }
    if (addToRoutineId && targetRoutine && copy) {
      const block = { ...createStudyBlock(savedStudyValue), updatedAt: new Date().toISOString() };
      upsertCustomWorkout({ ...targetRoutine, blocks: [...targetRoutine.blocks, block] });
      showAppToast({ tone: 'success', message: t('builder.addedToWorkout', { name: targetRoutine.name }) });
    }
    dismissUndos();
    freshSnapshots.current = {};
    setPaused({});
    setInitialFolderId(folderId);
    setInitialTags(tags);
    setBaselineJson(snapshot(study));
    if (closeAfter) close();
    return true;
  }, [addToRoutineId, close, dismissUndos, duplicate, folderChanged, folderId, initialTags, library, musicChanged, organize, persist, source, study, t, tags, targetRoutine, upsertCustomWorkout, valid]);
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
        dismissUndos();
        freshSnapshots.current = {};
        setPaused({});
        setSelectedFolderId(initialFolderId);
        setTags(initialTags);
        setBaselineJson(snapshot(study));
      },
    });
    return () => setGuard(null);
  }, [dirty, dismissUndos, initialFolderId, initialTags, saveStudy, setGuard, stale, study, t]);

  // Wait for the cards to settle before scrolling the focused picker clear of the navigation.
  useLayoutEffect(() => {
    const kind = focusModule.current;
    if (!kind) return;
    focusModule.current = null;
    const button = moduleButtons.current[kind];
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [study]);

  const forgetModule = useCallback((kind: Kind) => {
    const toast = undoToasts.current.get(kind);
    if (toast !== undefined) {
      dismissAppToast(toast);
      undoToasts.current.delete(kind);
    }
    setPaused(current => {
      if (!(kind in current)) return current;
      const next = { ...current };
      delete next[kind];
      return next;
    });
  }, []);

  const applyTemplateSelection = (nextTemplateId: string) => {
    dismissUndos();
    freshSnapshots.current = {};
    setPaused({});
    setTemplate(nextTemplateId);
    const base = templates.find(s => s.id === nextTemplateId);
    const cloned = base ? duplicateStudy(base, study.title) : blank();
    setTags(base ? organization.tagsOf(base.id).map(tag => tag.id) : []);
    const draft: Study = { ...cloned, id: study.id, title: study.title, revision: study.revision, template: false };
    const tuned = retuneStudy(draft, study.tuning);
    const applied = tuned ?? draft;
    setNeedsStrings(!tuned);
    choices.current = savedViewChoices(applied);
    setStudy(applied);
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
      case 'metronome': return makeMetronome(instrument.id, title, data.metronomeSound, data.metronomeAccentSound);
      case 'song': return makeSong(instrument.id, title);
    }
  };
  const attach = (material: Material) => {
    const kind = material.kind;
    const isNewAttachment = !study[kind];
    const next: Partial<Study> = { [kind]: material };
    if (isNewAttachment) next.views = attachModuleViews(study, kind, choices.current);
    if (kind === 'metronome' && isNewAttachment) next.click = true;
    if (kind === 'metronome' && material.ramp !== study.metronome?.ramp) {
      previewControls.current?.stop();
      if (material.ramp) next.bpm = material.ramp.startBpm;
    }
    if (kind === 'tab' && !study.metronome?.ramp && (study.tab?.id !== material.id || study.bpm === study.tab?.bpm)) {
      next.bpm = Math.max(20, Math.min(400, material.bpm));
    }
    // Imported TAB keeps its original fingering. Attaching chords must never
    // change the tuning of an existing TAB or discard any strings.
    if (kind === 'tab' || kind === 'harmony') {
      const tuning = kind === 'tab' ? material.tuning : study.tab?.tuning ?? material.sequence.tuning;
      const tuned = retuneStudy({ ...study, ...next }, tuning);
      setNeedsStrings(!tuned);
      if (!tuned) return;
      setStudy(tuned);
    } else {
      update(next);
    }
    forgetModule(kind);
  };
  const restore = ({ material, settings, views: savedViews }: DetachedModule) => {
    const { kind } = material;
    if (kind === 'metronome') previewControls.current?.stop();
    // Undo callbacks may outlive several edits. Use the latest display and click choices.
    const preferences = { ...choices.current };
    setStudy(current => {
      const restored = {
        ...current,
        [kind]: material,
        ...settings,
        views: attachModuleViews(current, kind, preferences, true, savedViews),
        ...(kind === 'metronome' ? { click: preferences.click ?? current.click } : {}),
        ...(kind === 'metronome' && material.ramp ? { bpm: material.ramp.startBpm } : {}),
      };
      let next: Study | undefined = restored;
      if (kind === 'tab' || kind === 'harmony') {
        // A TAB may need its original string count if the tuning changed while it was off.
        next = retuneStudy(restored, current.tuning);
        if (!next && kind === 'tab') next = retuneStudy(restored, material.tuning);
      }
      if (!next) return current;
      focusModule.current = kind;
      return next;
    });
    if (kind === 'tab') setNeedsStrings(false);
    forgetModule(kind);
  };
  const detach = (kind: Kind, keepDraft = false) => {
    const material = study[kind];
    if (!material) return;
    const views = detachModuleViews(study, kind, choices.current);
    const savedViews = moduleActiveViews(study, kind);
    const settings: DetachedModule['settings'] = {};
    const next: Partial<Study> = { [kind]: undefined, views };
    if (kind === 'rhythm') {
      settings.displacement = study.displacement;
      next.displacement = 0;
    } else if (kind === 'melody') {
      settings.random = study.random;
      next.random = false;
    } else if (kind === 'metronome') {
      previewControls.current?.stop();
      choices.current.click = study.click;
      next.click = false;
    } else if (kind === 'tab') {
      setNeedsStrings(false);
    }
    const freshSnap = freshSnapshots.current[kind];
    const currentSnap = draftSnapshot(material, settings, kind === 'metronome' ? study.click : undefined);
    const entry: DetachedModule = {
      material,
      settings,
      views: savedViews,
      edited: freshSnap === undefined || currentSnap !== freshSnap,
    };
    setStudy(current => ({ ...current, ...next }));
    if (keepDraft) {
      const existingToast = undoToasts.current.get(kind);
      if (existingToast !== undefined) {
        dismissAppToast(existingToast);
        undoToasts.current.delete(kind);
      }
      setPaused(current => ({ ...current, [kind]: entry }));
    } else {
      delete freshSnapshots.current[kind];
      forgetModule(kind);
      const toast = showAppToast({
        message: t('settings.models.remove') + ' · ' + t(types[kind]),
        tone: 'info',
        durationMs: 6000,
        action: { label: t('common.undo'), onClick: () => restore(entry) },
      });
      undoToasts.current.set(kind, toast);
    }
    focusModule.current = kind;
  };
  // The picker keeps a draft while off. Removing with × lets the user start fresh.
  const toggleModule = (kind: Kind) => {
    if (study[kind]) {
      detach(kind, true);
    } else if (paused[kind]) {
      restore(paused[kind]);
    } else {
      const material = create(kind);
      freshSnapshots.current[kind] = draftSnapshot(
        material,
        defaultModuleSettings(kind),
        kind === 'metronome' ? true : undefined,
      );
      attach(material);
    }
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
      case 'song': return <SongFields value={m} onChange={attach} />;
    }
  };
  const setView = (view: View, visible: boolean) => {
    choices.current[view] = visible;
    setStudy(current => ({
      ...current,
      views: visible
        ? (current.views.includes(view) ? current.views : [...current.views, view])
        : current.views.filter(v => v !== view),
    }));
  };
  const viewSwitch = (view: View) => (
    <label key={view}>
      <input type="checkbox" checked={study.views.includes(view)} onChange={e => setView(view, e.target.checked)}/>
      {t(displays[view])}
    </label>
  );
  const materialEditor = (kind: Kind) => {
    const m = study[kind];
    if (!m) return null;
    const head = saved.find(other => other.id === m.id && other.kind === kind);
    const changed = head && head.revision !== (m.basedOnRevision ?? m.revision);
    return <Card key={kind} className={styles.stack}>
      <div className={styles.moduleHeader}>
        <h2>{t(types[kind])}</h2>
        <div className={styles.row}>
          {(Object.keys(displays) as View[]).filter(v => viewOwner(study, v) === kind).map(viewSwitch)}
          {m.kind === 'harmony' && <label>
            <input type="checkbox" checked={!!m.showChordTab}
              onChange={e => {
                if (e.target.checked) {
                  update({ harmony: { ...m, showChordTab: true } });
                } else {
                  const rest = { ...m };
                  delete rest.showChordTab;
                  update({ harmony: rest });
                }
              }} />
            {t('study.chordTab')}
          </label>}
        </div>
        <Button size="sm" variant="ghost" icon="close" aria-label={t('settings.models.remove') + ' · ' + t(types[kind])}
          onClick={() => detach(kind)} />
      </div>
      {kind === 'harmony' && m.kind === 'harmony' && <div className={styles.row}>
        <SequenceVoicings key={m.sequence.id} sequence={m.sequence} study={study}
          onOpen={() => previewControls.current?.stop()}
          onOptionsChange={voicingOptions => {
            if (voicingOptions) {
              attach({ ...m, voicingOptions });
            } else {
              const rest = { ...m };
              delete rest.voicingOptions;
              attach(rest);
            }
          }}
          onApply={sequence => attach({ ...m, sequence })} />
      </div>}
      {materialFields(m)}
      {kind === 'rhythm' && <div className={styles.shiftRow}>
        <NumberField label={t('study.shift')} min={-4096} max={4096}
          value={study.displacement} onChange={displacement => update({ displacement })}/>
        <span className={styles.help}>{t('study.shiftHelp')}</span>
      </div>}
      {kind === 'melody' && <label><input type="checkbox" checked={study.random}
        onChange={e => update({ random: e.target.checked })}/>{t('bend.random')}</label>}
      <details>
        <summary>{t('study.saved')}{head ? ' · ' + head.title : ''}</summary>
        <div className={styles.formRow}>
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
        <Button onClick={() => guardAction(close)}>{t(routineId && targetRoutine ? 'builder.backToRoutine' : 'common.cancel')}</Button>
        <Button variant="primary" icon="check" disabled={saving} onClick={() => void commit(stale)}>{t(stale ? 'rig.saveAsNew' : 'common.save')}</Button>
      </div>
    </div>
    {targetRoutine && (
      <p className={styles.note} role="status">
        {t(addToRoutineId ? 'builder.willAddToRoutine' : 'builder.editingFromRoutine', { name: targetRoutine.name })}
      </p>
    )}
    {stale && <p role="alert">{t('study.stale')}</p>}
    {failed && <p role="alert">{t('study.saveFailed')}</p>}
    {(!valid || (warning && !study.title.trim())) && <p role="alert">{t('study.invalid')}</p>}
    <div className={styles.editor}>
      <div className={styles.stack}>
        <Card className={styles.details}>
          <div className={styles.section}>
            <h2>{t('study.details')}</h2>
            <label><input type="checkbox" checked={study.template}
              onChange={e => update({ template: e.target.checked })}/>{t('study.saveAsTemplate')}</label>
          </div>
          <div className={styles.formRow}>
            {!source ? (
              <div className={styles.metaGrid}>
                <label className={styles.field}>{t('study.template')}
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
                </label>
                <div className={styles.field}>
                  <label htmlFor={folderSelectId} className={styles.fieldLabel}>{t('study.folder')}</label>
                  <ExerciseFolderPicker selectId={folderSelectId} compact folders={organization.folders} value={folderId} onChange={setSelectedFolderId} />
                </div>
              </div>
            ) : (
              <div className={styles.field}>
                <label htmlFor={folderSelectId} className={styles.fieldLabel}>{t('study.folder')}</label>
                <ExerciseFolderPicker selectId={folderSelectId} compact folders={organization.folders} value={folderId} onChange={setSelectedFolderId} />
              </div>
            )}
            <div className={styles.titleRow}>
              <StudyIconPicker study={study} onChange={icon => update({ icon })} />
              <label className={styles.field}>{t('builder.exerciseTitle')}
                <input required maxLength={100} value={study.title} onChange={e => update({ title: e.target.value })} />
              </label>
            </div>
          </div>
          <div className={styles.extras}>
            <details>
              <summary>{t('organize.tags')} · {tags.map(id => organization.canonical.get(id)?.name).filter(Boolean).join(', ') || t('organize.untagged')}</summary>
              <TagPicker selected={tags} change={setTags} />
            </details>
            <details>
              <summary>{t('study.description')}</summary>
              <textarea aria-label={t('study.description')} rows={4} maxLength={1000} value={study.cues}
                onChange={e => update({ cues: e.target.value })}/>
            </details>
          </div>
        </Card>
        <StudySettings study={study} update={updateSettings} template={template} defaultTuning={data.guitarTuning}
          fretboardSwitch={!viewOwner(study, 'fretboard') && viewSwitch('fretboard')}
          onTuningChange={tuning => {
            const tuned = retuneStudy(study, tuning);
            setNeedsStrings(!tuned);
            if (tuned) setStudy(tuned);
          }}/>
        {needsStrings && study.tab && <p role="alert">{t('study.tabNeedsStrings')}</p>}
        <Card className={styles.stack + ' ' + styles.modules}>
          <h2>{t('study.materials')}</h2>
          <div className={styles.modulePicker}>
            {kinds.map(kind =>
              <Button key={kind} ref={node => { moduleButtons.current[kind] = node; }}
                aria-pressed={!!study[kind]} icon={study[kind] ? 'check' : 'add'}
                onClick={() => toggleModule(kind)}>
                {t(types[kind])}
              </Button>)}
          </div>
          {study.views.filter(v => v !== 'fretboard' && !viewOwner(study, v)).map(viewSwitch)}
          {!!saved.length && <label className={styles.field}>{t('study.saved')}
            <select value="" onChange={e => {
              const item = saved.find(s => s.id === e.target.value);
              if (item) {
                delete freshSnapshots.current[item.kind];
                attach(item);
              }
            }}>
              <option disabled value="">—</option>
              {saved.map(item => <option key={item.id} value={item.id}>{t(types[item.kind])} · {item.title}</option>)}
            </select>
          </label>}
        </Card>
        {kinds.map(materialEditor)}
      </div>
      <aside className={styles.stack + ' ' + styles.preview}>
        <h2>{t('ui.tonePreview')}</h2>
        {valid && <StudyPlayer controlsRef={previewControls} study={study} onMetronomeChange={attach} preview editing />}
      </aside>
    </div>
    {pending && <ModalDialog open title={t('study.update')} onClose={() => setPending(undefined)}
      footer={<><Button onClick={() => setPending(undefined)}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => {
          delete freshSnapshots.current[pending.kind];
          attach(pending);
          setPending(undefined);
        }}>{t('study.apply')}</Button></>}>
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

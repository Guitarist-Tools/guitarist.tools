import { describe, expect, it } from 'vitest';
import {
  addPedalToBoard,
  arePedalboardsEqual,
  clonePedalboardConfig,
  createBlankPedalboard,
  createDefaultPedalboard,
  createDefaultPedalboardForInstrument,
  createDefaultSavedRigs,
  formatChainSummary,
  getRigVoicing,
  movePedalInSlot,
  movePedalToSlotIndex,
  PEDAL_CATALOG,
  removePedalFromBoard,
  RIG_PRESETS,
  selectNamProfile,
  togglePedalBypass,
  togglePedalPosition,
  updateNamPedalProfile,
  updatePedalParam,
} from './pedalboard';
import { BUNDLED_CABINET_IRS, BUNDLED_NAM_PROFILES } from './namBuiltins';

describe('NAM-powered pedalboard domain model', () => {
  it('routes every Quick Rig preset exclusively through real bundled NAM captures and .wav Cab IRs', () => {
    expect(BUNDLED_NAM_PROFILES.length).toBe(6);
    expect(BUNDLED_CABINET_IRS.length).toBe(3);
    expect(PEDAL_CATALOG.length).toBeGreaterThanOrEqual(10);

    for (const preset of RIG_PRESETS) {
      const board = preset.build();
      expect(board.nam.enabled).toBe(true);
      expect(board.nam.activeProfileId).toBeTruthy();
      expect(board.nam.cabEnabled).toBe(true);
      expect(board.nam.activeIrId).toBeTruthy();
    }
  });

  it('switches NAM profiles with matched Cab IRs and reorders/bypasses/removes pedals cleanly', () => {
    let board = createDefaultPedalboard();
    board = selectNamProfile(board, 'nam-jcm800', 'Marshall JCM800 (NAM)', 'ir-celestion');
    expect(board.nam.activeProfileId).toBe('nam-jcm800');
    expect(board.nam.activeIrId).toBe('ir-celestion');

    board = addPedalToBoard(board, 'ds1');
    const preBefore = board.pedals.filter((p) => p.position === 'pre');
    expect(preBefore.length).toBe(2);
    const secondPreId = preBefore[1]!.id;

    board = movePedalInSlot(board, secondPreId, -1);
    const preAfter = board.pedals.filter((p) => p.position === 'pre');
    expect(preAfter[0]!.id).toBe(secondPreId);

    board = updatePedalParam(board, secondPreId, 'dist', 85);
    expect(board.pedals.find((p) => p.id === secondPreId)?.params.dist).toBe(85);
    board = togglePedalBypass(board, secondPreId);
    expect(formatChainSummary(board)).not.toContain('DS-1');

    board = togglePedalBypass(board, secondPreId);
    board = togglePedalPosition(board, secondPreId);
    expect(board.pedals.find((p) => p.id === secondPreId)?.position).toBe('post');
    expect(formatChainSummary(board)).toContain('JCM800 NAM + Celestion Cab → DS-1');

    board = removePedalFromBoard(board, secondPreId);
    expect(board.pedals.some((p) => p.id === secondPreId)).toBe(false);
  });

  it('includes expanded iconic pedals, supports explicit rail placement, and deep-clones saved rigs', () => {
    const types = new Set(PEDAL_CATALOG.map((p) => p.type));
    expect(types.has('blues-driver')).toBe(true);
    expect(types.has('fuzz')).toBe(true);
    expect(types.has('phaser')).toBe(true);
    expect(types.has('tremolo')).toBe(true);
    expect(types.has('nam')).toBe(true);
    expect(PEDAL_CATALOG.length).toBe(15);

    const saved = createDefaultSavedRigs();
    expect(saved.length).toBe(RIG_PRESETS.length);
    const cloned = clonePedalboardConfig(saved[0]!.board);
    const updated = addPedalToBoard(cloned, 'tremolo', 'post');
    expect(updated.pedals.at(-1)?.position).toBe('post');
    expect(saved[0]!.board.pedals.length).toBe(cloned.pedals.length);
  });

  it('reorders pedals within a rail and drags pedals across Pre-Amp and FX Loop rails', () => {
    let board = createDefaultPedalboard();
    board = addPedalToBoard(board, 'phaser', 'pre');
    board = addPedalToBoard(board, 'fuzz', 'pre');
    const preBefore = board.pedals.filter((p) => p.position === 'pre');
    expect(preBefore.map((p) => p.type)).toEqual(['ts808', 'phaser', 'fuzz']);

    // Move fuzz to index 0 (front of Pre-Amp rail)
    const fuzzId = preBefore[2]!.id;
    board = movePedalToSlotIndex(board, fuzzId, 'pre', 0);
    expect(board.pedals.filter((p) => p.position === 'pre').map((p) => p.type)).toEqual([
      'fuzz',
      'ts808',
      'phaser',
    ]);

    // Drag phaser across to FX Loop (Post) at index 0
    const phaserId = preBefore[1]!.id;
    board = movePedalToSlotIndex(board, phaserId, 'post', 0);
    expect(board.pedals.filter((p) => p.position === 'pre').map((p) => p.type)).toEqual([
      'fuzz',
      'ts808',
    ]);
    expect(board.pedals.filter((p) => p.position === 'post')[0]?.type).toBe('phaser');
  });

  it('ships curated bass-voiced factory rigs with bass pickups and preserves default guitar preset index', () => {
    expect(RIG_PRESETS[5]?.id).toBe('metal-5153');
    const defaultGuitar = createDefaultPedalboard();
    expect(defaultGuitar.nam.activeProfileId).toBe('nam-5153');
    expect(defaultGuitar.voicing).toBe('guitar');

    const saved = createDefaultSavedRigs();
    const bassRigs = saved.filter((r) => getRigVoicing(r) === 'bass');
    expect(bassRigs.length).toBeGreaterThanOrEqual(3);
    expect(bassRigs.map((r) => r.board.pickup)).toEqual(
      expect.arrayContaining(['p-bass', 'j-bass', 'bass-active-hb']),
    );
    const defaultBass = createDefaultPedalboardForInstrument('bass');
    expect(defaultBass.voicing).toBe('bass');
    expect(clonePedalboardConfig(defaultBass).voicing).toBe('bass');
  });

  it('supports multiple NAM capture pedal blocks with deep cloning, equality checks, and chain labels', () => {
    let board = createDefaultPedalboard();
    board = addPedalToBoard(board, 'nam', 'pre');
    const preNamId = board.pedals.at(-1)!.id;
    board = updateNamPedalProfile(board, preNamId, {
      profileId: 't3k-nam-odr1',
      profileName: 'Nobels ODR-1',
      tone3000: {
        tone_id: 1,
        model_id: 2,
        tone_title: 'ODR-1',
        model_name: 'Drive',
        creator: 'tester',
        format: 'nam',
        gear: 'pedal',
        download_url: null,
      },
    });
    expect(formatChainSummary(board)).toContain('Nobels ODR-1');

    const cloned = clonePedalboardConfig(board);
    expect(arePedalboardsEqual(board, cloned)).toBe(true);

    const modified = updateNamPedalProfile(cloned, preNamId, {
      profileId: 't3k-nam-klon',
      profileName: 'Klon Capture',
      normalize: false,
    });
    expect(arePedalboardsEqual(board, modified)).toBe(false);
    expect(board.pedals.find((p) => p.id === preNamId)?.namProfileName).toBe('Nobels ODR-1');
    expect(board.pedals.find((p) => p.id === preNamId)?.namNormalize).toBe(true);
    expect(modified.pedals.find((p) => p.id === preNamId)?.namNormalize).toBe(false);
  });

  it('creates completely blank guitar and bass rigs from scratch', () => {
    const blankGuitar = createBlankPedalboard('guitar');
    expect(blankGuitar.pedals).toEqual([]);
    expect(blankGuitar.nam.enabled).toBe(false);
    expect(blankGuitar.nam.activeProfileId).toBeNull();
    expect(blankGuitar.nam.cabEnabled).toBe(false);
    expect(blankGuitar.nam.activeIrId).toBeNull();
    expect(blankGuitar.voicing).toBe('guitar');

    const blankBass = createBlankPedalboard('bass');
    expect(blankBass.voicing).toBe('bass');
    expect(blankBass.pickup).toBe('p-bass');
    expect(blankBass.pedals).toEqual([]);
  });
});

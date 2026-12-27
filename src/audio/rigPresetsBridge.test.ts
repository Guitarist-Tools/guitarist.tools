import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addPedalToBoard,
  createDefaultPedalboard,
  updateNamPedalProfile,
  updatePedalParam,
} from '../domain/pedalboard';
import {
  deleteDesktopUserPreset,
  listDesktopUserPresets,
  overwriteDesktopUserPreset,
  parseRigPresetJson,
  pedalboardToRigPresetFile,
  rigPresetFileToSavedRig,
  saveNewDesktopUserPreset,
} from './rigPresetsBridge';

describe('rigPresetsBridge', () => {
  it('round-trips a PedalboardConfig with TONE3000 IDs through RigPresetFile JSON', () => {
    const board = createDefaultPedalboard();
    board.nam.modelTone3000 = {
      tone_id: 4201,
      model_id: 9912,
      tone_title: 'EVH 5150 III',
      model_name: 'Red Channel',
      creator: 'toneguy',
      format: 'nam',
      download_url: 'https://www.tone3000.com/dl/9912.nam',
    };
    board.nam.irTone3000 = {
      tone_id: 5100,
      model_id: 7777,
      tone_title: 'Mesa 4x12',
      model_name: 'V30 SM57',
      creator: 'cabguy',
      format: 'ir',
      download_url: null,
    };

    const file = pedalboardToRigPresetFile('My Petrucci Lead', board);
    const json = JSON.stringify(file, null, 2);
    const parsed = parseRigPresetJson(json);
    const restored = rigPresetFileToSavedRig(parsed, {
      path: 'C:/Users/zach/AppData/Local/guitarist-tools/presets/my-petrucci-lead.json',
    });

    expect(restored.isFactory).toBe(false);
    expect(restored.name).toBe('My Petrucci Lead');
    expect(restored.externalPresetPath).toContain('my-petrucci-lead.json');
    expect(restored.board.nam.modelTone3000?.tone_id).toBe(4201);
    expect(restored.board.nam.modelTone3000?.model_id).toBe(9912);
    expect(restored.board.nam.irTone3000?.tone_id).toBe(5100);
    expect(restored.board.nam.irTone3000?.model_id).toBe(7777);
    expect(restored.board.pedals.length).toBe(board.pedals.length);
  });

  it('imports a preset created by standalone rig without web-only model_id fields', () => {
    const standaloneJson = JSON.stringify({
      name: 'Standalone 5153',
      params: {
        trimDb: 0,
        inputGateDb: -56,
        namEnabled: true,
        inputDb: 2,
        outputDb: -1,
        normalize: true,
        gateThresholdDb: -70,
        eqEnabled: true,
        bass: 60,
        mid: 45,
        treble: 68,
        cabEnabled: true,
        volume: 0.85,
        voicing: 'guitar',
      },
      pedals: [
        { id: 10, kind: 'ts808', enabled: true, position: 'pre', params: { drive: 20, tone: 65, level: 80 } },
        { id: 11, kind: 'delay', enabled: true, position: 'post', params: { time: 350, feedback: 40, mix: 30 } },
      ],
      plugins: [],
      model_path: 'D:/code/repos/guitarist.tools/public/nam/models/5153.nam',
      ir_path: 'D:/code/repos/guitarist.tools/public/nam/irs/mesa.wav',
    });

    const parsed = parseRigPresetJson(standaloneJson);
    const imported = rigPresetFileToSavedRig(parsed);
    expect(imported.isFactory).toBe(false);
    expect(imported.board.nam.activeProfileId).toBe('nam-5153');
    expect(imported.board.nam.activeIrId).toBe('ir-mesa');
    expect(imported.board.pedals.map((p) => p.type)).toEqual(['ts808', 'delay']);
  });

  it('does not misclassify custom captures or IRs via loose substring matching', () => {
    const customJson = JSON.stringify({
      name: 'Custom JCM900 Rig',
      params: {
        trimDb: 0,
        inputGateDb: -56,
        namEnabled: true,
        inputDb: 0,
        outputDb: 0,
        normalize: true,
        gateThresholdDb: -80,
        eqEnabled: false,
        bass: 50,
        mid: 50,
        treble: 50,
        cabEnabled: true,
        volume: 0.8,
        voicing: 'guitar',
      },
      pedals: [],
      model_path: 'C:/Users/me/Captures/JCM900.nam',
      ir_path: 'C:/Users/me/IRs/mesa-oversized-v30.wav',
    });

    const parsed = parseRigPresetJson(customJson);
    const imported = rigPresetFileToSavedRig(parsed);
    expect(imported.board.nam.activeProfileId).toBeNull();
    expect(imported.board.nam.activeProfileName).toBe('jcm900');
    expect(imported.board.nam.activeIrId).toBeNull();
    expect(imported.board.nam.activeIrName).toBe('mesa-oversized-v30');
  });

  it('accepts legacy camelCase Tone3000AssetRef fields and rejects malformed preset shapes', () => {
    const legacyJson = JSON.stringify({
      name: 'Legacy CamelCase Preset',
      params: {
        trimDb: 0,
        inputGateDb: -56,
        namEnabled: true,
        inputDb: 0,
        outputDb: 0,
        normalize: true,
        gateThresholdDb: -80,
        eqEnabled: false,
        bass: 50,
        mid: 50,
        treble: 50,
        cabEnabled: false,
        volume: 0.8,
        voicing: 'guitar',
      },
      pedals: [null, 'bad', { id: 10, kind: 'ts808', enabled: true, position: 'pre', params: { drive: 30 } }],
      model_path: null,
      ir_path: null,
      model_tone3000: {
        toneId: 123,
        modelId: 456,
        toneTitle: 'Twin Reverb',
        modelName: 'Bright',
        creator: 'studio',
        format: 'nam',
        downloadUrl: 'https://www.tone3000.com/dl/456.nam',
      },
    });

    const parsed = parseRigPresetJson(legacyJson);
    const imported = rigPresetFileToSavedRig(parsed);
    expect(imported.board.nam.modelTone3000).toEqual({
      tone_id: 123,
      model_id: 456,
      tone_title: 'Twin Reverb',
      model_name: 'Bright',
      creator: 'studio',
      format: 'nam',
      download_url: 'https://www.tone3000.com/dl/456.nam',
    });
    expect(imported.board.nam.activeProfileId).toBe('t3k-nam-456');
    expect(imported.board.pedals.map((p) => p.type)).toEqual(['ts808']);

    expect(() => parseRigPresetJson('[]')).toThrow(/must be an object/i);
    expect(() => parseRigPresetJson(JSON.stringify({ name: 'Bad', params: [] }))).toThrow(/missing required/i);

    const nullT3k = parseRigPresetJson(
      JSON.stringify({
        name: 'Null T3K IDs',
        params: { namEnabled: true },
        model_tone3000: { tone_id: null, model_id: '' },
      }),
    );
    expect(nullT3k.model_tone3000).toBeNull();
  });

  describe('mobile native runtime & non-array desktop guards', () => {
    const origWindow = globalThis.window;
    const origNavigator = globalThis.navigator;

    afterEach(() => {
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
      Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
    });

    it('skips desktop filesystem rig_*_user_preset IPC on Mobile Tauri runtime (iOS & Android)', async () => {
      const invokeSpy = vi.fn(async () => {
        throw new Error('Should not invoke desktop filesystem rig preset commands on mobile');
      });
      Object.defineProperty(globalThis, 'window', {
        value: { __TAURI_INTERNALS__: { invoke: invokeSpy } },
        configurable: true,
      });

      const board = createDefaultPedalboard();
      for (const ua of [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36',
      ]) {
        Object.defineProperty(globalThis, 'navigator', {
          value: { userAgent: ua, maxTouchPoints: 5 },
          configurable: true,
        });
        expect(await listDesktopUserPresets()).toEqual([]);
        expect(await saveNewDesktopUserPreset('Mobile Patch', board)).toBeNull();
        expect(await overwriteDesktopUserPreset('/tmp/p.json', 'Mobile Patch', board)).toBeNull();
        await expect(deleteDesktopUserPreset('/tmp/p.json')).resolves.toBeUndefined();
      }
      expect(invokeSpy).not.toHaveBeenCalled();
    });

    it('returns empty array safely when desktop rig_list_user_presets returns non-array payload', async () => {
      Object.defineProperty(globalThis, 'window', {
        value: { __TAURI_INTERNALS__: { invoke: vi.fn(async () => null) } },
        configurable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', maxTouchPoints: 0 },
        configurable: true,
      });
      expect(await listDesktopUserPresets()).toEqual([]);
    });
  });

  it('round-trips NAM pedal block capture metadata, gains, and normalize flag through RigPresetFile', () => {
    let board = createDefaultPedalboard();
    board = addPedalToBoard(board, 'nam', 'pre');
    const namPedalId = board.pedals.at(-1)!.id;
    board = updatePedalParam(board, namPedalId, 'inputDb', 3.5);
    board = updatePedalParam(board, namPedalId, 'outputDb', -2);
    board = updateNamPedalProfile(board, namPedalId, {
      profileId: 't3k-nam-555',
      profileName: 'ODR-1 Drive',
      normalize: false,
      tone3000: {
        tone_id: 101,
        model_id: 555,
        tone_title: 'Nobels ODR-1',
        model_name: 'Medium Gain',
        creator: 'builder',
        format: 'nam',
        gear: 'pedal',
        download_url: 'https://www.tone3000.com/dl/555.nam',
      },
    });

    const exported = pedalboardToRigPresetFile('Multi NAM Rig', board);
    const parsed = parseRigPresetJson(JSON.stringify(exported));
    const reimported = rigPresetFileToSavedRig(parsed);
    const restored = reimported.board.pedals.find((p) => p.type === 'nam');

    expect(restored).toBeDefined();
    expect(restored?.namProfileId).toBe('t3k-nam-555');
    expect(restored?.namProfileName).toBe('ODR-1 Drive');
    expect(restored?.namNormalize).toBe(false);
    expect(restored?.params.inputDb).toBe(3.5);
    expect(restored?.params.outputDb).toBe(-2);
    expect(restored?.namTone3000?.gear).toBe('pedal');
  });

  it('round-trips main amp model_quality_tier and ignores prototype-shadowing slot param keys', () => {
    const board = createDefaultPedalboard();
    board.nam.qualityTier = 'lite';
    const file = pedalboardToRigPresetFile('Lite Amp', board);
    expect(file.model_quality_tier).toBe('lite');
    file.pedals = [
      {
        id: 10,
        kind: 'ts808',
        enabled: true,
        position: 'pre',
        params: {
          drive: 42,
          ['constructor']: 999,
          ['toString']: 123,
          ['prototype']: 456,
        } as Record<string, number>,
      },
    ];
    const parsed = parseRigPresetJson(JSON.stringify(file));
    const roundTripped = rigPresetFileToSavedRig(parsed);
    expect(roundTripped.board.nam.qualityTier).toBe('lite');
    const pedalParams = roundTripped.board.pedals[0]!.params;
    expect(pedalParams.drive).toBe(42);
    expect(Object.hasOwn(pedalParams, 'constructor')).toBe(false);
    expect(Object.hasOwn(pedalParams, 'toString')).toBe(false);
    expect(Object.hasOwn(pedalParams, 'prototype')).toBe(false);
  });
});

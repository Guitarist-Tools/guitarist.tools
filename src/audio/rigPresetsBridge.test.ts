import { describe, expect, it } from 'vitest';
import { createDefaultPedalboard } from '../domain/pedalboard';
import {
  parseRigPresetJson,
  pedalboardToRigPresetFile,
  rigPresetFileToSavedRig,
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
});

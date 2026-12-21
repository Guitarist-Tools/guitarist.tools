import { expect, it } from 'vitest';
import { DEFAULT_CHORD_SPEC } from '../../domain/chordCatalog';
import { DEFAULT_GUITAR_TUNING_CONFIG } from '../../domain/tuning';
import { chordDiagram } from './chordDiagram';

it('spells the bass of C over G♯/B♯ separately from the upper C', () => {
  const chord = { ...DEFAULT_CHORD_SPEC, lower: { rootPc: 8, quality: 'major' }, inversion: 1 } as const;
  const diagram = chordDiagram([8, 8, 9, 6, 6, 8], DEFAULT_GUITAR_TUNING_CONFIG, { chord, leftHanded: false });
  expect(diagram.strings.map(string => string.note)).toEqual(['B♯', 'D♯', 'G♯', 'E', 'G', 'C']);
});

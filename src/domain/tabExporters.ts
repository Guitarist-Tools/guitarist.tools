import { APP_EDITION } from '../config/appEdition';
import type { CustomTabDocument } from './tabBuilder';
import { getDocumentTracks } from './tabTracks';
import { barsToAsciiTab, type TabBar, type TabNote } from './tabModel';
import { partitionBarVoices } from './transcriptionScore';
import { getStringOpenMidi, normalizeGuitarTuning, type GuitarTuningConfig } from './tuning';
import { downloadBlobFile } from '../utils/blobDownload';

const PITCH_NAMES = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'] as const;
const PITCH_ALTER = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0] as const;

const VALID_XML_DYNAMICS = new Set(['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff']);

function escapeXml(value: string): string {
  return value
    // Strip illegal XML 1.0 control characters before entity escaping.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeXmlInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
}

function safeXmlNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function midiToXmlPitch(midi: number): { step: string; alter: number; octave: number } {
  const clamped = Math.max(12, Math.min(127, Math.round(midi)));
  const pc = clamped % 12;
  return {
    step: PITCH_NAMES[pc]!,
    alter: PITCH_ALTER[pc]!,
    octave: Math.floor(clamped / 12) - 1,
  };
}

function sixteenthsToXmlType(sixteenths: number): string {
  if (sixteenths >= 14) return 'whole';
  if (sixteenths >= 7) return 'half';
  if (sixteenths >= 3.5) return 'quarter';
  if (sixteenths >= 1.75) return 'eighth';
  if (sixteenths >= 0.85) return '16th';
  return '32nd';
}

function buildStaffTuningXml(tuning: GuitarTuningConfig): string {
  const lines: string[] = [`          <staff-lines>${tuning.stringCount}</staff-lines>`];
  // MusicXML staff-tuning line="1" is lowest-pitched string (bottom line) up to stringCount (top line)
  for (let i = 0; i < tuning.stringCount; i += 1) {
    const stringIdx = tuning.stringCount - 1 - i;
    const openMidi = getStringOpenMidi(stringIdx, tuning);
    const p = midiToXmlPitch(openMidi);
    lines.push(
      `          <staff-tuning line="${i + 1}"><tuning-step>${p.step}</tuning-step>${p.alter ? `<tuning-alter>${p.alter}</tuning-alter>` : ''}<tuning-octave>${p.octave}</tuning-octave></staff-tuning>`,
    );
  }
  return lines.join('\n');
}

function hasFollowingTiedNote(
  bars: readonly TabBar[],
  barIdx: number,
  stepInBar: number,
  note: TabNote,
  voiceBar?: TabBar,
): boolean {
  if (note.dead) return false;
  const currentBar = voiceBar ?? bars[barIdx];
  if (!currentBar) return false;
  const currentSteps = Math.max(1, currentBar.stepsPerBar || currentBar.columns.length || 16);
  const limit = Math.min(currentBar.columns.length, currentSteps);

  for (let s = stepInBar + 1; s < limit; s += 1) {
    const col = currentBar.columns[s]!;
    if (col.notes.length === 0) {
      if (col.restDurationSteps) return false;
      continue;
    }
    const sameString = col.notes.find((n) => n.stringIndex === note.stringIndex);
    if (sameString) {
      return Boolean(sameString.tied && !sameString.dead && sameString.fret === note.fret);
    }
  }

  const nextFirstCol = bars[barIdx + 1]?.columns[0];
  if (!nextFirstCol) return false;
  if (stepInBar + Math.max(1, note.durationSteps ?? 1) < currentSteps) return false;
  return nextFirstCol.notes.some(
    (n) =>
      Boolean(n.tied && !n.dead && n.stringIndex === note.stringIndex && n.fret === note.fret) &&
      (!voiceBar || n.voice === undefined || note.voice === undefined || n.voice === note.voice),
  );
}

function findNextEventStep(bar: TabBar, fromStep: number, limit: number, steps: number): number {
  for (let k = fromStep + 1; k < limit; k += 1) {
    const candidate = bar.columns[k]!;
    if (candidate.notes.length > 0 || candidate.restDurationSteps) {
      return k;
    }
  }
  return steps;
}

function buildNoteXml(
  note: TabNote,
  durationDivs: number,
  sixteenths: number,
  isChordTone: boolean,
  colExtras?: { pickStroke?: 'down' | 'up'; brush?: string; lyric?: string; tieStart?: boolean; voice?: 1 | 2 },
): string {
  const p = midiToXmlPitch(note.midiNote);
  const type = sixteenthsToXmlType(sixteenths);
  const technical: string[] = [
    `<string>${safeXmlInt(note.stringIndex, 0) + 1}</string>`,
    `<fret>${note.dead ? 0 : safeXmlInt(note.fret, 0)}</fret>`,
  ];
  if (note.technique === 'h') technical.push('<hammer-on type="start">H</hammer-on>');
  if (note.technique === 'p') technical.push('<pull-off type="start">P</pull-off>');
  if (note.technique === 'b') {
    const rawAlter = safeXmlNumber(note.bendSemitones, 0);
    const alter = rawAlter > 0 ? rawAlter : 2;
    const release =
      note.bendStyle === 'bend-release'
        ? '<release/>'
        : note.bendStyle === 'pre-bend'
          ? '<pre-bend/>'
          : note.bendStyle === 'pre-bend-release'
            ? '<pre-bend/><release/>'
            : '';
    technical.push(`<bend><bend-alter>${alter}</bend-alter>${release}</bend>`);
  }
  if (note.harmonic === 'natural') technical.push('<harmonic><natural/></harmonic>');
  else if (note.harmonic) technical.push('<harmonic><artificial/></harmonic>');
  if (note.tapped) technical.push('<tap>T</tap>');
  if (note.finger) technical.push(`<fingering>${escapeXml(note.finger)}</fingering>`);
  if (!isChordTone && colExtras?.pickStroke === 'down') technical.push('<down-bow/>');
  if (!isChordTone && colExtras?.pickStroke === 'up') technical.push('<up-bow/>');

  const articulations: string[] = [];
  if (note.accent) articulations.push('<accent/>');
  if (note.heavyAccent) articulations.push('<strong-accent/>');
  if (note.staccato) articulations.push('<staccato/>');

  const ornaments: string[] = [];
  if (note.technique === 'v') ornaments.push('<wavy-line type="start"/>');
  if (note.trillFret !== undefined) ornaments.push('<trill-mark/>');
  if (note.tremoloPick) {
    const marks = note.tremoloPick === '1/32' ? 3 : note.tremoloPick === '1/16' ? 2 : 1;
    ornaments.push(`<tremolo type="single">${marks}</tremolo>`);
  }

  const notations: string[] = [];
  if (note.tied) notations.push('<tied type="stop"/>');
  if (colExtras?.tieStart) notations.push('<tied type="start"/>');
  if (note.technique === 's') notations.push('<slide type="start"/>');
  if (ornaments.length > 0) notations.push(`<ornaments>${ornaments.join('')}</ornaments>`);
  if (articulations.length > 0) notations.push(`<articulations>${articulations.join('')}</articulations>`);
  if (colExtras?.brush) {
    const dir = colExtras.brush.endsWith('up') ? ' direction="up"' : ' direction="down"';
    notations.push(`<arpeggiate${dir}/>`);
  }
  notations.push(`<technical>${technical.join('')}</technical>`);

  const lines = ['      <note>'];
  if (note.grace) lines.push('        <grace slash="yes"/>');
  if (isChordTone) lines.push('        <chord/>');
  lines.push(
    `        <pitch><step>${p.step}</step>${p.alter ? `<alter>${p.alter}</alter>` : ''}<octave>${p.octave}</octave></pitch>`,
  );
  if (!note.grace) lines.push(`        <duration>${durationDivs}</duration>`);
  if (note.tied) lines.push('        <tie type="stop"/>');
  if (colExtras?.tieStart) lines.push('        <tie type="start"/>');
  if (colExtras?.voice !== undefined) lines.push(`        <voice>${colExtras.voice}</voice>`);
  lines.push(`        <type>${type}</type>`);
  if (note.doubleDotted) {
    lines.push('        <dot/>');
    lines.push('        <dot/>');
  } else if (note.dotted) {
    lines.push('        <dot/>');
  }
  if (note.tuplet) {
    const tupletVal = safeXmlInt(note.tuplet, 0);
    if (tupletVal > 0) {
      const normalNotes = tupletVal === 3 ? 2 : 4;
      lines.push(
        `        <time-modification><actual-notes>${tupletVal}</actual-notes><normal-notes>${normalNotes}</normal-notes></time-modification>`,
      );
    }
  }
  if (note.dead) lines.push('        <notehead>x</notehead>');
  else if (note.ghost) lines.push('        <notehead parentheses="yes">normal</notehead>');
  lines.push(`        <notations>${notations.join('')}</notations>`);
  if (!isChordTone && colExtras?.lyric) {
    lines.push(`        <lyric number="1"><text>${escapeXml(colExtras.lyric)}</text></lyric>`);
  }
  lines.push('      </note>');
  return lines.join('\n');
}

function buildMeasureXml(
  bars: readonly TabBar[],
  barIdx: number,
  tuning: GuitarTuningConfig,
  baseBpm: number,
  capo = 0,
): string {
  const bar = bars[barIdx]!;
  const prevBar = bars[barIdx - 1];
  const beats = Math.max(1, safeXmlInt(bar.beats, 4));
  const beatType = Math.max(1, safeXmlInt(bar.beatType, 4));
  const steps = Math.max(1, safeXmlInt(bar.stepsPerBar || bar.columns.length, 16));
  const quartersPerBar = beats * (4 / beatType);
  const divisions = Math.max(1, Math.round(steps / Math.max(0.5, quartersPerBar)));
  const sixteenthsPerStep = (quartersPerBar * 4) / steps;

  const out: string[] = [
    `    <measure number="${safeXmlInt(bar.barNumber, barIdx + 1)}"${bar.anacrusis ? ' implicit="yes"' : ''}>`,
  ];

  if (bar.repeatStart || bar.volta) {
    const parts: string[] = [];
    if (bar.repeatStart) parts.push('<bar-style>heavy-light</bar-style><repeat direction="forward"/>');
    const voltaNum = safeXmlInt(bar.volta, 0);
    if (voltaNum > 0) parts.push(`<ending number="${voltaNum}" type="start"/>`);
    out.push(`      <barline location="left">${parts.join('')}</barline>`);
  }

  const prevBeats = prevBar?.beats ?? 4;
  const prevBeatType = prevBar?.beatType ?? 4;
  const prevSteps = Math.max(1, prevBar?.stepsPerBar ?? prevBar?.columns.length ?? 8);
  const prevDivisions = Math.max(1, Math.round(prevSteps / (prevBeats * (4 / prevBeatType))));
  const timeChanged = barIdx > 0 && (prevBeats !== beats || prevBeatType !== beatType);
  const divisionsChanged = barIdx > 0 && prevDivisions !== divisions;

  if (barIdx === 0) {
    out.push('      <attributes>');
    out.push(`        <divisions>${divisions}</divisions>`);
    out.push(`        <time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>`);
    out.push('        <clef><sign>TAB</sign><line>5</line></clef>');
    out.push('        <staff-details>');
    out.push(buildStaffTuningXml(tuning));
    const safeCapo = safeXmlInt(capo, 0);
    if (safeCapo > 0) out.push(`          <capo>${safeCapo}</capo>`);
    out.push('        </staff-details>');
    out.push('      </attributes>');
  } else if (timeChanged || divisionsChanged) {
    out.push('      <attributes>');
    out.push(`        <divisions>${divisions}</divisions>`);
    if (timeChanged) {
      out.push(`        <time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>`);
    }
    out.push('      </attributes>');
  }

  const rawMeasureBpm = bar.bpm ?? (barIdx === 0 ? baseBpm : undefined);
  const measureBpm = typeof rawMeasureBpm === 'number' && Number.isFinite(rawMeasureBpm) && rawMeasureBpm > 0
    ? rawMeasureBpm
    : undefined;
  const validTempoRamp = bar.tempoRamp === 'rit' || bar.tempoRamp === 'accel' ? bar.tempoRamp : undefined;
  if (bar.section || measureBpm || bar.roadmap || validTempoRamp) {
    out.push('      <direction placement="above">');
    out.push('        <direction-type>');
    if (bar.section) out.push(`          <rehearsal>${escapeXml(bar.section)}</rehearsal>`);
    if (bar.roadmap === 'segno') out.push('          <segno/>');
    else if (bar.roadmap === 'coda') out.push('          <coda/>');
    else if (bar.roadmap) out.push(`          <words>${escapeXml(bar.roadmap.toUpperCase())}</words>`);
    if (validTempoRamp) out.push(`          <words font-style="italic">${validTempoRamp}.</words>`);
    if (measureBpm) {
      out.push(`          <metronome><beat-unit>quarter</beat-unit><per-minute>${measureBpm}</per-minute></metronome>`);
    }
    out.push('        </direction-type>');
    if (measureBpm) out.push(`        <sound tempo="${measureBpm}"/>`);
    out.push('      </direction>');
  }

  const VALID_XML_REST_SIXTEENTHS = [24, 16, 12, 8, 6, 4, 3, 2, 1.5, 1, 0.75, 0.5] as const;
  const DOTTED_XML_REST_SIXTEENTHS = [24, 12, 6, 3, 1.5, 0.75] as const;

  const appendRest = (totalSteps: number, voice?: 1 | 2) => {
    let remaining = totalSteps;
    while (remaining > 0) {
      let chunk = 0;
      for (const validSixteenths of VALID_XML_REST_SIXTEENTHS) {
        const candidate = validSixteenths / sixteenthsPerStep;
        const rounded = Math.round(candidate);
        if (rounded >= 1 && rounded <= remaining && Math.abs(candidate - rounded) < 1e-6) {
          chunk = rounded;
          break;
        }
      }
      if (chunk === 0) chunk = remaining;
      const sixteenths = chunk * sixteenthsPerStep;
      const dotted = DOTTED_XML_REST_SIXTEENTHS.some((v) => Math.abs(v - sixteenths) < 1e-6);
      const type = sixteenthsToXmlType(dotted ? sixteenths / 1.5 : sixteenths);
      const voiceTag = voice !== undefined ? `<voice>${voice}</voice>` : '';
      out.push(`      <note><rest/><duration>${chunk}</duration>${voiceTag}<type>${type}</type>${dotted ? '<dot/>' : ''}</note>`);
      remaining -= chunk;
    }
  };

  const emittedDirectionSteps = new Set<number>();
  const appendVoiceTimeline = (voiceBar: TabBar, voice?: 1 | 2) => {
    let cursor = 0;
    const colLimit = Math.min(voiceBar.columns.length, steps);
    for (let s = 0; s < colLimit; s += 1) {
      const col = voiceBar.columns[s]!;
      if (col.notes.length === 0 && !col.restDurationSteps) continue;

      if (s > cursor) {
        appendRest(s - cursor, voice);
        cursor = s;
      }

      const nextEventStep = findNextEventStep(voiceBar, s, colLimit, steps);
      if (col.notes.length === 0) {
        const end = Math.min(s + (col.restDurationSteps ?? 0), nextEventStep);
        if (end > cursor) {
          appendRest(end - cursor, voice);
          cursor = end;
        }
        continue;
      }

      const validDynamic = col.dynamic && VALID_XML_DYNAMICS.has(col.dynamic) ? col.dynamic : undefined;
      if ((validDynamic || col.annotation || col.chordName) && !emittedDirectionSteps.has(s)) {
        emittedDirectionSteps.add(s);
        out.push('      <direction placement="above">');
        out.push('        <direction-type>');
        if (col.chordName) out.push(`          <words font-weight="bold">${escapeXml(col.chordName)}</words>`);
        if (col.annotation) out.push(`          <words font-style="italic">${escapeXml(col.annotation)}</words>`);
        if (validDynamic) out.push(`          <dynamics><${validDynamic}/></dynamics>`);
        out.push('        </direction-type>');
        out.push('      </direction>');
      }

      const minDur = Math.max(
        1,
        Math.min(
          steps - s,
          col.notes.reduce((acc, n) => Math.min(acc, n.durationSteps ?? 1), Infinity),
        ),
      );
      const emittedDur = Math.max(1, Math.min(minDur, nextEventStep - s));
      const sixteenths = emittedDur * sixteenthsPerStep;
      let emittedTimedLead = false;
      col.notes.forEach((note) => {
        const isChordTone = !note.grace && emittedTimedLead;
        if (!note.grace) emittedTimedLead = true;
        out.push(
          buildNoteXml(note, emittedDur, sixteenths, isChordTone, {
            pickStroke: col.pickStroke,
            brush: col.brush,
            lyric: col.lyric,
            tieStart: hasFollowingTiedNote(bars, barIdx, s, note, voice !== undefined ? voiceBar : undefined),
            voice,
          }),
        );
      });
      if (emittedTimedLead) {
        cursor = s + emittedDur;
      }
    }

    if (cursor < steps) {
      appendRest(steps - cursor, voice);
    }
  };

  const voices = partitionBarVoices(bar);
  if (voices) {
    appendVoiceTimeline(voices.voice1, 1);
    out.push(`      <backup><duration>${steps}</duration></backup>`);
    appendVoiceTimeline(voices.voice2, 2);
  } else {
    appendVoiceTimeline(bar);
  }

  const repeatEndNum = safeXmlInt(bar.repeatEnd, 0);
  const voltaEndNum = safeXmlInt(bar.volta, 0);
  if (repeatEndNum > 0 || voltaEndNum > 0 || bar.doubleBarline) {
    const parts: string[] = [];
    if (repeatEndNum > 0) {
      parts.push(`<bar-style>light-heavy</bar-style><repeat direction="backward" times="${repeatEndNum}"/>`);
    } else if (bar.doubleBarline) {
      parts.push('<bar-style>light-light</bar-style>');
    }
    if (voltaEndNum > 0) {
      parts.push(`<ending number="${voltaEndNum}" type="${repeatEndNum > 0 ? 'stop' : 'discontinue'}"/>`);
    }
    out.push(`      <barline location="right">${parts.join('')}</barline>`);
  }

  out.push('    </measure>');
  return out.join('\n');
}

/**
 * Exports a single- or multi-track CustomTabDocument to standard MusicXML 4.0
 * (natively importable by Guitar Pro 6/7/8, TuxGuitar, MuseScore, and Songsterr).
 */
export function exportTabDocumentToMusicXml(doc: CustomTabDocument): string {
  const tracks = getDocumentTracks(doc);
  const partList = tracks
    .map(
      (t, idx) =>
        `    <score-part id="P${idx + 1}"><part-name>${escapeXml(t.name)}</part-name></score-part>`,
    )
    .join('\n');

  const parts = tracks
    .map((t, idx) => {
      const tuning = normalizeGuitarTuning(t.tuning ?? doc.tuning);
      const measures = t.bars
        .map((_, bIdx) => buildMeasureXml(t.bars, bIdx, tuning, doc.bpm, t.capo ?? doc.capo ?? 0))
        .join('\n');
      return `  <part id="P${idx + 1}">\n${measures}\n  </part>`;
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    '  <work>',
    `    <work-title>${escapeXml(doc.title || 'Untitled Tab')}</work-title>`,
    '  </work>',
    '  <identification>',
    `    <creator type="composer">${escapeXml(doc.artist || APP_EDITION.brandName)}</creator>`,
    '  </identification>',
    '  <part-list>',
    partList,
    '  </part-list>',
    parts,
    '</score-partwise>',
  ].join('\n');
}

/** Formats a tab document (all tracks) as clean monospaced ASCII tablature. */
export function exportTabDocumentToAscii(doc: CustomTabDocument): string {
  const tracks = getDocumentTracks(doc);
  const header = [
    `${doc.title || 'Untitled Tab'}${doc.artist ? ` — ${doc.artist}` : ''}`,
    `Tempo: ${doc.bpm} BPM`,
    '',
  ];
  const sections = tracks.map((t) => {
    const tuning = normalizeGuitarTuning(t.tuning ?? doc.tuning);
    const ascii = barsToAsciiTab(t.bars, tuning);
    return tracks.length > 1 ? `[${t.name}]\n${ascii}` : ascii;
  });
  return [...header, ...sections].join('\n\n');
}

/** Triggers a clean browser file download for generated text/XML tab exports. */
export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  downloadBlobFile(blob, filename);
}

import type { Transcription } from '../../domain/transcription';
import type { TranslateFn } from '../../i18n/useI18n';

export function time(seconds: number) {
  const ms = Math.round(seconds * 1000);
  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
}

export interface Location {
  id: string;
  name: string;
  title: string;
  start: number;
  end?: number;
  index?: number;
  status: string;
  active?: boolean;
  complete?: boolean;
}

export function locations({passages, markers, active}: Transcription, t: TranslateFn): Location[] {
  const rows: Location[] = passages.map((p, index) => {
    const started = Object.keys(p.anchors).length || p.tab.bars.some(b =>
      b.columns.some(c => c.notes.length || c.restDurationSteps));
    return {
      id:p.id, name:p.name ?? '', title:p.name || t('transcription.passage') + ' ' + (index+1),
      start:p.start, end:p.end, index, active:index === active, complete:p.complete,
      status:t(p.complete ? 'transcription.completed' : started ? 'transcription.working' : 'stats.mastery.unexplored'),
    };
  });
  markers?.forEach((m, i) => rows.push({
    id:m.id, name:m.label, title:m.label || t('markers.marker') + ' ' + (i+1), start:m.time,
    status:t('markers.marker'),
  }));
  return rows.sort((a,b) => a.start - b.start);
}

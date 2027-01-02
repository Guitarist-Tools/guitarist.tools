import { useMemo } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import {
  groupSectionsByStart,
  resolveSavedSectionRange,
  type NumberedSongMarker,
  type SongSavedSection,
} from '../../tracks/songMarkersMath';

interface NavigationProps {
  markers: readonly NumberedSongMarker[];
  sections: readonly SongSavedSection[];
  selected: readonly string[];
  currentTime: number;
  duration: number;
  disabled: boolean;
  loopEnabled: boolean;
  onJump: (id: string) => void;
  onLoop: (id: string) => void;
}

export interface LoopOption {
  id: string;
  name: string;
  time: string;
}

export function usePracticeNavigation({
  markers, sections, selected, currentTime, duration, disabled, loopEnabled, onJump, onLoop,
}: NavigationProps) {
  const { t } = useI18n();
  const rows = useMemo(() => {
    const sectionsByStart = groupSectionsByStart(markers, sections);
    const dense = new Set<number>();
    markers.forEach((marker, i) => {
      const second = Math.floor(marker.time);
      if (i > 0 && Math.floor(markers[i - 1]!.time) === second) dense.add(second);
    });
    const timeLabel = (time: number) =>
      formatTrackTime(time, { showMilliseconds: dense.has(Math.floor(time)) });
    return markers.map(marker => {
      const loops: LoopOption[] = [];
      for (const section of sectionsByStart.get(marker.id) ?? []) {
        const range = resolveSavedSectionRange(markers, section, duration);
        if (!range) continue;
        loops.push({
          id: section.id,
          name: section.name || t('songs.savedSectionFallback'),
          time: timeLabel(range.endTime),
        });
      }
      return {
        ...marker, timeLabel: timeLabel(marker.time), name: marker.label.trim() || t('markers.marker'), loops,
      };
    });
  }, [markers, sections, duration, t]);
  const next = rows.findIndex(row => row.time > currentTime);
  const playingRow = rows[(next < 0 ? rows.length : next) - 1];
  return useMemo(() => ({
    rows, playingRow, selected, loopEnabled, disabled, onJump, onLoop,
  }), [rows, playingRow, selected, loopEnabled, disabled, onJump, onLoop]);
}

export type PracticeNavigation = ReturnType<typeof usePracticeNavigation>;

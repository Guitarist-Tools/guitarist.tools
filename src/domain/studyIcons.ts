import type { Study } from './studyTypes';

// Material Symbols Outlined. Reserve voicemail_2 for Transcription.
export const STUDY_ICONS = [
  'mist', 'graph_3', 'key_visualizer', 'tune', '360', 'motion_mode',
  'tactic', 'earthquake', 'music_note', 'piano', 'grid_on', 'graphic_eq', 'album',
] as const;
export type StudyIcon = typeof STUDY_ICONS[number];

export function isStudyIcon(value: unknown): value is StudyIcon {
  return STUDY_ICONS.some(icon => icon === value);
}

export function studyIcon(study: Study): StudyIcon {
  if (study.icon) return study.icon;
  if (study.song && !study.tab && !study.harmony && !study.scale) return 'album';
  if (study.tab) return 'music_note';
  if (study.harmony) return 'piano';
  return study.scale ? 'grid_on' : 'graphic_eq';
}

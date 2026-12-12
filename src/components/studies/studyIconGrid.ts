/** Resolves the clamped/wrapped next option index in the 4-column StudyIconPicker grid. */
export function resolveStudyIconGridNextIndex(
  key: string,
  index: number,
  last: number,
): number | null {
  if (index < 0 || last < 0) return null;
  switch (key) {
    case 'ArrowLeft':
      return index === 0 ? last : index - 1;
    case 'ArrowRight':
      return index === last ? 0 : index + 1;
    case 'ArrowUp':
      return Math.max(0, index - 4);
    case 'ArrowDown':
      return index === 0 ? Math.min(last, 1) : Math.min(last, index + 4);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

export function validBeatGroups(groups: unknown, beats: number): groups is number[] {
  if (!Array.isArray(groups) || !groups.length || groups.length > beats) return false;
  let remaining = beats;
  for (const size of groups) {
    if (!Number.isInteger(size) || size < 1 || size > remaining) return false;
    remaining -= size;
  }
  return remaining === 0;
}

/** Accept either separator while typing. Display the resulting sizes with '+'. */
export function parseBeatGroups(text: string, beats: number): number[] | null {
  if (!/^\s*\d+(?:\s*[+,]\s*\d+)*\s*$/.test(text)) return null;
  const sizes = text.split(/[+,]/).map(Number);
  return validBeatGroups(sizes, beats) ? sizes : null;
}

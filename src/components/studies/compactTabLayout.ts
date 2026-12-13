export interface ScoreSpaceResult {
  readonly spacePx: number;
  readonly contained: boolean;
}

function parsePx(value: string): number | null {
  if (!value || value === 'none') return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function findConstrainingContainer(node: HTMLElement): {
  dialog: HTMLDialogElement | null;
  scroller: HTMLElement | null;
} {
  const dialog = node.closest<HTMLDialogElement>('dialog');
  let scroller: HTMLElement | null = null;
  for (
    let el = node.parentElement;
    el && el !== document.body && el !== document.documentElement;
    el = el.parentElement
  ) {
    const style = getComputedStyle(el);
    const scrollsY = style.overflowY === 'auto' || style.overflowY === 'scroll';
    const hasFiniteMax = parsePx(style.maxHeight) !== null;
    if (scrollsY && (hasFiniteMax || (dialog !== null && dialog.contains(el)))) {
      scroller = el;
      break;
    }
    if (el === dialog) break;
  }
  return { dialog, scroller };
}

function sumTrailingSiblingHeights(el: HTMLElement | null): number {
  let total = 0;
  for (let sib = el?.nextElementSibling ?? null; sib; sib = sib.nextElementSibling) {
    total += sib.getBoundingClientRect().height;
  }
  return total;
}

/**
 * Computes available vertical space for `CompactTab`'s scrollable sheet relative
 * to the nearest constraining dialog/scroll container or visual viewport.
 * Uses scroll-independent offsets so page or container scrolling never mutates height.
 */
export function computeAvailableScoreSpace(sheet: HTMLElement): ScoreSpaceResult {
  const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
  const sheetRect = sheet.getBoundingClientRect();
  const { dialog, scroller } = findConstrainingContainer(sheet);

  if (dialog) {
    const dialogStyle = getComputedStyle(dialog);
    const dialogRect = dialog.getBoundingClientRect();
    const dialogMax = parsePx(dialogStyle.maxHeight) ?? Math.floor(viewportHeight * 0.86);
    const scrollOffset = scroller ? scroller.scrollTop : 0;
    const offsetTop = sheetRect.top - dialogRect.top + scrollOffset;
    const trailingHeight = sumTrailingSiblingHeights(scroller);
    const padBottom = scroller ? (parsePx(getComputedStyle(scroller).paddingBottom) ?? 0) : 0;
    const borderBottom = parsePx(dialogStyle.borderBottomWidth) ?? 0;
    const spacePx = Math.floor(
      dialogMax - Math.max(0, offsetTop) - trailingHeight - padBottom - borderBottom - 4,
    );
    return { spacePx: Math.max(0, spacePx), contained: true };
  }

  if (scroller) {
    const scrollerStyle = getComputedStyle(scroller);
    const scrollerRect = scroller.getBoundingClientRect();
    const containerMax = parsePx(scrollerStyle.maxHeight) ?? scrollerRect.height;
    const offsetTop = sheetRect.top - scrollerRect.top + scroller.scrollTop;
    const padBottom = parsePx(scrollerStyle.paddingBottom) ?? 0;
    const borderBottom = parsePx(scrollerStyle.borderBottomWidth) ?? 0;
    const spacePx = Math.floor(
      containerMax - Math.max(0, offsetTop) - padBottom - borderBottom - 4,
    );
    return { spacePx: Math.max(0, spacePx), contained: true };
  }

  const bottomPad = parsePx(getComputedStyle(document.documentElement).scrollPaddingBottom) ?? 12;
  const docTop = sheetRect.top + window.scrollY;
  const spacePx = Math.floor(viewportHeight - Math.max(0, docTop) - bottomPad - 2);
  return { spacePx: Math.max(0, spacePx), contained: false };
}

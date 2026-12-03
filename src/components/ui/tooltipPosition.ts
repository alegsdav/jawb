const EDGE_GAP = 8;

export function tooltipPosition(
  rect: Pick<DOMRect, "bottom" | "left" | "width">,
  bubbleWidth: number,
  viewportWidth: number,
) {
  const half = bubbleWidth / 2;
  const min = EDGE_GAP + half;
  const max = viewportWidth - EDGE_GAP - half;
  const centre = rect.left + rect.width / 2;
  const left = min > max ? viewportWidth / 2 : Math.min(Math.max(centre, min), max);
  return { top: rect.bottom + 6, left };
}

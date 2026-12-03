export function tooltipPosition(rect: Pick<DOMRect, "bottom" | "left" | "width">) {
  return { top: rect.bottom + 6, left: rect.left + rect.width / 2 };
}

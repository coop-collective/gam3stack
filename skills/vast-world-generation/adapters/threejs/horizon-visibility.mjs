// A view mask changes submission only. Coverage by a nearer resident tier still owns the child.
export function updateHorizonMask(children, covered, bounds, frustum, counts, pageBounds) {
  let mask = 0;
  counts.visibleCells = 0;
  counts.visibleCrowns = 0;
  counts.drawnCells = 0;
  const outsidePage = frustum && pageBounds && !frustum.intersectsBox(pageBounds);
  for (const [i, child] of children.entries()) {
    if (covered.has(child.key)) continue;
    counts.visibleCells++;
    counts.visibleCrowns += child.crownCount;
    if (outsidePage || (frustum && !frustum.intersectsBox(bounds[i]))) continue;
    mask |= 1 << i;
    counts.drawnCells++;
  }
  return mask;
}

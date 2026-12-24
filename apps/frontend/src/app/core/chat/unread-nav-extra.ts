export function markedNavExtra(
  markedIds: ReadonlySet<number>,
  counts: Readonly<Record<number, number>>,
  visibleIds?: ReadonlySet<number>,
): number {
  let extra = 0;
  for (const id of markedIds) {
    if (visibleIds != null && !visibleIds.has(id)) {
      continue;
    }
    if ((counts[id] ?? 0) === 0) {
      extra += 1;
    }
  }
  return extra;
}

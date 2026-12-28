export const PROJECT_BATCH_SIZE = 15;

// API responses are plain JSON. Reuse identical keyed rows and arrays so a
// background refresh does not re-render every mounted card.
export function reconcileRows<T extends { id: string }>(previous: T[], next: T[]): T[] {
  const byId = new Map(previous.map(row => [row.id, row]));
  const result = next.map(row => {
    const old = byId.get(row.id);
    return old && JSON.stringify(old) === JSON.stringify(row) ? old : row;
  });
  return result.length === previous.length && result.every((row,index)=>row===previous[index]) ? previous : result;
}
export function preserveVisiblePrefix<T extends {id:string}>(previous: T[], next: T[], limit: number) {
  const shown = new Set(previous.slice(0, limit).map(row=>row.id));
  let retained = limit;
  next.forEach((row,index) => { if (shown.has(row.id)) retained = Math.max(retained,index+1); });
  return retained;
}

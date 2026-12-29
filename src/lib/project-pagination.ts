export const PROJECT_PAGE_SIZE = 15;
export function parseProjectPage(value: string | null) {
  if (value === null) return 1;
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 1 ? number : null;
}
export function projectPageMetadata(total: number, requestedPage: number) {
  const pageCount = Math.max(1, Math.ceil(total / PROJECT_PAGE_SIZE));
  const page = Math.min(requestedPage, pageCount);
  return { page, pageCount, total, pageSize: PROJECT_PAGE_SIZE, skip: (page - 1) * PROJECT_PAGE_SIZE };
}
// Keep the current page first; inactive cards survive only after explicit interaction.
export function pageWithTouched<T extends {id:string}>(page: T[], touched: ReadonlyMap<string,T>) {
  const active = new Set(page.map(row=>row.id));
  return [...page.map(row=>({row, visible:true})), ...Array.from(touched.values()).filter(row=>!active.has(row.id)).map(row=>({row, visible:false}))];
}

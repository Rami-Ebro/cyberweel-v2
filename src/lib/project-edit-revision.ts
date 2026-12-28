/** Project metadata optimistic concurrency. Prisma DateTime uses milliseconds;
 * a write under the project row lock advances the revision even in the same ms. */
export function parseProjectRevision(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value ? parsed : null;
}

export function nextProjectRevision(previous: Date, now = Date.now()): Date {
  return new Date(Math.max(previous.getTime() + 1, now));
}

export type ProjectEditFields = {
  title: string;
  description: string;
  agreementDetails: string;
  links: string[];
  notes: string;
  dueAt: string;
};

export type ProjectEditSnapshot = {
  updatedAt: string;
  title: string;
  description: string | null;
  agreementDetails: string | null;
  links: string[];
  notes: string | null;
  dueAt: string | null;
};

export function projectEditFields(snapshot: ProjectEditSnapshot): ProjectEditFields {
  return {
    title: snapshot.title,
    description: snapshot.description || "",
    agreementDetails: snapshot.agreementDetails || "",
    links: [...snapshot.links],
    notes: snapshot.notes || "",
    dueAt: snapshot.dueAt?.slice(0, 10) || "",
  };
}

export const projectEditKeys = ["title", "description", "agreementDetails", "links", "notes", "dueAt"] as const;
type ProjectEditKey = typeof projectEditKeys[number];

export const projectEditFieldLabels: Record<ProjectEditKey, {ar:string;en:string}> = {
  title: {ar:"اسم المشروع",en:"Project name"},
  description: {ar:"الوصف",en:"Description"},
  agreementDetails: {ar:"الاتفاق ونطاق العمل",en:"Agreement and scope"},
  links: {ar:"روابط المشروع",en:"Project links"},
  notes: {ar:"الملاحظات الداخلية",en:"Internal notes"},
  dueAt: {ar:"موعد التسليم",en:"Delivery date"},
};

function equalField(left: ProjectEditFields[ProjectEditKey], right: ProjectEditFields[ProjectEditKey]) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Send only fields the editor actually changed relative to the frozen form baseline. */
export function projectEditChanges(original: ProjectEditFields, draft: ProjectEditFields) {
  const changes: Record<string, string | string[] | null> = {};
  for (const key of projectEditKeys) {
    if (!equalField(original[key], draft[key])) changes[key] = key === "dueAt" && draft[key] === "" ? null : draft[key];
  }
  return changes;
}

/** Explicit review may carry forward non-overlapping edits only.
 * Conflicting edits are kept separately for review; they never overwrite the latest values. */
export function rebaseProjectDraft(original: ProjectEditFields, draft: ProjectEditFields, latest: ProjectEditFields) {
  const merged: ProjectEditFields = { ...latest, links: [...latest.links] };
  const conflicts: Partial<ProjectEditFields> = {};
  for (const key of projectEditKeys) {
    if (equalField(original[key], draft[key]) || equalField(latest[key], draft[key])) continue;
    if (equalField(original[key], latest[key])) Object.assign(merged, { [key]: draft[key] });
    else Object.assign(conflicts, { [key]: draft[key] });
  }
  return { merged, conflicts };
}

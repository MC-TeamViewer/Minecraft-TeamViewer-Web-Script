import type { BattleChunkEntry, BattleChunkPatch, BattleChunkRef } from './networkSchemas';

export function normalizeBattleChunkRef(value: unknown): BattleChunkRef | null {
  const ref = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  const dimension = String(ref?.dimension || '').trim();
  const chunkX = Number(ref?.chunkX);
  const chunkZ = Number(ref?.chunkZ);
  if (!dimension || !Number.isFinite(chunkX) || !Number.isFinite(chunkZ)) return null;
  return { dimension, chunkX: Math.trunc(chunkX), chunkZ: Math.trunc(chunkZ) };
}

/** Private identity used only for local indexes and renderer caches. */
export function battleChunkIdentity(ref: BattleChunkRef): string {
  return `${ref.dimension}|${ref.chunkX}|${ref.chunkZ}`;
}

export function indexBattleChunkEntries(entries: readonly BattleChunkEntry[] | undefined) {
  const indexed = new Map<string, BattleChunkEntry>();
  for (const entry of entries || []) {
    const ref = normalizeBattleChunkRef(entry?.ref);
    if (!ref || !entry?.data || typeof entry.data !== 'object') continue;
    indexed.set(battleChunkIdentity(ref), { ref, data: entry.data });
  }
  return indexed;
}

export function applyBattleChunkPatch(
  entries: readonly BattleChunkEntry[] | undefined,
  patch: BattleChunkPatch | undefined,
): BattleChunkEntry[] {
  if (!patch) return Array.isArray(entries) ? entries as BattleChunkEntry[] : [];
  const indexed = indexBattleChunkEntries(entries);
  for (const refValue of patch.delete || []) {
    const ref = normalizeBattleChunkRef(refValue);
    if (ref) indexed.delete(battleChunkIdentity(ref));
  }
  for (const upsert of patch.upsert || []) {
    const ref = normalizeBattleChunkRef(upsert?.ref);
    if (!ref) continue;
    const key = battleChunkIdentity(ref);
    const data: Record<string, unknown> = { ...(indexed.get(key)?.data || {}) };
    for (const field of upsert.clearFields || []) {
      if (field) delete data[field];
    }
    Object.assign(data, upsert.data || {});
    indexed.set(key, { ref, data: data as BattleChunkEntry['data'] });
  }
  return [...indexed.values()].sort((left, right) => (
    left.ref.dimension.localeCompare(right.ref.dimension)
    || left.ref.chunkX - right.ref.chunkX
    || left.ref.chunkZ - right.ref.chunkZ
  ));
}

export function battleChunkPatchNeedsBaseline(
  entries: readonly BattleChunkEntry[] | undefined,
  patch: BattleChunkPatch | undefined,
): boolean {
  if (!patch) return false;
  const indexed = indexBattleChunkEntries(entries);
  return (patch.upsert || []).some((upsert) => {
    const ref = normalizeBattleChunkRef(upsert?.ref);
    if (!ref || indexed.has(battleChunkIdentity(ref))) return false;
    return !upsert.data || typeof upsert.data.colorRaw !== 'string';
  });
}

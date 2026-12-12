import { PlayerRelationKind } from '../network/proto/teamviewer/v1/teamviewer_pb';

export const RELATION_PROFILE_KIND = 'team_view_relay_relation_profile';
export const RELATION_PROFILE_SCHEMA_VERSION = 1;
export const MAX_RELATION_PROFILE_BYTES = 256 * 1024;
export const MAX_FRIENDLY_TOWNS = 128;
export const MAX_ENEMY_TOWNS = 128;
export const MAX_FRIENDLY_PLAYER_NAMES = 512;
export const MAX_LOCAL_PLAYER_MARKS = 2048;

export type RelationProfileV1 = {
  kind: typeof RELATION_PROFILE_KIND;
  schemaVersion: 1;
  sourcePlugin: string;
  exportedAtUtcMs: number;
  collectedAtUtcMs: number;
  localTown: string;
  friendlyTowns: string[];
  enemyTowns: string[];
  friendlyPlayerNames: string[];
};

export type LocalPlayerMark = {
  team: 'friendly' | 'neutral' | 'enemy';
  color: string;
  label: string;
  updatedAt: number;
};

export type RelationSource = 'position_override' | 'local_mark' | 'mod_profile' | 'manual_tag' | 'none';

export type RelationResolution = {
  team: 'friendly' | 'neutral' | 'enemy';
  source: RelationSource;
  mark: LocalPlayerMark | null;
};

export type RelationPlayerInput = {
  playerId: string;
  playerName: string;
  townCandidates: string[];
  visibleText: string;
};

type CompiledRelationProfile = {
  friendlyTowns: Set<string>;
  enemyTowns: Set<string>;
  friendlyPlayerNames: Set<string>;
};

const compiledProfileCache = new WeakMap<RelationProfileV1, CompiledRelationProfile>();

type ParseResult = {
  ok: boolean;
  profile?: RelationProfileV1;
  error?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizedTeam(value: unknown): LocalPlayerMark['team'] {
  const text = String(value ?? '').trim().toLowerCase();
  if (['friendly', 'friend', 'ally', 'blue'].includes(text)) return 'friendly';
  if (['enemy', 'hostile', 'red'].includes(text)) return 'enemy';
  return 'neutral';
}

function normalizedColor(value: unknown, fallback: string) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `#${Math.max(0, Math.min(0xffffff, Math.trunc(value))).toString(16).padStart(6, '0')}`;
  }
  const text = String(value ?? '').trim();
  const raw = text.startsWith('#') ? text.slice(1) : text;
  return /^[0-9a-f]{6}$/i.test(raw) ? `#${raw.toLowerCase()}` : fallback;
}

export function stripMinecraftFormatting(value: unknown) {
  return String(value ?? '').replace(/§[0-9A-FK-ORX]/gi, '');
}

export function normalizeRelationText(value: unknown) {
  return stripMinecraftFormatting(value).normalize('NFKC').trim().toLowerCase();
}

export function normalizePlayerId(value: unknown) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(raw)
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(raw)) {
    return '';
  }
  const compact = raw.replace(/-/g, '');
  return [
    compact.slice(0, 8),
    compact.slice(8, 12),
    compact.slice(12, 16),
    compact.slice(16, 20),
    compact.slice(20),
  ].join('-');
}

function compileRelationProfile(profile: RelationProfileV1): CompiledRelationProfile {
  const cached = compiledProfileCache.get(profile);
  if (cached) return cached;
  const compiled = {
    friendlyTowns: new Set(profile.friendlyTowns.map(normalizeRelationText)),
    enemyTowns: new Set(profile.enemyTowns.map(normalizeRelationText)),
    friendlyPlayerNames: new Set(profile.friendlyPlayerNames.map(normalizeRelationText)),
  };
  compiledProfileCache.set(profile, compiled);
  return compiled;
}

function normalizedBoundedText(value: unknown, label: string) {
  if (typeof value !== 'string') throw new Error(`${label} 必须是文本`);
  const normalized = normalizeRelationText(value);
  if (!normalized) throw new Error(`${label} 不能为空`);
  if (normalized.length > 128) throw new Error(`${label} 超过 128 个字符`);
  return normalized;
}

function timestamp(value: unknown, label: string) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > Number.MAX_SAFE_INTEGER) {
    throw new Error(`${label} 无效`);
  }
  return Math.trunc(parsed);
}

function normalizedList(value: unknown, label: string, maximum: number) {
  if (!Array.isArray(value)) throw new Error(`${label} 必须是数组`);
  if (value.length > maximum) throw new Error(`${label} 超过 ${maximum} 项`);
  const seen = new Set<string>();
  for (const item of value) seen.add(normalizedBoundedText(item, label));
  return Array.from(seen).sort((left, right) => left.localeCompare(right));
}

export function sanitizeRelationProfile(value: unknown): RelationProfileV1 | null {
  try {
    if (!isRecord(value)) return null;
    if (value.kind !== RELATION_PROFILE_KIND) return null;
    if (Number(value.schemaVersion) !== RELATION_PROFILE_SCHEMA_VERSION) return null;
    const localTown = normalizedBoundedText(value.localTown, '本城');
    const friendlySet = new Set(normalizedList(value.friendlyTowns, '友方城镇', MAX_FRIENDLY_TOWNS));
    friendlySet.add(localTown);
    if (friendlySet.size > MAX_FRIENDLY_TOWNS) return null;
    const enemyTowns = normalizedList(value.enemyTowns, '敌方城镇', MAX_ENEMY_TOWNS)
      .filter((town) => !friendlySet.has(town));
    const sourcePlugin = String(value.sourcePlugin ?? '').trim().slice(0, 128)
      || 'teamviewer.tab-label-relations';
    return {
      kind: RELATION_PROFILE_KIND,
      schemaVersion: RELATION_PROFILE_SCHEMA_VERSION,
      sourcePlugin,
      exportedAtUtcMs: timestamp(value.exportedAtUtcMs, '导出时间'),
      collectedAtUtcMs: timestamp(value.collectedAtUtcMs, '采集时间'),
      localTown,
      friendlyTowns: Array.from(friendlySet).sort((left, right) => left.localeCompare(right)),
      enemyTowns,
      friendlyPlayerNames: normalizedList(
        value.friendlyPlayerNames,
        '友方成员',
        MAX_FRIENDLY_PLAYER_NAMES,
      ),
    };
  } catch (_) {
    return null;
  }
}

export function parseRelationProfileText(rawText: string): ParseResult {
  const sourceText = String(rawText ?? '');
  if (new TextEncoder().encode(sourceText).byteLength > MAX_RELATION_PROFILE_BYTES) {
    return { ok: false, error: '导入失败：关系档案超过 256 KiB' };
  }
  const text = sourceText.trim();
  if (!text) return { ok: false, error: '导入内容为空，请先从 Mod 复制关系档案' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    return { ok: false, error: '导入失败：剪贴板内容不是合法 JSON' };
  }
  if (!isRecord(parsed) || parsed.kind !== RELATION_PROFILE_KIND) {
    return { ok: false, error: '导入失败：这不是 TeamViewRelay Mod 关系档案' };
  }
  const schemaVersion = Number(parsed.schemaVersion);
  if (!Number.isInteger(schemaVersion) || schemaVersion > RELATION_PROFILE_SCHEMA_VERSION) {
    return { ok: false, error: '导入失败：关系档案版本过新，请先更新 Web 脚本' };
  }
  if (schemaVersion !== RELATION_PROFILE_SCHEMA_VERSION) {
    return { ok: false, error: '导入失败：不支持的关系档案版本' };
  }
  const profile = sanitizeRelationProfile(parsed);
  return profile
    ? { ok: true, profile }
    : { ok: false, error: '导入失败：关系档案字段缺失、损坏或超过数量限制' };
}

export function sanitizeLocalPlayerMarks(value: unknown): Record<string, LocalPlayerMark> {
  if (!isRecord(value)) return {};
  const result: Record<string, LocalPlayerMark> = {};
  for (const [rawPlayerId, rawMark] of Object.entries(value)) {
    if (Object.keys(result).length >= MAX_LOCAL_PLAYER_MARKS) break;
    const playerId = normalizePlayerId(rawPlayerId);
    if (!playerId || !isRecord(rawMark)) continue;
    const team = normalizedTeam(rawMark.team);
    const fallback = team === 'friendly' ? '#3b82f6' : team === 'enemy' ? '#ef4444' : '#94a3b8';
    const label = typeof rawMark.label === 'string' ? rawMark.label.trim().slice(0, 64) : '';
    const rawUpdatedAt = Number(rawMark.updatedAt);
    result[playerId] = {
      team,
      color: normalizedColor(rawMark.color, fallback),
      label,
      updatedAt: Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0
        ? Math.trunc(rawUpdatedAt)
        : Date.now(),
    };
  }
  return result;
}

export function parseManualRelationTags(value: unknown) {
  const seen = new Set<string>();
  for (const part of String(value ?? '').split(/[，,;；\s]+/)) {
    const normalized = normalizeRelationText(part);
    if (normalized) seen.add(normalized);
    if (seen.size >= 12) break;
  }
  return Array.from(seen);
}

export function extractTownCandidates(...values: unknown[]) {
  const result = new Set<string>();
  for (const value of values) {
    const plain = stripMinecraftFormatting(value).normalize('NFKC');
    for (const match of plain.matchAll(/\[([^\]]+)\]/g)) {
      const normalized = normalizeRelationText(match[1]);
      if (normalized) result.add(normalized);
    }
  }
  return Array.from(result);
}

export function resolvePersonalRelation(options: {
  relationOverride?: number | null;
  player: RelationPlayerInput;
  localMarks: Record<string, LocalPlayerMark>;
  profile: RelationProfileV1 | null;
  automaticEnabled: boolean;
  friendlyTags: string[];
  enemyTags: string[];
}): RelationResolution {
  const playerId = normalizePlayerId(options.player.playerId);
  const localMark = playerId ? options.localMarks[playerId] ?? null : null;
  if (localMark) return { team: localMark.team, source: 'local_mark', mark: localMark };
  if (options.relationOverride === PlayerRelationKind.HOSTILE) {
    return { team: 'enemy', source: 'position_override', mark: null };
  }

  if (options.automaticEnabled && options.profile) {
    const compiled = compileRelationProfile(options.profile);
    const playerName = normalizeRelationText(options.player.playerName);
    if (playerName && compiled.friendlyPlayerNames.has(playerName)) {
      return { team: 'friendly', source: 'mod_profile', mark: null };
    }
    const towns = options.player.townCandidates.map(normalizeRelationText).filter(Boolean);
    if (towns.some((town) => compiled.friendlyTowns.has(town))) {
      return { team: 'friendly', source: 'mod_profile', mark: null };
    }
    if (towns.some((town) => compiled.enemyTowns.has(town))) {
      return { team: 'enemy', source: 'mod_profile', mark: null };
    }
  }

  if (options.automaticEnabled) {
    const visible = normalizeRelationText(options.player.visibleText);
    if (visible && options.friendlyTags.some((tag) => visible.includes(tag))) {
      return { team: 'friendly', source: 'manual_tag', mark: null };
    }
    if (visible && options.enemyTags.some((tag) => visible.includes(tag))) {
      return { team: 'enemy', source: 'manual_tag', mark: null };
    }
  }
  return { team: 'neutral', source: 'none', mark: null };
}

export function relationSourceLabel(source: RelationSource) {
  return {
    position_override: '位置来源指定',
    local_mark: '逐玩家标记',
    mod_profile: 'Mod 自动档案',
    manual_tag: '手动标签',
    none: '未识别',
  }[source];
}

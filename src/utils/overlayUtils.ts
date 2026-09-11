import {
  DEFAULT_CONFIG,
  MC_COLOR_CODE_MAP,
  MC_NAMED_COLOR_MAP,
  SERVER_PROFILE_LIMIT,
  TEAM_CONFIG_COLOR_FIELD,
  TEAM_DEFAULT_COLORS,
  createServerProfileId,
  type ServerProfile,
} from '../constants';
import {
  sanitizeLocalPlayerMarks,
  sanitizeRelationProfile,
} from '../core/relationProfile';

export function isLocalWebSocketHost(hostname: unknown) {
  const host = String(hostname || '').trim().toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

/**
 * 把服务器地址规范化为可直连的 URL,传输方式由前缀唯一决定:
 * ws/wss → WebSocket,https → WebTransport(http 升 https,WebTransport 仅
 * https 可用;ws 按 host 是否 localhost 决定是否强制加密)。裸 host 无
 * scheme 时默认按 https/WebTransport 处理。路径为空按 scheme 补默认路径。
 * 空串/解析失败/未知 scheme 返回 '',由调用方决定回落值。
 */
export function normalizeServerUrl(rawUrl: unknown) {
  let text = String(rawUrl ?? '').trim();
  if (!text) return '';
  if (!text.includes('://')) text = `https://${text}`;

  try {
    const parsed = new URL(text);
    const protocol = String(parsed.protocol || '').toLowerCase();

    if (protocol === 'http:') {
      parsed.protocol = 'https:';
    } else if (protocol === 'ws:') {
      parsed.protocol = isLocalWebSocketHost(parsed.hostname) ? 'ws:' : 'wss:';
    } else if (protocol !== 'https:' && protocol !== 'wss:') {
      return '';
    }

    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = parsed.protocol === 'https:' ? '/web-map/wt' : '/web-map/ws';
    }
    return parsed.toString();
  } catch (_) {
    return '';
  }
}

/** 传输方式只看 URL 终态 scheme:ws/wss → websocket,https → webtransport,其余(含空串)→ null。 */
export function transportKindFromUrl(rawUrl: unknown): 'websocket' | 'webtransport' | null {
  try {
    const protocol = new URL(String(rawUrl ?? '')).protocol.toLowerCase();
    if (protocol === 'ws:' || protocol === 'wss:') return 'websocket';
    if (protocol === 'https:') return 'webtransport';
  } catch (_) { /* fallthrough */ }
  return null;
}

/** 旧版配置三键(ADMIN_WS_URL/WEB_MAP_TRANSPORT/WEB_TRANSPORT_URL)推导服务器地址。 */
function legacyServerUrl(candidate: Record<string, unknown>) {
  const transport = String(candidate.WEB_MAP_TRANSPORT ?? '').trim();
  const wtUrl = typeof candidate.WEB_TRANSPORT_URL === 'string' ? candidate.WEB_TRANSPORT_URL.trim() : '';
  if (transport === 'webtransport' && wtUrl) return wtUrl;
  if (typeof candidate.ADMIN_WS_URL === 'string' && candidate.ADMIN_WS_URL.trim()) {
    return candidate.ADMIN_WS_URL.trim();
  }
  return typeof candidate.SNAPSHOT_URL === 'string' ? candidate.SNAPSHOT_URL.trim() : '';
}

function sanitizeServerProfiles(rawProfiles: unknown): ServerProfile[] {
  if (!Array.isArray(rawProfiles)) return [];
  const profiles: ServerProfile[] = [];
  for (const raw of rawProfiles) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const name = String(record.name ?? '').trim().slice(0, 32);
    const url = normalizeServerUrl(typeof record.url === 'string' ? record.url : '');
    if (!name || !url) continue;
    const reconnect = Number(record.reconnectIntervalMs);
    profiles.push({
      id: String(record.id ?? '').trim() || createServerProfileId(),
      name,
      url,
      roomCode: normalizeRoomCode(record.roomCode),
      reconnectIntervalMs: Number.isFinite(reconnect)
        ? Math.max(200, Math.min(60000, Math.round(reconnect)))
        : DEFAULT_CONFIG.RECONNECT_INTERVAL_MS,
      targetDimension: typeof record.targetDimension === 'string' && record.targetDimension.trim()
        ? record.targetDimension.trim()
        : DEFAULT_CONFIG.TARGET_DIMENSION,
    });
    if (profiles.length >= SERVER_PROFILE_LIMIT) break;
  }
  return profiles;
}

export function normalizeWebTransportUrl(rawUrl: unknown) {
  const text = String(rawUrl || '').trim();
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'https:' || !parsed.pathname) return '';
    return parsed.toString();
  } catch (_) {
    return '';
  }
}

export function normalizeRoomCode(rawRoomCode: unknown) {
  const text = String(rawRoomCode ?? '').trim();
  if (!text) return DEFAULT_CONFIG.ROOM_CODE;
  return text.slice(0, 64);
}

export function normalizeTeam(teamValue: unknown) {
  const text = String(teamValue || '').trim().toLowerCase();
  if (text === 'friendly' || text === 'friend' || text === 'ally' || text === 'blue') return 'friendly';
  if (text === 'enemy' || text === 'hostile' || text === 'red') return 'enemy';
  return 'neutral';
}

export function normalizeColor(colorValue: unknown, fallbackColor: string) {
  const fallback = typeof fallbackColor === 'string' && fallbackColor ? fallbackColor : TEAM_DEFAULT_COLORS.neutral;
  if (colorValue === undefined || colorValue === null || colorValue === '') return fallback;
  if (typeof colorValue === 'number' && Number.isFinite(colorValue)) {
    const v = Math.max(0, Math.min(0xffffff, Math.floor(colorValue)));
    const hex = v.toString(16).padStart(6, '0');
    return `#${hex}`;
  }
  const text = String(colorValue || '').trim();
  if (!text) return fallback;
  const normalizedNamed = text.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(MC_NAMED_COLOR_MAP, normalizedNamed)) {
    return MC_NAMED_COLOR_MAP[normalizedNamed as keyof typeof MC_NAMED_COLOR_MAP];
  }
  const raw = text.startsWith('#') ? text.slice(1) : text;
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toLowerCase()}`;
  }
  if (/^[0-9]+$/.test(text)) {
    const num = Number.parseInt(text, 10);
    if (!Number.isNaN(num)) {
      const v = Math.max(0, Math.min(0xffffff, Math.floor(num)));
      const hex = v.toString(16).padStart(6, '0');
      return `#${hex}`;
    }
  }
  return fallback;
}

export function getConfiguredTeamColor(team: unknown, config: Record<string, unknown>) {
  const normalizedTeam = normalizeTeam(team);
  const configKey = TEAM_CONFIG_COLOR_FIELD[normalizedTeam as keyof typeof TEAM_CONFIG_COLOR_FIELD];
  const fallback = TEAM_DEFAULT_COLORS[normalizedTeam as keyof typeof TEAM_DEFAULT_COLORS] || TEAM_DEFAULT_COLORS.neutral;
  return normalizeColor(configKey ? config[configKey] : '', fallback);
}

export function sanitizeConfig(candidate: Record<string, unknown> | null | undefined) {
  const next = { ...DEFAULT_CONFIG };
  if (!candidate || typeof candidate !== 'object') return next;

  const serverUrlCandidate =
    typeof candidate.SERVER_URL === 'string' && candidate.SERVER_URL.trim()
      ? candidate.SERVER_URL.trim()
      : legacyServerUrl(candidate);
  next.SERVER_URL = serverUrlCandidate ? (normalizeServerUrl(serverUrlCandidate) || DEFAULT_CONFIG.SERVER_URL) : DEFAULT_CONFIG.SERVER_URL;
  next.SERVER_PROFILES = sanitizeServerProfiles(candidate.SERVER_PROFILES);
  const activeProfileId = String(candidate.ACTIVE_SERVER_PROFILE_ID ?? '').trim();
  next.ACTIVE_SERVER_PROFILE_ID = next.SERVER_PROFILES.some((profile) => profile.id === activeProfileId)
    ? activeProfileId
    : '';
  next.ROOM_CODE = normalizeRoomCode((candidate.ROOM_CODE ?? candidate.ROOM_ID ?? candidate.roomCode) as string);
  const tabHistoryMode = String(candidate.TAB_HISTORY_SYNC_MODE ?? DEFAULT_CONFIG.TAB_HISTORY_SYNC_MODE).trim();
  next.TAB_HISTORY_SYNC_MODE = (['off', 'on_demand', 'full'] as const).includes(tabHistoryMode as any)
    ? tabHistoryMode
    : DEFAULT_CONFIG.TAB_HISTORY_SYNC_MODE;

  const reconnect = Number(candidate.RECONNECT_INTERVAL_MS ?? candidate.POLL_INTERVAL_MS);
  if (Number.isFinite(reconnect)) {
    next.RECONNECT_INTERVAL_MS = Math.max(200, Math.min(60000, Math.round(reconnect)));
  }

  if (typeof candidate.TARGET_DIMENSION === 'string' && candidate.TARGET_DIMENSION.trim()) {
    next.TARGET_DIMENSION = candidate.TARGET_DIMENSION.trim();
  }

  const legacyPlayerIcon = candidate.SHOW_PLAYER_ICON;
  next.SHOW_ONLINE_PLAYER_ICON = candidate.SHOW_ONLINE_PLAYER_ICON === undefined
    ? (legacyPlayerIcon === undefined ? DEFAULT_CONFIG.SHOW_ONLINE_PLAYER_ICON : Boolean(legacyPlayerIcon))
    : Boolean(candidate.SHOW_ONLINE_PLAYER_ICON);
  next.SHOW_OFFLINE_PLAYER_ICON = candidate.SHOW_OFFLINE_PLAYER_ICON === undefined
    ? (legacyPlayerIcon === undefined ? DEFAULT_CONFIG.SHOW_OFFLINE_PLAYER_ICON : Boolean(legacyPlayerIcon))
    : Boolean(candidate.SHOW_OFFLINE_PLAYER_ICON);
  next.SHOW_CAPTURE_INFO = candidate.SHOW_CAPTURE_INFO === undefined
    ? DEFAULT_CONFIG.SHOW_CAPTURE_INFO
    : Boolean(candidate.SHOW_CAPTURE_INFO);
  const legacyPlayerText = candidate.SHOW_PLAYER_TEXT;
  next.SHOW_ONLINE_PLAYER_TEXT = candidate.SHOW_ONLINE_PLAYER_TEXT === undefined
    ? (legacyPlayerText === undefined ? DEFAULT_CONFIG.SHOW_ONLINE_PLAYER_TEXT : Boolean(legacyPlayerText))
    : Boolean(candidate.SHOW_ONLINE_PLAYER_TEXT);
  next.SHOW_OFFLINE_PLAYER_TEXT = candidate.SHOW_OFFLINE_PLAYER_TEXT === undefined
    ? (legacyPlayerText === undefined ? DEFAULT_CONFIG.SHOW_OFFLINE_PLAYER_TEXT : Boolean(legacyPlayerText))
    : Boolean(candidate.SHOW_OFFLINE_PLAYER_TEXT);
  next.SHOW_LAST_SEEN_PLAYERS = candidate.SHOW_LAST_SEEN_PLAYERS === undefined
    ? DEFAULT_CONFIG.SHOW_LAST_SEEN_PLAYERS
    : Boolean(candidate.SHOW_LAST_SEEN_PLAYERS);
  next.SHOW_OFFLINE_PLAYER_TOOLTIP = candidate.SHOW_OFFLINE_PLAYER_TOOLTIP === undefined
    ? DEFAULT_CONFIG.SHOW_OFFLINE_PLAYER_TOOLTIP
    : Boolean(candidate.SHOW_OFFLINE_PLAYER_TOOLTIP);
  next.SHOW_HORSE_TEXT = candidate.SHOW_HORSE_TEXT === undefined
    ? DEFAULT_CONFIG.SHOW_HORSE_TEXT
    : Boolean(candidate.SHOW_HORSE_TEXT);
  next.SHOW_HORSE_ENTITIES = candidate.SHOW_HORSE_ENTITIES === undefined
    ? DEFAULT_CONFIG.SHOW_HORSE_ENTITIES
    : Boolean(candidate.SHOW_HORSE_ENTITIES);
  next.SHOW_LABEL_TEAM_INFO = candidate.SHOW_LABEL_TEAM_INFO === undefined
    ? DEFAULT_CONFIG.SHOW_LABEL_TEAM_INFO
    : Boolean(candidate.SHOW_LABEL_TEAM_INFO);
  next.SHOW_LABEL_TOWN_INFO = candidate.SHOW_LABEL_TOWN_INFO === undefined
    ? DEFAULT_CONFIG.SHOW_LABEL_TOWN_INFO
    : Boolean(candidate.SHOW_LABEL_TOWN_INFO);
  next.SHOW_WAYPOINT_ICON = candidate.SHOW_WAYPOINT_ICON === undefined
    ? DEFAULT_CONFIG.SHOW_WAYPOINT_ICON
    : Boolean(candidate.SHOW_WAYPOINT_ICON);
  next.SHOW_WAYPOINT_TEXT = candidate.SHOW_WAYPOINT_TEXT === undefined
    ? DEFAULT_CONFIG.SHOW_WAYPOINT_TEXT
    : Boolean(candidate.SHOW_WAYPOINT_TEXT);
  next.SHOW_BATTLE_CHUNK_LAYER = candidate.SHOW_BATTLE_CHUNK_LAYER === undefined
    ? DEFAULT_CONFIG.SHOW_BATTLE_CHUNK_LAYER
    : Boolean(candidate.SHOW_BATTLE_CHUNK_LAYER);
  next.BLOCK_MAP_LEFT_RIGHT_CLICK = candidate.BLOCK_MAP_LEFT_RIGHT_CLICK === undefined
    ? DEFAULT_CONFIG.BLOCK_MAP_LEFT_RIGHT_CLICK
    : Boolean(candidate.BLOCK_MAP_LEFT_RIGHT_CLICK);
  next.ENABLE_TACTICAL_MAP_MARKING = candidate.ENABLE_TACTICAL_MAP_MARKING === undefined
    ? DEFAULT_CONFIG.ENABLE_TACTICAL_MAP_MARKING
    : Boolean(candidate.ENABLE_TACTICAL_MAP_MARKING);
  next.ENABLE_FREE_WHEEL_ZOOM = candidate.ENABLE_FREE_WHEEL_ZOOM === undefined
    ? DEFAULT_CONFIG.ENABLE_FREE_WHEEL_ZOOM
    : Boolean(candidate.ENABLE_FREE_WHEEL_ZOOM);
  const tacticalMarkTtlSeconds = Number(candidate.TACTICAL_MARK_DEFAULT_TTL_SECONDS);
  if (Number.isFinite(tacticalMarkTtlSeconds)) {
    next.TACTICAL_MARK_DEFAULT_TTL_SECONDS = Math.max(10, Math.min(86400, Math.round(tacticalMarkTtlSeconds)));
  }
  next.BLOCK_MAP_HOVER_POPUP = candidate.BLOCK_MAP_HOVER_POPUP === undefined
    ? DEFAULT_CONFIG.BLOCK_MAP_HOVER_POPUP
    : Boolean(candidate.BLOCK_MAP_HOVER_POPUP);

  const playerIconSize = Number(candidate.PLAYER_ICON_SIZE);
  if (Number.isFinite(playerIconSize)) {
    next.PLAYER_ICON_SIZE = Math.max(6, Math.min(40, Math.round(playerIconSize)));
  }

  const playerTextSize = Number(candidate.PLAYER_TEXT_SIZE);
  if (Number.isFinite(playerTextSize)) {
    next.PLAYER_TEXT_SIZE = Math.max(8, Math.min(32, Math.round(playerTextSize)));
  }

  const horseIconSize = Number(candidate.HORSE_ICON_SIZE);
  if (Number.isFinite(horseIconSize)) {
    next.HORSE_ICON_SIZE = Math.max(6, Math.min(40, Math.round(horseIconSize)));
  }

  const horseTextSize = Number(candidate.HORSE_TEXT_SIZE);
  if (Number.isFinite(horseTextSize)) {
    next.HORSE_TEXT_SIZE = Math.max(8, Math.min(32, Math.round(horseTextSize)));
  }

  next.SHOW_COORDS = Boolean(candidate.SHOW_COORDS);
  next.REPORTER_STAR_ICON = candidate.REPORTER_STAR_ICON === undefined
    ? DEFAULT_CONFIG.REPORTER_STAR_ICON
    : Boolean(candidate.REPORTER_STAR_ICON);
  next.REPORTER_VISION_CIRCLE_ENABLED = candidate.REPORTER_VISION_CIRCLE_ENABLED === undefined
    ? DEFAULT_CONFIG.REPORTER_VISION_CIRCLE_ENABLED
    : Boolean(candidate.REPORTER_VISION_CIRCLE_ENABLED);
  const reporterVisionRadius = Number(candidate.REPORTER_VISION_RADIUS);
  if (Number.isFinite(reporterVisionRadius)) {
    next.REPORTER_VISION_RADIUS = Math.max(8, Math.min(4096, Math.round(reporterVisionRadius)));
  }
  if (typeof candidate.REPORTER_VISION_COLOR === 'string') {
    const reporterVisionColorText = candidate.REPORTER_VISION_COLOR.trim();
    next.REPORTER_VISION_COLOR = reporterVisionColorText
      ? normalizeColor(reporterVisionColorText, DEFAULT_CONFIG.TEAM_COLOR_FRIENDLY)
      : '';
  }
  const reporterVisionOpacity = Number(candidate.REPORTER_VISION_OPACITY);
  if (Number.isFinite(reporterVisionOpacity)) {
    next.REPORTER_VISION_OPACITY = Math.max(0.02, Math.min(0.9, reporterVisionOpacity));
  }
  next.REPORTER_CHUNK_AREA_ENABLED = candidate.REPORTER_CHUNK_AREA_ENABLED === undefined
    ? DEFAULT_CONFIG.REPORTER_CHUNK_AREA_ENABLED
    : Boolean(candidate.REPORTER_CHUNK_AREA_ENABLED);
  const reporterChunkRadius = Number(candidate.REPORTER_CHUNK_RADIUS);
  if (Number.isFinite(reporterChunkRadius)) {
    next.REPORTER_CHUNK_RADIUS = Math.max(0, Math.min(64, Math.round(reporterChunkRadius)));
  }
  if (typeof candidate.REPORTER_CHUNK_COLOR === 'string') {
    const reporterChunkColorText = candidate.REPORTER_CHUNK_COLOR.trim();
    next.REPORTER_CHUNK_COLOR = reporterChunkColorText
      ? normalizeColor(reporterChunkColorText, DEFAULT_CONFIG.TEAM_COLOR_FRIENDLY)
      : '';
  }
  const reporterChunkOpacity = Number(candidate.REPORTER_CHUNK_OPACITY);
  if (Number.isFinite(reporterChunkOpacity)) {
    next.REPORTER_CHUNK_OPACITY = Math.max(0.02, Math.min(0.9, reporterChunkOpacity));
  }
  const battleChunkFillOpacity = Number(candidate.BATTLE_CHUNK_FILL_OPACITY);
  if (Number.isFinite(battleChunkFillOpacity)) {
    next.BATTLE_CHUNK_FILL_OPACITY = Math.max(0.02, Math.min(0.95, battleChunkFillOpacity));
  }
  next.BATTLE_CHUNK_SHOW_ZONE = candidate.BATTLE_CHUNK_SHOW_ZONE === undefined
    ? DEFAULT_CONFIG.BATTLE_CHUNK_SHOW_ZONE
    : Boolean(candidate.BATTLE_CHUNK_SHOW_ZONE);
  next.BATTLE_CHUNK_HIGHLIGHT_CORE = candidate.BATTLE_CHUNK_HIGHLIGHT_CORE === undefined
    ? (
      candidate.BATTLE_CHUNK_SHOW_CORE_MARKER === undefined
        ? DEFAULT_CONFIG.BATTLE_CHUNK_HIGHLIGHT_CORE
        : Boolean(candidate.BATTLE_CHUNK_SHOW_CORE_MARKER)
    )
    : Boolean(candidate.BATTLE_CHUNK_HIGHLIGHT_CORE);
  if (typeof candidate.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR === 'string') {
    next.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR = normalizeColor(
      candidate.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR,
      DEFAULT_CONFIG.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR,
    );
  }
  next.BATTLE_CHUNK_SHOW_OUTLINE = candidate.BATTLE_CHUNK_SHOW_OUTLINE === undefined
    ? DEFAULT_CONFIG.BATTLE_CHUNK_SHOW_OUTLINE
    : Boolean(candidate.BATTLE_CHUNK_SHOW_OUTLINE);
  next.BATTLE_CHUNK_DEBUG = candidate.BATTLE_CHUNK_DEBUG === undefined
    ? DEFAULT_CONFIG.BATTLE_CHUNK_DEBUG
    : Boolean(candidate.BATTLE_CHUNK_DEBUG);
  next.AUTO_TEAM_FROM_NAME = candidate.AUTO_TEAM_FROM_NAME === undefined
    ? DEFAULT_CONFIG.AUTO_TEAM_FROM_NAME
    : Boolean(candidate.AUTO_TEAM_FROM_NAME);
  if (typeof candidate.FRIENDLY_TAGS === 'string') {
    next.FRIENDLY_TAGS = candidate.FRIENDLY_TAGS.trim();
  }
  if (typeof candidate.ENEMY_TAGS === 'string') {
    next.ENEMY_TAGS = candidate.ENEMY_TAGS.trim();
  }
  next.RELATION_PROFILE = sanitizeRelationProfile(candidate.RELATION_PROFILE) as any;
  next.LOCAL_PLAYER_MARKS = sanitizeLocalPlayerMarks(candidate.LOCAL_PLAYER_MARKS) as any;
  next.TEAM_COLOR_FRIENDLY = normalizeColor(candidate.TEAM_COLOR_FRIENDLY, DEFAULT_CONFIG.TEAM_COLOR_FRIENDLY);
  next.TEAM_COLOR_ENEMY = normalizeColor(candidate.TEAM_COLOR_ENEMY, DEFAULT_CONFIG.TEAM_COLOR_ENEMY);
  next.TEAM_COLOR_NEUTRAL = normalizeColor(candidate.TEAM_COLOR_NEUTRAL, DEFAULT_CONFIG.TEAM_COLOR_NEUTRAL);
  next.DEBUG = Boolean(candidate.DEBUG);
  next.DEBUG_PANEL_ENABLED = Boolean(candidate.DEBUG_PANEL_ENABLED);
  return next;
}

export function readNumber(value: unknown) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function normalizeDimension(dim: unknown) {
  const text = String(dim || '').toLowerCase();
  if (!text) return '';
  if (text.includes('overworld')) return 'minecraft:overworld';
  if (text.includes('the_nether') || text.endsWith(':nether')) return 'minecraft:the_nether';
  if (text.includes('the_end') || text.endsWith(':end')) return 'minecraft:the_end';
  return text;
}

export function getPlayerDataNode(node: unknown) {
  if (!node || typeof node !== 'object') return null;
  if ((node as Record<string, unknown>).data && typeof (node as Record<string, unknown>).data === 'object') {
    return (node as Record<string, unknown>).data as Record<string, unknown>;
  }
  return node as Record<string, unknown>;
}

export function parseMcDisplayName(rawText: unknown) {
  const original = String(rawText || '').trim();
  if (!original) {
    return {
      plain: '',
      teamText: '',
      color: null,
    };
  }

  let text = original;
  if (text.startsWith('literal{') && text.endsWith('}')) {
    text = text.slice('literal{'.length, -1);
  }

  let color = null;
  const firstColorMatch = text.match(/§([0-9a-fA-F])/);
  if (firstColorMatch) {
    color = MC_COLOR_CODE_MAP[String(firstColorMatch[1]).toLowerCase() as keyof typeof MC_COLOR_CODE_MAP] || null;
  }

  const plain = text.replace(/§[0-9a-fk-orA-FK-OR]/g, '').trim();
  const teamMatch = plain.match(/\[[^\]]+\]/);
  const teamText = teamMatch ? teamMatch[0] : '';

  return {
    plain,
    teamText,
    color,
  };
}

export function hasAllKeys(obj: unknown, keys: string[]) {
  if (!obj || typeof obj !== 'object') {
    return false;
  }
  return keys.every((key) => Object.prototype.hasOwnProperty.call(obj, key));
}

export function applyScopePatchMap(
  baseMap: Record<string, unknown> | null | undefined,
  scopePatch: Record<string, unknown> | null | undefined,
  requiredKeysForNew: string[] | null = null
) {
  if (!scopePatch || typeof scopePatch !== 'object') {
    return (baseMap && typeof baseMap === 'object') ? baseMap : {};
  }

  const patchRecord = scopePatch as Record<string, unknown>;
  const upsert = (patchRecord.upsert && typeof patchRecord.upsert === 'object')
    ? patchRecord.upsert as Record<string, unknown>
    : {};
  const remove = Array.isArray(patchRecord.delete) ? patchRecord.delete as string[] : [];
  if (Object.keys(upsert).length === 0 && remove.length === 0) {
    return (baseMap && typeof baseMap === 'object') ? baseMap : {};
  }
  // Snapshot consumers use an explicit change set, so the outer cache can stay
  // stable. Only changed value nodes are replaced.
  const next = (baseMap && typeof baseMap === 'object') ? baseMap : {};

  for (const [objectId, value] of Object.entries(upsert)) {
    const prev = next[objectId] as Record<string, unknown>;
    const existed = prev && typeof prev === 'object' && !Array.isArray(prev);
    if (!existed && requiredKeysForNew && Array.isArray(requiredKeysForNew)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        continue;
      }
      if (!hasAllKeys(value, requiredKeysForNew)) {
        continue;
      }
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const merged: Record<string, unknown> = existed ? { ...prev } : {};
      for (const [fieldName, fieldValue] of Object.entries(value as Record<string, unknown>)) {
        if (fieldValue === null) {
          delete merged[fieldName];
        } else {
          merged[fieldName] = fieldValue;
        }
      }
      next[objectId] = merged;
    } else {
      next[objectId] = value;
    }
  }
  for (const objectId of remove) {
    delete next[String(objectId)];
  }
  return next;
}

export function shouldResyncForScopeMissingBaseline(
  currentMap: Record<string, unknown> | null | undefined,
  scopePatch: Record<string, unknown> | null | undefined,
  requiredKeys: string[]
) {
  if (!scopePatch || typeof scopePatch !== 'object') {
    return false;
  }

  const patchRecord = scopePatch as Record<string, unknown>;
  const upsert = (patchRecord.upsert && typeof patchRecord.upsert === 'object')
    ? patchRecord.upsert as Record<string, unknown>
    : {};

  for (const [objectId, delta] of Object.entries(upsert)) {
    const existed = currentMap && typeof currentMap === 'object'
      ? Object.prototype.hasOwnProperty.call(currentMap, objectId)
      : false;
    if (existed) {
      continue;
    }
    if (!delta || typeof delta !== 'object' || Array.isArray(delta)) {
      return true;
    }
    if (!hasAllKeys(delta, requiredKeys)) {
      return true;
    }
  }
  return false;
}

/** 地图玩家列表搜索框的最小匹配视图:只关心玩家名和城镇两个字段。 */
export type MapPlayerSearchItem = {
  playerName: string;
  town: string;
};

/**
 * 地图玩家列表过滤:关键词去首尾空白后为空返回全量副本;非空时对玩家名/城镇
 * 做大小写不敏感的子串匹配,任一字段命中即保留。城镇展示值保留方括号格式
 * (如 `[城镇A]`),因此输入城镇名本身即可命中。
 */
export function filterMapPlayerList<T extends MapPlayerSearchItem>(items: readonly T[], query: unknown): T[] {
  const keyword = String(query ?? '').trim().toLowerCase();
  if (!keyword) return [...items];
  return items.filter((item) => (
    item.playerName.toLowerCase().includes(keyword)
    || item.town.toLowerCase().includes(keyword)
  ));
}

/**
 * 过滤出基线中已存在的 id 的 upsert,供不可靠 datagram 位置批使用:
 * 新玩家的全字段 roster upsert 必须先经可靠流到达,datagram 里的未知 id
 * 直接丢弃(丢失不重传,晚到的先建会触发 missing-baseline 语义)。
 */
export function filterKnownUpserts(
  currentMap: Record<string, unknown> | null | undefined,
  upsert: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const known: Record<string, unknown> = {};
  if (!currentMap || typeof currentMap !== 'object' || !upsert || typeof upsert !== 'object') {
    return known;
  }
  for (const [objectId, fields] of Object.entries(upsert)) {
    if (Object.prototype.hasOwnProperty.call(currentMap, objectId)) {
      known[objectId] = fields;
    }
  }
  return known;
}

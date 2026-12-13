import { APP_META, PROTOCOL_META } from './meta';

export const STORAGE_KEY = APP_META.storageKey;
export const ADMIN_NETWORK_PROTOCOL_VERSION = PROTOCOL_META.adminNetworkProtocolVersion;
export const ADMIN_MIN_COMPATIBLE_NETWORK_PROTOCOL_VERSION = PROTOCOL_META.adminMinCompatibleNetworkProtocolVersion;
export const LOCAL_PROGRAM_VERSION = `${APP_META.localProgramPrefix}-${__USERSCRIPT_VERSION__}`;

/** 一份可命名的连接配置:URL 前缀决定传输方式(ws/wss → WebSocket,https → WebTransport)。 */
export type ServerProfile = {
  id: string;
  name: string;
  url: string;
  roomCode: string;
  reconnectIntervalMs: number;
  targetDimension: string;
};

export const SERVER_PROFILE_LIMIT = 20;

export function createServerProfileId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch (_) { /* 非 secure context 等场景回落 */ }
  return `profile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const DEFAULT_CONFIG = {
  SERVER_URL: 'ws://127.0.0.1:8765/',
  SERVER_PROFILES: [] as ServerProfile[],
  ACTIVE_SERVER_PROFILE_ID: '',
  ROOM_CODE: 'default',
  RECONNECT_INTERVAL_MS: 1000,
  TAB_HISTORY_SYNC_MODE: 'full',
  TARGET_DIMENSION: 'minecraft:overworld',
  SHOW_CAPTURE_INFO: true,
  SHOW_ONLINE_PLAYER_ICON: true,
  SHOW_ONLINE_PLAYER_TEXT: true,
  SHOW_LAST_SEEN_PLAYERS: false,
  SHOW_OFFLINE_PLAYER_ICON: true,
  SHOW_OFFLINE_PLAYER_TEXT: true,
  SHOW_OFFLINE_PLAYER_TOOLTIP: false,
  SHOW_HORSE_TEXT: true,
  SHOW_HORSE_ENTITIES: true,
  SHOW_LABEL_TEAM_INFO: true,
  SHOW_LABEL_TOWN_INFO: true,
  SERVER_LABEL_RULES: {} as Record<string, import('./core/serverLabel').LabelRule>,
  SHOW_WAYPOINT_ICON: true,
  SHOW_WAYPOINT_TEXT: true,
  SHOW_BATTLE_CHUNK_LAYER: true,
  BLOCK_MAP_LEFT_RIGHT_CLICK: false,
  ENABLE_TACTICAL_MAP_MARKING: true,
  ENABLE_FREE_WHEEL_ZOOM: false,
  TACTICAL_MARK_DEFAULT_TTL_SECONDS: 180,
  BLOCK_MAP_HOVER_POPUP: false,
  PLAYER_ICON_SIZE: 10,
  PLAYER_TEXT_SIZE: 12,
  HORSE_ICON_SIZE: 14,
  HORSE_TEXT_SIZE: 12,
  SHOW_COORDS: false,
  REPORTER_STAR_ICON: true,
  REPORTER_VISION_CIRCLE_ENABLED: false,
  REPORTER_VISION_RADIUS: 64,
  REPORTER_VISION_COLOR: '',
  REPORTER_VISION_OPACITY: 0.1,
  REPORTER_CHUNK_AREA_ENABLED: false,
  REPORTER_CHUNK_RADIUS: 2,
  REPORTER_CHUNK_COLOR: '',
  REPORTER_CHUNK_OPACITY: 0.11,
  BATTLE_CHUNK_FILL_OPACITY: 0.32,
  BATTLE_CHUNK_SHOW_ZONE: true,
  BATTLE_CHUNK_HIGHLIGHT_CORE: true,
  BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR: '#FF4DFF',
  BATTLE_CHUNK_SHOW_OUTLINE: true,
  BATTLE_CHUNK_DEBUG: false,
  ACCEPT_SERVER_RELATIONS: true,
  AUTO_TEAM_FROM_NAME: true,
  RELATION_RULES: [] as import('./core/relationRules').RelationRule[],
  RELATION_PROFILE: null,
  LOCAL_PLAYER_MARKS: {},
  TEAM_COLOR_FRIENDLY: '#3b82f6',
  TEAM_COLOR_ENEMY: '#ef4444',
  TEAM_COLOR_NEUTRAL: '#94a3b8',
  DEBUG: false,
  DEBUG_PANEL_ENABLED: false,
};

export const TEAM_DEFAULT_COLORS = {
  friendly: '#3b82f6',
  enemy: '#ef4444',
  neutral: '#94a3b8',
};

export const TEAM_CONFIG_COLOR_FIELD = {
  friendly: 'TEAM_COLOR_FRIENDLY',
  enemy: 'TEAM_COLOR_ENEMY',
  neutral: 'TEAM_COLOR_NEUTRAL',
};

export const MC_COLOR_CODE_MAP = {
  '0': '#000000',
  '1': '#0000aa',
  '2': '#00aa00',
  '3': '#00aaaa',
  '4': '#aa0000',
  '5': '#aa00aa',
  '6': '#ffaa00',
  '7': '#aaaaaa',
  '8': '#555555',
  '9': '#5555ff',
  a: '#55ff55',
  b: '#55ffff',
  c: '#ff5555',
  d: '#ff55ff',
  e: '#ffff55',
  f: '#ffffff',
} as const;

export const MC_NAMED_COLOR_MAP = {
  black: '#000000',
  dark_blue: '#0000aa',
  dark_green: '#00aa00',
  dark_aqua: '#00aaaa',
  dark_red: '#aa0000',
  dark_purple: '#aa00aa',
  gold: '#ffaa00',
  gray: '#aaaaaa',
  dark_gray: '#555555',
  blue: '#5555ff',
  green: '#55ff55',
  aqua: '#55ffff',
  red: '#ff5555',
  light_purple: '#ff55ff',
  yellow: '#ffff55',
  white: '#ffffff',
} as const;

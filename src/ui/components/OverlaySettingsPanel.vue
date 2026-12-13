<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import PlayerDataDialog from './PlayerDataDialog.vue';
import type { RelationEditor } from '../../core/relationRules';
import type { LabelRule, LabelSamples } from '../../core/serverLabel';
import type { MapPlayerListItem } from '../settingsUi';
import { stringifyDebugJson } from '../../utils/debugJson';
import { filterMapPlayerList, normalizeServerUrl, transportKindFromUrl } from '../../utils/overlayUtils';

type PlayerOption = {
  playerId: string;
  playerName: string;
  displayLabel: string;
  teamColor: string | null;
};

type OverviewState = {
  wsConnected: boolean;
  hasError: boolean;
  markerCount: number;
  battleChunkCount: number;
  onlinePlayerCount: number;
  mapPlayerCount: number;
  roomCode: string;
  targetDimension: string;
  dimensionOptions: string[];
  clientProtocolVersion: string;
  serverProtocolVersion: string;
};

type OverlayUiState = {
  page: 'main' | 'advanced' | 'display' | 'mark' | 'connection' | 'help';
  statusText: string;
  overview: OverviewState;
  dirty: {
    connection: boolean;
    displayInputs: boolean;
  };
  sameServerFilterEnabled: boolean;
  players: PlayerOption[];
  mapPlayers: MapPlayerListItem[];
  selectedPlayerId: string;
  playerListVisible: boolean;
  mark: {
    team: string;
    color: string;
    label: string;
  };
  relation: {
    profile: null | {
      localTown: string;
      friendlyTownCount: number;
      enemyTownCount: number;
      friendlyPlayerCount: number;
      collectedAtUtcMs: number;
    };
    localMarkCount: number;
    ruleCount: number;
    ruleCounts: number[];
    selectedResult: string;
    importVisible: boolean;
    importFallback: boolean;
    importText: string;
    importError: string;
    preview: null | {
      localTown: string;
      friendlyTownCount: number;
      enemyTownCount: number;
      friendlyPlayerCount: number;
      collectedAtUtcMs: number;
    };
  };
  profiles: Array<{
    id: string;
    name: string;
    url: string;
    roomCode: string;
    reconnectIntervalMs: number;
    targetDimension: string;
  }>;
  activeProfileId: string;
  form: {
    SERVER_URL: string;
    ROOM_CODE: string;
    RECONNECT_INTERVAL_MS: string;
    TARGET_DIMENSION: string;
    SHOW_CAPTURE_INFO: boolean;
    SHOW_ONLINE_PLAYER_ICON: boolean;
    SHOW_ONLINE_PLAYER_TEXT: boolean;
    SHOW_LAST_SEEN_PLAYERS: boolean;
    SHOW_OFFLINE_PLAYER_ICON: boolean;
    SHOW_OFFLINE_PLAYER_TEXT: boolean;
    SHOW_OFFLINE_PLAYER_TOOLTIP: boolean;
    SHOW_HORSE_TEXT: boolean;
    SHOW_HORSE_ENTITIES: boolean;
    SHOW_LABEL_TEAM_INFO: boolean;
    SHOW_LABEL_TOWN_INFO: boolean;
    BLOCK_MAP_LEFT_RIGHT_CLICK: boolean;
    ENABLE_TACTICAL_MAP_MARKING: boolean;
    ENABLE_FREE_WHEEL_ZOOM: boolean;
    TACTICAL_MARK_DEFAULT_TTL_SECONDS: string;
    BLOCK_MAP_HOVER_POPUP: boolean;
    SHOW_BATTLE_CHUNK_LAYER: boolean;
    PLAYER_ICON_SIZE: string;
    PLAYER_TEXT_SIZE: string;
    HORSE_ICON_SIZE: string;
    HORSE_TEXT_SIZE: string;
    SHOW_COORDS: boolean;
    REPORTER_STAR_ICON: boolean;
    REPORTER_VISION_CIRCLE_ENABLED: boolean;
    REPORTER_VISION_RADIUS: string;
    REPORTER_EFFECT_COLOR: string;
    REPORTER_VISION_OPACITY: string;
    REPORTER_CHUNK_AREA_ENABLED: boolean;
    REPORTER_CHUNK_RADIUS: string;
    REPORTER_CHUNK_OPACITY: string;
    BATTLE_CHUNK_FILL_OPACITY: string;
    BATTLE_CHUNK_SHOW_ZONE: boolean;
    BATTLE_CHUNK_HIGHLIGHT_CORE: boolean;
    BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR: string;
    BATTLE_CHUNK_SHOW_OUTLINE: boolean;
    BATTLE_CHUNK_DEBUG: boolean;
    ACCEPT_SERVER_RELATIONS: boolean;
    AUTO_TEAM_FROM_NAME: boolean;
    TEAM_COLOR_FRIENDLY: string;
    TEAM_COLOR_NEUTRAL: string;
    TEAM_COLOR_ENEMY: string;
    SHOW_WAYPOINT_ICON: boolean;
    SHOW_WAYPOINT_TEXT: boolean;
    DEBUG: boolean;
    DEBUG_PANEL_ENABLED: boolean;
  };
  debug: {
    diagnosis: string[];
    summary: {
      wsConnected: boolean;
      wsReadyState: number;
      lastErrorText: string | null;
      lastInboundType: string;
      lastInboundAt: number;
      serverProtocolVersion: string;
      roomCode: string;
      targetDimension: string;
      onlinePlayersFromTab: number;
      tabReports: number;
      playersInSnapshot: number;
      entitiesInSnapshot: number;
      waypointsInSnapshot: number;
      battleChunksInSnapshot: number;
      lastSeenPlayersInSnapshot: number;
      connections: number;
      mapReady: boolean;
      hasLeafletRef: boolean;
      hasCapturedMap: boolean;
      mapContainerConnected: boolean;
      interactionPaused: boolean;
      interactionReplayDroppedCount: number;
      lastDecodeMs: number;
      lastMergeMs: number;
      lastOverlayApplyMs: number;
      lastOverlayApplyMode: string;
      lastUiRefreshMs: number;
      lastPlayerDeriveMs: number;
      lastPlayerUiFlushMs: number;
      tabIndexedPlayers: number;
      playerSelectorDirty: boolean;
      mapPlayerListDirty: boolean;
      markersOnMap: number;
      waypointsOnMap: number;
      battleChunksOnMap: number;
      markerPositionOnlyUpdates: number;
      markerVisualUpdates: number;
      markerRecreates: number;
      waypointPositionOnlyUpdates: number;
      waypointVisualUpdates: number;
      waypointRecreates: number;
      battleChunkGeometryUpdates: number;
      battleChunkVisualUpdates: number;
      battleChunkRecreates: number;
    };
    json: {
      lastInboundMessage: unknown;
      lastSnapshotFull: unknown;
      lastPatch: unknown;
      latestSnapshot: unknown;
    };
    dimensionFilter: {
      targetDimension: string;
      totalWithDimension: number;
      matchingTarget: number;
      hiddenByDimension: number;
      missingDimension: number;
      dimensions: Array<{
        dimension: string;
        total: number;
        players: number;
        entities: number;
        waypoints: number;
        battleChunks: number;
        matchesTarget: boolean;
      }>;
      hiddenDimensions: Array<{
        dimension: string;
        total: number;
        players: number;
        entities: number;
        waypoints: number;
        battleChunks: number;
        matchesTarget: boolean;
      }>;
    };
    history: Array<{
      receivedAt: number;
      type: string;
      channel: string;
      counts: Record<string, number>;
    }>;
    lastResyncRequest: {
      requestedAt: number;
      reason: string;
      sent: boolean;
    } | null;
    lastCloseEvent: {
      closedAt: number;
      code: number;
      reason: string;
      wasClean: boolean;
      manual: boolean;
      pageUnloading: boolean;
    } | null;
    lastRuntimeError: {
      at: number;
      stage: string;
      message: string;
      stack: string | null;
    } | null;
  };
};

type OverlayUiActions = {
  readLabelSamples: (includePositions?: boolean) => LabelSamples;
  relationEditor: RelationEditor;
  applyLabelRule: (scope: string, rule: LabelRule) => boolean;
  onClosePanel: () => void;
  onAutoApply: () => void;
  onSaveAdvanced: () => void;
  onSaveDisplay: () => void;
  onExportConfig: () => void;
  onImportConfig: () => void;
  onReset: () => void;
  onRefresh: () => void;
  onMarkApply: () => void;
  onMarkClear: () => void;
  onMarkClearAll: () => void;
  onRelationImportRequest: () => void;
  onRelationImportText: (text: string) => void;
  onRelationImportConfirm: () => void;
  onRelationImportCancel: () => void;
  onRelationProfileClear: () => void;
  onServerFilterToggle: (enabled: boolean) => void;
  onTeamChanged: (team: string) => void;
  onPlayerSelectionChanged: () => void;
  onTogglePlayerList: (visible: boolean, includeOffline: boolean) => void;
  onFocusMapPlayer: (playerId: string) => void;
  onOverviewDimensionChanged: (dimension: string) => void;
  onSelectServerProfile: (profileId: string) => void;
  onSaveServerProfileAsNew: () => void;
  onDeleteServerProfile: (profileId: string) => void;
  onDebugRequestResync: () => void;
  onDebugCopySnapshot: () => void;
  onDebugCopyLastMessage: () => void;
  onDebugClearHistory: () => void;
  onPageChanged?: (page: OverlayUiState['page']) => void;
};

const props = defineProps<{
  state: OverlayUiState;
  actions: OverlayUiActions;
  getPlayerOptionColor?: (item: PlayerOption) => string | null;
}>();

const primaryTabs: Array<{ page: 'main' | 'advanced'; label: string }> = [
  { page: 'main', label: '概览' },
  { page: 'advanced', label: '高级' },
];

const quickLabels = ['侦查', '重点观察', '突击组', '运输', '危险'];

const hasPlayers = computed(() => props.state.players.length > 0);
const hasMapPlayers = computed(() => props.state.mapPlayers.length > 0);
const nameExample = computed(() => props.state.mapPlayers.find(player => player.town !== '-')
  ?? props.state.mapPlayers[0] ?? { playerName: 'Steve', team: '友军', town: '[孙策] [吴城]' });
const playerListSearch = ref('');
const includeOffline = ref(false);
const filteredMapPlayers = computed(() => filterMapPlayerList(props.state.mapPlayers, playerListSearch.value));
const hasFilteredMapPlayers = computed(() => filteredMapPlayers.value.length > 0);
const configMenuVisible = ref(false);
const relationPasteInput = ref<HTMLTextAreaElement | null>(null);

watch(() => props.state.relation.importFallback, async (visible) => {
  if (!visible) return;
  await nextTick();
  relationPasteInput.value?.focus();
});

const serverProtocolToneClass = computed(() => {
  if (props.state.overview.hasError) return 'is-error';
  if (props.state.overview.wsConnected) return 'is-ok';
  return 'is-idle';
});

const statusTitle = computed(() => {
  if (props.state.overview.hasError) return '需要处理';
  if (props.state.overview.wsConnected) return '运行中';
  return '待连接';
});

const debugLastInboundTime = computed(() => formatTimestamp(props.state.debug.summary.lastInboundAt));
const debugLastResyncTime = computed(() => formatTimestamp(props.state.debug.lastResyncRequest?.requestedAt || 0));
const debugLastCloseTime = computed(() => formatTimestamp(props.state.debug.lastCloseEvent?.closedAt || 0));
const debugLastRuntimeErrorTime = computed(() => formatTimestamp(props.state.debug.lastRuntimeError?.at || 0));
const debugDimensionTarget = computed(() => props.state.debug.dimensionFilter.targetDimension || props.state.debug.summary.targetDimension || '-');

function setPage(nextPage: OverlayUiState['page']) {
  configMenuVisible.value = false;
  props.state.page = nextPage;
  props.actions.onPageChanged?.(nextPage);
}

function getOptionColor(item: PlayerOption) {
  return props.getPlayerOptionColor ? props.getPlayerOptionColor(item) : item.teamColor;
}

function onTeamChanged() {
  props.actions.onTeamChanged(String(props.state.mark.team || 'neutral'));
}

function onServerFilterChange() {
  props.actions.onServerFilterToggle(Boolean(props.state.sameServerFilterEnabled));
}

function onPlayerSelectionChanged() {
  props.actions.onPlayerSelectionChanged();
}

function onRelationImportInput() {
  props.actions.onRelationImportText(String(props.state.relation.importText || ''));
}

function onOverviewDimensionChanged() {
  const next = String(props.state.overview.targetDimension || 'minecraft:overworld').trim() || 'minecraft:overworld';
  props.actions.onOverviewDimensionChanged(next);
}

function triggerAutoApply() {
  props.actions.onAutoApply();
}

function markConnectionDirty() {
  props.state.dirty.connection = true;
}

function markDisplayInputsDirty() {
  props.state.dirty.displayInputs = true;
}

function saveConnectionSettings() {
  props.actions.onSaveAdvanced();
  props.state.dirty.connection = false;
}

// 传输方式只由 URL 前缀决定,这里仅做展示;判定逻辑与 wsClient 同源
const connectionTransportLabel = computed(() => {
  const kind = transportKindFromUrl(normalizeServerUrl(props.state.form.SERVER_URL));
  if (kind === 'websocket') return 'WebSocket';
  if (kind === 'webtransport') return 'WebTransport';
  return '';
});

// 连接页输入了无法识别的地址:拒绝应用(应用路径会把非法值静默换成默认值)
const serverUrlInvalid = computed(() => {
  const raw = String(props.state.form.SERVER_URL || '').trim();
  return raw.length > 0 && !normalizeServerUrl(raw);
});

// 活跃配置与当前工作值的差异提示(应用连接设置只改工作值,不回写配置)
const activeProfileDivergence = computed(() => {
  const profile = props.state.profiles.find((item) => item.id === props.state.activeProfileId);
  if (!profile) return '';
  const reconnectMs = Number(props.state.form.RECONNECT_INTERVAL_MS);
  const normalizedReconnect = Number.isFinite(reconnectMs)
    ? Math.max(200, Math.min(60000, Math.round(reconnectMs)))
    : Number.NaN;
  const diverged = String(props.state.form.SERVER_URL ?? '') !== profile.url
    || String(props.state.form.ROOM_CODE ?? '') !== profile.roomCode
    || normalizedReconnect !== profile.reconnectIntervalMs
    || String(props.state.form.TARGET_DIMENSION ?? '') !== profile.targetDimension;
  return diverged ? profile.name : '';
});

function onProfileSelected(event: Event) {
  const target = event.target as HTMLSelectElement;
  const profileId = String(target.value || '');
  target.value = props.state.activeProfileId;
  if (!profileId) return;
  props.actions.onSelectServerProfile(profileId);
}

function saveProfileAsNew() {
  props.actions.onSaveServerProfileAsNew();
}

function deleteActiveProfile() {
  if (!props.state.activeProfileId) return;
  props.actions.onDeleteServerProfile(props.state.activeProfileId);
}

function saveDisplayInputs() {
  props.actions.onSaveDisplay();
  props.state.dirty.displayInputs = false;
}

function togglePlayerList() {
  props.actions.onTogglePlayerList(!props.state.playerListVisible, includeOffline.value);
}

function closePlayerList() {
  playerListSearch.value = '';
  props.actions.onTogglePlayerList(false, includeOffline.value);
}

function focusMapPlayer(playerId: string) {
  props.actions.onFocusMapPlayer(playerId);
}

function toggleConfigMenu() {
  configMenuVisible.value = !configMenuVisible.value;
}

function onResetFromMenu() {
  props.actions.onReset();
  configMenuVisible.value = false;
}

function onExportConfigFromMenu() {
  props.actions.onExportConfig();
  configMenuVisible.value = false;
}

function onImportConfigFromMenu() {
  props.actions.onImportConfig();
  configMenuVisible.value = false;
}

function selectPlayer(playerId: string) {
  props.state.selectedPlayerId = playerId;
  onPlayerSelectionChanged();
}

function applyTeamPreset(team: string) {
  props.state.mark.team = team;
  onTeamChanged();
}

function applyQuickLabel(label: string) {
  props.state.mark.label = label;
}

function formatTimestamp(value: number | null | undefined) {
  const ts = Number(value);
  if (!Number.isFinite(ts) || ts <= 0) return '-';
  try {
    return new Date(ts).toLocaleString();
  } catch (_) {
    return '-';
  }
}

function formatJson(value: unknown) {
  return stringifyDebugJson(value);
}

function formatDurationMs(value: number | null | undefined) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms < 0) return '-';
  return `${ms.toFixed(2)}ms`;
}

function formatDimensionBucket(item: {
  dimension: string;
  total: number;
  players: number;
  entities: number;
  waypoints: number;
  battleChunks: number;
}) {
  return `总计 ${item.total} / P${item.players} / E${item.entities} / W${item.waypoints} / B${item.battleChunks}`;
}
</script>

<template>
  <div class="n-header" id="tvr-overlay-title">
    <div class="n-header-top">
      <div class="n-overview-copy">
        <div class="n-hero-title">{{ statusTitle }}</div>
      </div>
      <div class="n-status-group">
        <div class="n-inline-pill">本地版本 {{ state.overview.clientProtocolVersion || '-' }}</div>
        <div class="n-status-pill" :class="serverProtocolToneClass">服务器版本 {{ state.overview.serverProtocolVersion || '-' }}</div>
        <button
          type="button"
          class="n-panel-close"
          title="关闭设置面板"
          aria-label="关闭设置面板"
          @pointerdown.stop
          @click.stop="actions.onClosePanel"
        >
          ×
        </button>
      </div>
    </div>
    <div class="n-hero-text" :title="state.statusText">{{ state.statusText }}</div>
  </div>

  <div class="n-primary-tabs">
    <button
      v-for="tab in primaryTabs"
      :id="`tvr-overlay-tab-${tab.page}`"
      :key="tab.page"
      type="button"
      class="n-tab-btn"
      :class="{ active: state.page === tab.page }"
      @click="setPage(tab.page)"
    >
      {{ tab.label }}
    </button>
  </div>

  <div class="n-page" :class="{ active: state.page === 'main' }" id="tvr-overlay-page-main">
    <div class="n-metric-grid">
      <div class="n-metric-card">
        <div class="n-metric-label">房间号</div>
        <div class="n-metric-value">{{ state.overview.roomCode || 'default' }}</div>
      </div>
      <div class="n-metric-card">
        <div class="n-metric-label">当前维度</div>
        <select
          id="tvr-overview-dimension-select"
          v-model="state.overview.targetDimension"
          class="n-metric-select"
          @change="onOverviewDimensionChanged"
        >
          <option
            v-for="dimension in state.overview.dimensionOptions"
            :key="dimension"
            :value="dimension"
          >
            {{ dimension }}
          </option>
        </select>
      </div>
      <div class="n-metric-card">
        <div class="n-metric-label">在线玩家</div>
        <div class="n-metric-value">{{ state.overview.onlinePlayerCount }}</div>
      </div>
      <div class="n-metric-card">
        <div class="n-metric-label">地图可见玩家</div>
        <div class="n-metric-value">{{ state.overview.mapPlayerCount }}</div>
      </div>
      <div class="n-metric-card">
        <div class="n-metric-label">地图标注数</div>
        <div class="n-metric-value">{{ state.overview.markerCount }}</div>
      </div>
      <div class="n-metric-card">
        <div class="n-metric-label">战局区块</div>
        <div class="n-metric-value">{{ state.overview.battleChunkCount }}</div>
      </div>
    </div>

    <div class="n-card n-overview-card">
      <div class="n-section-header">
        <div>
          <div class="n-subtitle">快捷操作</div>
        </div>
        <div class="n-section-actions">
          <label class="n-check n-check-inline n-section-toggle" title="屏蔽原网页地图左/右键功能，保留拖拽与滚轮缩放">
            <input v-model="state.form.BLOCK_MAP_LEFT_RIGHT_CLICK" @change="triggerAutoApply" id="tvr-overlay-block-map-click" type="checkbox" />
            <span>屏蔽地图左/右键</span>
          </label>
          <button id="tvr-overlay-open-config-menu" type="button" class="n-btn-ghost" @click="toggleConfigMenu">
            {{ configMenuVisible ? '收起工具' : '配置工具' }}
          </button>
        </div>
      </div>

      <div class="n-quick-grid">
        <button id="tvr-overlay-open-connection" type="button" class="n-link-btn n-quick-action" @click="setPage('connection')">
          <span>连接设置</span>
          <small>URL / 房间 / 重连</small>
        </button>
        <button id="tvr-overlay-open-mark" type="button" class="n-link-btn n-quick-action" @click="setPage('mark')">
          <span>敌友关系</span>
          <small>识别规则、Mod 档案与个人标记</small>
        </button>
        <button id="tvr-overlay-open-display" type="button" class="n-link-btn n-quick-action" @click="setPage('display')">
          <span>显示设置</span>
          <small>统一调整图标、文字、颜色和高亮效果</small>
        </button>
        <button id="tvr-overlay-open-player-list" type="button" class="n-link-btn n-quick-action" @click="togglePlayerList">
          <span>地图玩家列表</span>
          <small>搜索玩家或标签</small>
        </button>
        <button id="tvr-overlay-refresh" type="button" class="n-link-btn n-quick-action" @click="actions.onRefresh">
          <span>立即重连</span>
          <small>用于连接异常或切服后刷新</small>
        </button>
        <button id="tvr-overlay-open-help" type="button" class="n-link-btn n-quick-action" @click="setPage('help')">
          <span>使用帮助</span>
          <small>首次接入和排错流程</small>
        </button>
      </div>

      <div v-if="configMenuVisible" class="n-config-menu" id="tvr-overlay-config-menu">
        <div class="n-btns n-config-menu-items">
          <button id="tvr-overlay-reset" type="button" class="n-btn-ghost" @click="onResetFromMenu">重置</button>
          <button id="tvr-overlay-export-config" type="button" class="n-btn-ghost" @click="onExportConfigFromMenu">导出配置</button>
          <button id="tvr-overlay-import-config" type="button" class="n-btn-ghost" @click="onImportConfigFromMenu">导入配置</button>
        </div>
      </div>
    </div>

    <div v-if="state.playerListVisible" class="n-player-list-popup" id="tvr-overlay-player-list-popup">
      <div class="n-player-list-header">
        <input
          v-model="playerListSearch"
          type="text"
          class="n-player-list-search"
          aria-label="搜索玩家或标签"
          placeholder="搜索玩家/标签"
        >
        <label class="n-check n-check-inline">
          <input v-model="includeOffline" type="checkbox" @change="actions.onTogglePlayerList(true, includeOffline)">
          包括离线
        </label>
        <button id="tvr-overlay-close-player-list" type="button" class="n-player-list-close" aria-label="关闭玩家列表" title="关闭玩家列表" @click="closePlayerList">×</button>
      </div>
      <div class="n-player-list-table-wrap">
        <table class="n-player-list-table">
          <thead>
            <tr>
              <th>玩家名称</th>
              <th>阵营</th>
              <th>玩家标签</th>
              <th>血量</th>
              <th>盔甲值</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in filteredMapPlayers"
              :key="item.playerId"
              class="n-player-list-row"
              @click="focusMapPlayer(item.playerId)"
            >
              <td :title="item.playerName">{{ item.playerName }}</td>
              <td>
                <span class="n-team-chip" :style="{ color: item.teamColor, borderColor: `${item.teamColor}66`, background: `${item.teamColor}20` }">
                  {{ item.team }}
                </span>
              </td>
              <td>
                <span class="n-town-chip" :title="item.town" :style="{ color: item.townColor, borderColor: `${item.townColor}66`, background: `${item.townColor}1f` }">
                  {{ item.town }}
                </span>
              </td>
              <td v-if="item.lastSeenAt != null" colspan="2" class="n-player-offline" :title="`最后在线：${formatTimestamp(item.lastSeenAt)}`">离线</td>
              <template v-else>
                <td>{{ item.health }}</td>
                <td>{{ item.armor }}</td>
              </template>
            </tr>
            <tr v-if="!hasMapPlayers">
              <td colspan="5" class="n-player-list-empty">当前地图暂无可显示玩家</td>
            </tr>
            <tr v-else-if="!hasFilteredMapPlayers">
              <td colspan="5" class="n-player-list-empty">没有匹配的玩家</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <div class="n-page" :class="{ active: state.page === 'mark' }" id="tvr-overlay-page-mark">
    <div class="n-nav-row">
      <div>
        <div class="n-subtitle" style="margin: 0">敌友关系</div>
        <div class="n-section-copy">所有设置仅保存在当前浏览器的这个地图站点，不会写入 TeamViewRelay 房间。</div>
      </div>
      <button id="tvr-overlay-back-main-from-mark" type="button" class="n-link-btn" @click="setPage('main')">返回概览</button>
    </div>

    <div class="n-card">
      <div class="n-subtitle">从 Minecraft Mod 导入</div>
      <template v-if="state.relation.profile">
        <div class="n-section-copy">
          当前本城：<strong>{{ state.relation.profile.localTown }}</strong> ·
          友方城镇 {{ state.relation.profile.friendlyTownCount }} ·
          敌方城镇 {{ state.relation.profile.enemyTownCount }} ·
          友方成员 {{ state.relation.profile.friendlyPlayerCount }}
        </div>
        <div class="n-dirty-hint">游戏采集时间：{{ formatTimestamp(state.relation.profile.collectedAtUtcMs) }}</div>
      </template>
      <div v-else class="n-section-copy">
        1. 游戏内运行 <code>/town</code> 或 <code>/t</code>；2. 在 Mod 的“Tab 标签敌我识别”插件页点击复制；3. 回到这里导入。
      </div>
      <div class="n-btns">
        <button id="tvr-relation-import" type="button" class="n-btn-primary" @click="actions.onRelationImportRequest">从剪贴板导入</button>
        <button v-if="state.relation.profile" id="tvr-relation-clear" type="button" class="n-btn-ghost" @click="actions.onRelationProfileClear">清除 Mod 档案</button>
      </div>

      <div v-if="state.relation.importVisible" class="n-card full-width">
        <div v-if="state.relation.importFallback" class="n-row full-width">
          <label>浏览器未开放剪贴板读取，请在下方按 Ctrl+V</label>
          <textarea
            ref="relationPasteInput"
            v-model="state.relation.importText"
            id="tvr-relation-import-text"
            rows="5"
            placeholder="粘贴 Mod 复制的 team_view_relay_relation_profile JSON"
            @input="onRelationImportInput"
          ></textarea>
        </div>
        <div v-if="state.relation.importError" class="n-dirty-hint full-width">{{ state.relation.importError }}</div>
        <template v-if="state.relation.preview">
          <div class="n-subtitle">导入预览</div>
          <div class="n-section-copy">
            本城 <strong>{{ state.relation.preview.localTown }}</strong> ·
            友方城镇 {{ state.relation.preview.friendlyTownCount }} ·
            敌方城镇 {{ state.relation.preview.enemyTownCount }} ·
            友方成员 {{ state.relation.preview.friendlyPlayerCount }}
          </div>
          <div class="n-dirty-hint">
            将替换上一次 Mod 自动档案，并启用自动识别；逐玩家标记和自定义规则保持不变。
          </div>
        </template>
        <div class="n-btns full-width">
          <button v-if="state.relation.preview" id="tvr-relation-import-confirm" type="button" class="n-btn-primary" @click="actions.onRelationImportConfirm">替换 Mod 自动档案</button>
          <button type="button" class="n-btn-ghost" @click="actions.onRelationImportCancel">取消</button>
        </div>
      </div>
    </div>

    <div class="n-card">
      <div class="n-subtitle">判定优先级</div>
      <div class="n-section-copy full-width"><strong>1. 逐玩家标记</strong>（精确覆盖，当前 {{ state.relation.localMarkCount }} 项）</div>
      <label class="n-check n-check-inline full-width">
        <strong>2. 接收服务端下发的敌友标记</strong>
        <input v-model="state.form.ACCEPT_SERVER_RELATIONS" @change="triggerAutoApply" id="tvr-accept-server-relations" type="checkbox" />
      </label>
      <div class="n-section-copy full-width"><strong>3. 自定义敌友规则</strong>（按规则顺序匹配）</div>
      <div class="n-section-copy full-width"><strong>4. Mod 自动档案</strong>（成员和城镇精确匹配）</div>
      <div class="n-dirty-hint full-width">按顺序采用首个匹配结果。手动标记为“中立”也会覆盖自动判定。</div>
    </div>

    <div class="n-card">
      <div class="n-subtitle">自定义敌友规则</div>
      <label class="n-check full-width" title="使用自定义规则和 Mod 档案识别敌友"><input v-model="state.form.AUTO_TEAM_FROM_NAME" @change="triggerAutoApply" id="tvr-overlay-auto-team" type="checkbox" />启用敌友自动识别</label>
      <div class="n-section-copy full-width" v-if="state.relation.ruleCount">
        已启用：友军 {{ state.relation.ruleCounts[0] }} 条 · 敌军 {{ state.relation.ruleCounts[1] }} 条 · 中立 {{ state.relation.ruleCounts[2] }} 条
      </div>
      <PlayerDataDialog :read="actions.readLabelSamples" :relations="actions.relationEditor" :enabled="state.form.AUTO_TEAM_FROM_NAME" :has-rules="!!state.relation.ruleCount" />
    </div>

    <div class="n-card">
      <div class="n-subtitle">逐玩家标记</div>
      <div class="n-section-copy">仅保存在此浏览器，不会发送到房间或 Mod。</div>
      <div class="n-row full-width">
        <select
          id="tvr-mark-player-select"
          v-model="state.selectedPlayerId"
          :class="{ 'is-placeholder': !state.selectedPlayerId }"
          @change="onPlayerSelectionChanged"
        >
          <option value="">{{ hasPlayers ? '请选择在线玩家…' : '暂无在线玩家' }}</option>
          <option
            v-for="item in state.players"
            :key="item.playerId"
            :value="item.playerId"
            :style="{ color: getOptionColor(item) || undefined }"
          >
            {{ item.displayLabel || item.playerName }}
          </option>
        </select>
      </div>
      <div v-if="state.relation.selectedResult" class="n-dirty-hint">当前判定：{{ state.relation.selectedResult }}</div>
      <div class="n-segmented full-width">
        <button type="button" class="n-segment-btn is-friendly" :class="{ active: state.mark.team === 'friendly' }" @click="applyTeamPreset('friendly')">友军</button>
        <button type="button" class="n-segment-btn is-neutral" :class="{ active: state.mark.team === 'neutral' }" @click="applyTeamPreset('neutral')">中立</button>
        <button type="button" class="n-segment-btn is-enemy" :class="{ active: state.mark.team === 'enemy' }" @click="applyTeamPreset('enemy')">敌军</button>
      </div>
      <div class="n-row">
        <label>颜色(#RRGGBB)</label>
        <div class="n-color-input-wrap">
          <span class="n-color-swatch" :style="{ background: state.mark.color || '#94a3b8' }"></span>
          <input id="tvr-mark-color-advanced" v-model="state.mark.color" type="text" placeholder="#ef4444" />
        </div>
      </div>
      <div class="n-row">
        <label>标签(可选)</label>
        <input id="tvr-mark-label-advanced" v-model="state.mark.label" type="text" placeholder="例如：突击组 / 重点观察" />
      </div>
      <div class="n-chip-list full-width">
        <button v-for="label in quickLabels" :key="label" type="button" class="n-chip-btn" @click="applyQuickLabel(label)">{{ label }}</button>
      </div>
      <div class="n-btns">
        <button id="tvr-mark-apply" type="button" class="n-btn-primary" @click="actions.onMarkApply">应用标记</button>
        <button id="tvr-mark-clear" type="button" class="n-btn-ghost" @click="actions.onMarkClear">清除该玩家</button>
        <button id="tvr-mark-clear-all" type="button" class="n-btn-danger" @click="actions.onMarkClearAll">清空全部标记</button>
      </div>
    </div>

  </div>

  <div class="n-page" :class="{ active: state.page === 'display' }" id="tvr-overlay-page-display">
    <div class="n-nav-row">
      <div>
        <div class="n-subtitle" style="margin: 0">显示设置</div>
      </div>
      <button id="tvr-overlay-back-main-from-display" type="button" class="n-link-btn" @click="setPage('main')">返回概览</button>
    </div>

    <div class="n-card">
      <div class="n-subtitle">玩家显示</div>
      <div class="n-subtitle">在线玩家</div>
      <label class="n-check"><input v-model="state.form.SHOW_ONLINE_PLAYER_ICON" @change="triggerAutoApply" id="tvr-overlay-show-online-player-icon" type="checkbox" />显示图标（图标中心对准玩家坐标）</label>
      <label class="n-check"><input v-model="state.form.SHOW_ONLINE_PLAYER_TEXT" @change="triggerAutoApply" id="tvr-overlay-show-online-player-text" type="checkbox" />显示文字（仅文字时左端对准玩家坐标）</label>
      <div class="n-subtitle">离线玩家</div>
      <label class="n-check"><input v-model="state.form.SHOW_LAST_SEEN_PLAYERS" @change="triggerAutoApply" id="tvr-overlay-show-last-seen" type="checkbox" />显示最后出现位置</label>
      <label class="n-check"><input v-model="state.form.SHOW_OFFLINE_PLAYER_ICON" @change="triggerAutoApply" id="tvr-overlay-show-offline-player-icon" type="checkbox" />显示图标</label>
      <label class="n-check"><input v-model="state.form.SHOW_OFFLINE_PLAYER_TEXT" @change="triggerAutoApply" id="tvr-overlay-show-offline-player-text" type="checkbox" />显示文字</label>
      <label class="n-check"><input v-model="state.form.SHOW_OFFLINE_PLAYER_TOOLTIP" @change="triggerAutoApply" id="tvr-overlay-show-offline-player-tooltip" type="checkbox" />悬停显示最后在线时间和坐标</label>
    </div>

    <div class="n-card name-settings">
      <div class="n-subtitle">玩家名称显示</div>
      <div class="full-width name-example" aria-live="polite">
        <span>示例</span>
        <b v-if="state.form.SHOW_LABEL_TEAM_INFO">[{{ nameExample.team }}]</b>
        <b v-if="state.form.SHOW_LABEL_TOWN_INFO && nameExample.town !== '-'" class="example-tag">{{ nameExample.town }}</b>
        {{ nameExample.playerName }}
      </div>
      <label class="n-check"><input v-model="state.form.SHOW_LABEL_TEAM_INFO" @change="triggerAutoApply" id="tvr-overlay-show-team-info" type="checkbox" /><span>显示敌友文字<small>友军、敌军、中立</small></span></label>
      <button type="button" class="n-link-btn" @click="setPage('mark')">配置敌友关系<ChevronRight :size="15" /></button>
      <label class="n-check"><input v-model="state.form.SHOW_LABEL_TOWN_INFO" @change="triggerAutoApply" id="tvr-overlay-show-town-info" type="checkbox" /><span>显示玩家标签<small>{{ nameExample.town === '-' ? '未匹配到标签' : nameExample.town }}</small></span></label>
      <PlayerDataDialog :read="actions.readLabelSamples" :apply="actions.applyLabelRule" :enabled="state.form.SHOW_LABEL_TOWN_INFO" />
    </div>

    <div class="n-card">
      <div class="n-subtitle">其他地图元素</div>
      <label class="n-check"><input v-model="state.form.SHOW_CAPTURE_INFO" @change="triggerAutoApply" id="tvr-overlay-show-capture-info" type="checkbox" />显示插旗信息</label>
      <label class="n-check"><input v-model="state.form.SHOW_WAYPOINT_ICON" @change="triggerAutoApply" id="tvr-overlay-show-waypoint-icon" type="checkbox" />显示报点图标（图标中心对准报点坐标）</label>
      <label class="n-check"><input v-model="state.form.SHOW_WAYPOINT_TEXT" @change="triggerAutoApply" id="tvr-overlay-show-waypoint-text" type="checkbox" />显示报点文字（文字左端对准报点坐标，带浅色半透明背景）</label>
      <label class="n-check"><input v-model="state.form.SHOW_HORSE_ENTITIES" @change="triggerAutoApply" id="tvr-overlay-show-horse-entities" type="checkbox" />是否显示马实体</label>
      <label class="n-check"><input v-model="state.form.SHOW_HORSE_TEXT" @change="triggerAutoApply" id="tvr-overlay-show-horse-text" type="checkbox" />显示马文字信息</label>
      <label class="n-check"><input v-model="state.form.SHOW_COORDS" @change="triggerAutoApply" id="tvr-overlay-coords" type="checkbox" />显示坐标</label>
      <label class="n-check"><input v-model="state.form.SHOW_BATTLE_CHUNK_LAYER" @change="triggerAutoApply" id="tvr-overlay-show-battle-chunk-layer" type="checkbox" />显示战局区块色块层</label>
    </div>

    <div class="n-card">
      <div class="n-subtitle">大小设置</div>
      <div class="n-row">
        <label>玩家图标大小(px)</label>
        <input v-model="state.form.PLAYER_ICON_SIZE" @input="markDisplayInputsDirty" id="tvr-overlay-player-icon-size" type="number" min="6" max="40" step="1" />
      </div>
      <div class="n-row">
        <label>玩家文字大小(px)</label>
        <input v-model="state.form.PLAYER_TEXT_SIZE" @input="markDisplayInputsDirty" id="tvr-overlay-player-text-size" type="number" min="8" max="32" step="1" />
      </div>
      <div class="n-row">
        <label>马图标大小(px)</label>
        <input v-model="state.form.HORSE_ICON_SIZE" @input="markDisplayInputsDirty" id="tvr-overlay-horse-icon-size" type="number" min="6" max="40" step="1" />
      </div>
      <div class="n-row">
        <label>马文字大小(px)</label>
        <input v-model="state.form.HORSE_TEXT_SIZE" @input="markDisplayInputsDirty" id="tvr-overlay-horse-text-size" type="number" min="8" max="32" step="1" />
      </div>
    </div>

    <div class="n-card">
      <div class="n-subtitle">阵营颜色</div>
      <div class="n-row">
        <label>友军颜色(#RRGGBB)</label>
        <div class="n-color-input-wrap">
          <span class="n-color-swatch" :style="{ background: state.form.TEAM_COLOR_FRIENDLY || '#3b82f6' }"></span>
          <input v-model="state.form.TEAM_COLOR_FRIENDLY" @input="markDisplayInputsDirty" id="tvr-overlay-team-friendly-color" type="text" placeholder="#3b82f6" />
        </div>
      </div>
      <div class="n-row">
        <label>中立颜色(#RRGGBB)</label>
        <div class="n-color-input-wrap">
          <span class="n-color-swatch" :style="{ background: state.form.TEAM_COLOR_NEUTRAL || '#94a3b8' }"></span>
          <input v-model="state.form.TEAM_COLOR_NEUTRAL" @input="markDisplayInputsDirty" id="tvr-overlay-team-neutral-color" type="text" placeholder="#94a3b8" />
        </div>
      </div>
      <div class="n-row">
        <label>敌军颜色(#RRGGBB)</label>
        <div class="n-color-input-wrap">
          <span class="n-color-swatch" :style="{ background: state.form.TEAM_COLOR_ENEMY || '#ef4444' }"></span>
          <input v-model="state.form.TEAM_COLOR_ENEMY" @input="markDisplayInputsDirty" id="tvr-overlay-team-enemy-color" type="text" placeholder="#ef4444" />
        </div>
      </div>
    </div>

    <div class="n-card">
      <div class="n-subtitle">战局区块层</div>
      <div class="n-row">
        <label>色块透明度（0.02 ~ 0.95）</label>
        <input v-model="state.form.BATTLE_CHUNK_FILL_OPACITY" @input="markDisplayInputsDirty" id="tvr-overlay-battle-chunk-opacity" type="number" min="0.02" max="0.95" step="0.01" />
      </div>
      <label class="n-check"><input v-model="state.form.BATTLE_CHUNK_SHOW_ZONE" @change="triggerAutoApply" id="tvr-overlay-battle-chunk-zone" type="checkbox" />显示战区区块</label>
      <label class="n-check"><input v-model="state.form.BATTLE_CHUNK_HIGHLIGHT_CORE" @change="triggerAutoApply" id="tvr-overlay-battle-chunk-core-highlight" type="checkbox" />高亮核心区块描边</label>
      <div class="n-row">
        <label>核心描边颜色(#RRGGBB)</label>
        <div class="n-color-input-wrap">
          <span class="n-color-swatch" :style="{ background: state.form.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR || '#FF4DFF' }"></span>
          <input v-model="state.form.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR" @input="markDisplayInputsDirty" id="tvr-overlay-battle-chunk-core-highlight-color" type="text" placeholder="#FF4DFF" />
        </div>
      </div>
      <label class="n-check"><input v-model="state.form.BATTLE_CHUNK_SHOW_OUTLINE" @change="triggerAutoApply" id="tvr-overlay-battle-chunk-outline" type="checkbox" />显示区块描边</label>
      <label class="n-check"><input v-model="state.form.BATTLE_CHUNK_DEBUG" @change="triggerAutoApply" id="tvr-overlay-battle-chunk-debug" type="checkbox" />显示战局区块调试信息</label>
    </div>

    <div class="n-card">
      <div class="n-subtitle">上报玩家特殊显示</div>
      <div class="n-row">
        <label>视野圆圈半径 r（方块）</label>
        <input v-model="state.form.REPORTER_VISION_RADIUS" @input="markDisplayInputsDirty" id="tvr-overlay-reporter-vision-radius" type="number" min="8" max="4096" step="1" />
      </div>
      <div class="n-row">
        <label>上报玩家范围颜色（#RRGGBB，留空跟随阵营色）</label>
        <div class="n-color-input-wrap">
          <span class="n-color-swatch" :style="{ background: state.form.REPORTER_EFFECT_COLOR || state.form.TEAM_COLOR_FRIENDLY || '#3b82f6' }"></span>
          <input v-model="state.form.REPORTER_EFFECT_COLOR" @input="markDisplayInputsDirty" id="tvr-overlay-reporter-effect-color" type="text" placeholder="#3b82f6" />
        </div>
      </div>
      <div class="n-row">
        <label>视野圆圈透明度（0.02 ~ 0.9）</label>
        <input v-model="state.form.REPORTER_VISION_OPACITY" @input="markDisplayInputsDirty" id="tvr-overlay-reporter-vision-opacity" type="number" min="0.02" max="0.9" step="0.01" />
      </div>
      <div class="n-row">
        <label>区块半径 l（按玩家所在区块向外）</label>
        <input v-model="state.form.REPORTER_CHUNK_RADIUS" @input="markDisplayInputsDirty" id="tvr-overlay-reporter-chunk-radius" type="number" min="1" max="64" step="1" />
      </div>
      <div class="n-row">
        <label>区块范围透明度（0.02 ~ 0.9）</label>
        <input v-model="state.form.REPORTER_CHUNK_OPACITY" @input="markDisplayInputsDirty" id="tvr-overlay-reporter-chunk-opacity" type="number" min="0.02" max="0.9" step="0.01" />
      </div>
      <label class="n-check"><input v-model="state.form.REPORTER_STAR_ICON" @change="triggerAutoApply" id="tvr-overlay-reporter-star" type="checkbox" />上报玩家图标使用高亮描边标识（替换普通圆点）</label>
      <label class="n-check"><input v-model="state.form.REPORTER_VISION_CIRCLE_ENABLED" @change="triggerAutoApply" id="tvr-overlay-reporter-vision-circle" type="checkbox" />显示上报玩家视野圆圈</label>
      <label class="n-check"><input v-model="state.form.REPORTER_CHUNK_AREA_ENABLED" @change="triggerAutoApply" id="tvr-overlay-reporter-chunk-area" type="checkbox" />显示上报玩家区块范围</label>
    </div>

    <div class="n-btns">
      <button id="tvr-overlay-save-display" type="button" class="n-btn-primary" :disabled="!state.dirty.displayInputs" @click="saveDisplayInputs">保存显示设置</button>
    </div>
    <div v-if="state.dirty.displayInputs" class="n-dirty-hint">显示页输入框已修改，点击“保存显示设置”后生效</div>
  </div>

  <div class="n-page" :class="{ active: state.page === 'connection' }" id="tvr-overlay-page-connection">
    <div class="n-nav-row">
      <div>
        <div class="n-subtitle" style="margin: 0">连接设置</div>
        <div class="n-section-copy">这组配置会影响连接状态，保存后自动重连</div>
      </div>
      <button id="tvr-overlay-back-main-from-connection" type="button" class="n-link-btn" @click="setPage('main')">返回概览</button>
    </div>
    <div class="n-card">
      <div class="n-row full-width">
        <label>连接配置</label>
        <select :value="state.activeProfileId" @change="onProfileSelected" id="tvr-overlay-profile">
          <option value="">— 选择配置 —</option>
          <option v-for="profile in state.profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</option>
        </select>
        <div class="n-btns" style="margin-top: 4px;">
          <button id="tvr-overlay-profile-save-new" type="button" class="n-btn-ghost" @click="saveProfileAsNew">存为新配置</button>
          <button id="tvr-overlay-profile-delete" type="button" class="n-btn-danger" :disabled="!state.activeProfileId" @click="deleteActiveProfile">删除当前配置</button>
        </div>
      </div>
      <div class="n-row full-width">
        <label for="tvr-overlay-server-url">服务器 URL</label>
        <input v-model="state.form.SERVER_URL" @input="markConnectionDirty" id="tvr-overlay-server-url" type="text" placeholder="https://host:8766 或 wss://host" />
        <div v-if="serverUrlInvalid" class="n-section-copy" style="margin: 0; color: #b91c1c;">地址无效，请填写域名或 HTTPS、WS、WSS 地址</div>
        <div v-else-if="connectionTransportLabel" class="n-section-copy" style="margin: 0;">连接方式：{{ connectionTransportLabel }}（由 URL 前缀决定）</div>
        <div v-if="activeProfileDivergence" class="n-section-copy" style="margin: 0; color: #b45309;">当前参数与配置「{{ activeProfileDivergence }}」不一致；应用连接设置不会回写该配置</div>
      </div>
      <div class="n-row">
        <label>房间号 Room Code</label>
        <input v-model="state.form.ROOM_CODE" @input="markConnectionDirty" id="tvr-overlay-room-code" type="text" placeholder="default" />
      </div>
      <div class="n-row">
        <label>重连间隔(ms)</label>
        <input v-model="state.form.RECONNECT_INTERVAL_MS" @input="markConnectionDirty" id="tvr-overlay-reconnect" type="number" min="200" max="60000" step="100" />
      </div>
      <div class="n-row">
        <label>默认查看维度</label>
        <input v-model="state.form.TARGET_DIMENSION" @input="markConnectionDirty" id="tvr-overlay-dim" type="text" placeholder="minecraft:overworld" />
      </div>
    </div>
    <div class="n-btns">
      <button id="tvr-overlay-save-connection" type="button" class="n-btn-primary" :disabled="!state.dirty.connection || serverUrlInvalid" @click="saveConnectionSettings">应用连接设置</button>
      <button id="tvr-overlay-refresh-connection" type="button" class="n-btn-ghost" @click="actions.onRefresh">立即重连</button>
    </div>
    <div v-if="state.dirty.connection" class="n-dirty-hint">连接输入项已修改，点击“应用连接设置”后保存并重连</div>
  </div>

  <div class="n-page" :class="{ active: state.page === 'advanced' }" id="tvr-overlay-page-advanced">
    <div class="n-nav-row">
      <div>
        <div class="n-subtitle" style="margin: 0">高级设置</div>
        <div class="n-section-copy">这部分偏向行为控制和高级显示逻辑</div>
      </div>
      <button id="tvr-overlay-back-main" type="button" class="n-link-btn" @click="setPage('main')">返回概览</button>
    </div>
    <div class="n-card">
      <label class="n-check"><input v-model="state.form.ENABLE_TACTICAL_MAP_MARKING" @change="triggerAutoApply" id="tvr-overlay-enable-tactical-marking" type="checkbox" />启用战术地图标记（右键空白处选择类型后落点，右键已有 waypoint 删除）</label>
      <label class="n-check"><input v-model="state.form.ENABLE_FREE_WHEEL_ZOOM" @change="triggerAutoApply" id="tvr-overlay-enable-free-wheel-zoom" type="checkbox" />启用扩展滚轮缩放（允许超出原网页缩放上下限）</label>
      <div class="n-row full-width">
        <label>战术标记默认有效期（秒，右键时可改为 long 长期）</label>
        <input v-model="state.form.TACTICAL_MARK_DEFAULT_TTL_SECONDS" @change="triggerAutoApply" id="tvr-overlay-tactical-ttl" type="number" min="10" max="86400" step="10" />
      </div>
      <label class="n-check"><input v-model="state.form.BLOCK_MAP_HOVER_POPUP" @change="triggerAutoApply" id="tvr-overlay-block-map-hover-popup" type="checkbox" />屏蔽原网页地图鼠标悬浮弹窗</label>
      <label class="n-check"><input v-model="state.form.DEBUG" @change="triggerAutoApply" id="tvr-overlay-debug" type="checkbox" />调试日志</label>
      <label class="n-check"><input v-model="state.form.DEBUG_PANEL_ENABLED" @change="triggerAutoApply" id="tvr-overlay-debug-panel-enabled" type="checkbox" />启用接收链路调试面板</label>
      <label class="n-check"><input v-model="state.sameServerFilterEnabled" @change="onServerFilterChange" id="tvr-overlay-server-filter" type="checkbox" />同服隔离广播（服务端）</label>
    </div>

    <div v-if="state.form.DEBUG_PANEL_ENABLED" class="n-card">
      <div class="n-subtitle">接收链路调试</div>
      <div class="n-debug-summary-grid full-width">
        <div class="n-debug-summary-item">
          <span>WS</span>
          <strong>{{ state.debug.summary.wsConnected ? '已连接' : '未连接' }}</strong>
        </div>
        <div class="n-debug-summary-item">
          <span>最近消息</span>
          <strong>{{ state.debug.summary.lastInboundType || '-' }}</strong>
        </div>
        <div class="n-debug-summary-item">
          <span>收到时间</span>
          <strong>{{ debugLastInboundTime }}</strong>
        </div>
        <div class="n-debug-summary-item">
          <span>地图状态</span>
          <strong>{{ state.debug.summary.mapReady ? 'ready' : 'not ready' }}</strong>
        </div>
        <div class="n-debug-summary-item">
          <span>目标房间</span>
          <strong>{{ state.debug.summary.roomCode || 'default' }}</strong>
        </div>
        <div class="n-debug-summary-item">
          <span>目标维度</span>
          <strong>{{ state.debug.summary.targetDimension || '-' }}</strong>
        </div>
      </div>

      <div v-if="state.debug.diagnosis.length" class="n-debug-diagnosis-list full-width">
        <div
          v-for="item in state.debug.diagnosis"
          :key="item"
          class="n-debug-diagnosis"
        >
          {{ item }}
        </div>
      </div>

      <div class="n-debug-metric-grid full-width">
        <div class="n-debug-metric-card">
          <span>Tab 在线玩家</span>
          <strong>{{ state.debug.summary.onlinePlayersFromTab }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>Tab 索引玩家</span>
          <strong>{{ state.debug.summary.tabIndexedPlayers }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>Tab 报告源</span>
          <strong>{{ state.debug.summary.tabReports }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>快照玩家</span>
          <strong>{{ state.debug.summary.playersInSnapshot }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>快照实体</span>
          <strong>{{ state.debug.summary.entitiesInSnapshot }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>快照路标</span>
          <strong>{{ state.debug.summary.waypointsInSnapshot }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>战局区块</span>
          <strong>{{ state.debug.summary.battleChunksInSnapshot }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>最后出现记录</span>
          <strong>{{ state.debug.summary.lastSeenPlayersInSnapshot }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>连接来源</span>
          <strong>{{ state.debug.summary.connections }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>地图标记</span>
          <strong>{{ state.debug.summary.markersOnMap }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>地图路标</span>
          <strong>{{ state.debug.summary.waypointsOnMap }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>地图区块</span>
          <strong>{{ state.debug.summary.battleChunksOnMap }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>Leaflet</span>
          <strong>{{ state.debug.summary.hasLeafletRef ? '已获取' : '未获取' }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>Map 容器</span>
          <strong>{{ state.debug.summary.mapContainerConnected ? '已挂载' : '未挂载' }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>玩家派生耗时</span>
          <strong>{{ formatDurationMs(state.debug.summary.lastPlayerDeriveMs) }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>玩家 UI Flush</span>
          <strong>{{ formatDurationMs(state.debug.summary.lastPlayerUiFlushMs) }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>选择器状态</span>
          <strong>{{ state.debug.summary.playerSelectorDirty ? 'dirty' : 'clean' }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>地图列表状态</span>
          <strong>{{ state.debug.summary.mapPlayerListDirty ? 'dirty' : 'clean' }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>维度命中对象</span>
          <strong>{{ state.debug.dimensionFilter.matchingTarget }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>维度隐藏对象</span>
          <strong>{{ state.debug.dimensionFilter.hiddenByDimension }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>对象维度字段</span>
          <strong>{{ state.debug.dimensionFilter.totalWithDimension }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>缺少维度字段</span>
          <strong>{{ state.debug.dimensionFilter.missingDimension }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>玩家仅位置更新</span>
          <strong>{{ state.debug.summary.markerPositionOnlyUpdates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>玩家视觉更新</span>
          <strong>{{ state.debug.summary.markerVisualUpdates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>玩家重建</span>
          <strong>{{ state.debug.summary.markerRecreates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>路标仅位置更新</span>
          <strong>{{ state.debug.summary.waypointPositionOnlyUpdates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>路标视觉更新</span>
          <strong>{{ state.debug.summary.waypointVisualUpdates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>路标重建</span>
          <strong>{{ state.debug.summary.waypointRecreates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>区块几何更新</span>
          <strong>{{ state.debug.summary.battleChunkGeometryUpdates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>区块视觉更新</span>
          <strong>{{ state.debug.summary.battleChunkVisualUpdates }}</strong>
        </div>
        <div class="n-debug-metric-card">
          <span>区块重建</span>
          <strong>{{ state.debug.summary.battleChunkRecreates }}</strong>
        </div>
      </div>

      <div class="n-debug-resync full-width">
        <span>最近 resync</span>
        <strong>
          {{ state.debug.lastResyncRequest ? `${debugLastResyncTime} / ${state.debug.lastResyncRequest.reason} / ${state.debug.lastResyncRequest.sent ? '已发送' : '未发送'}` : '暂无' }}
        </strong>
      </div>

      <div class="n-debug-resync full-width">
        <span>最近关闭事件</span>
        <strong>
          {{ state.debug.lastCloseEvent ? `${debugLastCloseTime} / code ${state.debug.lastCloseEvent.code} / ${state.debug.lastCloseEvent.wasClean ? 'clean' : 'unclean'} / ${state.debug.lastCloseEvent.reason || 'no_reason'}${state.debug.lastCloseEvent.pageUnloading ? ' / unload' : ''}${state.debug.lastCloseEvent.manual ? ' / manual' : ''}` : '暂无' }}
        </strong>
      </div>

      <div class="n-debug-resync full-width">
        <span>最近运行时错误</span>
        <strong>
          {{ state.debug.lastRuntimeError ? `${debugLastRuntimeErrorTime} / ${state.debug.lastRuntimeError.stage} / ${state.debug.lastRuntimeError.message}` : '暂无' }}
        </strong>
      </div>

      <details class="n-debug-details full-width" :open="state.debug.dimensionFilter.hiddenByDimension > 0">
        <summary>维度过滤详情</summary>
        <div class="n-debug-dimension-list">
          <div class="n-debug-dimension-row">
            <span>目标维度</span>
            <strong>{{ debugDimensionTarget }}</strong>
          </div>
          <div
            v-for="item in state.debug.dimensionFilter.dimensions"
            :key="item.dimension"
            class="n-debug-dimension-row"
          >
            <div class="n-debug-dimension-main">
              <strong>{{ item.dimension }}</strong>
              <span>{{ formatDimensionBucket(item) }}</span>
            </div>
            <span class="n-debug-dimension-badge" :class="{ 'is-match': item.matchesTarget, 'is-hidden': !item.matchesTarget }">
              {{ item.matchesTarget ? '命中当前维度' : '被当前维度隐藏' }}
            </span>
          </div>
          <div v-if="!state.debug.dimensionFilter.dimensions.length" class="n-debug-dimension-empty">
            当前本地对象里还没有可用的维度字段。
          </div>
        </div>
      </details>

      <div class="n-btns">
        <button type="button" class="n-btn-primary" @click="actions.onDebugRequestResync">手动 resync</button>
        <button type="button" class="n-btn-ghost" @click="actions.onDebugCopySnapshot">复制当前快照 JSON</button>
        <button type="button" class="n-btn-ghost" @click="actions.onDebugCopyLastMessage">复制最近消息 JSON</button>
        <button type="button" class="n-btn-danger" @click="actions.onDebugClearHistory">清空调试历史</button>
      </div>

      <details class="n-debug-details full-width">
        <summary>最近消息历史（{{ state.debug.history.length }}）</summary>
        <div class="n-debug-history-list">
          <div
            v-for="item in state.debug.history"
            :key="`${item.receivedAt}-${item.type}`"
            class="n-debug-history-row"
          >
            <span>{{ formatTimestamp(item.receivedAt) }}</span>
            <strong>{{ item.type }}</strong>
            <small>
              P{{ item.counts.players || 0 }}
              / E{{ item.counts.entities || 0 }}
              / W{{ item.counts.waypoints || 0 }}
              / B{{ item.counts.battleChunks || 0 }}
              / T{{ item.counts.tabReports || 0 }}
            </small>
          </div>
        </div>
      </details>

      <details class="n-debug-details full-width">
        <summary>最近一条入站消息</summary>
        <pre class="n-debug-json">{{ formatJson(state.debug.json.lastInboundMessage) }}</pre>
      </details>
      <details class="n-debug-details full-width">
        <summary>最近一次 snapshot_full</summary>
        <pre class="n-debug-json">{{ formatJson(state.debug.json.lastSnapshotFull) }}</pre>
      </details>
      <details class="n-debug-details full-width">
        <summary>最近一次 patch</summary>
        <pre class="n-debug-json">{{ formatJson(state.debug.json.lastPatch) }}</pre>
      </details>
      <details class="n-debug-details full-width">
        <summary>当前 latestSnapshot</summary>
        <pre class="n-debug-json">{{ formatJson(state.debug.json.latestSnapshot) }}</pre>
      </details>
    </div>
  </div>

  <div class="n-page" :class="{ active: state.page === 'help' }" id="tvr-overlay-page-help">
    <div class="n-nav-row">
      <div>
        <div class="n-subtitle" style="margin: 0">使用帮助</div>
      </div>
      <button id="tvr-overlay-back-main-from-help" type="button" class="n-link-btn" @click="setPage('main')">返回概览</button>
    </div>
    <div class="n-card">
      <div class="n-help-content full-width">
        <ol class="n-help-list">
          <li>先看概览页状态。如果显示“待连接”或“需要处理”，优先进入“连接设置”。</li>
          <li>在连接设置里填写 <b>服务器 URL</b>（wss:// 或 https:// 前缀，前缀决定连接方式）、房间号和默认查看维度，保存后会自动重连。</li>
          <li>需要给玩家分类或贴标签时，统一进入“标记”页处理，不在概览页重复操作。</li>
          <li>需要调整地图展示效果时，进入“显示”页统一修改尺寸、颜色和特殊显示。</li>
          <li>想快速看地图目标时，直接打开“地图玩家列表”，列表里点击玩家即可聚焦地图。</li>
        </ol>
        <div class="n-help-tip">
          <ul>
            <li>小贴士：Tab 玩家列表中的名称前缀通常就是标签，可配合“按名字标签自动判定友敌”。</li>
            <li>如果出现连接异常，先点“立即重连”，再检查 URL、房间号和后端是否在线。</li>
          </ul>
        </div>
      </div>
    </div>
  </div>

</template>

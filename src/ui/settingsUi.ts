import { App, createApp, nextTick, reactive } from 'vue';
import OverlaySettingsPanel from './components/OverlaySettingsPanel.vue';
import type { ServerProfile } from '../constants';
import type { LabelRule, LabelSamples } from '../core/serverLabel';
import type { RelationEditor } from '../core/relationRules';

type UiPage = 'main' | 'advanced' | 'display' | 'mark' | 'connection' | 'help';

type PlayerOption = {
  playerId: string;
  playerName: string;
  displayLabel: string;
  teamColor: string | null;
};

export type MapPlayerListItem = {
  playerId: string;
  playerName: string;
  lastSeenAt?: number;
  team: string;
  teamColor: string;
  town: string;
  townColor: string;
  health: string;
  armor: string;
};

type SettingsUiDeps = {
  readLabelSamples: (includePositions?: boolean) => LabelSamples;
  relationEditor: RelationEditor;
  applyLabelRule: (scope: string, rule: LabelRule) => boolean;
  page: Window;
  uiStyleText: string;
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
  onPageChanged?: (page: UiPage) => void;
  onPanelVisibilityChanged?: (visible: boolean) => void;
  getPlayerOptionColor?: (item: PlayerOption) => string | null;
};

type DebugSummaryState = {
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

type DebugState = {
  diagnosis: string[];
  summary: DebugSummaryState;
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

function createDefaultDebugState(): DebugState {
  return {
    diagnosis: [],
    summary: {
      wsConnected: false,
      wsReadyState: -1,
      lastErrorText: null,
      lastInboundType: '-',
      lastInboundAt: 0,
      serverProtocolVersion: '-',
      roomCode: 'default',
      targetDimension: 'minecraft:overworld',
      onlinePlayersFromTab: 0,
      tabReports: 0,
      playersInSnapshot: 0,
      entitiesInSnapshot: 0,
      waypointsInSnapshot: 0,
      battleChunksInSnapshot: 0,
      lastSeenPlayersInSnapshot: 0,
      connections: 0,
      mapReady: false,
      hasLeafletRef: false,
      hasCapturedMap: false,
      mapContainerConnected: false,
      interactionPaused: false,
      interactionReplayDroppedCount: 0,
      lastDecodeMs: 0,
      lastMergeMs: 0,
      lastOverlayApplyMs: 0,
      lastOverlayApplyMode: 'idle',
      lastUiRefreshMs: 0,
      lastPlayerDeriveMs: 0,
      lastPlayerUiFlushMs: 0,
      tabIndexedPlayers: 0,
      playerSelectorDirty: false,
      mapPlayerListDirty: false,
      markersOnMap: 0,
      waypointsOnMap: 0,
      battleChunksOnMap: 0,
      markerPositionOnlyUpdates: 0,
      markerVisualUpdates: 0,
      markerRecreates: 0,
      waypointPositionOnlyUpdates: 0,
      waypointVisualUpdates: 0,
      waypointRecreates: 0,
      battleChunkGeometryUpdates: 0,
      battleChunkVisualUpdates: 0,
      battleChunkRecreates: 0,
    },
    json: {
      lastInboundMessage: null,
      lastSnapshotFull: null,
      lastPatch: null,
      latestSnapshot: null,
    },
    dimensionFilter: {
      targetDimension: 'minecraft:overworld',
      totalWithDimension: 0,
      matchingTarget: 0,
      hiddenByDimension: 0,
      missingDimension: 0,
      dimensions: [],
      hiddenDimensions: [],
    },
    history: [],
    lastResyncRequest: null,
    lastCloseEvent: null,
    lastRuntimeError: null,
  };
}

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

type OverlayFormState = {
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

function createDefaultFormState(): OverlayFormState {
  return {
    SERVER_URL: '',
    ROOM_CODE: '',
    RECONNECT_INTERVAL_MS: '1000',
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
    BLOCK_MAP_LEFT_RIGHT_CLICK: false,
    ENABLE_TACTICAL_MAP_MARKING: true,
    ENABLE_FREE_WHEEL_ZOOM: false,
    TACTICAL_MARK_DEFAULT_TTL_SECONDS: '180',
    BLOCK_MAP_HOVER_POPUP: false,
    SHOW_BATTLE_CHUNK_LAYER: true,
    PLAYER_ICON_SIZE: '10',
    PLAYER_TEXT_SIZE: '12',
    HORSE_ICON_SIZE: '14',
    HORSE_TEXT_SIZE: '12',
    SHOW_COORDS: false,
    REPORTER_STAR_ICON: true,
    REPORTER_VISION_CIRCLE_ENABLED: false,
    REPORTER_VISION_RADIUS: '64',
    REPORTER_EFFECT_COLOR: '',
    REPORTER_VISION_OPACITY: '0.1',
    REPORTER_CHUNK_AREA_ENABLED: false,
    REPORTER_CHUNK_RADIUS: '2',
    REPORTER_CHUNK_OPACITY: '0.11',
    BATTLE_CHUNK_FILL_OPACITY: '0.32',
    BATTLE_CHUNK_SHOW_ZONE: true,
    BATTLE_CHUNK_HIGHLIGHT_CORE: true,
    BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR: '#FF4DFF',
    BATTLE_CHUNK_SHOW_OUTLINE: true,
    BATTLE_CHUNK_DEBUG: false,
    ACCEPT_SERVER_RELATIONS: true,
    AUTO_TEAM_FROM_NAME: true,
    TEAM_COLOR_FRIENDLY: '#3b82f6',
    TEAM_COLOR_NEUTRAL: '#94a3b8',
    TEAM_COLOR_ENEMY: '#ef4444',
    SHOW_WAYPOINT_ICON: true,
    SHOW_WAYPOINT_TEXT: true,
    DEBUG: false,
    DEBUG_PANEL_ENABLED: false,
  };
}

export function createSettingsUi(deps: SettingsUiDeps) {
  const PAGE = deps.page;
  const ROOT_HOST_ID = 'team-view-relay-overlay-root';

  let uiMounted = false;
  let panelVisible = false;

  let vueApp: App<Element> | null = null;
  let lifecycleStarted = false;
  let lifecycleObserver: MutationObserver | null = null;
  let uiIntegrityObserver: MutationObserver | null = null;
  let observedBody: HTMLElement | null | undefined;
  let integrityRafId: number | null = null;
  let mountRafId: number | null = null;
  let resizeRafId: number | null = null;
  let titleBindRafId: number | null = null;

  const state = reactive({
    page: 'main' as UiPage,
    statusText: '',
    overview: {
      wsConnected: false,
      hasError: false,
      markerCount: 0,
      battleChunkCount: 0,
      onlinePlayerCount: 0,
      mapPlayerCount: 0,
      roomCode: 'default',
      targetDimension: 'minecraft:overworld',
      dimensionOptions: ['minecraft:overworld'],
      clientProtocolVersion: '-',
      serverProtocolVersion: '-',
    } as OverviewState,
    dirty: {
      connection: false,
      displayInputs: false,
    },
    sameServerFilterEnabled: false,
    players: [] as PlayerOption[],
    mapPlayers: [] as MapPlayerListItem[],
    selectedPlayerId: '',
    playerListVisible: false,
    mark: {
      team: 'neutral',
      color: '#94a3b8',
      label: '',
    },
    relation: {
      profile: null as null | {
        localTown: string;
        friendlyTownCount: number;
        enemyTownCount: number;
        friendlyPlayerCount: number;
        collectedAtUtcMs: number;
      },
      localMarkCount: 0,
      ruleCount: 0,
      ruleCounts: [0, 0, 0],
      selectedResult: '',
      importVisible: false,
      importFallback: false,
      importText: '',
      importError: '',
      preview: null as null | {
        localTown: string;
        friendlyTownCount: number;
        enemyTownCount: number;
        friendlyPlayerCount: number;
        collectedAtUtcMs: number;
      },
    },
    form: createDefaultFormState(),
    profiles: [] as ServerProfile[],
    activeProfileId: '',
    debug: createDefaultDebugState(),
  });

  function getRootHost() {
    return document.getElementById(ROOT_HOST_ID);
  }

  function getShadowRoot() {
    const host = getRootHost();
    return host ? host.shadowRoot : null;
  }

  function byId<T extends HTMLElement = HTMLElement>(id: string) {
    const root = getShadowRoot();
    if (!root) return null;
    return root.getElementById(id) as T | null;
  }

  function syncFabState() {
    const fab = byId<HTMLButtonElement>('tvr-overlay-fab');
    if (!fab) return;
    fab.textContent = panelVisible ? '×' : '⚙';
    fab.title = panelVisible ? '关闭 TeamViewRelay Overlay 设置' : '打开 TeamViewRelay Overlay 设置';
    fab.setAttribute('aria-label', fab.title);
    fab.setAttribute('aria-expanded', String(panelVisible));
  }

  function setPanelVisible(visible: boolean) {
    const previous = panelVisible;
    panelVisible = Boolean(visible);
    const panel = byId('tvr-overlay-panel');
    if (panel) {
      panel.style.display = panelVisible ? 'block' : 'none';
    }
    syncFabState();
    if (!panelVisible) {
      state.playerListVisible = false;
    }
    if (previous !== panelVisible) {
      deps.onPanelVisibilityChanged?.(panelVisible);
    }
  }

  function updatePanelPositionNearFab() {
    const fab = byId('tvr-overlay-fab');
    const panel = byId('tvr-overlay-panel');
    if (!fab || !panel) return;

    const fabRect = fab.getBoundingClientRect();
    const panelWidth = panel.offsetWidth || 320;
    const panelHeight = panel.offsetHeight || 280;
    const margin = 10;

    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const maxLeft = Math.max(margin, viewportWidth - panelWidth - margin);
    const maxTop = Math.max(margin, viewportHeight - panelHeight - margin);
    const spaceAbove = fabRect.top - margin;
    const spaceBelow = viewportHeight - fabRect.bottom - margin;

    let left = Math.min(maxLeft, Math.max(margin, fabRect.right - panelWidth));
    let top: number;
    if (spaceAbove >= panelHeight) {
      top = fabRect.top - panelHeight - margin;
    } else if (spaceBelow >= panelHeight) {
      top = fabRect.bottom + margin;
    } else if (spaceAbove >= spaceBelow) {
      top = Math.max(margin, fabRect.top - panelHeight - margin);
    } else {
      top = Math.min(maxTop, fabRect.bottom + margin);
    }
    top = Math.min(maxTop, Math.max(margin, top));

    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  }

  function clampPosition(el: HTMLElement, left: number, top: number) {
    const width = el.offsetWidth || 34;
    const height = el.offsetHeight || 34;
    const margin = 6;
    const minLeft = margin;
    const minTop = margin;
    const maxLeft = Math.max(minLeft, window.innerWidth - width - margin);
    const maxTop = Math.max(minTop, window.innerHeight - height - margin);
    return {
      left: Math.min(maxLeft, Math.max(minLeft, left)),
      top: Math.min(maxTop, Math.max(minTop, top)),
    };
  }

  function setFabPosition(left: number, top: number, syncPanel = true) {
    const fab = byId('tvr-overlay-fab');
    if (!fab) return { left, top };
    const clamped = clampPosition(fab, left, top);
    fab.style.left = `${Math.round(clamped.left)}px`;
    fab.style.top = `${Math.round(clamped.top)}px`;
    fab.style.right = 'auto';
    fab.style.bottom = 'auto';
    if (panelVisible && syncPanel) updatePanelPositionNearFab();
    return clamped;
  }

  function setPanelPosition(left: number, top: number) {
    const panel = byId('tvr-overlay-panel');
    if (!panel) return { left, top };
    const clamped = clampPosition(panel, left, top);
    panel.style.left = `${Math.round(clamped.left)}px`;
    panel.style.top = `${Math.round(clamped.top)}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
    return clamped;
  }

  function mountVueUi(shadowRoot: ShadowRoot) {
    const mountPoint = document.createElement('div');
    mountPoint.id = 'tvr-overlay-vue-root';
    const panel = byId('tvr-overlay-panel');
    if (!panel) return;

    panel.appendChild(mountPoint);
    vueApp = createApp(OverlaySettingsPanel, {
      state,
      actions: {
        readLabelSamples: deps.readLabelSamples,
        relationEditor: deps.relationEditor,
        applyLabelRule: deps.applyLabelRule,
        onClosePanel: () => setPanelVisible(false),
        onAutoApply: deps.onAutoApply,
        onSaveAdvanced: deps.onSaveAdvanced,
        onSaveDisplay: deps.onSaveDisplay,
        onExportConfig: deps.onExportConfig,
        onImportConfig: deps.onImportConfig,
        onReset: deps.onReset,
        onRefresh: deps.onRefresh,
        onMarkApply: deps.onMarkApply,
        onMarkClear: deps.onMarkClear,
        onMarkClearAll: deps.onMarkClearAll,
        onRelationImportRequest: deps.onRelationImportRequest,
        onRelationImportText: deps.onRelationImportText,
        onRelationImportConfirm: deps.onRelationImportConfirm,
        onRelationImportCancel: deps.onRelationImportCancel,
        onRelationProfileClear: deps.onRelationProfileClear,
        onServerFilterToggle: deps.onServerFilterToggle,
        onTeamChanged: deps.onTeamChanged,
        onPlayerSelectionChanged: deps.onPlayerSelectionChanged,
        onTogglePlayerList: deps.onTogglePlayerList,
        onFocusMapPlayer: deps.onFocusMapPlayer,
        onOverviewDimensionChanged: deps.onOverviewDimensionChanged,
        onSelectServerProfile: deps.onSelectServerProfile,
        onSaveServerProfileAsNew: deps.onSaveServerProfileAsNew,
        onDeleteServerProfile: deps.onDeleteServerProfile,
        onDebugRequestResync: deps.onDebugRequestResync,
        onDebugCopySnapshot: deps.onDebugCopySnapshot,
        onDebugCopyLastMessage: deps.onDebugCopyLastMessage,
        onDebugClearHistory: deps.onDebugClearHistory,
        onPageChanged: deps.onPageChanged,
      },
      getPlayerOptionColor: deps.getPlayerOptionColor,
    });
    vueApp.mount(mountPoint);
  }

  function injectSettingsUi() {
    if (uiMounted || !document.body) return;

    let host = getRootHost();
    if (host) {
      try {
        host.remove();
      } catch (_) {}
    }
    host = document.createElement('div');
    host.id = ROOT_HOST_ID;
    document.body.appendChild(host);
    const shadowRoot = host.attachShadow({ mode: 'open' });
    uiIntegrityObserver?.disconnect();
    uiIntegrityObserver?.observe(shadowRoot, { childList: true });

    const style = document.createElement('style');
    style.id = 'tvr-overlay-ui-style';
    style.textContent = deps.uiStyleText;
    shadowRoot.appendChild(style);

    const fab = document.createElement('button');
    fab.id = 'tvr-overlay-fab';
    fab.type = 'button';
    fab.textContent = '⚙';
    fab.title = '打开 TeamViewRelay Overlay 设置';
    fab.setAttribute('aria-label', fab.title);
    fab.setAttribute('aria-controls', 'tvr-overlay-panel');
    fab.setAttribute('aria-expanded', 'false');

    const panel = document.createElement('div');
    panel.id = 'tvr-overlay-panel';

    shadowRoot.appendChild(fab);
    shadowRoot.appendChild(panel);

    uiMounted = true;
    panelVisible = false;
    mountVueUi(shadowRoot);
    syncFabState();

    const initialRect = fab.getBoundingClientRect();
    setFabPosition(initialRect.left, initialRect.top);

    let dragState: {
      pointerId: number;
      kind: 'fab' | 'panel';
      startX: number;
      startY: number;
      fabLeft: number;
      fabTop: number;
      panelLeft: number;
      panelTop: number;
    } | null = null;
    let dragMoved = false;

    const beginDrag = (event: PointerEvent, kind: 'fab' | 'panel') => {
      dragState = {
        pointerId: event.pointerId,
        kind,
        startX: event.clientX,
        startY: event.clientY,
        fabLeft: fab.offsetLeft,
        fabTop: fab.offsetTop,
        panelLeft: panel.offsetLeft,
        panelTop: panel.offsetTop,
      };
      dragMoved = false;
    };

    const moveDrag = (event: PointerEvent) => {
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      const dx = event.clientX - dragState.startX;
      const dy = event.clientY - dragState.startY;
      if (!dragMoved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
        dragMoved = true;
      }

      if (dragState.kind === 'fab') {
        setFabPosition(dragState.fabLeft + dx, dragState.fabTop + dy, true);
        return;
      }

      const appliedFab = setFabPosition(dragState.fabLeft + dx, dragState.fabTop + dy, false);
      const appliedDx = appliedFab.left - dragState.fabLeft;
      const appliedDy = appliedFab.top - dragState.fabTop;
      setPanelPosition(dragState.panelLeft + appliedDx, dragState.panelTop + appliedDy);
    };

    const endDrag = (event: PointerEvent, sourceElement: HTMLElement) => {
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      try {
        sourceElement.releasePointerCapture(event.pointerId);
      } catch (_) {}
      dragState = null;
      setTimeout(() => {
        dragMoved = false;
      }, 0);
    };

    fab.addEventListener('pointerdown', (event) => {
      beginDrag(event, 'fab');
      try {
        fab.setPointerCapture(event.pointerId);
      } catch (_) {}
    });
    fab.addEventListener('pointermove', moveDrag);

    const bindTitleDrag = () => {
      titleBindRafId = null;
      if (!uiMounted || !fab.isConnected || !panel.isConnected) return;
      const titleBar = byId('tvr-overlay-title');
      if (!titleBar) {
        titleBindRafId = PAGE.requestAnimationFrame(bindTitleDrag);
        return;
      }
      titleBar.addEventListener('pointerdown', (event) => {
        beginDrag(event, 'panel');
        try {
          titleBar.setPointerCapture(event.pointerId);
        } catch (_) {}
      });
      titleBar.addEventListener('pointermove', moveDrag);
      titleBar.addEventListener('pointerup', (event) => endDrag(event, titleBar));
      titleBar.addEventListener('pointercancel', (event) => endDrag(event, titleBar));
    };

    bindTitleDrag();

    fab.addEventListener('pointerup', (event) => endDrag(event, fab));
    fab.addEventListener('pointercancel', (event) => endDrag(event, fab));

    fab.addEventListener('click', () => {
      if (dragMoved) return;
      setPanelVisible(!panelVisible);
      if (panelVisible) updatePanelPositionNearFab();
    });

    state.page = 'main';
  }

  function isUiIntact() {
    const host = getRootHost();
    const root = host?.shadowRoot;
    return Boolean(
      uiMounted &&
      host?.isConnected &&
      host.parentElement === document.body &&
      root?.getElementById('tvr-overlay-ui-style') &&
      root.getElementById('tvr-overlay-fab') &&
      root.getElementById('tvr-overlay-panel') &&
      root.getElementById('tvr-overlay-vue-root')
    );
  }

  function unmountVueUi() {
    try {
      vueApp?.unmount();
    } catch (_) {}
    vueApp = null;
  }

  function recoverUiIfNeeded() {
    integrityRafId = null;
    if (!lifecycleStarted) return;
    if (!document.body) {
      mountWhenReady();
      return;
    }
    if (isUiIntact()) return;

    if (titleBindRafId !== null) {
      PAGE.cancelAnimationFrame(titleBindRafId);
      titleBindRafId = null;
    }
    unmountVueUi();
    try {
      getRootHost()?.remove();
    } catch (_) {}
    const wasVisible = panelVisible;
    panelVisible = false;
    state.playerListVisible = false;
    uiMounted = false;
    if (wasVisible) {
      deps.onPanelVisibilityChanged?.(false);
    }
    injectSettingsUi();
  }

  function scheduleIntegrityCheck() {
    if (!lifecycleStarted || integrityRafId !== null) return;
    integrityRafId = PAGE.requestAnimationFrame(recoverUiIfNeeded);
  }

  function observeDocumentHosts() {
    if (!lifecycleObserver || !document.documentElement) return;
    const nextBody = document.body;
    if (observedBody === nextBody) return;
    lifecycleObserver.disconnect();
    lifecycleObserver.observe(document.documentElement, { childList: true });
    if (nextBody) {
      lifecycleObserver.observe(nextBody, { childList: true });
    }
    observedBody = nextBody;
  }

  function onDocumentMutation() {
    observeDocumentHosts();
    scheduleIntegrityCheck();
  }

  function onViewportResize() {
    if (resizeRafId !== null) return;
    resizeRafId = PAGE.requestAnimationFrame(() => {
      resizeRafId = null;
      if (!isUiIntact()) {
        scheduleIntegrityCheck();
        return;
      }
      const fab = byId('tvr-overlay-fab');
      if (!fab) return;
      const rect = fab.getBoundingClientRect();
      setFabPosition(rect.left, rect.top, false);
      if (panelVisible) updatePanelPositionNearFab();
    });
  }

  function onDocumentKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && panelVisible) {
      setPanelVisible(false);
    }
  }

  function startLifecycleMonitoring() {
    if (lifecycleStarted) return;
    lifecycleStarted = true;
    lifecycleObserver = new MutationObserver(onDocumentMutation);
    uiIntegrityObserver = new MutationObserver(scheduleIntegrityCheck);
    observeDocumentHosts();
    PAGE.addEventListener('resize', onViewportResize);
    PAGE.addEventListener('pageshow', scheduleIntegrityCheck);
    document.addEventListener('keydown', onDocumentKeyDown);
  }

  function mountWhenReady() {
    startLifecycleMonitoring();
    if (isUiIntact()) return;
    if (uiMounted) {
      scheduleIntegrityCheck();
      return;
    }
    if (!document.body) {
      if (mountRafId === null) {
        mountRafId = PAGE.requestAnimationFrame(() => {
          mountRafId = null;
          mountWhenReady();
        });
      }
      return;
    }
    injectSettingsUi();
  }

  function isMounted() {
    return isUiIntact();
  }

  function updateStatus(
    text: string,
    overviewPatch?: Partial<{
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
    }>,
  ) {
    state.statusText = text;
    if (overviewPatch && typeof overviewPatch === 'object') {
      if (Array.isArray(overviewPatch.dimensionOptions)) {
        state.overview.dimensionOptions = overviewPatch.dimensionOptions.slice();
      }
      Object.assign(state.overview, overviewPatch);
    }
  }

  function fillFormFromConfig(config: Record<string, any>, getConfiguredTeamColor: (team: string) => string) {
    state.form.SERVER_URL = String(config.SERVER_URL ?? '');
    state.form.ROOM_CODE = String(config.ROOM_CODE ?? '');
    state.form.RECONNECT_INTERVAL_MS = String(config.RECONNECT_INTERVAL_MS ?? '1000');
    state.form.TARGET_DIMENSION = String(config.TARGET_DIMENSION ?? 'minecraft:overworld');
    state.profiles = Array.isArray(config.SERVER_PROFILES) ? config.SERVER_PROFILES.slice() : [];
    state.activeProfileId = String(config.ACTIVE_SERVER_PROFILE_ID ?? '');
    state.overview.roomCode = state.form.ROOM_CODE || 'default';
    state.overview.targetDimension = state.form.TARGET_DIMENSION || 'minecraft:overworld';
    state.form.SHOW_CAPTURE_INFO = Boolean(config.SHOW_CAPTURE_INFO);
    state.form.SHOW_ONLINE_PLAYER_ICON = Boolean(config.SHOW_ONLINE_PLAYER_ICON);
    state.form.SHOW_ONLINE_PLAYER_TEXT = Boolean(config.SHOW_ONLINE_PLAYER_TEXT);
    state.form.SHOW_LAST_SEEN_PLAYERS = Boolean(config.SHOW_LAST_SEEN_PLAYERS);
    state.form.SHOW_OFFLINE_PLAYER_ICON = Boolean(config.SHOW_OFFLINE_PLAYER_ICON);
    state.form.SHOW_OFFLINE_PLAYER_TEXT = Boolean(config.SHOW_OFFLINE_PLAYER_TEXT);
    state.form.SHOW_OFFLINE_PLAYER_TOOLTIP = Boolean(config.SHOW_OFFLINE_PLAYER_TOOLTIP);
    state.form.SHOW_HORSE_TEXT = Boolean(config.SHOW_HORSE_TEXT);
    state.form.SHOW_HORSE_ENTITIES = Boolean(config.SHOW_HORSE_ENTITIES);
    state.form.SHOW_LABEL_TEAM_INFO = Boolean(config.SHOW_LABEL_TEAM_INFO);
    state.form.SHOW_LABEL_TOWN_INFO = Boolean(config.SHOW_LABEL_TOWN_INFO);
    state.form.BLOCK_MAP_LEFT_RIGHT_CLICK = Boolean(config.BLOCK_MAP_LEFT_RIGHT_CLICK);
    state.form.ENABLE_TACTICAL_MAP_MARKING = Boolean(config.ENABLE_TACTICAL_MAP_MARKING);
    state.form.ENABLE_FREE_WHEEL_ZOOM = Boolean(config.ENABLE_FREE_WHEEL_ZOOM);
    state.form.TACTICAL_MARK_DEFAULT_TTL_SECONDS = String(config.TACTICAL_MARK_DEFAULT_TTL_SECONDS ?? 180);
    state.form.BLOCK_MAP_HOVER_POPUP = Boolean(config.BLOCK_MAP_HOVER_POPUP);
    state.form.SHOW_BATTLE_CHUNK_LAYER = Boolean(config.SHOW_BATTLE_CHUNK_LAYER);
    state.form.PLAYER_ICON_SIZE = String(config.PLAYER_ICON_SIZE ?? 10);
    state.form.PLAYER_TEXT_SIZE = String(config.PLAYER_TEXT_SIZE ?? 12);
    state.form.HORSE_ICON_SIZE = String(config.HORSE_ICON_SIZE ?? 14);
    state.form.HORSE_TEXT_SIZE = String(config.HORSE_TEXT_SIZE ?? 12);
    state.form.SHOW_COORDS = Boolean(config.SHOW_COORDS);
    state.form.REPORTER_STAR_ICON = Boolean(config.REPORTER_STAR_ICON);
    state.form.REPORTER_VISION_CIRCLE_ENABLED = Boolean(config.REPORTER_VISION_CIRCLE_ENABLED);
    state.form.REPORTER_VISION_RADIUS = String(config.REPORTER_VISION_RADIUS ?? 64);
    state.form.REPORTER_EFFECT_COLOR = String(config.REPORTER_VISION_COLOR ?? config.REPORTER_CHUNK_COLOR ?? '');
    state.form.REPORTER_VISION_OPACITY = String(config.REPORTER_VISION_OPACITY ?? 0.1);
    state.form.REPORTER_CHUNK_AREA_ENABLED = Boolean(config.REPORTER_CHUNK_AREA_ENABLED);
    state.form.REPORTER_CHUNK_RADIUS = String(config.REPORTER_CHUNK_RADIUS ?? 2);
    state.form.REPORTER_CHUNK_OPACITY = String(config.REPORTER_CHUNK_OPACITY ?? 0.11);
    state.form.BATTLE_CHUNK_FILL_OPACITY = String(config.BATTLE_CHUNK_FILL_OPACITY ?? 0.32);
    state.form.BATTLE_CHUNK_SHOW_ZONE = Boolean(config.BATTLE_CHUNK_SHOW_ZONE);
    state.form.BATTLE_CHUNK_HIGHLIGHT_CORE = Boolean(config.BATTLE_CHUNK_HIGHLIGHT_CORE);
    state.form.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR = String(config.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR ?? '#FF4DFF');
    state.form.BATTLE_CHUNK_SHOW_OUTLINE = Boolean(config.BATTLE_CHUNK_SHOW_OUTLINE);
    state.form.BATTLE_CHUNK_DEBUG = Boolean(config.BATTLE_CHUNK_DEBUG);
    state.form.ACCEPT_SERVER_RELATIONS = config.ACCEPT_SERVER_RELATIONS !== false;
    state.form.AUTO_TEAM_FROM_NAME = Boolean(config.AUTO_TEAM_FROM_NAME);
    state.form.SHOW_WAYPOINT_ICON = Boolean(config.SHOW_WAYPOINT_ICON);
    state.form.SHOW_WAYPOINT_TEXT = Boolean(config.SHOW_WAYPOINT_TEXT);
    state.form.TEAM_COLOR_FRIENDLY = String(getConfiguredTeamColor('friendly'));
    state.form.TEAM_COLOR_NEUTRAL = String(getConfiguredTeamColor('neutral'));
    state.form.TEAM_COLOR_ENEMY = String(getConfiguredTeamColor('enemy'));
    state.form.DEBUG = Boolean(config.DEBUG);
    state.form.DEBUG_PANEL_ENABLED = Boolean(config.DEBUG_PANEL_ENABLED);
    state.dirty.connection = false;
    state.dirty.displayInputs = false;

    state.mark.color = getConfiguredTeamColor(String(state.mark.team || 'neutral'));
  }

  /**
   * 只同步连接页四项与配置列表,不动其它页表单、不清其它页 dirty 标志:
   * 配置的切换/增删不该把用户在显示页/标记页改到一半的内容静默回滚。
   */
  function syncConnectionFormFromConfig(config: Record<string, any>) {
    state.form.SERVER_URL = String(config.SERVER_URL ?? '');
    state.form.ROOM_CODE = String(config.ROOM_CODE ?? '');
    state.form.RECONNECT_INTERVAL_MS = String(config.RECONNECT_INTERVAL_MS ?? '1000');
    state.form.TARGET_DIMENSION = String(config.TARGET_DIMENSION ?? 'minecraft:overworld');
    state.profiles = Array.isArray(config.SERVER_PROFILES) ? config.SERVER_PROFILES.slice() : [];
    state.activeProfileId = String(config.ACTIVE_SERVER_PROFILE_ID ?? '');
    state.dirty.connection = false;
  }

  function readFormCandidate(config: Record<string, any>) {
    return {
      ...config,
      SERVER_URL: state.form.SERVER_URL || config.SERVER_URL,
      ROOM_CODE: state.form.ROOM_CODE || config.ROOM_CODE,
      RECONNECT_INTERVAL_MS: state.form.RECONNECT_INTERVAL_MS || config.RECONNECT_INTERVAL_MS,
      TARGET_DIMENSION: state.form.TARGET_DIMENSION || config.TARGET_DIMENSION,
      SHOW_CAPTURE_INFO: state.form.SHOW_CAPTURE_INFO,
      SHOW_ONLINE_PLAYER_ICON: state.form.SHOW_ONLINE_PLAYER_ICON,
      SHOW_ONLINE_PLAYER_TEXT: state.form.SHOW_ONLINE_PLAYER_TEXT,
      SHOW_LAST_SEEN_PLAYERS: state.form.SHOW_LAST_SEEN_PLAYERS,
      SHOW_OFFLINE_PLAYER_ICON: state.form.SHOW_OFFLINE_PLAYER_ICON,
      SHOW_OFFLINE_PLAYER_TEXT: state.form.SHOW_OFFLINE_PLAYER_TEXT,
      SHOW_OFFLINE_PLAYER_TOOLTIP: state.form.SHOW_OFFLINE_PLAYER_TOOLTIP,
      SHOW_HORSE_TEXT: state.form.SHOW_HORSE_TEXT,
      SHOW_HORSE_ENTITIES: state.form.SHOW_HORSE_ENTITIES,
      SHOW_LABEL_TEAM_INFO: state.form.SHOW_LABEL_TEAM_INFO,
      SHOW_LABEL_TOWN_INFO: state.form.SHOW_LABEL_TOWN_INFO,
      BLOCK_MAP_LEFT_RIGHT_CLICK: state.form.BLOCK_MAP_LEFT_RIGHT_CLICK,
      ENABLE_TACTICAL_MAP_MARKING: state.form.ENABLE_TACTICAL_MAP_MARKING,
      ENABLE_FREE_WHEEL_ZOOM: state.form.ENABLE_FREE_WHEEL_ZOOM,
      TACTICAL_MARK_DEFAULT_TTL_SECONDS: state.form.TACTICAL_MARK_DEFAULT_TTL_SECONDS || config.TACTICAL_MARK_DEFAULT_TTL_SECONDS,
      BLOCK_MAP_HOVER_POPUP: state.form.BLOCK_MAP_HOVER_POPUP,
      SHOW_BATTLE_CHUNK_LAYER: state.form.SHOW_BATTLE_CHUNK_LAYER,
      PLAYER_ICON_SIZE: state.form.PLAYER_ICON_SIZE || config.PLAYER_ICON_SIZE,
      PLAYER_TEXT_SIZE: state.form.PLAYER_TEXT_SIZE || config.PLAYER_TEXT_SIZE,
      HORSE_ICON_SIZE: state.form.HORSE_ICON_SIZE || config.HORSE_ICON_SIZE,
      HORSE_TEXT_SIZE: state.form.HORSE_TEXT_SIZE || config.HORSE_TEXT_SIZE,
      SHOW_COORDS: state.form.SHOW_COORDS,
      REPORTER_STAR_ICON: state.form.REPORTER_STAR_ICON,
      REPORTER_VISION_CIRCLE_ENABLED: state.form.REPORTER_VISION_CIRCLE_ENABLED,
      REPORTER_VISION_RADIUS: state.form.REPORTER_VISION_RADIUS || config.REPORTER_VISION_RADIUS,
      REPORTER_VISION_COLOR: state.form.REPORTER_EFFECT_COLOR,
      REPORTER_VISION_OPACITY: state.form.REPORTER_VISION_OPACITY || config.REPORTER_VISION_OPACITY,
      REPORTER_CHUNK_AREA_ENABLED: state.form.REPORTER_CHUNK_AREA_ENABLED,
      REPORTER_CHUNK_RADIUS: state.form.REPORTER_CHUNK_RADIUS || config.REPORTER_CHUNK_RADIUS,
      REPORTER_CHUNK_COLOR: state.form.REPORTER_EFFECT_COLOR,
      REPORTER_CHUNK_OPACITY: state.form.REPORTER_CHUNK_OPACITY || config.REPORTER_CHUNK_OPACITY,
      BATTLE_CHUNK_FILL_OPACITY: state.form.BATTLE_CHUNK_FILL_OPACITY || config.BATTLE_CHUNK_FILL_OPACITY,
      BATTLE_CHUNK_SHOW_ZONE: state.form.BATTLE_CHUNK_SHOW_ZONE,
      BATTLE_CHUNK_HIGHLIGHT_CORE: state.form.BATTLE_CHUNK_HIGHLIGHT_CORE,
      BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR: state.form.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR || config.BATTLE_CHUNK_CORE_HIGHLIGHT_COLOR,
      BATTLE_CHUNK_SHOW_OUTLINE: state.form.BATTLE_CHUNK_SHOW_OUTLINE,
      BATTLE_CHUNK_DEBUG: state.form.BATTLE_CHUNK_DEBUG,
      ACCEPT_SERVER_RELATIONS: state.form.ACCEPT_SERVER_RELATIONS,
      AUTO_TEAM_FROM_NAME: state.form.AUTO_TEAM_FROM_NAME,
      TEAM_COLOR_FRIENDLY: state.form.TEAM_COLOR_FRIENDLY,
      TEAM_COLOR_NEUTRAL: state.form.TEAM_COLOR_NEUTRAL,
      TEAM_COLOR_ENEMY: state.form.TEAM_COLOR_ENEMY,
      SHOW_WAYPOINT_ICON: state.form.SHOW_WAYPOINT_ICON,
      SHOW_WAYPOINT_TEXT: state.form.SHOW_WAYPOINT_TEXT,
      DEBUG: state.form.DEBUG,
      DEBUG_PANEL_ENABLED: state.form.DEBUG_PANEL_ENABLED,
    };
  }

  function refreshPlayerSelector(players: PlayerOption[]) {
    const previous = state.selectedPlayerId;
    state.players = Array.isArray(players) ? players : [];
    state.overview.onlinePlayerCount = state.players.length;
    if (previous && state.players.some((item) => item.playerId === previous)) {
      state.selectedPlayerId = previous;
      return;
    }
    state.selectedPlayerId = '';
  }

  function getSelectedPlayerId() {
    return String(state.selectedPlayerId || '').trim();
  }

  function refreshMapPlayerList(players: MapPlayerListItem[]) {
    state.mapPlayers = Array.isArray(players) ? players : [];
  }

  function setPlayerListVisible(visible: boolean) {
    if (state.playerListVisible === visible) return;
    state.playerListVisible = visible;
    if (visible) nextTick(() => {
      updatePanelPositionNearFab();
      byId('tvr-overlay-player-list-popup')?.scrollIntoView({ block: 'nearest' });
    });
  }

  function getMarkForm() {
    return {
      playerId: getSelectedPlayerId(),
      team: String(state.mark.team || 'neutral'),
      color: String(state.mark.color || ''),
      label: String(state.mark.label || '').trim(),
    };
  }

  function setMarkColor(color: string) {
    state.mark.color = String(color || '').trim();
  }

  function setMarkForm(mark: { team?: string; color?: string; label?: string }) {
    state.mark.team = String(mark?.team || 'neutral');
    state.mark.color = String(mark?.color || '');
    state.mark.label = String(mark?.label || '');
  }

  function setAutoRecognitionEnabled(enabled: boolean) {
    state.form.AUTO_TEAM_FROM_NAME = Boolean(enabled);
  }

  function updateRelationState(patch: Record<string, unknown>) {
    if (!patch || typeof patch !== 'object') return;
    Object.assign(state.relation, patch);
  }

  function setServerFilterEnabled(enabled: boolean) {
    state.sameServerFilterEnabled = Boolean(enabled);
  }

  function setTargetDimension(dimension: string) {
    const next = String(dimension || 'minecraft:overworld').trim() || 'minecraft:overworld';
    state.overview.targetDimension = next;
  }

  function isPanelVisible() {
    return panelVisible;
  }

  function getCurrentPage() {
    return state.page;
  }

  function isPlayerListVisible() {
    return panelVisible && state.page === 'main' && state.playerListVisible;
  }

  function updateDebug(debugPatch: Partial<DebugState> | null | undefined) {
    if (!debugPatch || typeof debugPatch !== 'object') {
      return;
    }
    if (Array.isArray(debugPatch.diagnosis)) {
      state.debug.diagnosis = debugPatch.diagnosis.slice();
    }
    if (debugPatch.summary && typeof debugPatch.summary === 'object') {
      Object.assign(state.debug.summary, debugPatch.summary);
    }
    if (debugPatch.json && typeof debugPatch.json === 'object') {
      Object.assign(state.debug.json, debugPatch.json);
    }
    if (debugPatch.dimensionFilter && typeof debugPatch.dimensionFilter === 'object') {
      Object.assign(state.debug.dimensionFilter, debugPatch.dimensionFilter);
      if (Array.isArray(debugPatch.dimensionFilter.dimensions)) {
        state.debug.dimensionFilter.dimensions = debugPatch.dimensionFilter.dimensions.slice();
      }
      if (Array.isArray(debugPatch.dimensionFilter.hiddenDimensions)) {
        state.debug.dimensionFilter.hiddenDimensions = debugPatch.dimensionFilter.hiddenDimensions.slice();
      }
    }
    if (Array.isArray(debugPatch.history)) {
      state.debug.history = debugPatch.history.slice();
    }
    if (debugPatch.lastResyncRequest !== undefined) {
      state.debug.lastResyncRequest = debugPatch.lastResyncRequest || null;
    }
    if (debugPatch.lastCloseEvent !== undefined) {
      state.debug.lastCloseEvent = debugPatch.lastCloseEvent || null;
    }
    if (debugPatch.lastRuntimeError !== undefined) {
      state.debug.lastRuntimeError = debugPatch.lastRuntimeError || null;
    }
  }

  function cleanup() {
    lifecycleStarted = false;
    lifecycleObserver?.disconnect();
    lifecycleObserver = null;
    uiIntegrityObserver?.disconnect();
    uiIntegrityObserver = null;
    observedBody = undefined;
    PAGE.removeEventListener('resize', onViewportResize);
    PAGE.removeEventListener('pageshow', scheduleIntegrityCheck);
    document.removeEventListener('keydown', onDocumentKeyDown);
    for (const rafId of [integrityRafId, mountRafId, resizeRafId, titleBindRafId]) {
      if (rafId !== null) PAGE.cancelAnimationFrame(rafId);
    }
    integrityRafId = null;
    mountRafId = null;
    resizeRafId = null;
    titleBindRafId = null;
    unmountVueUi();
    try {
      const host = getRootHost();
      if (host) host.remove();
    } catch (_) {}
    panelVisible = false;
    state.playerListVisible = false;
    uiMounted = false;
  }

  return {
    mountWhenReady,
    isMounted,
    updateStatus,
    fillFormFromConfig,
    syncConnectionFormFromConfig,
    readFormCandidate,
    refreshPlayerSelector,
    refreshMapPlayerList,
    getSelectedPlayerId,
    getMarkForm,
    setMarkColor,
    setMarkForm,
    setAutoRecognitionEnabled,
    updateRelationState,
    setServerFilterEnabled,
    setTargetDimension,
    isPanelVisible,
    getCurrentPage,
    isPlayerListVisible,
    updateDebug,
    setPlayerListVisible,
    setPanelVisible,
    cleanup,
  };
}

import type {
  BattleChunkEntry,
  BattleChunkRef,
  WebMapInboundPacket,
  WebMapOutboundPacket,
  TabStatePatch,
} from './networkSchemas';
import {
  ADMIN_MIN_COMPATIBLE_NETWORK_PROTOCOL_VERSION,
} from '../constants';
import {
  applyScopePatchMap,
  filterKnownUpserts,
  shouldResyncForScopeMissingBaseline,
  transportKindFromUrl,
} from '../utils/overlayUtils';
import { normalizeDebugJsonValue } from '../utils/debugJson';
import {
  buildBattleChunkMetaRequest,
  WebMapSnapshot,
  buildWebMapHandshake,
  buildWebMapResyncRequest,
  buildTabHistoryLookupRequest,
  buildTabHistorySubscribe,
  buildTabHistorySyncRequest,
  createEmptyWebMapSnapshotModel,
} from './networkSchemas';
import { ProtobufNetworkMessageCodec } from './messageCodec';
import {
  createWebSocketTransport,
  createWebTransportAdapter,
  type WebMapTransport,
  type WebMapTransportClose,
} from './transports';
import {
  applyBattleChunkPatch,
  battleChunkIdentity,
  battleChunkPatchNeedsBaseline,
  indexBattleChunkEntries,
  normalizeBattleChunkRef,
} from './battleChunks';

type Snapshot = WebMapSnapshot & Record<string, any>;

export type SnapshotScopeName =
  | 'players'
  | 'entities'
  | 'waypoints'
  | 'battleChunks'
  | 'lastSeenPlayers'
  | 'playerMarks'
  | 'tabHistory'
  | 'tabState'
  | 'connections';

export type SnapshotScopeFlags = Record<SnapshotScopeName, boolean>;
export type SnapshotScopeIdBuckets = {
  [K in SnapshotScopeName]: K extends 'battleChunks' ? BattleChunkRef[] : string[];
};

export type SnapshotChangeSet = {
  kind: 'full' | 'patch';
  dirtyScopes: SnapshotScopeFlags;
  upsertIds: SnapshotScopeIdBuckets;
  deleteIds: SnapshotScopeIdBuckets;
  hasWorldRenderImpact: boolean;
  perf: {
    decodeMs: number;
    mergeMs: number;
  };
};

export function mergeSnapshotChangeSets(
  previous: SnapshotChangeSet | null,
  incoming: SnapshotChangeSet,
): SnapshotChangeSet {
  if (!previous || incoming.kind === 'full') {
    return incoming;
  }
  if (previous.kind === 'full') {
    return {
      ...previous,
      hasWorldRenderImpact: previous.hasWorldRenderImpact || incoming.hasWorldRenderImpact,
      perf: {
        decodeMs: previous.perf.decodeMs + incoming.perf.decodeMs,
        mergeMs: previous.perf.mergeMs + incoming.perf.mergeMs,
      },
    };
  }

  const dirtyScopes = createScopeFlags();
  const upsertIds = createScopeIdBuckets();
  const deleteIds = createScopeIdBuckets();
  for (const scopeName of SNAPSHOT_SCOPE_NAMES) {
    dirtyScopes[scopeName] = previous.dirtyScopes[scopeName] || incoming.dirtyScopes[scopeName];
    if (scopeName === 'battleChunks') {
      const operations = new Map<string, { ref: BattleChunkRef; operation: 'upsert' | 'delete' }>();
      for (const ref of previous.upsertIds.battleChunks) {
        operations.set(battleChunkIdentity(ref), { ref, operation: 'upsert' });
      }
      for (const ref of previous.deleteIds.battleChunks) {
        operations.set(battleChunkIdentity(ref), { ref, operation: 'delete' });
      }
      for (const ref of incoming.upsertIds.battleChunks) {
        operations.set(battleChunkIdentity(ref), { ref, operation: 'upsert' });
      }
      for (const ref of incoming.deleteIds.battleChunks) {
        operations.set(battleChunkIdentity(ref), { ref, operation: 'delete' });
      }
      for (const { ref, operation } of operations.values()) {
        (operation === 'upsert' ? upsertIds : deleteIds).battleChunks.push(ref);
      }
      continue;
    }
    const operations = new Map<string, 'upsert' | 'delete'>();
    for (const id of previous.upsertIds[scopeName] as string[]) operations.set(String(id), 'upsert');
    for (const id of previous.deleteIds[scopeName] as string[]) operations.set(String(id), 'delete');
    for (const id of incoming.upsertIds[scopeName] as string[]) operations.set(String(id), 'upsert');
    for (const id of incoming.deleteIds[scopeName] as string[]) operations.set(String(id), 'delete');
    for (const [id, operation] of operations) {
      ((operation === 'upsert' ? upsertIds : deleteIds)[scopeName] as string[]).push(id);
    }
  }
  return {
    kind: 'patch',
    dirtyScopes,
    upsertIds,
    deleteIds,
    hasWorldRenderImpact: previous.hasWorldRenderImpact || incoming.hasWorldRenderImpact,
    perf: {
      decodeMs: previous.perf.decodeMs + incoming.perf.decodeMs,
      mergeMs: previous.perf.mergeMs + incoming.perf.mergeMs,
    },
  };
}

type ScopeDebugCounts = {
  players: number;
  entities: number;
  waypoints: number;
  battleChunks: number;
  lastSeenPlayers: number;
  playerMarks: number;
  tabReports: number;
  connections: number;
};

type WsDebugMessageRecord = {
  receivedAt: number;
  type: string;
  channel: 'web_map';
  counts: ScopeDebugCounts;
  payload: Record<string, unknown> | null;
};

type WsDebugCloseEvent = {
  closedAt: number;
  code: number;
  reason: string;
  wasClean: boolean;
  manual: boolean;
  pageUnloading: boolean;
};

type WsDebugRuntimeError = {
  at: number;
  stage: string;
  message: string;
  stack: string | null;
};

type WsDebugState = {
  history: WsDebugMessageRecord[];
  lastInbound: WsDebugMessageRecord | null;
  lastHandshakeAck: WsDebugMessageRecord | null;
  lastSnapshotFull: WsDebugMessageRecord | null;
  lastPatch: WsDebugMessageRecord | null;
  lastWebMapAck: WsDebugMessageRecord | null;
  lastResyncRequest: {
    requestedAt: number;
    reason: string;
    sent: boolean;
  } | null;
  lastCloseEvent: WsDebugCloseEvent | null;
  lastRuntimeError: WsDebugRuntimeError | null;
  lastPerf: {
    decodeMs: number;
    mergeMs: number;
  } | null;
};

const DEBUG_HISTORY_LIMIT = 30;
const BATTLE_CHUNK_META_REFRESH_MS = 5_000;
const BATTLE_CHUNK_META_MAX_ITEMS = 256;
const SNAPSHOT_SCOPE_NAMES: SnapshotScopeName[] = [
  'players',
  'entities',
  'waypoints',
  'battleChunks',
  'lastSeenPlayers',
  'playerMarks',
  'tabHistory',
  'tabState',
  'connections',
];

function createScopeFlags(): SnapshotScopeFlags {
  return Object.fromEntries(SNAPSHOT_SCOPE_NAMES.map((scopeName) => [scopeName, false])) as SnapshotScopeFlags;
}

function createScopeIdBuckets(): SnapshotScopeIdBuckets {
  return Object.fromEntries(SNAPSHOT_SCOPE_NAMES.map((scopeName) => [scopeName, []])) as SnapshotScopeIdBuckets;
}

type WsClientDeps = {
  getConfig: () => Record<string, any>;
  isDebugEnabled?: () => boolean;
  onSnapshotChanged: (snapshot: Snapshot, changeSet: SnapshotChangeSet) => void;
  onAckMessage: (payload: Record<string, any>) => void;
  getVisibleBattleChunkRefs?: () => BattleChunkRef[];
  onBattleChunkMetaChanged?: () => void;
  onWsStatusChanged: (payload: {
    wsConnected: boolean;
    lastErrorText: string | null;
    lastWebMapMessageType: string | null;
    lastWebMapMessageAt: number;
    serverProtocolVersion: string | null;
  }) => void;
  onVersionIncompatible?: (payload: {
    message: string;
    serverProtocolVersion?: string;
    minimumCompatibleVersion?: string;
    rejectReason?: string;
  }) => void;
};

export function createEmptyWebMapSnapshot() {
  return createEmptyWebMapSnapshotModel();
}

export function createWebMapWsClient(deps: WsClientDeps) {
  const messageCodec = new ProtobufNetworkMessageCodec();
  let transport: WebMapTransport | null = null;
  let transportKind: 'websocket' | 'webtransport' = 'websocket';
  let wsConnected = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let manualWsClose = false;
  let pageUnloading = false;
  let reconnectSuppressedByVersionIncompatibility = false;

  let lastErrorText: string | null = null;
  let lastWebMapResyncRequestAt = 0;
  let lastWebMapMessageType: string | null = null;
  let lastWebMapMessageAt = 0;
  let serverProtocolVersion: string | null = null;
  let latestSnapshot: Snapshot = createEmptyWebMapSnapshot();
  const playerMovementTimes = new Map<string, number>();
  const movementFields = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'dimension'];
  const movementFieldSet = new Set(movementFields);
  let pendingSnapshotChangeSet: SnapshotChangeSet | null = null;
  let snapshotNotificationFrame: number | ReturnType<typeof setTimeout> | null = null;
  let snapshotNotificationUsesRaf = false;
  let latestBattleChunkMeta: Record<string, BattleChunkEntry> = {};
  let tabHistoryEntries: Record<string, any> = {};
  let tabHistoryHead: { revision: bigint; digestSha256: Uint8Array } | null = null;
  let tabHistoryRequestSequence = 0;
  let activeTabHistorySync: null | {
    requestId: string;
    requestedMode: 'full' | 'delta';
    full: boolean;
    revision: bigint | null;
    digestSha256: Uint8Array | null;
    chunkCount: number;
    receivedChunks: Set<number>;
    upsert: Record<string, any>;
    deleteUuids: Set<string>;
  } = null;
  let pendingTabHistoryDigest: { revision: bigint; digestSha256: Uint8Array } | null = null;
  let failedTabHistoryHeadKey = '';
  let tabHistoryMaxChunkEntries = 256;
  let tabHistoryMaxLookupSelectors = 128;
  const tabHistoryRequestedUuids = new Set<string>();
  const tabHistoryLookupQueue: Array<Array<{ uuid?: string; name?: string }>> = [];
  let activeTabHistoryLookup: null | {
    requestId: string;
    selectors: Array<{ uuid?: string; name?: string }>;
    chunkCount: number;
    receivedChunks: Set<number>;
    entries: Record<string, any>;
  } = null;
  let battleChunkMetaTimer: ReturnType<typeof setTimeout> | null = null;
  let debugState: WsDebugState = {
    history: [],
    lastInbound: null,
    lastHandshakeAck: null,
    lastSnapshotFull: null,
    lastPatch: null,
    lastWebMapAck: null,
    lastResyncRequest: null,
    lastCloseEvent: null,
    lastRuntimeError: null,
    lastPerf: null,
  };

  function isDebugEnabled() {
    return Boolean(deps.isDebugEnabled?.());
  }

  function flushSnapshotNotification() {
    snapshotNotificationFrame = null;
    snapshotNotificationUsesRaf = false;
    const changeSet = pendingSnapshotChangeSet;
    pendingSnapshotChangeSet = null;
    if (!changeSet) return;
    try {
      deps.onSnapshotChanged(latestSnapshot, changeSet);
      requestOnDemandHistory();
    } catch (error) {
      recordRuntimeError('notify_snapshot_changed', error);
      emitStatus();
    }
  }

  function enqueueSnapshotChanged(changeSet: SnapshotChangeSet) {
    pendingSnapshotChangeSet = mergeSnapshotChangeSets(pendingSnapshotChangeSet, changeSet);
    if (snapshotNotificationFrame !== null) return;
    if (typeof globalThis.requestAnimationFrame === 'function') {
      snapshotNotificationUsesRaf = true;
      snapshotNotificationFrame = globalThis.requestAnimationFrame(() => flushSnapshotNotification());
      return;
    }
    snapshotNotificationFrame = setTimeout(flushSnapshotNotification, 16);
  }

  function cancelSnapshotNotification() {
    if (snapshotNotificationFrame !== null) {
      if (snapshotNotificationUsesRaf && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(Number(snapshotNotificationFrame));
      } else {
        clearTimeout(snapshotNotificationFrame as ReturnType<typeof setTimeout>);
      }
    }
    snapshotNotificationFrame = null;
    snapshotNotificationUsesRaf = false;
    pendingSnapshotChangeSet = null;
  }

  function bytesEqual(left: Uint8Array | undefined, right: Uint8Array | undefined) {
    if (!left || !right || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) return false;
    }
    return true;
  }

  function uuidBytes(value: string) {
    const hex = String(value || '').replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(hex)) return null;
    const bytes = new Uint8Array(16);
    for (let index = 0; index < 16; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    return bytes;
  }

  function sha256Fallback(input: Uint8Array) {
    const constants = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const bitLength = input.length * 8;
    const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
    const bytes = new Uint8Array(paddedLength);
    bytes.set(input);
    bytes[input.length] = 0x80;
    const view = new DataView(bytes.buffer);
    view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
    view.setUint32(paddedLength - 4, bitLength >>> 0, false);
    const state = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const words = new Uint32Array(64);
    const rotate = (value: number, shift: number) => (value >>> shift) | (value << (32 - shift));
    for (let offset = 0; offset < paddedLength; offset += 64) {
      for (let index = 0; index < 16; index += 1) words[index] = view.getUint32(offset + index * 4, false);
      for (let index = 16; index < 64; index += 1) {
        const s0 = rotate(words[index - 15], 7) ^ rotate(words[index - 15], 18) ^ (words[index - 15] >>> 3);
        const s1 = rotate(words[index - 2], 17) ^ rotate(words[index - 2], 19) ^ (words[index - 2] >>> 10);
        words[index] = (words[index - 16] + s0 + words[index - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = state;
      for (let index = 0; index < 64; index += 1) {
        const sum1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
        const choice = (e & f) ^ (~e & g);
        const temp1 = (h + sum1 + choice + constants[index] + words[index]) >>> 0;
        const sum0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
        const majority = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (sum0 + majority) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      state[0] = (state[0] + a) >>> 0; state[1] = (state[1] + b) >>> 0;
      state[2] = (state[2] + c) >>> 0; state[3] = (state[3] + d) >>> 0;
      state[4] = (state[4] + e) >>> 0; state[5] = (state[5] + f) >>> 0;
      state[6] = (state[6] + g) >>> 0; state[7] = (state[7] + h) >>> 0;
    }
    const output = new Uint8Array(32);
    const outputView = new DataView(output.buffer);
    state.forEach((value, index) => outputView.setUint32(index * 4, value, false));
    return output;
  }

  async function computeTabHistoryDigest(entries: Record<string, any>) {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (const playerId of Object.keys(entries).sort()) {
      const uuid = uuidBytes(playerId);
      const etag = entries[playerId]?.etagSha256;
      if (!uuid || !(etag instanceof Uint8Array)) continue;
      chunks.push(uuid, etag);
      length += uuid.length + etag.length;
    }
    const canonical = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      canonical.set(chunk, offset);
      offset += chunk.length;
    }
    if (globalThis.crypto?.subtle) {
      return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', canonical));
    }
    return sha256Fallback(canonical);
  }

  function cacheTabHistoryEntry(target: Record<string, any>, entry: any) {
    const playerId = String(entry?.player?.uuid || '').trim().toLowerCase();
    if (!uuidBytes(playerId)) return;
    target[playerId] = entry;
  }

  function sameTabHistoryEntry(left: any, right: any) {
    return left === right || (
      left?.revision === right?.revision
      && bytesEqual(left?.etagSha256, right?.etagSha256)
    );
  }

  function publishTabHistory(upsertedIds: string[], deletedIds: string[] = []) {
    const uniqueUpserts = Array.from(new Set(upsertedIds.map((item) => String(item).toLowerCase()).filter(Boolean)));
    const uniqueDeletes = Array.from(new Set(deletedIds.map((item) => String(item).toLowerCase()).filter(Boolean)));
    if (!uniqueUpserts.length && !uniqueDeletes.length) return;
    latestSnapshot.tabHistory = tabHistoryEntries;
    const dirtyScopes = createEmptyScopeFlags();
    const upsertIds = createEmptyScopeIdBuckets();
    const deleteIds = createEmptyScopeIdBuckets();
    dirtyScopes.tabHistory = true;
    upsertIds.tabHistory = uniqueUpserts;
    deleteIds.tabHistory = uniqueDeletes;
    enqueueSnapshotChanged({
      kind: 'patch',
      dirtyScopes,
      upsertIds,
      deleteIds,
      hasWorldRenderImpact: true,
      perf: { decodeMs: 0, mergeMs: 0 },
    });
  }

  function sendTabHistorySync(mode: 'full' | 'delta') {
    if (!transport || transport.state !== 'open' || activeTabHistorySync) return false;
    const requestId = `web-sync-${++tabHistoryRequestSequence}`;
    activeTabHistorySync = {
      requestId,
      requestedMode: mode,
      full: mode === 'full',
      revision: null,
      digestSha256: null,
      chunkCount: 0,
      receivedChunks: new Set<number>(),
      upsert: {},
      deleteUuids: new Set<string>(),
    };
    try {
      transport?.send(new Uint8Array(messageCodec.encode(buildTabHistorySyncRequest({
        requestId,
        mode,
        baseRevision: mode === 'delta' ? tabHistoryHead?.revision : undefined,
        baseDigestSha256: mode === 'delta' ? tabHistoryHead?.digestSha256 : undefined,
        maxChunkEntries: tabHistoryMaxChunkEntries,
      }))));
      return true;
    } catch (error) {
      activeTabHistorySync = null;
      recordRuntimeError('send_tab_history_sync', error);
      return false;
    }
  }

  function tabHistoryHeadKey(head: { revision: bigint; digestSha256: Uint8Array } | null | undefined) {
    if (!head) return '';
    return `${head.revision}:${Array.from(head.digestSha256 || []).join(',')}`;
  }

  function rememberTabHistoryDigest(head: any) {
    if (!head || typeof head.revision !== 'bigint' || !(head.digestSha256 instanceof Uint8Array)) return;
    if (tabHistoryHead && head.revision < tabHistoryHead.revision) return;
    if (!pendingTabHistoryDigest
        || head.revision > pendingTabHistoryDigest.revision
        || (head.revision === pendingTabHistoryDigest.revision
          && !bytesEqual(head.digestSha256, pendingTabHistoryDigest.digestSha256))) {
      pendingTabHistoryDigest = { revision: head.revision, digestSha256: head.digestSha256 };
    }
  }

  function kickTabHistorySync() {
    if (activeTabHistorySync || String(deps.getConfig().TAB_HISTORY_SYNC_MODE || 'full') !== 'full') return;
    const target = pendingTabHistoryDigest;
    if (!target) return;
    if (target && tabHistoryHead
        && target.revision === tabHistoryHead.revision
        && bytesEqual(target.digestSha256, tabHistoryHead.digestSha256)) {
      pendingTabHistoryDigest = null;
      return;
    }
    if (target && failedTabHistoryHeadKey === tabHistoryHeadKey(target)) return;
    sendTabHistorySync(tabHistoryHead ? 'delta' : 'full');
  }

  function failActiveTabHistorySync(stage: string, error: unknown) {
    const failed = activeTabHistorySync;
    activeTabHistorySync = null;
    if (failed?.requestedMode === 'delta') {
      sendTabHistorySync('full');
      return;
    }
    const failedHead = failed && failed.revision !== null && failed.digestSha256
      ? { revision: failed.revision, digestSha256: failed.digestSha256 }
      : pendingTabHistoryDigest;
    failedTabHistoryHeadKey = tabHistoryHeadKey(failedHead);
    recordRuntimeError(stage, error);
  }

  function releaseLookupForRetry(lookup: NonNullable<typeof activeTabHistoryLookup>) {
    for (const selector of lookup.selectors) {
      if (selector.uuid) tabHistoryRequestedUuids.delete(String(selector.uuid).toLowerCase());
    }
  }

  function kickTabHistoryLookup() {
    if (activeTabHistoryLookup || !transport || transport.state !== 'open' || !wsConnected) return;
    const selectors = tabHistoryLookupQueue.shift();
    if (!selectors?.length) return;
    const requestId = `web-lookup-${++tabHistoryRequestSequence}`;
    activeTabHistoryLookup = {
      requestId,
      selectors,
      chunkCount: 0,
      receivedChunks: new Set<number>(),
      entries: {},
    };
    try {
      transport?.send(new Uint8Array(messageCodec.encode(buildTabHistoryLookupRequest(
        requestId,
        selectors,
        tabHistoryMaxChunkEntries,
      ))));
    } catch (error) {
      const failed = activeTabHistoryLookup;
      activeTabHistoryLookup = null;
      if (failed) releaseLookupForRetry(failed);
      recordRuntimeError('send_tab_history_lookup', error);
    }
  }

  function queueTabHistoryLookup(selectors: Array<{ uuid?: string; name?: string }>) {
    const valid = selectors.filter((item) => item?.uuid || item?.name);
    if (!valid.length) return false;
    for (let offset = 0; offset < valid.length; offset += tabHistoryMaxLookupSelectors) {
      tabHistoryLookupQueue.push(valid.slice(offset, offset + tabHistoryMaxLookupSelectors));
    }
    kickTabHistoryLookup();
    return true;
  }

  async function applyTabHistoryMessage(payload: Record<string, any>) {
    if (payload.type === 'tab_history_digest') {
      const head = payload.head;
      if (!head || String(deps.getConfig().TAB_HISTORY_SYNC_MODE || 'full') !== 'full') return;
      rememberTabHistoryDigest(head);
      kickTabHistorySync();
      return;
    }

    if (payload.type === 'tab_history_lookup_chunk') {
      const requestId = String(payload.requestId || '');
      const staged = activeTabHistoryLookup;
      if (!staged || requestId !== staged.requestId) return;
      if (payload.errorCode) {
        activeTabHistoryLookup = null;
        releaseLookupForRetry(staged);
        kickTabHistoryLookup();
        return;
      }
      staged.chunkCount = Math.max(staged.chunkCount, Number(payload.chunkCount || 0));
      staged.receivedChunks.add(Number(payload.chunkIndex || 0));
      for (const result of Array.isArray(payload.results) ? payload.results : []) {
        for (const entry of Array.isArray(result?.entries) ? result.entries : []) {
          cacheTabHistoryEntry(staged.entries, entry);
        }
      }
      if (!payload.finalChunk) return;
      if (staged.chunkCount > 0 && staged.receivedChunks.size < staged.chunkCount) {
        activeTabHistoryLookup = null;
        releaseLookupForRetry(staged);
        recordRuntimeError('tab_history_lookup_incomplete', new Error('missing_lookup_chunk'));
        kickTabHistoryLookup();
        return;
      }
      const changed: string[] = [];
      for (const [playerId, entry] of Object.entries(staged.entries)) {
        if (!sameTabHistoryEntry(tabHistoryEntries[playerId], entry)) {
          tabHistoryEntries[playerId] = entry;
          changed.push(playerId);
        }
      }
      activeTabHistoryLookup = null;
      publishTabHistory(changed);
      kickTabHistoryLookup();
      return;
    }

    if (payload.type !== 'tab_history_sync_chunk') return;
    const requestId = String(payload.requestId || '');
    const head = payload.head;
    const staged = activeTabHistorySync;
    if (!staged || requestId !== staged.requestId) return;
    if (payload.errorCode || !head) {
      failActiveTabHistorySync('tab_history_sync_error', new Error(String(payload.errorDetail || payload.errorCode || 'invalid_sync_chunk')));
      return;
    }
    const full = Number(payload.mode) === 1;
    if (staged.revision === null) {
      staged.full = full;
      staged.revision = head.revision;
      staged.digestSha256 = head.digestSha256;
      staged.chunkCount = Number(payload.chunkCount || 0);
    }
    if (staged.full !== full || staged.revision !== head.revision
        || !bytesEqual(staged.digestSha256 || undefined, head.digestSha256)) {
      failActiveTabHistorySync('tab_history_sync_inconsistent', new Error('inconsistent_sync_head'));
      return;
    }
    staged.chunkCount = Math.max(staged.chunkCount, Number(payload.chunkCount || 0));
    staged.receivedChunks.add(Number(payload.chunkIndex || 0));
    for (const entry of Array.isArray(payload.upsert) ? payload.upsert : []) cacheTabHistoryEntry(staged.upsert, entry);
    for (const playerId of Array.isArray(payload.deleteUuids) ? payload.deleteUuids : []) {
      staged.deleteUuids.add(String(playerId).toLowerCase());
    }
    if (!payload.finalChunk) return;
    if (staged.chunkCount > 0 && staged.receivedChunks.size < staged.chunkCount) {
      failActiveTabHistorySync('tab_history_sync_incomplete', new Error('missing_sync_chunk'));
      return;
    }
    const candidate = full ? {} : { ...tabHistoryEntries };
    Object.assign(candidate, staged.upsert);
    staged.deleteUuids.forEach((playerId) => delete candidate[playerId]);
    const computed = await computeTabHistoryDigest(candidate);
    if (activeTabHistorySync !== staged) return;
    if (!bytesEqual(computed, staged.digestSha256 || undefined)) {
      failActiveTabHistorySync('tab_history_digest_mismatch', new Error('tab_history_digest_mismatch'));
      return;
    }
    if (tabHistoryHead && staged.revision !== null && staged.revision < tabHistoryHead.revision) {
      activeTabHistorySync = null;
      kickTabHistorySync();
      return;
    }
    const upsertedIds = Object.keys(candidate).filter((playerId) => !sameTabHistoryEntry(tabHistoryEntries[playerId], candidate[playerId]));
    const deletedIds = full
      ? Object.keys(tabHistoryEntries).filter((playerId) => !Object.prototype.hasOwnProperty.call(candidate, playerId))
      : Array.from(staged.deleteUuids).filter((playerId) => Object.prototype.hasOwnProperty.call(tabHistoryEntries, playerId));
    tabHistoryEntries = candidate;
    latestSnapshot.tabHistory = tabHistoryEntries;
    tabHistoryHead = { revision: staged.revision!, digestSha256: staged.digestSha256! };
    activeTabHistorySync = null;
    failedTabHistoryHeadKey = '';
    if (pendingTabHistoryDigest && pendingTabHistoryDigest.revision <= tabHistoryHead.revision) {
      pendingTabHistoryDigest = null;
    }
    publishTabHistory(upsertedIds, deletedIds);
    kickTabHistorySync();
  }

  function createEmptyScopeFlags(): SnapshotScopeFlags {
    return createScopeFlags();
  }

  function createEmptyScopeIdBuckets(): SnapshotScopeIdBuckets {
    return createScopeIdBuckets();
  }

  function hasObjectKeys(value: unknown) {
    return Boolean(value) && typeof value === 'object' && Object.keys(value as Record<string, unknown>).length > 0;
  }

  function getScopePatchIds(scopeName: SnapshotScopeName, scopePatch: unknown) {
    const patchRecord = scopePatch && typeof scopePatch === 'object'
      ? scopePatch as Record<string, unknown>
      : null;
    if (scopeName === 'battleChunks') {
      const upsertRefs = Array.isArray(patchRecord?.upsert)
        ? patchRecord!.upsert
          .map((item) => normalizeBattleChunkRef((item as BattleChunkEntry)?.ref))
          .filter((ref): ref is BattleChunkRef => Boolean(ref))
        : [];
      const deleteRefs = Array.isArray(patchRecord?.delete)
        ? patchRecord!.delete
          .map(normalizeBattleChunkRef)
          .filter((ref): ref is BattleChunkRef => Boolean(ref))
        : [];
      return { upsertIds: upsertRefs, deleteIds: deleteRefs };
    }
    const upsertIds = patchRecord?.upsert && typeof patchRecord.upsert === 'object'
      ? Object.keys(patchRecord.upsert as Record<string, unknown>)
      : [];
    const deleteIds = Array.isArray(patchRecord?.delete)
      ? patchRecord!.delete.map((item) => String(item || '')).filter(Boolean)
      : [];
    return { upsertIds, deleteIds };
  }

  function buildFullSnapshotChangeSet(snapshot: Snapshot, decodeMs: number): SnapshotChangeSet {
    const dirtyScopes = createEmptyScopeFlags();
    const upsertIds = createEmptyScopeIdBuckets();
    const deleteIds = createEmptyScopeIdBuckets();

    const scopedMaps: Array<Exclude<SnapshotScopeName, 'tabState' | 'connections'>> = [
      'players',
      'entities',
      'waypoints',
      'battleChunks',
      'lastSeenPlayers',
      'playerMarks',
      'tabHistory',
    ];

    for (const scopeName of scopedMaps) {
      const record = snapshot?.[scopeName];
      if (!record || typeof record !== 'object') continue;
      if (scopeName === 'battleChunks') {
        upsertIds.battleChunks = Array.isArray(record)
          ? record.map((entry) => normalizeBattleChunkRef(entry?.ref))
            .filter((ref): ref is BattleChunkRef => Boolean(ref))
          : [];
      } else {
        (upsertIds as Record<string, unknown>)[scopeName] = Object.keys(record);
      }
      dirtyScopes[scopeName] = true;
    }

    dirtyScopes.tabState = true;
    dirtyScopes.connections = true;
    upsertIds.tabState = snapshot?.tabState?.reports && typeof snapshot.tabState.reports === 'object'
      ? Object.keys(snapshot.tabState.reports)
      : [];
    upsertIds.connections = Array.isArray(snapshot?.connections)
      ? snapshot.connections.map((item) => String(item || '')).filter(Boolean)
      : [];

    return {
      kind: 'full',
      dirtyScopes,
      upsertIds,
      deleteIds,
      hasWorldRenderImpact: true,
      perf: {
        decodeMs,
        mergeMs: 0,
      },
    };
  }

  function buildPatchChangeSet(message: WebMapInboundPacket, decodeMs: number, mergeMs: number): SnapshotChangeSet {
    const dirtyScopes = createEmptyScopeFlags();
    const upsertIds = createEmptyScopeIdBuckets();
    const deleteIds = createEmptyScopeIdBuckets();

    const scopedMaps: Array<Exclude<SnapshotScopeName, 'tabHistory' | 'tabState' | 'connections'>> = [
      'players',
      'entities',
      'waypoints',
      'battleChunks',
      'lastSeenPlayers',
      'playerMarks',
    ];

    for (const scopeName of scopedMaps) {
      const scopePatch = (message as Record<string, unknown>)[scopeName];
      const ids = getScopePatchIds(scopeName, scopePatch);
      if (scopeName === 'battleChunks') {
        upsertIds.battleChunks = ids.upsertIds as BattleChunkRef[];
        deleteIds.battleChunks = ids.deleteIds as BattleChunkRef[];
      } else {
        (upsertIds as Record<string, unknown>)[scopeName] = ids.upsertIds as string[];
        (deleteIds as Record<string, unknown>)[scopeName] = ids.deleteIds as string[];
      }
      dirtyScopes[scopeName] = ids.upsertIds.length > 0 || ids.deleteIds.length > 0;
    }

    const meta = message.type === 'patch' && message.meta && typeof message.meta === 'object'
      ? message.meta as Record<string, unknown>
      : null;
    const metaTabState = meta?.tabState;
    const metaTabStatePatch = meta?.tabStatePatch;
    const metaConnections = meta?.connections;

    if (metaTabState && typeof metaTabState === 'object') {
      dirtyScopes.tabState = true;
      upsertIds.tabState = ['tabState'];
    }

    if (metaTabStatePatch && typeof metaTabStatePatch === 'object') {
      dirtyScopes.tabState = true;
      const reportsPatch = metaTabStatePatch as Record<string, unknown>;
      upsertIds.tabState = reportsPatch.upsertReports && typeof reportsPatch.upsertReports === 'object'
        ? Object.keys(reportsPatch.upsertReports as Record<string, unknown>)
        : upsertIds.tabState;
      deleteIds.tabState = Array.isArray(reportsPatch.deleteReports)
        ? reportsPatch.deleteReports.map((item) => String(item || '')).filter(Boolean)
        : [];
    }

    if (Array.isArray(metaConnections)) {
      dirtyScopes.connections = true;
      upsertIds.connections = metaConnections.map((item) => String(item || '')).filter(Boolean);
    }

    return {
      kind: 'patch',
      dirtyScopes,
      upsertIds,
      deleteIds,
      hasWorldRenderImpact:
        dirtyScopes.players ||
        dirtyScopes.entities ||
        dirtyScopes.waypoints ||
        dirtyScopes.battleChunks ||
        dirtyScopes.lastSeenPlayers ||
        dirtyScopes.playerMarks ||
        dirtyScopes.tabState ||
        dirtyScopes.connections,
      perf: {
        decodeMs,
        mergeMs,
      },
    };
  }

  function getScopeCount(value: unknown) {
    if (Array.isArray(value)) return value.length;
    if (!value || typeof value !== 'object') return 0;
    const record = value as Record<string, unknown>;
    if (record.upsert || record.delete) {
      const upsertCount = Array.isArray(record.upsert)
        ? record.upsert.length
        : record.upsert && typeof record.upsert === 'object'
          ? Object.keys(record.upsert as Record<string, unknown>).length
        : 0;
      const deleteCount = Array.isArray(record.delete) ? record.delete.length : 0;
      return upsertCount + deleteCount;
    }
    return Object.keys(record).length;
  }

  function getCountsFromPayload(payload: Record<string, unknown> | null | undefined): ScopeDebugCounts {
    const tabState = payload?.tabState;
    const reports = tabState && typeof tabState === 'object'
      ? (tabState as Record<string, unknown>).reports
      : null;
    return {
      players: getScopeCount(payload?.players),
      entities: getScopeCount(payload?.entities),
      waypoints: getScopeCount(payload?.waypoints),
      battleChunks: getScopeCount(payload?.battleChunks),
      lastSeenPlayers: getScopeCount(payload?.lastSeenPlayers),
      playerMarks: getScopeCount(payload?.playerMarks),
      tabReports: getScopeCount(reports),
      connections: Array.isArray(payload?.connections) ? payload.connections.length : 0,
    };
  }

  function cloneForDebug<T>(value: T): T {
    try {
      return normalizeDebugJsonValue(value, {
        omitUndefined: false,
        includeTypeName: true,
      }) as T;
    } catch (_) {
      return value;
    }
  }

  function recordInboundMessage(payload: WebMapInboundPacket) {
    if (!isDebugEnabled()) {
      return;
    }
    const payloadRecord = payload && typeof payload === 'object'
      ? cloneForDebug(payload as Record<string, unknown>)
      : null;
    const record: WsDebugMessageRecord = {
      receivedAt: Date.now(),
      type: payload?.type ? String(payload.type) : 'unknown',
      channel: 'web_map',
      counts: getCountsFromPayload(payloadRecord),
      payload: payloadRecord,
    };

    debugState = {
      ...debugState,
      history: [record, ...debugState.history].slice(0, DEBUG_HISTORY_LIMIT),
      lastInbound: record,
      lastHandshakeAck: record.type === 'handshake_ack' ? record : debugState.lastHandshakeAck,
      lastSnapshotFull: record.type === 'snapshot_full' ? record : debugState.lastSnapshotFull,
      lastPatch: record.type === 'patch' ? record : debugState.lastPatch,
      lastWebMapAck: record.type === 'web_map_ack' ? record : debugState.lastWebMapAck,
    };
  }

  function getErrorMessage(error: unknown) {
    if (error instanceof Error) {
      return error.message || String(error);
    }
    return String(error ?? 'unknown_error');
  }

  function recordRuntimeError(stage: string, error: unknown) {
    const message = getErrorMessage(error);
    const stack = error instanceof Error && typeof error.stack === 'string'
      ? error.stack
      : null;
    console.error(`[TeamViewRelay Overlay] web-map ${stage} failed`, error);
    if (isDebugEnabled()) {
      debugState = {
        ...debugState,
        lastRuntimeError: {
          at: Date.now(),
          stage,
          message,
          stack,
        },
      };
    }
    lastErrorText = message;
  }

  function recordCloseEvent(event: CloseEvent) {
    if (!isDebugEnabled()) {
      return;
    }
    debugState = {
      ...debugState,
      lastCloseEvent: {
        closedAt: Date.now(),
        code: Number(event?.code || 0),
        reason: String(event?.reason || ''),
        wasClean: Boolean(event?.wasClean),
        manual: manualWsClose,
        pageUnloading,
      },
    };
  }

  function emitStatus() {
    deps.onWsStatusChanged({
      wsConnected,
      lastErrorText,
      lastWebMapMessageType,
      lastWebMapMessageAt,
      serverProtocolVersion,
    });
  }

  function clearBattleChunkMetaTimer() {
    if (battleChunkMetaTimer !== null) {
      try { clearTimeout(battleChunkMetaTimer); } catch (_) {}
      battleChunkMetaTimer = null;
    }
  }

  function pruneBattleChunkMetaCache() {
    const activeChunkIds = new Set(indexBattleChunkEntries(latestSnapshot?.battleChunks).keys());
    if (!activeChunkIds.size) {
      latestBattleChunkMeta = {};
      return;
    }
    latestBattleChunkMeta = Object.fromEntries(
      Object.entries(latestBattleChunkMeta).filter(([chunkId]) => activeChunkIds.has(chunkId)),
    );
  }

  function requestBattleChunkMetaSnapshot() {
    if (!transport || transport.state !== 'open' || !wsConnected) {
      return false;
    }
    const visibleChunkRefs = typeof deps.getVisibleBattleChunkRefs === 'function'
      ? deps.getVisibleBattleChunkRefs()
      : [];
    const orderedChunkRefs = Array.isArray(visibleChunkRefs)
      ? visibleChunkRefs.map(normalizeBattleChunkRef)
        .filter((ref): ref is BattleChunkRef => Boolean(ref))
        .slice(0, BATTLE_CHUNK_META_MAX_ITEMS)
      : [];
    if (!orderedChunkRefs.length) {
      return false;
    }
    try {
      transport?.send(new Uint8Array(messageCodec.encode(buildBattleChunkMetaRequest(orderedChunkRefs))));
      return true;
    } catch (error) {
      recordRuntimeError('send_battle_chunk_meta_request', error);
      emitStatus();
      return false;
    }
  }

  function scheduleBattleChunkMetaRefresh(delayMs = BATTLE_CHUNK_META_REFRESH_MS) {
    clearBattleChunkMetaTimer();
    if (pageUnloading) {
      return;
    }
    battleChunkMetaTimer = setTimeout(() => {
      battleChunkMetaTimer = null;
      requestBattleChunkMetaSnapshot();
      scheduleBattleChunkMetaRefresh(BATTLE_CHUNK_META_REFRESH_MS);
    }, delayMs);
  }

  function scheduleReconnect() {
    if (pageUnloading || reconnectSuppressedByVersionIncompatibility) return;
    if (reconnectTimer !== null) return;
    const config = deps.getConfig();
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, config.RECONNECT_INTERVAL_MS);
  }

  function requestResync(reason = 'baseline_missing') {
    const textReason = String(reason || 'baseline_missing').trim() || 'baseline_missing';
    if (!transport || transport.state !== 'open') {
      if (isDebugEnabled()) {
        debugState = {
          ...debugState,
          lastResyncRequest: {
            requestedAt: Date.now(),
            reason: textReason,
            sent: false,
          },
        };
      }
      return false;
    }
    const now = Date.now();
    if (now - lastWebMapResyncRequestAt < 1500) {
      return false;
    }
    lastWebMapResyncRequestAt = now;
    if (isDebugEnabled()) {
      debugState = {
        ...debugState,
        lastResyncRequest: {
          requestedAt: now,
          reason: textReason,
          sent: true,
        },
      };
    }
    try {
      transport?.send(new Uint8Array(messageCodec.encode(buildWebMapResyncRequest(textReason))));
      return true;
    } catch (error) {
      recordRuntimeError('send_resync_request', error);
      emitStatus();
      return false;
    }
  }

  function applyWebMapDeltaMessage(message: WebMapInboundPacket, decodeMs = 0, datagram = false) {
    if (!message || typeof message !== 'object') {
      return null;
    }

    const time = message.server_time;
    const stamp = typeof time === 'number' && Number.isFinite(time) && time > 0 ? time : undefined;

    if (message.type === 'snapshot_full') {
      const players = (message.players && typeof message.players === 'object') ? message.players : {};
      for (const id of playerMovementTimes.keys()) {
        if (!Object.prototype.hasOwnProperty.call(players, id)) playerMovementTimes.delete(id);
      }
      if (stamp !== undefined) {
        for (const [id, value] of Object.entries(players)) {
          const previous = latestSnapshot.players[id];
          const latestTime = playerMovementTimes.get(id) ?? 0;
          if (previous && stamp < latestTime) {
            const updated = { ...value };
            for (const field of movementFields) {
              if (Object.prototype.hasOwnProperty.call(previous, field)) {
                (updated as Record<string, unknown>)[field] = (previous as Record<string, unknown>)[field];
              } else {
                delete (updated as Record<string, unknown>)[field];
              }
            }
            players[id] = updated;
          } else {
            playerMovementTimes.set(id, stamp);
          }
        }
      }
      latestSnapshot = {
        players,
        entities: (message.entities && typeof message.entities === 'object') ? message.entities : {},
        waypoints: (message.waypoints && typeof message.waypoints === 'object') ? message.waypoints : {},
        battleChunks: Array.isArray(message.battleChunks) ? message.battleChunks : [],
        lastSeenPlayers: (message.lastSeenPlayers && typeof message.lastSeenPlayers === 'object') ? message.lastSeenPlayers : {},
        playerMarks: (message.playerMarks && typeof message.playerMarks === 'object') ? message.playerMarks : {},
        tabState: (message.tabState && typeof message.tabState === 'object') ? message.tabState : { enabled: false, reports: {}, groups: [] },
        tabHistory: tabHistoryEntries,
        connections: Array.isArray(message.connections) ? message.connections : [],
        connections_count: Number.isFinite(message.connections_count) ? message.connections_count : 0,
        server_time: message.server_time,
      };
      pruneBattleChunkMetaCache();
      return buildFullSnapshotChangeSet(latestSnapshot, decodeMs);
    }

    if (message.type === 'battle_chunk_meta_snapshot') {
      const metaPatch = Array.isArray(message.battleChunks) ? message.battleChunks : [];
      for (const entry of metaPatch) {
        const ref = normalizeBattleChunkRef(entry?.ref);
        if (ref) latestBattleChunkMeta[battleChunkIdentity(ref)] = { ref, data: entry.data };
      }
      pruneBattleChunkMetaCache();
      try {
        deps.onBattleChunkMetaChanged?.();
      } catch (_) {}
      return null;
    }

    if (message.type !== 'patch') {
      return null;
    }

    if (!latestSnapshot || typeof latestSnapshot !== 'object') {
      requestResync('patch_before_full_snapshot');
      return null;
    }

    const playerPatch = message.players;
    if (playerPatch && typeof playerPatch === 'object') {
      const scope = playerPatch as { upsert?: Record<string, unknown>; delete?: string[] };
      const upserts: Record<string, unknown> = Object.create(null);
      for (const [id, value] of Object.entries(scope.upsert ?? {})) {
        const latestTime = playerMovementTimes.get(id) ?? 0;
        if (datagram && stamp !== undefined && stamp <= latestTime) continue;
        if ((!datagram && stamp === undefined) || !value || typeof value !== 'object') {
          upserts[id] = value;
          continue;
        }
        const fields = Object.entries(value).filter(([field]) => {
          if (datagram) return movementFieldSet.has(field);
          return stamp === undefined || stamp >= latestTime || !movementFieldSet.has(field);
        });
        if (!fields.length) continue;
        upserts[id] = Object.fromEntries(fields);
      }
      if (datagram && !Object.keys(upserts).length) return null;
      message = { ...message, players: { ...scope, upsert: upserts } };
      for (const [id, fields] of Object.entries(upserts)) {
        if (stamp !== undefined && fields && typeof fields === 'object'
            && (Object.prototype.hasOwnProperty.call(latestSnapshot.players, id)
              ? Object.keys(fields).some((field) => movementFieldSet.has(field))
              : ['x', 'y', 'z', 'dimension'].every((field) => Object.prototype.hasOwnProperty.call(fields, field)))) {
          playerMovementTimes.set(id, stamp);
        }
      }
      for (const id of scope.delete ?? []) playerMovementTimes.delete(id);
    }

    const needResync =
      shouldResyncForScopeMissingBaseline(latestSnapshot.players, message.players, ['x', 'y', 'z', 'dimension']) ||
      shouldResyncForScopeMissingBaseline(latestSnapshot.entities, message.entities, ['x', 'y', 'z', 'dimension']) ||
      battleChunkPatchNeedsBaseline(latestSnapshot.battleChunks, message.battleChunks);
    if (needResync) {
      requestResync('patch_missing_baseline');
    }

    const mergeStartAt = performance.now();
    latestSnapshot.players = applyScopePatchMap(latestSnapshot.players, message.players, ['x', 'y', 'z', 'dimension']);
    latestSnapshot.entities = applyScopePatchMap(latestSnapshot.entities, message.entities, ['x', 'y', 'z', 'dimension']);
    latestSnapshot.waypoints = applyScopePatchMap(latestSnapshot.waypoints, message.waypoints);
    latestSnapshot.battleChunks = applyBattleChunkPatch(latestSnapshot.battleChunks, message.battleChunks);
    latestSnapshot.lastSeenPlayers = applyScopePatchMap(
      latestSnapshot.lastSeenPlayers,
      message.lastSeenPlayers,
      [
        'x',
        'y',
        'z',
        'dimension',
        'playerName',
        'playerUUID',
        'lastSeenAtUtcMs',
        'positionObservedAtUtcMs',
        'offlineDetectedAtUtcMs',
      ],
    ) as WebMapSnapshot['lastSeenPlayers'];
    latestSnapshot.playerMarks = applyScopePatchMap(latestSnapshot.playerMarks, message.playerMarks);
    pruneBattleChunkMetaCache();

    const meta = (message.meta && typeof message.meta === 'object') ? message.meta : {};
    const metaTabState = (meta as Record<string, unknown>).tabState;
    if (metaTabState && typeof metaTabState === 'object') {
      latestSnapshot.tabState = metaTabState as { enabled: boolean; roomCode?: string; reports: Record<string, any>; groups: any[] };
    }

    const metaTabStatePatch = (meta as Record<string, unknown>).tabStatePatch;
    if (metaTabStatePatch && typeof metaTabStatePatch === 'object') {
      latestSnapshot.tabState = applyTabStatePatch(
        latestSnapshot.tabState,
        metaTabStatePatch as TabStatePatch,
      );
    }
    const metaConnections = (meta as Record<string, unknown>).connections;
    if (Array.isArray(metaConnections)) {
      latestSnapshot.connections = metaConnections as string[];
    }
    const metaConnectionsCount = (meta as Record<string, unknown>).connections_count;
    if (Number.isFinite(metaConnectionsCount)) {
      latestSnapshot.connections_count = Number(metaConnectionsCount);
    }

    if (!datagram && message.server_time !== undefined) {
      latestSnapshot.server_time = message.server_time;
    }

    const mergeMs = Math.max(0, performance.now() - mergeStartAt);
    return buildPatchChangeSet(message, decodeMs, mergeMs);
  }

  function applyTabStatePatch(
    currentTabState: { enabled: boolean; roomCode?: string; reports: Record<string, any>; groups: any[] } | null | undefined,
    patch: TabStatePatch,
  ) {
    const base = currentTabState && typeof currentTabState === 'object'
      ? currentTabState
      : { enabled: false, reports: {}, groups: [] };
    const nextReports = base.reports && typeof base.reports === 'object' ? base.reports : {};

    if (patch.upsertReports && typeof patch.upsertReports === 'object') {
      for (const [sourceId, report] of Object.entries(patch.upsertReports)) {
        nextReports[sourceId] = report;
      }
    }

    if (Array.isArray(patch.deleteReports)) {
      for (const sourceId of patch.deleteReports) {
        delete nextReports[String(sourceId)];
      }
    }

    return {
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(base.enabled),
      roomCode: patch.roomCode !== undefined ? String(patch.roomCode || '') : base.roomCode,
      reports: nextReports,
      groups: Array.isArray(patch.groups) ? patch.groups : (Array.isArray(base.groups) ? base.groups : []),
    };
  }

  function sendCommand(message: WebMapOutboundPacket) {
    if (!transport || transport.state !== 'open') {
      lastErrorText = 'ws not connected';
      emitStatus();
      return false;
    }
    if (!wsConnected) {
      lastErrorText = 'ws handshake not completed';
      emitStatus();
      return false;
    }
    try {
      const sent = transport.send(new Uint8Array(messageCodec.encode(message)));
      if (!sent) {
        lastErrorText = 'transport send failed';
        emitStatus();
        return false;
      }
      return true;
    } catch (error: any) {
      recordRuntimeError('send_command', error);
      emitStatus();
      return false;
    }
  }

  function cleanup(options: { manualClose?: boolean } = {}) {
    if (options.manualClose) {
      manualWsClose = true;
    }
    clearBattleChunkMetaTimer();
    if (transport) {
      transport.close();
      transport = null;
    }
    wsConnected = false;
    if (reconnectTimer !== null) {
      try { clearTimeout(reconnectTimer); } catch (_) {}
      reconnectTimer = null;
    }
    latestSnapshot = createEmptyWebMapSnapshot();
    playerMovementTimes.clear();
    tabHistoryEntries = {};
    tabHistoryHead = null;
    activeTabHistorySync = null;
    pendingTabHistoryDigest = null;
    failedTabHistoryHeadKey = '';
    activeTabHistoryLookup = null;
    tabHistoryLookupQueue.length = 0;
    tabHistoryRequestedUuids.clear();
    cancelSnapshotNotification();
    if (!pageUnloading) enqueueSnapshotChanged(buildFullSnapshotChangeSet(latestSnapshot, 0));
  }

  function prepareForPageUnload() {
    pageUnloading = true;
    cleanup({ manualClose: true });
  }

  function reconnect() {
    pageUnloading = false;
    cleanup({ manualClose: true });
    manualWsClose = false;
    reconnectSuppressedByVersionIncompatibility = false;
    lastErrorText = null;
    serverProtocolVersion = null;
    connect();
    emitStatus();
  }

  function parseProtocolVersionNumber(version: unknown): number {
    const raw = String(version ?? '').trim();
    if (!raw) return 0;
    const core = raw.split('-', 1)[0] || '';
    const parts = core.split('.');
    const nums = [0, 0, 0].map((_, index) => {
      const token = String(parts[index] ?? '').trim();
      const match = token.match(/^(\d+)/);
      return match ? Number(match[1]) : 0;
    });
    return nums[0] * 1_000_000 + nums[1] * 1_000 + nums[2];
  }

  function protocolAtLeast(current: unknown, minimum: unknown): boolean {
    return parseProtocolVersionNumber(current) >= parseProtocolVersionNumber(minimum);
  }

  function formatHandshakeRejectReason(payload: Record<string, unknown>): string {
    const text = String(payload.rejectReason ?? payload.error ?? '').trim();
    return text || 'unknown';
  }

  function forceCloseForIncompatibleVersion(
    message: string,
    details?: {
      serverProtocolVersion?: string;
      minimumCompatibleVersion?: string;
      rejectReason?: string;
    },
  ) {
    reconnectSuppressedByVersionIncompatibility = true;
    wsConnected = false;
    lastErrorText = message;
    try {
      deps.onVersionIncompatible?.({
        message,
        serverProtocolVersion: details?.serverProtocolVersion,
        minimumCompatibleVersion: details?.minimumCompatibleVersion,
        rejectReason: details?.rejectReason,
      });
    } catch (_) {}
    if (transport) {
      transport.close(1008, message.slice(0, 120));
      transport = null;
    }
    emitStatus();
  }

  function connect() {
    if (pageUnloading) return;
    if (transport && (transport.state === 'open' || transport.state === 'connecting')) return;

    manualWsClose = false;
    pageUnloading = false;
    reconnectSuppressedByVersionIncompatibility = false;
    wsConnected = false;
    serverProtocolVersion = null;
    latestBattleChunkMeta = {};

    const config = deps.getConfig();
    // 传输方式只由 URL 前缀决定:ws/wss → WebSocket,https → WebTransport
    const serverUrl = String(config.SERVER_URL || '').trim();
    const requestedKind = transportKindFromUrl(serverUrl);
    if (!serverUrl || !requestedKind) {
      lastErrorText = 'Server URL not configured or unsupported scheme';
      emitStatus();
      scheduleReconnect();
      return;
    }

    const currentMessageCodec = messageCodec;
    const handlePayload = async (rawPayload: ArrayBuffer | Uint8Array | string) => {
      const decodeStartedAt = performance.now();
      let currentStage = 'decode_message';
      try {
        const payload = currentMessageCodec.decode(rawPayload);
        const decodeMs = Math.max(0, performance.now() - decodeStartedAt);
        if (!payload) {
          recordRuntimeError(currentStage, new Error('unsupported_or_undecodable_transport_payload'));
          emitStatus();
          return;
        }
        recordInboundMessage(payload);
        lastWebMapMessageType = payload?.type ? String(payload.type) : 'unknown';
        lastWebMapMessageAt = Date.now();

        if (payload?.type === 'web_map_ack') {
          if (payload.ok) lastErrorText = null;
          else if (payload.error) lastErrorText = `命令失败: ${payload.error}`;
          deps.onAckMessage(payload);
          emitStatus();
          return;
        }

        if (payload?.type === 'pong') {
          lastErrorText = null;
          emitStatus();
          return;
        }

        if (payload?.type === 'handshake_ack') {
          const handshakePayload = payload as Record<string, unknown>;
          serverProtocolVersion = String(handshakePayload.networkProtocolVersion ?? '').trim() || null;
          if (handshakePayload.ready === false) {
            const reason = formatHandshakeRejectReason(handshakePayload);
            forceCloseForIncompatibleVersion(`服务端拒绝握手: ${reason}`, {
              serverProtocolVersion: serverProtocolVersion || undefined,
              rejectReason: reason,
            });
            return;
          }

          const negotiatedServerProtocolVersion = serverProtocolVersion || '0.0.0';
          if (!protocolAtLeast(negotiatedServerProtocolVersion, ADMIN_MIN_COMPATIBLE_NETWORK_PROTOCOL_VERSION)) {
            forceCloseForIncompatibleVersion(
              `版本不兼容: 服务端协议 ${negotiatedServerProtocolVersion} 低于脚本最低要求 ${ADMIN_MIN_COMPATIBLE_NETWORK_PROTOCOL_VERSION}`,
              {
                serverProtocolVersion: negotiatedServerProtocolVersion,
                minimumCompatibleVersion: ADMIN_MIN_COMPATIBLE_NETWORK_PROTOCOL_VERSION,
              },
            );
            return;
          }

          wsConnected = true;
          lastErrorText = null;
          const historyCapabilities = handshakePayload.tabHistory as Record<string, unknown> | undefined;
          const advertisedChunkEntries = Number(historyCapabilities?.maxChunkEntries || historyCapabilities?.defaultChunkEntries || 256);
          const advertisedLookupSelectors = Number(historyCapabilities?.maxLookupSelectors || 128);
          tabHistoryMaxChunkEntries = Number.isFinite(advertisedChunkEntries)
            ? Math.max(1, Math.min(256, Math.trunc(advertisedChunkEntries)))
            : 256;
          tabHistoryMaxLookupSelectors = Number.isFinite(advertisedLookupSelectors)
            ? Math.max(1, Math.trunc(advertisedLookupSelectors))
            : 128;
          const historyMode = String(config.TAB_HISTORY_SYNC_MODE || 'full');
          if (historyCapabilities?.supported === true && historyMode === 'full') {
            transport?.send(new Uint8Array(messageCodec.encode(buildTabHistorySubscribe(true, tabHistoryHead || undefined))));
            sendTabHistorySync(tabHistoryHead ? 'delta' : 'full');
          }
          scheduleBattleChunkMetaRefresh(600);
          emitStatus();
          return;
        }

        if (payload?.type === 'tab_history_digest'
            || payload?.type === 'tab_history_sync_chunk'
            || payload?.type === 'tab_history_lookup_chunk') {
          await applyTabHistoryMessage(payload as Record<string, any>);
          emitStatus();
          return;
        }

        // 服务端要求刷新(0.9.0 refresh_req):摘要失配/数据过期时到达,
        // 忽略会导致指定对象数据滞留——映射到既有 resync 全量刷新自愈
        if (payload?.type === 'refresh_req') {
          const refresh = payload as Record<string, unknown>;
          if (isDebugEnabled()) {
            const counts = [
              Array.isArray(refresh.players) ? `${refresh.players.length}p` : null,
              Array.isArray(refresh.entities) ? `${refresh.entities.length}e` : null,
              Array.isArray(refresh.battleChunks) ? `${refresh.battleChunks.length}c` : null,
            ].filter(Boolean).join('/');
            console.debug('[TeamViewRelay] refresh_req', String(refresh.reason || ''), counts, '→ resync');
          }
          requestResync(`refresh_req:${String(refresh.reason || 'server')}`);
          return;
        }

        // digest / report_rate_hint:识别即可(前者客户端校验本期未实现,
        // 服务端 refresh_req 兜底;后者 WebMap 不上报位置),不落入 apply 路径
        if (payload?.type === 'digest' || payload?.type === 'report_rate_hint') {
          emitStatus();
          return;
        }

        currentStage = `apply_${String(payload?.type || 'message')}`;
        const changeSet = applyWebMapDeltaMessage(payload, decodeMs);
        if (changeSet) {
          if (isDebugEnabled()) {
            debugState = {
              ...debugState,
              lastPerf: {
                decodeMs: changeSet.perf.decodeMs,
                mergeMs: changeSet.perf.mergeMs,
              },
            };
          }
          enqueueSnapshotChanged(changeSet);
        }
        lastErrorText = null;
        emitStatus();
      } catch (error: any) {
        recordRuntimeError(currentStage, error);
        emitStatus();
      }
    };

    // 不可靠 datagram 通道只承载既有玩家的位置 upsert 绝对值。任何异常、
    // 非位置批消息、或花名册尚未就绪的情况都静默丢弃——位置由可靠流低频
    // 保底刷新兜底,绝不因此触发 resync 或影响可靠流状态。
    const handleUnreliablePayload = (rawPayload: ArrayBuffer | Uint8Array | string) => {
      try {
        const payload = messageCodec.decode(rawPayload);
        if (!payload || payload.type !== 'patch' || !latestSnapshot) {
          return;
        }
        const message = payload as WebMapInboundPacket;
        const playersScope = message.players as { upsert?: Record<string, unknown> } | undefined;
        const knownUpserts = filterKnownUpserts(latestSnapshot.players, playersScope?.upsert);
        if (!Object.keys(knownUpserts).length) {
          return;
        }
        const changeSet = applyWebMapDeltaMessage({
          ...message,
          players: { upsert: knownUpserts, delete: [] },
          entities: undefined,
          waypoints: undefined,
          battleChunks: undefined,
          lastSeenPlayers: undefined,
          playerMarks: undefined,
          meta: undefined,
        } as WebMapInboundPacket, 0, true);
        if (changeSet) {
          enqueueSnapshotChanged(changeSet);
        }
      } catch (_) {
        // 不可靠通道的任何异常都不影响可靠流
      }
    };

    // 迟到的旧会话回调守卫:reconnect() 竞态下,被替换适配器的 onClose 在
    // 新会话建立后才到达(WT closeSession 经 setTimeout 0 回放,WS 由 socket
    // 异步关闭触发)。回调若无条件清空 transport/快照状态,会把新会话变成
    // 孤儿——只开流不发握手,服务端 10s 后告警 client silent(2026-09-11
    // 生产抓包实证)。事件到达时 transport 已不指向本会话适配器即整体忽略。
    let sessionTransport: WebMapTransport | null = null;
    const staleSession = () => sessionTransport !== null && transport !== sessionTransport;

    const events = {
      onOpen: () => {
        if (staleSession()) return;
        wsConnected = false;
        lastErrorText = null;
        try {
          transport?.send(new Uint8Array(messageCodec.encode(buildWebMapHandshake(config.ROOM_CODE, {
            // 只有 WebTransport 连接声明可消费 datagram 位置;WS 无此通道
            acceptsUnreliablePositions: transportKind === 'webtransport',
          }))));
        } catch (error: any) {
          recordRuntimeError('send_handshake', error);
        }
        emitStatus();
      },
      onMessage: (data: Uint8Array) => {
        if (staleSession()) return;
        void handlePayload(data);
      },
      onUnreliableMessage: (data: Uint8Array) => {
        if (staleSession()) return;
        handleUnreliablePayload(data);
      },
      onError: (message: string) => {
        if (staleSession()) return;
        wsConnected = false;
        if (!lastErrorText) lastErrorText = message;
        if (isDebugEnabled()) {
          debugState = {
            ...debugState,
            lastRuntimeError: {
              at: Date.now(),
              stage: 'transport_error',
              message,
              stack: null,
            },
          };
        }
        emitStatus();
      },
      onClose: (details: WebMapTransportClose) => {
        if (staleSession()) return;
        const event = {
          code: Number(details.code ?? 1006),
          reason: String(details.reason || ''),
          wasClean: Boolean(details.wasClean),
        } as CloseEvent;
        wsConnected = false;
        transport = null;
        clearBattleChunkMetaTimer();
        latestSnapshot = createEmptyWebMapSnapshot();
        playerMovementTimes.clear();
        tabHistoryEntries = {};
        tabHistoryHead = null;
        activeTabHistorySync = null;
        pendingTabHistoryDigest = null;
        failedTabHistoryHeadKey = '';
        activeTabHistoryLookup = null;
        tabHistoryLookupQueue.length = 0;
        tabHistoryRequestedUuids.clear();
        enqueueSnapshotChanged(buildFullSnapshotChangeSet(latestSnapshot, 0));
        recordCloseEvent(event);
        if (!manualWsClose && !pageUnloading && !reconnectSuppressedByVersionIncompatibility) {
          scheduleReconnect();
        } else if (reconnectSuppressedByVersionIncompatibility && !lastErrorText) {
          lastErrorText = event.reason || '版本不兼容，已停止自动重连';
        }
        emitStatus();
      },
    };

    if (requestedKind === 'webtransport') {
      transportKind = 'webtransport';
      transport = sessionTransport = createWebTransportAdapter(serverUrl, events);
    } else {
      transportKind = 'websocket';
      transport = sessionTransport = createWebSocketTransport(serverUrl, events);
    }
    emitStatus();
  }

  function isWsOpen() {
    return !!transport && transport.state === 'open';
  }

  function getSnapshot() {
    return latestSnapshot;
  }

  function requestTabHistory(selectors: Array<{ uuid?: string; name?: string }>) {
    if (!transport || transport.state !== 'open' || !wsConnected) return false;
    return queueTabHistoryLookup(Array.isArray(selectors) ? selectors : []);
  }

  function requestOnDemandHistory() {
    if (String(deps.getConfig().TAB_HISTORY_SYNC_MODE || 'full') !== 'on_demand') return;
    const missing = Object.keys(latestSnapshot.lastSeenPlayers || {})
      .map((playerId) => playerId.toLowerCase())
      .filter((playerId) => !tabHistoryEntries[playerId] && !tabHistoryRequestedUuids.has(playerId));
    missing.forEach((playerId) => tabHistoryRequestedUuids.add(playerId));
    requestTabHistory(missing.map((uuid) => ({ uuid })));
  }

  function getBattleChunkMeta(ref: BattleChunkRef) {
    const normalized = normalizeBattleChunkRef(ref);
    return normalized ? latestBattleChunkMeta[battleChunkIdentity(normalized)]?.data || null : null;
  }

  function getStatus() {
    return {
      wsConnected,
      lastErrorText,
      lastWebMapMessageType,
      lastWebMapMessageAt,
      serverProtocolVersion,
      transportKind,
      transportState: transport?.state ?? 'closed',
    };
  }

  function getDebugState() {
    if (!isDebugEnabled()) {
      return {
        history: [],
        lastInbound: null,
        lastHandshakeAck: null,
        lastSnapshotFull: null,
        lastPatch: null,
        lastWebMapAck: null,
        lastResyncRequest: null,
        lastCloseEvent: null,
        lastRuntimeError: null,
        lastPerf: null,
      };
    }
    return cloneForDebug(debugState);
  }

  function clearDebugHistory() {
    debugState = {
      history: [],
      lastInbound: null,
      lastHandshakeAck: null,
      lastSnapshotFull: null,
      lastPatch: null,
      lastWebMapAck: null,
      lastResyncRequest: null,
      lastCloseEvent: null,
      lastRuntimeError: null,
      lastPerf: null,
    };
  }

  return {
    connect,
    reconnect,
    cleanup,
    prepareForPageUnload,
    sendCommand,
    requestResync,
    isWsOpen,
    getSnapshot,
    requestTabHistory,
    getBattleChunkMeta,
    getStatus,
    getDebugState,
    clearDebugHistory,
  };
}

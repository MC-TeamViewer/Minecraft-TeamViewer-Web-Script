import { fromBinary, toBinary } from '@bufbuild/protobuf';
import type { WebMapInboundPacket } from './networkSchemas';
import {
  UnreliableChannel,
  WireEnvelopeSchema,
  type WireEnvelope,
} from './proto/teamviewer/v1/teamviewer_pb';

type ScopePatchUpsert = {
  id: string;
  data?: unknown;
  clearFields?: readonly string[];
};

type ScopePatch = {
  upsert?: readonly ScopePatchUpsert[];
  delete?: readonly string[];
};

function toScopePatch(scope: ScopePatch | undefined) {
  if (!scope) {
    return undefined;
  }
  const upsert: Record<string, unknown> = {};
  for (const item of scope.upsert || []) {
    if (!item || typeof item.id !== 'string' || !item.id) {
      continue;
    }
    const data: Record<string, unknown> = item.data && typeof item.data === 'object'
      ? { ...item.data }
      : {};
    for (const fieldName of Array.isArray(item.clearFields) ? item.clearFields : []) {
      if (typeof fieldName === 'string' && fieldName) {
        data[fieldName] = null;
      }
    }
    upsert[item.id] = data;
  }
  const deleteIds = Array.isArray(scope.delete) ? scope.delete.filter((item) => typeof item === 'string' && item) : [];
  if (!Object.keys(upsert).length && !deleteIds.length) {
    return undefined;
  }
  return { upsert, delete: deleteIds };
}

function toBattleChunkEntry(ref: any, value: any) {
  const dimension = String(ref?.dimension || '').trim();
  const chunkX = Number(ref?.coord?.chunkX);
  const chunkZ = Number(ref?.coord?.chunkZ);
  if (!dimension || !Number.isFinite(chunkX) || !Number.isFinite(chunkZ)) {
    return null;
  }
  return {
    ref: {
      dimension,
      chunkX: Math.trunc(chunkX),
      chunkZ: Math.trunc(chunkZ),
    },
    data: value && typeof value === 'object' ? { ...value } : {},
  };
}

function decodeBattleChunkSnapshot(entries: any) {
  const mapped: Array<NonNullable<ReturnType<typeof toBattleChunkEntry>>> = [];
  if (!Array.isArray(entries)) {
    return [];
  }
  for (const entry of entries) {
    const local = toBattleChunkEntry(entry?.ref, entry?.data);
    if (!local) {
      continue;
    }
    mapped.push(local);
  }
  return mapped;
}

function decodeBattleChunkPatch(scope: any) {
  if (!scope || typeof scope !== 'object') {
    return undefined;
  }
  const upsert = [];
  for (const entry of Array.isArray(scope.upsert) ? scope.upsert : []) {
    const local = toBattleChunkEntry(entry?.ref, entry?.data);
    if (!local) {
      continue;
    }
    upsert.push({
      ...local,
      clearFields: Array.isArray(entry?.clearFields)
        ? entry.clearFields.filter((field: unknown) => typeof field === 'string' && field)
        : [],
    });
  }

  const deleteRefs = (Array.isArray(scope.delete) ? scope.delete : [])
    .map((item) => toBattleChunkEntry(item, {}))
    .filter((item): item is NonNullable<ReturnType<typeof toBattleChunkEntry>> => Boolean(item))
    .map((item) => item.ref);

  if (!upsert.length && !deleteRefs.length) {
    return undefined;
  }
  return { upsert, delete: deleteRefs };
}

function decodeWebMapAck(message: any): WebMapInboundPacket | null {
  const payload: Record<string, unknown> = {
    type: 'web_map_ack',
    ok: Boolean(message.ok),
  };
  if (message.action !== undefined) payload.action = message.action;
  if (message.error !== undefined) payload.error = message.error;
  if (message.command !== undefined) payload.command = message.command;

  const detail = message.detail;
  if (detail?.case === 'playerMark') {
    if (detail.value?.playerId !== undefined) payload.playerId = detail.value.playerId;
    if (detail.value?.mark !== undefined) payload.mark = detail.value.mark;
  } else if (detail?.case === 'clearAllPlayerMarks') {
    payload.removedCount = detail.value?.removedCount ?? 0;
  } else if (detail?.case === 'sameServerFilter') {
    payload.enabled = Boolean(detail.value?.enabled);
  } else if (detail?.case === 'tacticalWaypoint') {
    if (detail.value?.waypointId !== undefined) payload.waypointId = detail.value.waypointId;
    if (detail.value?.waypoint !== undefined) payload.waypoint = detail.value.waypoint;
  } else if (detail?.case === 'waypointsDelete') {
    payload.waypointIds = Array.isArray(detail.value?.waypointIds) ? detail.value.waypointIds : [];
  }

  return payload as WebMapInboundPacket;
}

function decodeSnapshotFull(message: any): WebMapInboundPacket | null {
  return {
    type: 'snapshot_full',
    players: message.players ?? {},
    entities: message.entities ?? {},
    waypoints: message.waypoints ?? {},
    battleChunks: decodeBattleChunkSnapshot(message.battleChunks),
    lastSeenPlayers: message.lastSeenPlayers ?? {},
    playerMarks: message.playerMarks ?? {},
    tabState: message.tabState ?? undefined,
    roomCode: message.roomCode ?? undefined,
    connections: Array.isArray(message.connections) ? message.connections : [],
    connections_count: message.connectionsCount ?? undefined,
    server_time: message.serverTime ?? undefined,
  };
}

function decodePatch(message: any): WebMapInboundPacket | null {
  const meta: Record<string, unknown> = {};

  if (message.tabStatePatch) {
    meta.tabStatePatch = {
      ...message.tabStatePatch,
      groups: message.tabStatePatch.groups?.values ?? undefined,
    };
  }

  if (message.connections) {
    meta.connections = message.connections.values ?? [];
  }

  if (message.connectionsCount !== undefined) {
    meta.connections_count = message.connectionsCount;
  }

  return {
    type: 'patch',
    players: toScopePatch(message.players),
    entities: toScopePatch(message.entities),
    waypoints: toScopePatch(message.waypoints),
    battleChunks: decodeBattleChunkPatch(message.battleChunks),
    lastSeenPlayers: toScopePatch(message.lastSeenPlayers),
    playerMarks: toScopePatch(message.playerMarks),
    meta: Object.keys(meta).length ? meta : undefined,
    server_time: message.serverTime ?? undefined,
  };
}

function decodeBattleChunkMetaSnapshot(message: any): WebMapInboundPacket | null {
  return {
    type: 'battle_chunk_meta_snapshot',
    battleChunks: decodeBattleChunkSnapshot(message.battleChunks),
  };
}

export interface NetworkMessageCodec {
  encode(packet: WireEnvelope): ArrayBuffer;
  decode(payload: ArrayBuffer | Uint8Array | string): WebMapInboundPacket | null;
}

export class ProtobufNetworkMessageCodec implements NetworkMessageCodec {
  encode(packet: WireEnvelope): ArrayBuffer {
    return toBinary(WireEnvelopeSchema, packet).buffer as ArrayBuffer;
  }

  decode(payload: ArrayBuffer | Uint8Array | string): WebMapInboundPacket | null {
    if (typeof payload === 'string') {
      return null;
    }

    const raw = payload instanceof Uint8Array ? payload : new Uint8Array(payload);

    let envelope;
    try {
      envelope = fromBinary(WireEnvelopeSchema, raw);
    } catch {
      return null;
    }

    switch (envelope.payload.case) {
      case 'webMapAck':
        return decodeWebMapAck(envelope.payload.value);
      case 'handshakeAck':
        return {
          type: 'handshake_ack',
          ready: envelope.payload.value.ready,
          networkProtocolVersion: envelope.payload.value.networkProtocolVersion,
          minimumCompatibleNetworkProtocolVersion: envelope.payload.value.minimumCompatibleNetworkProtocolVersion,
          localProgramVersion: envelope.payload.value.localProgramVersion,
          roomCode: envelope.payload.value.roomCode,
          error: envelope.payload.value.error,
          rejectReason: envelope.payload.value.rejectReason,
          digestIntervalSec: envelope.payload.value.digestIntervalSec,
          broadcastHz: envelope.payload.value.broadcastHz,
          reportIntervalTicks: envelope.payload.value.reportIntervalTicks,
          playerTimeoutSec: envelope.payload.value.playerTimeoutSec,
          entityTimeoutSec: envelope.payload.value.entityTimeoutSec,
          battleChunkTimeoutSec: envelope.payload.value.battleChunkTimeoutSec,
          tabHistory: envelope.payload.value.tabHistory,
          // 下行消费回执(alpha.6 字段 20):含 MOVEMENT = 服务端确认会向本
          // 连接下发 movement datagram;枚举值转可读名供状态/调试展示
          downlinkChannelsAccepted: envelope.payload.value.downlinkChannelsAccepted
            .map((value) => UnreliableChannel[value] ?? String(value)),
        } as WebMapInboundPacket;
      case 'pong':
        return {
          type: 'pong',
          serverTime: envelope.payload.value.serverTime,
        } as WebMapInboundPacket;
      case 'snapshotFull':
        return decodeSnapshotFull(envelope.payload.value);
      case 'patch':
        return decodePatch(envelope.payload.value);
      case 'battleChunkMetaSnapshot':
        return decodeBattleChunkMetaSnapshot(envelope.payload.value);
      case 'tabHistoryDigest':
        return {
          type: 'tab_history_digest',
          head: envelope.payload.value.head,
        } as WebMapInboundPacket;
      case 'tabHistorySyncChunk':
        return {
          type: 'tab_history_sync_chunk',
          ...envelope.payload.value,
          finalChunk: envelope.payload.value.final,
        } as WebMapInboundPacket;
      case 'tabHistoryLookupChunk':
        return {
          type: 'tab_history_lookup_chunk',
          ...envelope.payload.value,
          finalChunk: envelope.payload.value.final,
        } as WebMapInboundPacket;
      // 0.9.0 起后端会向 WebMap 下发的三类载荷(此前静默落入 null):
      case 'refreshRequest':
        // 服务端要求客户端刷新指定对象(摘要失配/数据过期):由 wsClient
        // 映射到 resync 全量刷新,忽略会导致数据滞留
        return {
          type: 'refresh_req',
          reason: envelope.payload.value.reason,
          serverTime: envelope.payload.value.serverTime,
          players: envelope.payload.value.players,
          entities: envelope.payload.value.entities,
          battleChunks: envelope.payload.value.battleChunks,
        } as WebMapInboundPacket;
      case 'digest':
        // 快照一致性摘要:客户端侧校验本期未实现,仅识别载荷便于调试观测;
        // 失配时服务端会主动发 refresh_req 兜底自愈
        return {
          type: 'digest',
          players: envelope.payload.value.players,
          entities: envelope.payload.value.entities,
          waypoints: envelope.payload.value.waypoints,
        } as WebMapInboundPacket;
      case 'reportRateHint':
        // 上报频率提示:WebMap 连接不上报位置,仅识别
        return {
          type: 'report_rate_hint',
          reportIntervalTicks: envelope.payload.value.reportIntervalTicks,
          broadcastHz: envelope.payload.value.broadcastHz,
          reason: envelope.payload.value.reason,
        } as WebMapInboundPacket;
      default:
        // playerDirectory/playerRelation chunk(脚本不发起查询)、
        // bulk 系(管理端大内容)等:脚本消费范围外,保持忽略
        return null;
    }
  }
}

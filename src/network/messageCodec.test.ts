import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { applyScopePatchMap, filterKnownUpserts, shouldResyncForScopeMissingBaseline } from '../utils/overlayUtils';
import { applyBattleChunkPatch, battleChunkPatchNeedsBaseline } from './battleChunks';
import { mergeSnapshotChangeSets, type SnapshotChangeSet } from './wsClient';
import { ProtobufNetworkMessageCodec } from './messageCodec';
import { buildBattleChunkMetaRequest, buildTabHistoryLookupRequest, buildWebMapHandshake } from './networkSchemas';
import {
  BattleChunkCoordSchema,
  BattleChunkPatchScopeSchema,
  BattleChunkRefSchema,
  BattleChunkUpsertSchema,
  BattleChunkValueSchema,
  PatchSchema,
  PlayerDeltaSchema,
  PlayerPatchScopeSchema,
  PlayerUpsertSchema,
  TabHistoryEntrySchema,
  TabHistoryHeadSchema,
  TabHistorySyncChunkSchema,
  TabHistorySyncMode,
  TabPlayerEntrySchema,
  UnreliableChannel,
  WireChannel,
  WireEnvelopeSchema,
  DigestSchema,
  HandshakeAckSchema,
  RefreshRequestSchema,
  ReportRateHintSchema,
} from './proto/teamviewer/v1/teamviewer_pb';

const codec = new ProtobufNetworkMessageCodec();

function encodePatch(patch: Parameters<typeof create<typeof PatchSchema>>[1]) {
  const envelope = create(WireEnvelopeSchema, {
    channel: WireChannel.WEB_MAP,
    payload: {
      case: 'patch',
      value: create(PatchSchema, patch),
    },
  });
  return toBinary(WireEnvelopeSchema, envelope);
}

describe('0.9.2 protobuf protocol', () => {
  it('sends protocol 0.9.2 in the real binary web-map handshake', () => {
    const binary = codec.encode(buildWebMapHandshake('test-room'));
    const envelope = fromBinary(WireEnvelopeSchema, new Uint8Array(binary));

    expect(envelope.payload.case).toBe('webMapHandshakeRequest');
    if (envelope.payload.case !== 'webMapHandshakeRequest') return;
    expect(envelope.payload.value.networkProtocolVersion).toBe('0.9.2');
    expect(envelope.payload.value.roomCode).toBe('test-room');
    // 默认(WS 路径)不声明 datagram 位置能力
    expect(envelope.payload.value.acceptsUnreliablePositions).toBe(false);
    expect(envelope.payload.value.acceptsChannels).toEqual([]);
  });

  it('declares accepts_channels(6) plus the deprecated bool when requested', () => {
    const wtBinary = codec.encode(buildWebMapHandshake('test-room', { acceptsUnreliablePositions: true }));
    const wtEnvelope = fromBinary(WireEnvelopeSchema, new Uint8Array(wtBinary));
    expect(wtEnvelope.payload.case).toBe('webMapHandshakeRequest');
    if (wtEnvelope.payload.case !== 'webMapHandshakeRequest') return;
    // 双发:新后端归一化去重(两字段都认),alpha.5 前旧后端只认布尔
    expect(wtEnvelope.payload.value.acceptsUnreliablePositions).toBe(true);
    expect(wtEnvelope.payload.value.acceptsChannels).toEqual([UnreliableChannel.MOVEMENT]);
  });

  it('decodes handshake ack downlink receipt, refresh_req, digest and rate hint', () => {
    const ackEnvelope = create(WireEnvelopeSchema, {
      channel: WireChannel.WEB_MAP,
      payload: {
        case: 'handshakeAck',
        value: create(HandshakeAckSchema, {
          ready: true,
          networkProtocolVersion: '0.9.0',
          downlinkChannelsAccepted: [UnreliableChannel.MOVEMENT],
        }),
      },
    });
    const ack = codec.decode(toBinary(WireEnvelopeSchema, ackEnvelope));
    expect(ack?.type).toBe('handshake_ack');
    expect((ack as any).downlinkChannelsAccepted).toEqual(['MOVEMENT']);

    const refresh = codec.decode(toBinary(WireEnvelopeSchema, create(WireEnvelopeSchema, {
      channel: WireChannel.WEB_MAP,
      payload: {
        case: 'refreshRequest',
        value: create(RefreshRequestSchema, { reason: 'digest_mismatch', players: ['p1'] }),
      },
    })));
    expect(refresh?.type).toBe('refresh_req');
    expect((refresh as any).reason).toBe('digest_mismatch');
    expect((refresh as any).players).toEqual(['p1']);

    const digest = codec.decode(toBinary(WireEnvelopeSchema, create(WireEnvelopeSchema, {
      channel: WireChannel.WEB_MAP,
      payload: { case: 'digest', value: create(DigestSchema, { players: 'aa', entities: 'bb' }) },
    })));
    expect(digest?.type).toBe('digest');
    expect((digest as any).players).toBe('aa');

    const hint = codec.decode(toBinary(WireEnvelopeSchema, create(WireEnvelopeSchema, {
      channel: WireChannel.WEB_MAP,
      payload: {
        case: 'reportRateHint',
        value: create(ReportRateHintSchema, { reportIntervalTicks: 2, broadcastHz: 20 }),
      },
    })));
    expect(hint?.type).toBe('report_rate_hint');
    expect((hint as any).reportIntervalTicks).toBe(2);
  });

  it('filters unreliable position upserts to ids already known from the reliable roster', () => {
    const roster = { known: { x: 1, y: 2, z: 3, dimension: 'minecraft:overworld' } };
    // 已知 id:位置批直接过;未知 id:丢弃,等可靠 roster 全字段到达
    expect(filterKnownUpserts(roster, { known: { x: 9 }, stranger: { x: 1 } })).toEqual({
      known: { x: 9 },
    });
    expect(filterKnownUpserts(roster, { stranger: { x: 1 } })).toEqual({});
    expect(filterKnownUpserts(roster, undefined)).toEqual({});
    expect(filterKnownUpserts(undefined, { known: { x: 9 } })).toEqual({});
  });

  it('encodes on-demand selectors and decodes rich Tab history chunks', () => {
    const lookup = fromBinary(WireEnvelopeSchema, new Uint8Array(codec.encode(buildTabHistoryLookupRequest(
      'lookup-1',
      [{ uuid: '12345678-1234-5678-9234-567812345678' }, { name: 'Player' }],
    ))));
    expect(lookup.payload.case).toBe('tabHistoryLookupRequest');
    if (lookup.payload.case !== 'tabHistoryLookupRequest') return;
    expect(lookup.payload.value.selectors.map((selector) => selector.selector.case)).toEqual(['uuid', 'name']);

    const chunk = create(WireEnvelopeSchema, {
      channel: WireChannel.WEB_MAP,
      payload: {
        case: 'tabHistorySyncChunk',
        value: create(TabHistorySyncChunkSchema, {
          requestId: 'sync-1',
          mode: TabHistorySyncMode.FULL,
          head: create(TabHistoryHeadSchema, { revision: 1n, digestSha256: new Uint8Array(32), recordCount: 1 }),
          upsert: [create(TabHistoryEntrySchema, {
            player: create(TabPlayerEntrySchema, {
              uuid: '12345678-1234-5678-9234-567812345678',
              name: 'Player',
              scoreboardTeamId: 'town',
              scoreboardSuffix: '!',
            }),
            revision: 1n,
            etagSha256: new Uint8Array(32),
          })],
          final: true,
          chunkCount: 1,
        }),
      },
    });
    const decoded = codec.decode(toBinary(WireEnvelopeSchema, chunk)) as any;
    expect(decoded.type).toBe('tab_history_sync_chunk');
    expect(decoded.upsert[0].player.scoreboardTeamId).toBe('town');
    expect(decoded.upsert[0].player.scoreboardSuffix).toBe('!');
  });

  it('decodes player clear_fields to null and deletes only those cached fields', () => {
    const binary = encodePatch({
      players: create(PlayerPatchScopeSchema, {
        upsert: [create(PlayerUpsertSchema, {
          id: 'player-1',
          data: create(PlayerDeltaSchema, { health: 18 }),
          clearFields: ['playerName', 'relationOverride'],
        })],
      }),
    });
    const packet = codec.decode(binary) as any;

    expect(packet.type).toBe('patch');
    expect(packet.players.upsert['player-1'].playerName).toBeNull();
    expect(packet.players.upsert['player-1'].health).toBe(18);

    const base = {
      'player-1': {
        x: 1,
        y: 2,
        z: 3,
        dimension: 'minecraft:overworld',
        playerName: 'OldName',
        relationOverride: 3,
        health: 20,
      },
    };
    expect(shouldResyncForScopeMissingBaseline(
      base,
      packet.players,
      ['x', 'y', 'z', 'dimension'],
    )).toBe(false);

    const merged = applyScopePatchMap(base, packet.players, ['x', 'y', 'z', 'dimension']) as any;
    expect(merged['player-1']).toMatchObject({
      x: 1,
      y: 2,
      z: 3,
      dimension: 'minecraft:overworld',
      health: 18,
    });
    expect(merged['player-1']).not.toHaveProperty('playerName');
    expect(merged['player-1']).not.toHaveProperty('relationOverride');
  });

  it('keeps requesting resync for an incomplete upsert without a baseline', () => {
    const binary = encodePatch({
      players: create(PlayerPatchScopeSchema, {
        upsert: [create(PlayerUpsertSchema, {
          id: 'new-player',
          data: create(PlayerDeltaSchema, { health: 18 }),
          clearFields: ['playerName'],
        })],
      }),
    });
    const packet = codec.decode(binary) as any;

    expect(shouldResyncForScopeMissingBaseline(
      {},
      packet.players,
      ['x', 'y', 'z', 'dimension'],
    )).toBe(true);
  });

  it('keeps battle-chunk refs structured while applying clear_fields', () => {
    const chunkRef = create(BattleChunkRefSchema, {
      dimension: 'minecraft:overworld',
      coord: create(BattleChunkCoordSchema, { chunkX: 12, chunkZ: -4 }),
    });
    const binary = encodePatch({
      battleChunks: create(BattleChunkPatchScopeSchema, {
        upsert: [create(BattleChunkUpsertSchema, {
          ref: chunkRef,
          data: create(BattleChunkValueSchema, { symbol: '!', colorRaw: '#ff0000' }),
          clearFields: ['colorNote'],
        })],
      }),
    });
    const packet = codec.decode(binary) as any;
    expect(packet.battleChunks.upsert[0]).toMatchObject({
      ref: { dimension: 'minecraft:overworld', chunkX: 12, chunkZ: -4 },
      data: { symbol: '!', colorRaw: '#ff0000' },
      clearFields: ['colorNote'],
    });
    expect(packet.battleChunks.upsert[0].data).not.toHaveProperty('dimension');
    expect(packet.battleChunks.upsert[0].data).not.toHaveProperty('chunkX');
    expect(packet.battleChunks.upsert[0].data).not.toHaveProperty('chunkZ');

    const base = [{
      ref: { dimension: 'minecraft:overworld', chunkX: 12, chunkZ: -4 },
      data: {
        symbol: '?',
        colorRaw: '#00ff00',
        colorNote: 'legacy',
      },
    }];
    expect(battleChunkPatchNeedsBaseline(base, packet.battleChunks)).toBe(false);
    const merged = applyBattleChunkPatch(base, packet.battleChunks);
    expect(merged[0].ref).toEqual({ dimension: 'minecraft:overworld', chunkX: 12, chunkZ: -4 });
    expect(merged[0].data.symbol).toBe('!');
    expect(merged[0].data).not.toHaveProperty('colorNote');
  });

  it('encodes battle-chunk meta requests directly from structured refs', () => {
    const envelope = fromBinary(WireEnvelopeSchema, new Uint8Array(codec.encode(buildBattleChunkMetaRequest([
      { dimension: 'minecraft:overworld', chunkX: -12, chunkZ: 34 },
      { dimension: 'minecraft:the_nether', chunkX: 7, chunkZ: -8 },
    ]))));
    expect(envelope.payload.case).toBe('battleChunkMetaRequest');
    if (envelope.payload.case !== 'battleChunkMetaRequest') return;
    expect(envelope.payload.value.battleChunks.map((ref) => ({
      dimension: ref.dimension,
      chunkX: ref.coord?.chunkX,
      chunkZ: ref.coord?.chunkZ,
    }))).toEqual([
      { dimension: 'minecraft:overworld', chunkX: -12, chunkZ: 34 },
      { dimension: 'minecraft:the_nether', chunkX: 7, chunkZ: -8 },
    ]);
  });

  it('coalesces battle-chunk changes by structured identity', () => {
    const emptyFlags = () => ({
      players: false, entities: false, waypoints: false, battleChunks: false,
      lastSeenPlayers: false, playerMarks: false, tabHistory: false,
      tabState: false, connections: false,
    });
    const emptyIds = () => ({
      players: [], entities: [], waypoints: [], battleChunks: [],
      lastSeenPlayers: [], playerMarks: [], tabHistory: [],
      tabState: [], connections: [],
    });
    const firstRef = { dimension: 'minecraft:overworld', chunkX: -12, chunkZ: 34 };
    const secondRef = { dimension: 'minecraft:the_nether', chunkX: 7, chunkZ: -8 };
    const first: SnapshotChangeSet = {
      kind: 'patch',
      dirtyScopes: { ...emptyFlags(), battleChunks: true },
      upsertIds: { ...emptyIds(), battleChunks: [firstRef] },
      deleteIds: emptyIds(),
      hasWorldRenderImpact: true,
      perf: { decodeMs: 0, mergeMs: 0 },
    };
    const second: SnapshotChangeSet = {
      kind: 'patch',
      dirtyScopes: { ...emptyFlags(), battleChunks: true },
      upsertIds: { ...emptyIds(), battleChunks: [secondRef] },
      deleteIds: { ...emptyIds(), battleChunks: [firstRef] },
      hasWorldRenderImpact: true,
      perf: { decodeMs: 0, mergeMs: 0 },
    };
    const merged = mergeSnapshotChangeSets(first, second);
    expect(merged.upsertIds.battleChunks).toEqual([secondRef]);
    expect(merged.deleteIds.battleChunks).toEqual([firstRef]);
  });

  it('reuses an unchanged scope cache and mutates only explicitly patched nodes', () => {
    const base = {
      first: { x: 1, untouched: true },
      second: { x: 2 },
    };
    expect(applyScopePatchMap(base, undefined)).toBe(base);
    const merged = applyScopePatchMap(base, { upsert: { first: { x: 3 } } }) as typeof base;
    expect(merged).toBe(base);
    expect(merged.first).toEqual({ x: 3, untouched: true });
    expect(merged.second).toBe(base.second);
  });

  it('coalesces per-frame changes with last operation wins and a dedicated history scope', () => {
    const emptyFlags = () => ({
      players: false, entities: false, waypoints: false, battleChunks: false,
      lastSeenPlayers: false, playerMarks: false, tabHistory: false,
      tabState: false, connections: false,
    });
    const emptyIds = () => ({
      players: [], entities: [], waypoints: [], battleChunks: [],
      lastSeenPlayers: [], playerMarks: [], tabHistory: [],
      tabState: [], connections: [],
    });
    const first: SnapshotChangeSet = {
      kind: 'patch',
      dirtyScopes: { ...emptyFlags(), players: true, tabHistory: true },
      upsertIds: { ...emptyIds(), players: ['alice'], tabHistory: ['old'] },
      deleteIds: emptyIds(),
      hasWorldRenderImpact: true,
      perf: { decodeMs: 1, mergeMs: 2 },
    };
    const second: SnapshotChangeSet = {
      kind: 'patch',
      dirtyScopes: { ...emptyFlags(), players: true, tabHistory: true },
      upsertIds: { ...emptyIds(), players: ['bob'], tabHistory: ['new'] },
      deleteIds: { ...emptyIds(), players: ['alice'], tabHistory: ['old'] },
      hasWorldRenderImpact: true,
      perf: { decodeMs: 3, mergeMs: 4 },
    };
    const merged = mergeSnapshotChangeSets(first, second);
    expect(merged.upsertIds.players).toEqual(['bob']);
    expect(merged.deleteIds.players).toEqual(['alice']);
    expect(merged.upsertIds.tabHistory).toEqual(['new']);
    expect(merged.deleteIds.tabHistory).toEqual(['old']);
    expect(merged.perf).toEqual({ decodeMs: 4, mergeMs: 6 });
  });
});

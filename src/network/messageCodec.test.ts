import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { applyScopePatchMap, shouldResyncForScopeMissingBaseline } from '../utils/overlayUtils';
import { mergeSnapshotChangeSets, type SnapshotChangeSet } from './wsClient';
import { ProtobufNetworkMessageCodec } from './messageCodec';
import { buildTabHistoryLookupRequest, buildWebMapHandshake } from './networkSchemas';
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
  WireChannel,
  WireEnvelopeSchema,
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

describe('0.7.0 protobuf protocol', () => {
  it('sends protocol 0.7.0 in the real binary web-map handshake', () => {
    const binary = codec.encode(buildWebMapHandshake('test-room'));
    const envelope = fromBinary(WireEnvelopeSchema, new Uint8Array(binary));

    expect(envelope.payload.case).toBe('webMapHandshakeRequest');
    if (envelope.payload.case !== 'webMapHandshakeRequest') return;
    expect(envelope.payload.value.networkProtocolVersion).toBe('0.7.0');
    expect(envelope.payload.value.roomCode).toBe('test-room');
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
          clearFields: ['playerName'],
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

  it('applies clear_fields through the battle-chunk synthetic-id path', () => {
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
    const chunkId = 'minecraft:overworld|12|-4';

    expect(packet.battleChunks.upsert[chunkId]).toMatchObject({
      dimension: 'minecraft:overworld',
      chunkX: 12,
      chunkZ: -4,
      symbol: '!',
      colorRaw: '#ff0000',
      colorNote: null,
    });

    const base = {
      [chunkId]: {
        dimension: 'minecraft:overworld',
        chunkX: 12,
        chunkZ: -4,
        symbol: '?',
        colorRaw: '#00ff00',
        colorNote: 'legacy',
      },
    };
    expect(shouldResyncForScopeMissingBaseline(
      base,
      packet.battleChunks,
      ['chunkX', 'chunkZ', 'dimension', 'colorRaw'],
    )).toBe(false);
    const merged = applyScopePatchMap(
      base,
      packet.battleChunks,
      ['chunkX', 'chunkZ', 'dimension', 'colorRaw'],
    ) as any;
    expect(merged[chunkId].symbol).toBe('!');
    expect(merged[chunkId]).not.toHaveProperty('colorNote');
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

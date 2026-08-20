import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import { applyScopePatchMap, shouldResyncForScopeMissingBaseline } from '../utils/overlayUtils';
import { ProtobufNetworkMessageCodec } from './messageCodec';
import { buildWebMapHandshake } from './networkSchemas';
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

describe('0.6.5 clear_fields protocol', () => {
  it('sends protocol 0.6.5 in the real binary web-map handshake', () => {
    const binary = codec.encode(buildWebMapHandshake('test-room'));
    const envelope = fromBinary(WireEnvelopeSchema, new Uint8Array(binary));

    expect(envelope.payload.case).toBe('webMapHandshakeRequest');
    if (envelope.payload.case !== 'webMapHandshakeRequest') return;
    expect(envelope.payload.value.networkProtocolVersion).toBe('0.6.5');
    expect(envelope.payload.value.roomCode).toBe('test-room');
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
});

import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HandshakeAckSchema,
  PatchSchema,
  TabHistoryCapabilitiesSchema,
  TabHistoryDigestSchema,
  TabHistoryEntrySchema,
  TabHistoryHeadSchema,
  TabHistoryLookupChunkSchema,
  TabHistoryLookupResultSchema,
  TabHistorySyncChunkSchema,
  TabHistorySyncMode,
  TabPlayerEntrySchema,
  WireChannel,
  WireEnvelopeSchema,
} from './proto/teamviewer/v1/teamviewer_pb';
import { createWebMapWsClient, type SnapshotChangeSet } from './wsClient';

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  binaryType = '';
  sent: Array<ArrayBuffer | Uint8Array> = [];
  onopen: null | (() => void) = null;
  onmessage: null | ((event: { data: ArrayBuffer | Uint8Array }) => Promise<void> | void) = null;
  onerror: null | ((event: any) => void) = null;
  onclose: null | ((event: any) => void) = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: ArrayBuffer | Uint8Array) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
  }

  async receive(data: Uint8Array) {
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    await this.onmessage?.({ data: buffer });
  }
}

function inbound(caseName: string, value: any) {
  return toBinary(WireEnvelopeSchema, create(WireEnvelopeSchema, {
    channel: WireChannel.WEB_MAP,
    payload: { case: caseName as any, value },
  }));
}

function decodedOutbound(socket: FakeWebSocket, caseName: string) {
  return socket.sent
    .map((data) => fromBinary(WireEnvelopeSchema, new Uint8Array(data)))
    .filter((envelope) => envelope.payload.case === caseName);
}

function emptyDigest() {
  return Uint8Array.from('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    .match(/../g)!
    .map((hex) => Number.parseInt(hex, 16)));
}

function createClient(mode: 'full' | 'on_demand', changes: SnapshotChangeSet[] = []) {
  const client = createWebMapWsClient({
    getConfig: () => ({
      SERVER_URL: 'ws://example.test/web-map/ws',
      ROOM_CODE: 'room',
      RECONNECT_INTERVAL_MS: 60_000,
      TAB_HISTORY_SYNC_MODE: mode,
    }),
    onSnapshotChanged: (_snapshot, changeSet) => changes.push(changeSet),
    onAckMessage: () => {},
    onWsStatusChanged: () => {},
  });
  client.connect();
  const socket = FakeWebSocket.instances.at(-1)!;
  socket.onopen?.();
  return { client, socket };
}

async function handshake(socket: FakeWebSocket, maxLookupSelectors = 128) {
  await socket.receive(inbound('handshakeAck', create(HandshakeAckSchema, {
    ready: true,
    networkProtocolVersion: '0.7.0',
    tabHistory: create(TabHistoryCapabilitiesSchema, {
      supported: true,
      maxChunkEntries: 256,
      defaultChunkEntries: 256,
      maxLookupSelectors,
      syncModes: [TabHistorySyncMode.FULL, TabHistorySyncMode.DELTA],
    }),
  })));
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWebSocket.instances.length = 0;
  FakeWebTransport.instances.length = 0;
});

describe('Tab history update storm control', () => {
  it('keeps one sync in flight while repeated digests announce the same head', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { socket } = createClient('full');
    await handshake(socket);
    const digest = emptyDigest();
    const head = create(TabHistoryHeadSchema, { revision: 1n, digestSha256: digest, recordCount: 0 });

    for (let index = 0; index < 100; index += 1) {
      await socket.receive(inbound('tabHistoryDigest', create(TabHistoryDigestSchema, { head })));
    }
    const requests = decodedOutbound(socket, 'tabHistorySyncRequest');
    expect(requests).toHaveLength(1);
    const requestId = (requests[0].payload as any).value.requestId;

    await socket.receive(inbound('tabHistorySyncChunk', create(TabHistorySyncChunkSchema, {
      requestId,
      mode: TabHistorySyncMode.FULL,
      head,
      chunkIndex: 0,
      chunkCount: 1,
      final: true,
    })));
    await Promise.resolve();
    expect(decodedOutbound(socket, 'tabHistorySyncRequest')).toHaveLength(1);
  });

  it('respects lookup capabilities and sends at most one lookup request at a time', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { client, socket } = createClient('on_demand');
    await handshake(socket, 64);
    const selectors = Array.from({ length: 1000 }, (_, index) => ({
      uuid: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`,
    }));
    expect(client.requestTabHistory(selectors)).toBe(true);
    let requests = decodedOutbound(socket, 'tabHistoryLookupRequest');
    expect(requests).toHaveLength(1);
    expect((requests[0].payload as any).value.selectors).toHaveLength(64);

    const requestId = (requests[0].payload as any).value.requestId;
    await socket.receive(inbound('tabHistoryLookupChunk', create(TabHistoryLookupChunkSchema, {
      requestId,
      chunkIndex: 0,
      chunkCount: 1,
      final: true,
    })));
    requests = decodedOutbound(socket, 'tabHistoryLookupRequest');
    expect(requests).toHaveLength(2);
  });

  it('stages lookup chunks and publishes one dedicated history change only after final', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const changes: SnapshotChangeSet[] = [];
    const { client, socket } = createClient('on_demand', changes);
    await handshake(socket);
    const uuid = '12345678-1234-5678-9234-567812345678';
    client.requestTabHistory([{ uuid }]);
    const request = decodedOutbound(socket, 'tabHistoryLookupRequest')[0];
    const requestId = (request.payload as any).value.requestId;
    const entry = create(TabHistoryEntrySchema, {
      player: create(TabPlayerEntrySchema, { uuid, name: 'Player' }),
      revision: 1n,
      etagSha256: new Uint8Array(32),
    });

    await socket.receive(inbound('tabHistoryLookupChunk', create(TabHistoryLookupChunkSchema, {
      requestId,
      results: [create(TabHistoryLookupResultSchema, { selectorIndex: 0, entries: [entry] })],
      chunkIndex: 0,
      chunkCount: 2,
      final: false,
    })));
    expect(changes).toHaveLength(0);

    await socket.receive(inbound('tabHistoryLookupChunk', create(TabHistoryLookupChunkSchema, {
      requestId,
      chunkIndex: 1,
      chunkCount: 2,
      final: true,
    })));
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(changes).toHaveLength(1);
    expect(changes[0].dirtyScopes.tabHistory).toBe(true);
    expect(changes[0].dirtyScopes.tabState).toBe(false);
    expect(changes[0].upsertIds.tabHistory).toEqual([uuid]);
  });
});

describe('Reconnect race against stale transport events', () => {
  it('keeps the new session when the replaced transport closes late', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { client, socket } = createClient('full');
    await handshake(socket);
    expect(client.isWsOpen()).toBe(true);

    // reconnect():旧适配器被 close,新会话立即建立;旧 socket 的 onClose
    // 事件随后才异步到达(生产中为 WT closeSession 的 setTimeout 0 回放)
    client.reconnect();
    const replacement = FakeWebSocket.instances.at(-1)!;
    replacement.onopen?.();
    expect(client.isWsOpen()).toBe(true);

    socket.onclose?.({ code: 1000, reason: '', wasClean: true });
    expect(client.isWsOpen()).toBe(true);

    // 新会话照常工作:握手 ack 后命令通道可用
    await handshake(replacement);
    replacement.onclose?.({ code: 1006, reason: '', wasClean: false });
    expect(client.isWsOpen()).toBe(false);
  });
});

class FakeWebTransport {
  static instances: FakeWebTransport[] = [];
  ready = Promise.resolve();
  closed = new Promise<never>(() => {});
  state!: ReadableStreamDefaultController<Uint8Array>;
  movement!: ReadableStreamDefaultController<Uint8Array>;
  incomingUnidirectionalStreams = new ReadableStream({
    start: (controller) => controller.enqueue(new ReadableStream<Uint8Array>({
      start: (state) => { this.state = state; },
    })),
  });
  datagrams = {
    readable: new ReadableStream<Uint8Array>({
      start: (movement) => { this.movement = movement; },
    }),
  };

  async receive(payload: Uint8Array, unreliable = false) {
    if (unreliable) {
      this.movement.enqueue(payload);
    } else {
      expect(payload.length).toBeLessThan(128);
      this.state.enqueue(new Uint8Array([payload.length, ...payload]));
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  constructor(public url: string, public options: { protocols: string[] }) {
    FakeWebTransport.instances.push(this);
  }

  async createBidirectionalStream() {
    return {
      readable: { getReader: () => ({ read: () => new Promise<never>(() => {}) }) },
      writable: { getWriter: () => ({ write: async () => {}, closed: Promise.resolve() }) },
    };
  }

  close() {}
}

describe('Transport is chosen by the server URL prefix', () => {
  it('dials WebTransport when the server URL starts with https', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const client = createWebMapWsClient({
      getConfig: () => ({
        SERVER_URL: 'https://example.test/web-map/wt',
        ROOM_CODE: 'room',
        RECONNECT_INTERVAL_MS: 60_000,
        TAB_HISTORY_SYNC_MODE: 'full',
      }),
      onSnapshotChanged: () => {},
      onAckMessage: () => {},
      onWsStatusChanged: () => {},
    });
    client.connect();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(FakeWebTransport.instances).toHaveLength(1);
    // 快照首选项拼进 query(wasm 未就绪 → zstd),不建任何 WebSocket
    expect(FakeWebTransport.instances[0].url).toBe('https://example.test/web-map/wt?suite=zstd');
    expect(FakeWebTransport.instances[0].options.protocols).toEqual(['teamviewrelay.zstd.v1', 'teamviewrelay.plain.v1']);
    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(client.isWsOpen()).toBe(true);
  });

  it('orders each player across WebTransport streams and datagrams', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const client = createWebMapWsClient({
      getConfig: () => ({ SERVER_URL: 'https://example.test/web-map/wt?suite=plain', ROOM_CODE: 'room' }),
      onSnapshotChanged: () => {},
      onAckMessage: () => {},
      onWsStatusChanged: () => {},
    });
    client.connect();
    try {
      const socket = FakeWebTransport.instances[0];
      await socket.receive(inbound('handshakeAck', create(HandshakeAckSchema, {
        ready: true,
        networkProtocolVersion: '0.9.0',
      })));
      const position = (id: string, x: number, serverTime?: number) => inbound('patch', create(PatchSchema, {
        serverTime,
        players: { upsert: [{ id, data: { x, y: 64, z: 0, dimension: 'overworld' } }] },
      }));
      await socket.receive(position('a', 1, 1));
      await socket.receive(position('b', 1, 2));
      await socket.receive(position('a', 20, 20), true);
      await socket.receive(position('b', 30, 20), true);
      await socket.receive(position('a', 10, 10), true);
      await socket.receive(position('a', 99, 20), true);
      await socket.receive(position('a', 15, 15));
      expect(client.getSnapshot().players.a).toMatchObject({ x: 20 });
      expect(client.getSnapshot().players.b).toMatchObject({ x: 30 });

      await socket.receive(position('a', 40, 40), true);
      await socket.receive(inbound('patch', create(PatchSchema, {
        serverTime: 25,
        players: { delete: ['a'] },
      })));
      await socket.receive(position('a', 21, 21), true);
      expect(client.getSnapshot().players.a).toBeUndefined();
      await socket.receive(position('a', 30, 30));
      await socket.receive(position('a', 21, 21), true);
      expect(client.getSnapshot().players.a).toMatchObject({ x: 30 });
      await socket.receive(position('a', 40, 40), true);
      expect(client.getSnapshot().players.a).toMatchObject({ x: 40 });
      await socket.receive(position('b', 41), true);
      expect(client.getSnapshot().players.b).toMatchObject({ x: 41 });
    } finally {
      client.cleanup();
    }
  });

  it('stays on WebSocket when the server URL starts with ws', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const { socket } = createClient('full');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebTransport.instances).toHaveLength(0);
    expect(socket.url).toBe('ws://example.test/web-map/ws');
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWebTransportAdapter,
  createWebSocketTransport,
  supportsWebTransport,
  type WebMapTransportEvents,
} from './transports';

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  binaryType = '';
  sent: Uint8Array[] = [];
  onopen: null | (() => void) = null;
  onmessage: null | ((event: { data: Uint8Array }) => void) = null;
  onerror: null | ((event: any) => void) = null;
  onclose: null | ((event: any) => void) = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: Uint8Array) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
  }
}

function events() {
  const log: string[] = [];
  const value: WebMapTransportEvents = {
    onOpen: () => log.push('open'),
    onMessage: (data) => log.push(`message:${new TextDecoder().decode(data)}`),
    onError: (message) => log.push(`error:${message}`),
    onClose: (details) => log.push(`close:${details.code}:${details.reason}`),
  };
  return value;
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWebSocket.instances.length = 0;
  FakeWebTransport.instances.length = 0;
  FakeWebTransport.datagramControllers.length = 0;
  FakeWebTransport.datagramReaderCalls = 0;
});

class FakeWebTransport {
  static instances: FakeWebTransport[] = [];
  static datagramControllers: ReadableStreamDefaultController<Uint8Array>[] = [];
  static datagramReaderCalls = 0;
  ready = Promise.resolve();
  closed = new Promise<never>(() => {});
  datagrams: { readable: ReadableStream<Uint8Array> };
  incomingUnidirectionalStreams: ReadableStream<unknown>;

  constructor(public url: string) {
    FakeWebTransport.instances.push(this);
    const readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        FakeWebTransport.datagramControllers.push(controller);
      },
    });
    const originalGetReader = readable.getReader.bind(readable);
    (readable as unknown as { getReader: () => ReadableStreamDefaultReader<Uint8Array> }).getReader =
      () => {
        FakeWebTransport.datagramReaderCalls += 1;
        return originalGetReader();
      };
    this.datagrams = { readable };
    this.incomingUnidirectionalStreams = new ReadableStream({ start() {} });
  }

  async createBidirectionalStream() {
    return {
      writable: {
        getWriter: () => ({
          closed: new Promise<never>(() => {}),
          write: () => Promise.resolve(),
          releaseLock: () => {},
        }),
      },
    };
  }

  close() {}
}

function encodeFrame(payload: string) {
  const body = new TextEncoder().encode(payload);
  const chunk = new Uint8Array(4 + body.length);
  new DataView(chunk.buffer).setUint32(0, body.length);
  chunk.set(body, 4);
  return chunk;
}

describe('Web map transports', () => {
  it('keeps WebSocket messages as framing-free protobuf payloads', () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const socketEvents = events();
    const transport = createWebSocketTransport('wss://example.test/web-map/ws', socketEvents);
    transport.socket?.onopen?.();
    const payload = new TextEncoder().encode('hello');
    expect(transport.send(payload)).toBe(true);
    expect(transport.socket?.sent[0]).toEqual(payload);
  });

  it('normalizes only valid HTTPS WebTransport URLs', async () => {
    const { normalizeWebTransportUrl } = await import('../utils/overlayUtils');
    expect(normalizeWebTransportUrl('http://example.test/web-map/wt')).toBe('');
    expect(normalizeWebTransportUrl('https://example.test:8766/web-map/wt')).toBe(
      'https://example.test:8766/web-map/wt',
    );
  });

  it('closes immediately when WebTransport is unavailable and does not fall back', async () => {
    vi.stubGlobal('WebTransport', undefined);
    expect(supportsWebTransport()).toBe(false);
    const socketEvents = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport.state).toBe('closed');
    expect(transport.send(new Uint8Array([1]))).toBe(false);
    expect(socketEvents).toBeDefined();
  });

  it('delivers WebTransport datagrams through onUnreliableMessage without touching the reliable path', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const log: string[] = [];
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', {
      onOpen: () => log.push('open'),
      onMessage: (data) => log.push(`reliable:${new TextDecoder().decode(data)}`),
      onError: (message) => log.push(`error:${message}`),
      onClose: (details) => log.push(`close:${details.code}:${details.reason}`),
      onUnreliableMessage: (data) => log.push(`unreliable:${new TextDecoder().decode(data)}`),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport.state).toBe('open');

    const controller = FakeWebTransport.datagramControllers[0];
    expect(controller).toBeDefined();
    controller.enqueue(encodeFrame('move-1'));
    controller.enqueue(encodeFrame('move-2'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(log).toContain('open');
    expect(log).toContain('unreliable:move-1');
    expect(log).toContain('unreliable:move-2');
    expect(log.some((entry) => entry.startsWith('reliable:'))).toBe(false);
    expect(log.some((entry) => entry.startsWith('error:'))).toBe(false);
    expect(FakeWebTransport.datagramReaderCalls).toBe(1);
  });

  it('skips the datagram reader when onUnreliableMessage is not subscribed', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const socketEvents = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transport.state).toBe('open');
    // 未订阅不可靠回调时不启动 datagram 读循环
    expect(FakeWebTransport.datagramReaderCalls).toBe(0);
  });
});

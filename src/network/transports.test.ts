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
});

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
});

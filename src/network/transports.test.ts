import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWebTransportAdapter,
  createWebSocketTransport,
  SUBPROTOCOL_PLAIN,
  SUBPROTOCOL_ZSTD,
  supportsWebTransport,
  type WebMapTransportEvents,
} from './transports';

const text = (value: string) => new TextEncoder().encode(value);
const decode = (data: Uint8Array) => new TextDecoder().decode(data);

function varintBytes(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  bytes.push(rest);
  return bytes;
}

function encodeFrame(payload: string | Uint8Array): Uint8Array {
  const body = typeof payload === 'string' ? text(payload) : payload;
  return new Uint8Array([...varintBytes(body.length), ...body]);
}

function fromBase64(blob: string): Uint8Array {
  return Uint8Array.from(atob(blob), (character) => character.charCodeAt(0));
}

function flushAsync() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// zstd fixture:python zstandard 生成,与后端压缩模型一致。STREAM_* 是一条
// 持久压缩上下文按 envelope flush 出的三段压缩块(合起来是同一条连续 zstd
// 流,后两段无 magic,依赖首段建立的上下文);DG_* 是两个互不共享上下文的
// 自包含独立单帧(datagram 语义);BIG_* 是单条 1200 字节 envelope 的 flush 块
// (供任意中间切开喂入,验证跨 push 连续解压)。
const STREAM_TEXTS = [
  'snapshot:players{alice,bob,charlie};chunks(0,0)(0,1)(1,0);digest:aa11',
  'snapshot:players{alice,bob,charlie};chunks(0,0)(0,1)(1,0);digest:bb22',
  'snapshot:players{dave,eve};chunks(1,1)(2,0);digest:cc33',
];
const STREAM_CHUNKS = [
  'KLUv/QBYKAIAc25hcHNob3Q6cGxheWVyc3thbGljZSxib2IsY2hhcmxpZX07Y2h1bmtzKDAsMCkoMCwxKSgxLDApO2RpZ2VzdDphYTEx',
  'XAAAIGJiMjIBAEakAAQ=',
  '7AAAkHNkYXZlLGV2MSwxKSgyY2MzMwMAf5hCMJsh4Ao=',
].map(fromBase64);
const DG_TEXT = 'movement:players{alice:(100.5,64.0,200.25),bob:(101.0,64.0,201.0)}';
const DG_FRAMES = [
  'KLUv/SBCEQIAbW92ZW1lbnQ6cGxheWVyc3thbGljZTooMTAwLjUsNjQuMCwyMDAuMjUpLGJvYjooMTAxLjAsNjQuMCwyMDEuMCl9',
  'KLUv/SBCEQIAbW92ZW1lbnQ6cGxheWVyc3thbGljZTooMTAwLjUsNjQuMCwyMDAuMjUpLGJvYjooMTAxLjAsNjQuMCwyMDEuMCl9',
].map(fromBase64);
const BIG_TEXT =
  'battle-chunk-state:revision=42;cells=vvvvvvvvvvvvvvvvvvvvvv;'.repeat(20).slice(0, 1200);
const BIG_CHUNK = fromBase64('KLUv/QBYlAEAdAJiYXR0bGUtY2h1bmstc3RhdGU6cmV2aXNpb249NDI7Y2VsbHM9djsCAHF89Qt/4Ak=');

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = FakeWebSocket.OPEN;
  binaryType = '';
  sent: Uint8Array[] = [];
  protocol = '';
  offeredProtocols: string | string[] | undefined;
  onopen: null | (() => void) = null;
  onmessage: null | ((event: { data: Uint8Array }) => void) = null;
  onerror: null | ((event: any) => void) = null;
  onclose: null | ((event: any) => void) = null;

  constructor(public url: string, protocols?: string | string[]) {
    FakeWebSocket.instances.push(this);
    this.offeredProtocols = protocols;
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
    onMessage: (data) => log.push(`message:${decode(data)}`),
    onError: (message) => log.push(`error:${message}`),
    onClose: (details) => log.push(`close:${details.code}:${details.reason}`),
  };
  return { log, events: value };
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
  protocol = '';
  offeredProtocols: string[] | undefined;
  controlWrites: Uint8Array[] = [];
  stateStreamController: ReadableStreamDefaultController<Uint8Array>;
  incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
  datagrams: { readable: ReadableStream<Uint8Array> };

  constructor(public url: string, options?: { protocols?: string[] }) {
    FakeWebTransport.instances.push(this);
    this.offeredProtocols = options?.protocols;
    const controllers: ReadableStreamDefaultController<Uint8Array>[] = [];
    const stateStream = new ReadableStream<Uint8Array>({
      start: (controller) => controllers.push(controller),
    });
    this.stateStreamController = controllers[0];
    this.incomingUnidirectionalStreams = new ReadableStream({
      start: (controller) => controller.enqueue(stateStream),
    });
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
  }

  async createBidirectionalStream() {
    const writes = this.controlWrites;
    return {
      writable: {
        getWriter: () => ({
          closed: new Promise<never>(() => {}),
          write: (chunk: Uint8Array) => {
            writes.push(chunk);
            return Promise.resolve();
          },
          releaseLock: () => {},
        }),
      },
    };
  }

  close() {}
}

describe('Web map transports', () => {
  it('offers teamviewrelay subprotocols and keeps un-negotiated WebSocket messages framing-free', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { log, events: socketEvents } = events();
    const transport = createWebSocketTransport('wss://example.test/web-map/ws', socketEvents);
    expect(transport.socket?.offeredProtocols).toEqual([SUBPROTOCOL_ZSTD, SUBPROTOCOL_PLAIN]);
    transport.socket?.onopen?.();
    const payload = text('hello');
    expect(transport.send(payload)).toBe(true);
    expect(transport.socket?.sent[0]).toEqual(payload);
    // 无回执(旧服务端/未协商)= plain:消息原样透传,不解压也不分帧
    transport.socket?.onmessage?.({ data: text('plain-envelope') });
    await flushAsync();
    expect(log).toContain('message:plain-envelope');
  });

  it('decompresses negotiated zstd WebSocket stream messages in order', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { log, events: socketEvents } = events();
    const transport = createWebSocketTransport('wss://example.test/web-map/ws', socketEvents);
    transport.socket!.protocol = SUBPROTOCOL_ZSTD;
    transport.socket?.onopen?.();
    // 三段 flush 块 = 三条 binary 消息;后两段依赖首段建立的压缩上下文
    for (const chunk of STREAM_CHUNKS) transport.socket?.onmessage?.({ data: chunk });
    await flushAsync();
    expect(log).toEqual(['open', ...STREAM_TEXTS.map((value) => `message:${value}`)]);
    // 上行仍为 plain envelope,不做压缩
    expect(transport.send(text('uplink'))).toBe(true);
    expect(transport.socket?.sent[0]).toEqual(text('uplink'));
  });

  it('decodes zstd WebSocket messages split at arbitrary byte boundaries', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { log, events: socketEvents } = events();
    const transport = createWebSocketTransport('wss://example.test/web-map/ws', socketEvents);
    transport.socket!.protocol = SUBPROTOCOL_ZSTD;
    transport.socket?.onopen?.();
    const whole = BIG_CHUNK;
    for (const slice of [whole.subarray(0, 1), whole.subarray(1, 17), whole.subarray(17, 40), whole.subarray(40)]) {
      transport.socket?.onmessage?.({ data: slice });
    }
    await flushAsync();
    expect(log).toEqual(['open', `message:${BIG_TEXT}`]);
  });

  it('closes the socket when a negotiated zstd WebSocket message fails to decode', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { log, events: socketEvents } = events();
    const transport = createWebSocketTransport('wss://example.test/web-map/ws', socketEvents);
    transport.socket!.protocol = SUBPROTOCOL_ZSTD;
    transport.socket?.onopen?.();
    // fzstd 凑不足 18 字节前只缓冲不报错,垃圾需给足长度才触发解析失败
    transport.socket?.onmessage?.({ data: new Uint8Array(32).fill(0x51) });
    await flushAsync();
    expect(log.some((entry) => entry.startsWith('error:'))).toBe(true);
    expect(transport.socket?.readyState).toBe(3);
  });

  it('passes plain-echo WebSocket messages through without decompression', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const { log, events: socketEvents } = events();
    const transport = createWebSocketTransport('wss://example.test/web-map/ws', socketEvents);
    transport.socket!.protocol = SUBPROTOCOL_PLAIN;
    transport.socket?.onopen?.();
    // plain 套下 zstd 压缩块不该出现;原样透传字节本身
    transport.socket?.onmessage?.({ data: STREAM_CHUNKS[0] });
    await flushAsync();
    expect(log).toEqual(['open', `message:${decode(STREAM_CHUNKS[0])}`]);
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
    const { events: socketEvents } = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();
    expect(transport.state).toBe('closed');
    expect(transport.send(new Uint8Array([1]))).toBe(false);
    expect(socketEvents).toBeDefined();
  });

  it('negotiates zstd on WebTransport and decodes stream frames and datagram frames', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const { log, events: socketEvents } = events();
    socketEvents.onUnreliableMessage = (data) => log.push(`unreliable:${decode(data)}`);
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    // ready 在下一个微任务才 resolve:同步置好回执协议再等 tick
    FakeWebTransport.instances[0].protocol = SUBPROTOCOL_ZSTD;
    await flushAsync();
    expect(transport.state).toBe('open');
    expect(FakeWebTransport.instances[0].offeredProtocols).toEqual([
      SUBPROTOCOL_ZSTD,
      SUBPROTOCOL_PLAIN,
    ]);

    // 可靠流:连续 zstd 流的两段 flush 块,varint 分帧可选(此处整块一帧)
    const controller = FakeWebTransport.instances[0].stateStreamController;
    controller.enqueue(encodeFrame(STREAM_CHUNKS[0]));
    controller.enqueue(encodeFrame(STREAM_CHUNKS[1]));
    await flushAsync();
    expect(log).toContain(`message:${STREAM_TEXTS[0]}`);
    expect(log).toContain(`message:${STREAM_TEXTS[1]}`);

    // datagram:自包含独立单帧,逐条解压;相同明文各自压缩证明无共享上下文
    const datagramController = FakeWebTransport.datagramControllers[0];
    datagramController.enqueue(DG_FRAMES[0]);
    datagramController.enqueue(DG_FRAMES[1]);
    // 损坏帧按丢帧处理:不产生 error,会话不动
    datagramController.enqueue(new Uint8Array([9, 9, 9]));
    await flushAsync();
    expect(log.filter((entry) => entry === `unreliable:${DG_TEXT}`)).toHaveLength(2);
    expect(log.some((entry) => entry.startsWith('error:'))).toBe(false);
  });

  it('delivers WebTransport datagrams verbatim without negotiation framing', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const log: string[] = [];
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', {
      onOpen: () => log.push('open'),
      onMessage: (data) => log.push(`reliable:${decode(data)}`),
      onError: (message) => log.push(`error:${message}`),
      onClose: (details) => log.push(`close:${details.code}:${details.reason}`),
      onUnreliableMessage: (data) => log.push(`unreliable:${decode(data)}`),
    });
    await flushAsync();
    expect(transport.state).toBe('open');

    // datagram 自带报文边界(alpha.5 起):裸 envelope,无任何长度前缀
    const controller = FakeWebTransport.datagramControllers[0];
    expect(controller).toBeDefined();
    controller.enqueue(text('move-1'));
    controller.enqueue(text('move-2'));
    await flushAsync();

    expect(log).toContain('open');
    expect(log).toContain('unreliable:move-1');
    expect(log).toContain('unreliable:move-2');
    expect(log.some((entry) => entry.startsWith('reliable:'))).toBe(false);
    expect(log.some((entry) => entry.startsWith('error:'))).toBe(false);
    expect(FakeWebTransport.datagramReaderCalls).toBe(1);
  });

  it('decodes varint-framed unidirectional stream chunks in order', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const { log, events: socketEvents } = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();
    expect(transport.state).toBe('open');

    const controller = FakeWebTransport.instances[0].stateStreamController;
    // 两帧拼接进同一段字节;第三帧头部跨段到达
    const double = new Uint8Array([...encodeFrame('alpha'), ...encodeFrame('beta')]);
    controller.enqueue(double);
    const gamma = encodeFrame('gamma');
    controller.enqueue(gamma.subarray(0, 2));
    controller.enqueue(gamma.subarray(2));
    await flushAsync();

    expect(log).toEqual(['open', 'message:alpha', 'message:beta', 'message:gamma']);
  });

  it('disconnects the session on an invalid varint frame header', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const { log, events: socketEvents } = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();

    const controller = FakeWebTransport.instances[0].stateStreamController;
    controller.enqueue(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
    await flushAsync();
    // close 事件经 setTimeout(0) 投递,再等一拍
    await flushAsync();

    expect(log).toContain('close:1006:state_stream_failed');
    expect(log.some((entry) => entry.startsWith('error:'))).toBe(true);
    expect(transport.state).toBe('closed');
  });

  it('frames the WebTransport control uplink with varint lengths and no compression', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const { events: socketEvents } = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    FakeWebTransport.instances[0].protocol = SUBPROTOCOL_ZSTD;
    await flushAsync();
    expect(transport.state).toBe('open');

    // 上行恒为 plain(压缩套单向语义):payload 原样 + varint 长度头
    expect(transport.send(text('ping'))).toBe(true);
    expect(FakeWebTransport.instances[0].controlWrites[0]).toEqual(encodeFrame('ping'));
  });

  it('skips the datagram reader when onUnreliableMessage is not subscribed', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    const { events: socketEvents } = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();
    expect(transport.state).toBe('open');
    // 未订阅不可靠回调时不启动 datagram 读循环
    expect(FakeWebTransport.datagramReaderCalls).toBe(0);
  });
});

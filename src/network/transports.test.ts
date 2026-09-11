import { afterEach, describe, expect, it, vi } from 'vitest';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import {
  createWebTransportAdapter,
  createWebSocketTransport,
  offeredProtocols,
  SUBPROTOCOL_PLAIN,
  SUBPROTOCOL_ZSTD,
  SUBPROTOCOL_ZSTD_DICT,
  suiteQueryValue,
  suiteFromWtUrl,
  supportsWebTransport,
  withSuiteQuery,
  type WebMapTransportEvents,
} from './transports';
import {
  DatagramDictOfferSchema,
  DatagramDictReadySchema,
  DoorControlFrameSchema,
} from './proto/teamviewer/door/v1/door_pb';
import { __resetWasmZstdForTests, __setWasmZstdForTests, type WasmZstd } from './zstdDict';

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
  FakeWebTransport.uniStreamControllers.length = 0;
  FakeWebTransport.outgoingUniWrites.length = 0;
  FakeWebTransport.outgoingUniStreamCount = 0;
  __resetWasmZstdForTests();
});

class FakeWebTransport {
  static instances: FakeWebTransport[] = [];
  static datagramControllers: ReadableStreamDefaultController<Uint8Array>[] = [];
  static datagramReaderCalls = 0;
  static uniStreamControllers: ReadableStreamDefaultController<ReadableStream<Uint8Array>>[] = [];
  static outgoingUniWrites: Uint8Array[] = [];
  static outgoingUniStreamCount = 0;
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
      start: (controller) => {
        FakeWebTransport.uniStreamControllers.push(controller);
        controller.enqueue(stateStream);
      },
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

  // transports.ts 按规范形状把返回值 cast 成 writer;测试桩直接给 writer 形状
  createUnidirectionalStream(): Promise<WritableStreamDefaultWriter<Uint8Array>> {
    FakeWebTransport.outgoingUniStreamCount += 1;
    const writes = FakeWebTransport.outgoingUniWrites;
    return Promise.resolve({
      write: (chunk: Uint8Array) => {
        writes.push(chunk);
        return Promise.resolve();
      },
      close: () => Promise.resolve(),
    } as WritableStreamDefaultWriter<Uint8Array>);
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
    // 装配按 URL 声明的套:Chromium 不暴露 WT-Protocol 回执(session.protocol
    // 恒空串),即便 Fake 模拟浏览器也保持空,适配器仍须按快照装 zstd 解码器
    await flushAsync();
    expect(transport.state).toBe('open');
    expect(FakeWebTransport.instances[0].protocol).toBe('');
    expect(FakeWebTransport.instances[0].url).toBe(
      'https://example.test/web-map/wt?suite=zstd',
    );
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
    // plain 装配仅经 URL 显式声明触发(手输调试/降级);URL 已带 suite= 时
    // 适配器原样尊重、不重复拼接
    const transport = createWebTransportAdapter('https://example.test/web-map/wt?suite=plain', {
      onOpen: () => log.push('open'),
      onMessage: (data) => log.push(`reliable:${decode(data)}`),
      onError: (message) => log.push(`error:${message}`),
      onClose: (details) => log.push(`close:${details.code}:${details.reason}`),
      onUnreliableMessage: (data) => log.push(`unreliable:${decode(data)}`),
    });
    await flushAsync();
    expect(transport.state).toBe('open');
    expect(FakeWebTransport.instances[0].url).toBe('https://example.test/web-map/wt?suite=plain');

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
    // plain 套:帧载荷即 envelope 本体,FrameDecoder 直通(无 zstd 解码层)
    const transport = createWebTransportAdapter('https://example.test/web-map/wt?suite=plain', socketEvents);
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

/** 注入桩 wasm zstd:装字典动作被记录,字典解码行为由 decode 参数控制。 */
function stubWasmZstd(decode: (data: Uint8Array) => Uint8Array | null): { installed: Uint8Array[] } {
  const installed: Uint8Array[] = [];
  const wasm: WasmZstd = {
    createDecompressionDict: (content) => {
      installed.push(content);
      return { content };
    },
    decompressUsingDict: decode,
  };
  __setWasmZstdForTests(wasm);
  return { installed };
}

/** 构造一条门控下行帧:[varint][DoorControlFrame{dictOffer}]。 */
function dictOfferFrame(dictionaryId: string, content: Uint8Array): Uint8Array {
  return encodeFrame(
    toBinary(
      DoorControlFrameSchema,
      create(DoorControlFrameSchema, {
        payload: {
          case: 'dictOffer',
          value: create(DatagramDictOfferSchema, { dictionaryId, content }),
        },
      }),
    ),
  );
}

/** 解出上行门控帧的 varint 长度头(测试载荷恒 < 128 字节,单字节头)。 */
function stripVarintHeader(frame: Uint8Array): Uint8Array {
  expect(frame[0]).toBeLessThan(0x80);
  return frame.subarray(1);
}

/** 向首个 FakeWebTransport 实例推入服务端第 2 条单向流(门控下行),
 * 返回该流的控制器以便追加帧。 */
function pushDoorStream(chunks: Uint8Array[]): ReadableStreamDefaultController<Uint8Array> {
  let doorController!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      doorController = controller;
      chunks.forEach((chunk) => controller.enqueue(chunk));
    },
  });
  FakeWebTransport.uniStreamControllers[0].enqueue(stream);
  return doorController;
}

describe('zstd-dict subprotocol (door-control stream + dict datagrams)', () => {
  it('maps suite tokens to query short names and appends the suite query', () => {
    // 三种模式的短名映射(与服务端 Suite::from_query_value 对齐)
    expect(suiteQueryValue(SUBPROTOCOL_ZSTD_DICT)).toBe('zstd-dict');
    expect(suiteQueryValue(SUBPROTOCOL_ZSTD)).toBe('zstd');
    expect(suiteQueryValue(SUBPROTOCOL_PLAIN)).toBe('plain');
    // URL 拼接:无 query 用 ?,已有 query 用 &;显式套与默认快照
    expect(withSuiteQuery('https://example.test/web-map/wt', SUBPROTOCOL_PLAIN)).toBe(
      'https://example.test/web-map/wt?suite=plain',
    );
    expect(withSuiteQuery('https://example.test/wt?room=x', SUBPROTOCOL_ZSTD_DICT)).toBe(
      'https://example.test/wt?room=x&suite=zstd-dict',
    );
    // 默认取建连瞬间候选首选项(wasm 未就绪 → zstd)
    expect(withSuiteQuery('https://example.test/web-map/wt')).toBe(
      'https://example.test/web-map/wt?suite=zstd',
    );
    // URL 已显式带 suite:原样尊重,不重复拼接
    expect(withSuiteQuery('https://example.test/wt?suite=plain', SUBPROTOCOL_ZSTD)).toBe(
      'https://example.test/wt?suite=plain',
    );
    // 装配从 URL 解析回套:三种模式;无参数/未知值默认 zstd-dict
    // (与服务端「不指定默认压缩率最高套」一致,两端读同一 URL)
    expect(suiteFromWtUrl('https://example.test/wt?suite=plain')).toBe(SUBPROTOCOL_PLAIN);
    expect(suiteFromWtUrl('https://example.test/wt?suite=zstd')).toBe(SUBPROTOCOL_ZSTD);
    expect(suiteFromWtUrl('https://example.test/wt?suite=zstd-dict&x=1')).toBe(SUBPROTOCOL_ZSTD_DICT);
    expect(suiteFromWtUrl('https://example.test/wt?room=x')).toBe(SUBPROTOCOL_ZSTD_DICT);
    expect(suiteFromWtUrl('https://example.test/wt?suite=bogus')).toBe(SUBPROTOCOL_ZSTD_DICT);
  });

  it('offers the dict subprotocol only when wasm zstd is ready and keeps WebSocket on the base list', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    expect(offeredProtocols()).toEqual([SUBPROTOCOL_ZSTD, SUBPROTOCOL_PLAIN]);

    stubWasmZstd(() => null);
    expect(offeredProtocols()).toEqual([
      SUBPROTOCOL_ZSTD_DICT,
      SUBPROTOCOL_ZSTD,
      SUBPROTOCOL_PLAIN,
    ]);

    // WS 候选恒为基线列表:无 datagram 通道,字典套无意义
    const { events: socketEvents } = events();
    createWebSocketTransport('wss://example.test/web-map/ws', socketEvents);
    expect(FakeWebSocket.instances[0].offeredProtocols).toEqual([
      SUBPROTOCOL_ZSTD,
      SUBPROTOCOL_PLAIN,
    ]);

    // WT 候选含字典套,且字典在最前(偏好序)
    createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    expect(FakeWebTransport.instances[0].offeredProtocols).toEqual([
      SUBPROTOCOL_ZSTD_DICT,
      SUBPROTOCOL_ZSTD,
      SUBPROTOCOL_PLAIN,
    ]);
  });

  it('installs the dictionary from the door-control stream and replies DictReady on the first client uni stream', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    stubWasmZstd(() => text('dict-decoded'));
    const { log, events: socketEvents } = events();
    socketEvents.onUnreliableMessage = (data) => log.push(`unreliable:${decode(data)}`);
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();
    expect(transport.state).toBe('open');

    // 服务端第 2 条单向流 = 门控下行:DictOffer → 装字典 → 回 ready
    const content = new Uint8Array([1, 2, 3, 4]);
    const doorController = pushDoorStream([dictOfferFrame('d1', content)]);
    await flushAsync();
    expect(transport.state).toBe('open');
    expect(FakeWebTransport.outgoingUniWrites).toHaveLength(1);
    const ready = fromBinary(DatagramDictReadySchema, stripVarintHeader(FakeWebTransport.outgoingUniWrites[0]));
    expect(ready.dictionaryId).toBe('d1');

    // 字典轮换:第 2 个 ready 写同一条门控上行流(绝不重开——客户端
    // 单向流第 2 条起一律违规)
    doorController.enqueue(dictOfferFrame('d2', new Uint8Array([5, 6])));
    await flushAsync();
    expect(FakeWebTransport.outgoingUniWrites).toHaveLength(2);
    expect(FakeWebTransport.outgoingUniStreamCount).toBe(1);
    expect(
      fromBinary(DatagramDictReadySchema, stripVarintHeader(FakeWebTransport.outgoingUniWrites[1])).dictionaryId,
    ).toBe('d2');

    // 激活后 datagram 走字典解码路径
    FakeWebTransport.datagramControllers[0].enqueue(text('compressed-with-dict'));
    await flushAsync();
    expect(log).toContain('unreliable:dict-decoded');
  });

  it('falls back to dictionary-free zstd frames while the dict decode fails (rotation grace)', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    stubWasmZstd(() => null);
    const { log, events: socketEvents } = events();
    socketEvents.onUnreliableMessage = (data) => log.push(`unreliable:${decode(data)}`);
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();

    // 字典已装并激活,但其解码恒失败(模拟轮换竞态下用错字典)
    pushDoorStream([dictOfferFrame('d1', new Uint8Array([9]))]);
    await flushAsync();
    expect(FakeWebTransport.outgoingUniWrites).toHaveLength(1);

    // 在途的无字典独立单帧仍能解出(回退 fzstd);垃圾帧按丢包静默丢弃
    const datagramController = FakeWebTransport.datagramControllers[0];
    datagramController.enqueue(DG_FRAMES[0]);
    datagramController.enqueue(new Uint8Array([9, 9, 9]));
    await flushAsync();
    expect(log.filter((entry) => entry === `unreliable:${DG_TEXT}`)).toHaveLength(1);
    expect(log.some((entry) => entry.startsWith('error:'))).toBe(false);
    expect(transport.state).toBe('open');
  });

  it('rejects oversized dictionary offers and keeps decoding independent frames', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    stubWasmZstd(() => text('dict-decoded'));
    const { log, events: socketEvents } = events();
    socketEvents.onUnreliableMessage = (data) => log.push(`unreliable:${decode(data)}`);
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();

    // 超防御上限(16 KiB)的字典:拒绝安装、不回 ready,会话不动
    pushDoorStream([dictOfferFrame('d1', new Uint8Array(17 * 1024))]);
    await flushAsync();
    expect(FakeWebTransport.outgoingUniWrites).toHaveLength(0);

    // 无激活字典 → datagram 走 fzstd 独立单帧兜底
    FakeWebTransport.datagramControllers[0].enqueue(DG_FRAMES[0]);
    await flushAsync();
    expect(log).toContain(`unreliable:${DG_TEXT}`);
    expect(transport.state).toBe('open');
    expect(log.some((entry) => entry.startsWith('error:'))).toBe(false);
  });

  it('tolerates undecodable door-control frames without tearing down the session', async () => {
    vi.stubGlobal('WebTransport', FakeWebTransport);
    vi.stubGlobal('window', { WebTransport: FakeWebTransport });
    stubWasmZstd(() => null);
    const { events: socketEvents } = events();
    const transport = createWebTransportAdapter('https://example.test/web-map/wt', socketEvents);
    await flushAsync();

    // 门控流损坏:字典丢失只影响压缩率,浏览器端降级不断连
    pushDoorStream([new Uint8Array([0xff, 0xff, 0xff, 0xff])]);
    await flushAsync();
    expect(transport.state).toBe('open');
    expect(FakeWebTransport.outgoingUniWrites).toHaveLength(0);
  });
});

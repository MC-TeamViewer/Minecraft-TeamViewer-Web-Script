import { decompress as zstdDecompress, Decompress as ZstdStreamDecoder } from 'fzstd';
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import {
  DoorControlFrameSchema,
  type DoorControlFrame,
  DatagramDictReadySchema,
} from './proto/teamviewer/door/v1/door_pb';
import { getWasmZstdSync, preloadWasmZstd, type WasmZstd, type WasmZstdDict } from './zstdDict';

export type WebMapTransportKind = 'websocket' | 'webtransport';
export type WebMapTransportState = 'connecting' | 'open' | 'closing' | 'closed';

export type WebMapTransportClose = {
  code?: number;
  reason?: string;
  wasClean?: boolean;
};

export type WebMapTransportEvents = {
  onOpen: () => void;
  onMessage: (data: Uint8Array) => void;
  onError: (message: string) => void;
  onClose: (details: WebMapTransportClose) => void;
  /** 仅 WebTransport:不可靠 datagram 通道送达的数据(与可靠流分开回调)。 */
  onUnreliableMessage?: (data: Uint8Array) => void;
};

export type WebMapTransport = {
  readonly kind: WebMapTransportKind;
  readonly state: WebMapTransportState;
  send: (data: Uint8Array) => boolean;
  close: (code?: number, reason?: string) => void;
};

// 压缩套子协议(与后端命名表一致,WT 门协议值与 WS 子协议同名)。客户端按
// 偏好序提供候选,服务端择一并在握手载体中原样回执(101 回显 / extended
// CONNECT),全程零额外 RTT。
//
// 字典套的提供是运行时决策:fzstd 无字典支持,`+zstd-dict` 的 datagram 需要
// wasm zstd-codec(懒加载,见 zstdDict.ts)。建连时刻 wasm 就绪才把
// zstd-dict 放进候选列表(放在最前,偏好字典);未就绪/加载失败只提供
// [zstd, plain],行为与 alpha.3 完全一致。候选列表是建连瞬间快照——连接
// 生命周期内服务端回执必取自该列表,中途不增减。
export const SUBPROTOCOL_ZSTD_DICT = 'teamviewrelay.zstd-dict.v1';
export const SUBPROTOCOL_ZSTD = 'teamviewrelay.zstd.v1';
export const SUBPROTOCOL_PLAIN = 'teamviewrelay.plain.v1';
export const BASE_OFFERED_PROTOCOLS = [SUBPROTOCOL_ZSTD, SUBPROTOCOL_PLAIN] as const;

/** 按当前 wasm zstd 就绪状态组装候选套列表(同步快照,建连时调用)。 */
export function offeredProtocols(): string[] {
  return getWasmZstdSync()
    ? [SUBPROTOCOL_ZSTD_DICT, ...BASE_OFFERED_PROTOCOLS]
    : [...BASE_OFFERED_PROTOCOLS];
}

/** 预热 wasm zstd(脚本启动时调用):不阻塞建连,加载成功后新建的连接
 * 即可提供字典套。 */
export function preloadZstdDictSupport(): void {
  preloadWasmZstd();
}

/** 协议 token → WT URL query 的短名模式(与服务端 Suite::from_query_value
 * 对齐):plain / zstd / zstd-dict。 */
export function suiteQueryValue(suite: string): string {
  if (suite === SUBPROTOCOL_ZSTD_DICT) return 'zstd-dict';
  if (suite === SUBPROTOCOL_ZSTD) return 'zstd';
  return 'plain';
}

/** WT 门的压缩套经 URL query 声明(`?suite=<plain|zstd|zstd-dict>`)。
 * Chromium 不把 `WT-Protocol` 响应回执暴露到 `session.protocol`(2026-09-11
 * 生产抓包实证:裸 token 回执在线、会话建立,脚本仍读到空串,全部下行消息
 * 按 plain 解失败),响应头协商在浏览器侧断裂——套别只能随建连 URL 显式
 * 声明,服务端按 query 择套且不指定默认 zstd-dict(见后端 web_transport.rs)。
 * suite 显式传入:调用方与装配逻辑共用同一建连快照;URL 已带 suite= 参数
 * 则原样返回(手输 URL 强制指定套时不覆盖、不重复)。 */
export function withSuiteQuery(url: string, suite: string = offeredProtocols()[0]): string {
  if (/(^|[?&])suite=/.test(url)) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}suite=${encodeURIComponent(suiteQueryValue(suite))}`;
}

/** 从 WT 建连 URL 解析装配套(与 suiteQueryValue/服务端默认对齐):无参数
 * 或不可识别值 → zstd-dict,与服务端「不指定默认压缩率最高套」一致。装配
 * 与服务端择套读同一个 URL,两端必然一致。 */
export function suiteFromWtUrl(url: string): string {
  const match = /[?&]suite=([^&]*)/.exec(url);
  switch (match ? decodeURIComponent(match[1]).trim() : '') {
    case 'plain':
      return SUBPROTOCOL_PLAIN;
    case 'zstd':
      return SUBPROTOCOL_ZSTD;
    case 'zstd-dict':
      return SUBPROTOCOL_ZSTD_DICT;
    default:
      return SUBPROTOCOL_ZSTD_DICT;
  }
}

const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_VARINT_HEADER_BYTES = 4;

// TS DOM 类型尚未收录 WebTransport 的协议协商选项(Chromium issue
// 435589295)。protocols 照传:Chrome 将其转成 wt-available-protocols 请求头
// (服务端作 query 缺失时的兼容回落);`protocol` 回执属性 Chromium 未暴露,
// 不作装配依据(见 withSuiteQuery 注释),声明保留仅为未来语义落地。
declare global {
  interface WebTransport {
    readonly protocol: string;
  }
  interface WebTransportOptions {
    protocols?: string[];
  }
}

export function supportsWebTransport() {
  return typeof window !== 'undefined' && typeof window.WebTransport === 'function';
}

/** 读取 LEB128 varint 前缀。数据不足返回 null 等下一段;头部超 4 字节抛错
 * (协议违规,调用方须显式断连,不得静默等待)。 */
function readVarint(buffer: Uint8Array, offset: number): { value: number; header: number } | null {
  let value = 0;
  for (let index = 0; index < MAX_VARINT_HEADER_BYTES; index += 1) {
    if (offset + index >= buffer.length) return null;
    const byte = buffer[offset + index];
    value |= (byte & 0x7f) << (index * 7);
    if ((byte & 0x80) === 0) return { value, header: index + 1 };
  }
  throw new Error('webtransport varint header too long');
}

/** 组装一帧:`[varint 长度][payload]`,头与载荷写入同一缓冲,单次发送。 */
function frameWithVarintLength(data: Uint8Array): Uint8Array {
  let headerBytes = 1;
  for (let rest = data.length; rest >= 0x80; rest >>>= 7) headerBytes += 1;
  const frame = new Uint8Array(headerBytes + data.length);
  let offset = 0;
  let rest = data.length;
  while (rest >= 0x80) {
    frame[offset++] = (rest & 0x7f) | 0x80;
    rest >>>= 7;
  }
  frame[offset++] = rest;
  frame.set(data, offset);
  return frame;
}

/** 可靠流字节通道的分帧器:连续字节切成 `[varint 长度][payload]` 帧。
 * 非法帧头抛错,由调用方断连。 */
class FrameDecoder {
  private buffer = new Uint8Array(0);

  push(chunk: Uint8Array, onFrame: (frame: Uint8Array) => void) {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;

    let offset = 0;
    while (offset < this.buffer.length) {
      const header = readVarint(this.buffer, offset);
      if (!header) break;
      if (header.value > MAX_FRAME_BYTES) throw new Error('webtransport frame too large');
      const end = offset + header.header + header.value;
      if (this.buffer.length < end) break;
      onFrame(this.buffer.slice(offset + header.header, end));
      offset = end;
    }
    if (offset > 0) this.buffer = this.buffer.slice(offset);
  }
}

/** 应用层下行流(服务端第 1 条单向流)的泵:varint 分帧,zstd 套的帧载荷
 * 是连续 zstd 流的压缩块,plain 套的帧载荷即 envelope 本体。读端/分帧异常
 * 经 onStreamError 路由回会话级错误路径(协议违规断连,与旧内联实现一致)。 */
function pumpAppStream(
  stream: ReadableStream<Uint8Array>,
  onMessage: (data: Uint8Array) => void,
  streamDecoder: ZstdStreamDecoder | null,
  onStreamError: (error: unknown) => void,
): void {
  const decoder = new FrameDecoder();
  const reader = stream.getReader();
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (streamDecoder) {
          decoder.push(value, (frame) => streamDecoder.push(frame));
        } else {
          decoder.push(value, onMessage);
        }
      }
    } catch (error) {
      onStreamError(error);
    }
  })();
}

/** 门控下行流(服务端第 2 条单向流)的泵:+zstd-dict 套下承载
 * DatagramDictOffer。解析走 protobuf 合同:无法解析的帧按协议违规处理
 * (断会话,同后端 door 流纪律);字典内容超防御上限(16 KiB)拒绝安装,
 * 不回 ready,服务端将保持独立压缩——自愈而非断连(内容异常更像数据问题
 * 而非流错位)。 */
function pumpDoorControlStream(
  stream: ReadableStream<Uint8Array>,
  wasmZstd: WasmZstd | null,
  dictStates: Map<string, WasmZstdDict>,
  hooks: { onInstalled: (dictionaryId: string, ok: boolean) => void },
): void {
  const decoder = new FrameDecoder();
  const reader = stream.getReader();
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        decoder.push(value, (frame) => {
          let doorFrame: DoorControlFrame;
          try {
            doorFrame = fromBinary(DoorControlFrameSchema, frame);
          } catch {
            throw new Error('door control frame undecodable');
          }
          if (doorFrame.payload.case !== 'dictOffer') return;
          const offer = doorFrame.payload.value;
          const content = offer.content;
          // 防御上限对齐后端 MAX_DICT_CONTENT(16 KiB);wasm 未就绪无法安装
          if (!wasmZstd || !content || content.length === 0 || content.length > 16 * 1024) {
            hooks.onInstalled(offer.dictionaryId, false);
            return;
          }
          try {
            const dict = wasmZstd.createDecompressionDict(content);
            dictStates.set(offer.dictionaryId, dict);
            hooks.onInstalled(offer.dictionaryId, true);
          } catch {
            hooks.onInstalled(offer.dictionaryId, false);
          }
        });
      }
    } catch {
      // 门控流损坏:与后端纪律一致,属协议违规,但浏览器端选择降级不断连——
      // 字典丢失只影响压缩率,位置流照常(服务端不收 ready 就不会用字典)
    }
  })();
}

export function createWebSocketTransport(url: string, events: WebMapTransportEvents): WebMapTransport & { socket: WebSocket | null } {
  let state: WebMapTransportState = 'connecting';
  let socket: WebSocket | null = null;
  // 服务端回执 zstd 子协议后,每条 binary 消息 = 连续 zstd 流的一个压缩块,
  // 经持久解压器顺序解码;上行恒为 plain envelope(压缩套单向语义)。
  let messageDecoder: ZstdStreamDecoder | null = null;

  try {
    // WS 门恒为 [zstd, plain]:无 datagram 通道,字典套无意义,不把运行时
    // 字典能力混进 WS 候选(服务端 WS 门也从不选择字典套)。
    socket = new WebSocket(url, [...BASE_OFFERED_PROTOCOLS]);
    socket.binaryType = 'arraybuffer';
  } catch (error) {
    state = 'closed';
    setTimeout(() => events.onError(error instanceof Error ? error.message : 'create socket failed'), 0);
    setTimeout(() => events.onClose({ code: -1, reason: 'create_socket_failed', wasClean: false }), 0);
  }

  if (socket) {
    socket.onopen = () => {
      state = 'open';
      if (socket.protocol === SUBPROTOCOL_ZSTD) {
        messageDecoder = new ZstdStreamDecoder((data) => events.onMessage(data));
      }
      events.onOpen();
    };
    socket.onmessage = (event) => {
      void (async () => {
        const data = event?.data;
        try {
          let bytes: Uint8Array | null = null;
          if (data instanceof ArrayBuffer) {
            bytes = new Uint8Array(data);
          } else if (data instanceof Uint8Array) {
            bytes = data;
          } else if (typeof data === 'string') {
            bytes = new TextEncoder().encode(data);
          } else if (data && typeof (data as Blob).arrayBuffer === 'function') {
            bytes = new Uint8Array(await (data as Blob).arrayBuffer());
          }
          if (!bytes) return;
          if (messageDecoder) {
            try {
              messageDecoder.push(bytes);
            } catch (error) {
              // 解压失败属协议违规:显式断连,不静默吞帧
              events.onError(error instanceof Error ? error.message : 'zstd decode failed');
              try {
                socket.close(1002, 'zstd_decode_failed');
              } catch {
                state = 'closed';
              }
            }
          } else {
            events.onMessage(bytes);
          }
        } catch (error) {
          events.onError(error instanceof Error ? error.message : 'decode transport data failed');
        }
      })();
    };
    socket.onerror = () => {
      events.onError('ws error');
    };
    socket.onclose = (event) => {
      state = 'closed';
      events.onClose({ code: event.code, reason: event.reason, wasClean: event.wasClean });
    };
  }

  const transport = {
    kind: 'websocket' as const,
    socket,

    get state() {
      return state;
    },
    send(data) {
      if (!socket || socket.readyState !== WebSocket.OPEN || state !== 'open') return false;
      try {
        socket.send(data);
        return true;
      } catch {
        return false;
      }
    },
    close(code = 1000, reason = '') {
      if (!socket || state === 'closed') return;
      state = 'closing';
      try {
        socket.close(code, reason.slice(0, 120));
      } catch {
        state = 'closed';
      }
    },
  };
  return transport;
}

export function createWebTransportAdapter(url: string, events: WebMapTransportEvents): WebMapTransport {
  let state: WebMapTransportState = 'connecting';
  let closed = false;
  let controlWriter: WritableStreamDefaultWriter<Uint8Array> | null = null;
  let session: WebTransport | null = null;
  const decoder = new FrameDecoder();

  function fail(message: string) {
    if (closed) return;
    events.onError(message);
  }

  function closeSession(code = 1008, reason = '') {
    if (closed || state === 'closed') return;
    state = 'closing';
    closed = true;
    void session?.close({ closeCode: code, reason: reason.slice(0, 120) });
    state = 'closed';
    setTimeout(() => events.onClose({ code, reason, wasClean: true }), 0);
  }

  // 最终建连 URL 是套协商的唯一事实源:快照首选项拼进 query,装配再从同一
  // URL 解析回套——两端读同一字符串,必然一致;URL 已显式带 suite(手输调试
  // 强制 plain 等)则原样尊重。protocols 选项照传:Chrome 把它转成
  // wt-available-protocols 请求头,服务端不读它(query 唯一权威),仅在未来
  // 浏览器实现 WT-Protocol 协商语义后自动对齐。
  const offered = offeredProtocols();
  const sessionUrl = withSuiteQuery(url, offered[0]);
  const sessionSuite = suiteFromWtUrl(sessionUrl);
  session = supportsWebTransport() ? new WebTransport(sessionUrl, { protocols: offered }) : null;
  if (!session) {
    state = 'closed';
    closed = true;
    setTimeout(() => events.onError('WebTransport unsupported'), 0);
    setTimeout(() => events.onClose({ code: -1, reason: 'unsupported', wasClean: false }), 0);
    return {
      kind: 'webtransport',
      get state() {
        return state;
      },
      send: () => false,
      close: () => {},
    };
  }

  void session.ready.then(async () => {
    if (closed) return;
    try {
      // 压缩套按建连时声明进 URL 的 sessionSuite 装配——Chromium 不把
      // WT-Protocol 回执暴露到 session.protocol(恒空串,2026-09-11 生产
      // 抓包实证),回执不能作为装配依据;服务端按同一 URL query 择套,两端
      // 由同一快照保证一致。压缩为单向语义:仅下行(服务端→客户端)压缩。
      const zstd = sessionSuite === SUBPROTOCOL_ZSTD || sessionSuite === SUBPROTOCOL_ZSTD_DICT;
      const streamDecoder = zstd ? new ZstdStreamDecoder((data) => events.onMessage(data)) : null;

      // +zstd-dict 套:服务端会经门控流(服务端第 2 条单向流)下发
      // DatagramDictOffer,字典安装完回 DatagramDictReady 后其 datagram 才
      // 开始用字典压缩。fzstd 不认字典帧,wasm zstd 未就绪时把字典帧按
      // 丢包丢弃(可靠流低频保底兜住位置),ready 后自动恢复全量解码。
      const wasmZstd = sessionSuite === SUBPROTOCOL_ZSTD_DICT ? getWasmZstdSync() : null;
      const dictStates = new Map<string, WasmZstdDict>();
      let activeDictId: string | null = null;
      const decodeDatagram = (data: Uint8Array): Uint8Array | null => {
        if (!zstd) return data;
        if (!wasmZstd) {
          try {
            return zstdDecompress(data);
          } catch {
            return null;
          }
        }
        // 轮换宽限:字典激活前后在途帧可能是「前 / 现 / 无字典」三种形态。
        // 依次试激活字典 → 其余已装字典 → 无字典独立单帧,全失败按丢包丢弃
        // (libzstd 对不引用字典的普通帧会忽略字典,乱序尝试无副作用)。
        if (activeDictId) {
          const active = dictStates.get(activeDictId);
          if (active) {
            const decoded = wasmZstd.decompressUsingDict(data, active);
            if (decoded) return decoded;
          }
        }
        for (const [dictionaryId, dict] of dictStates) {
          if (dictionaryId === activeDictId) continue;
          const decoded = wasmZstd.decompressUsingDict(data, dict);
          if (decoded) return decoded;
        }
        try {
          return zstdDecompress(data);
        } catch {
          return null;
        }
      };

      const stream = await session!.createBidirectionalStream();
      controlWriter = stream.writable.getWriter();
      state = 'open';
      events.onOpen();

      void controlWriter.closed.catch((error: unknown) => {
        fail(error instanceof Error ? error.message : 'control stream closed');
        closeSession(1006, 'control_stream_closed');
      });

      // 门控上行(客户端第 1 条单向流):字典安装完回执 DatagramDictReady。
      // 分帧同应用流([varint][payload]),载荷为 DoorControlFrame protobuf。
      // 合同铁律:客户端单向流全生命周期只有第 1 条,轮换产生的后续 ready
      // 帧写同一条流(绝不重开——第 2 条起客户端单向流一律违规断连)。
      // 开流失败时字典保持未确认,服务端 datagram 维持独立压缩(zstd 套
      // 语义),链路照常;流一旦开过就不再重开,写失败等同放弃字典回执。
      const readyFrame = (dictionaryId: string): Uint8Array => {
        const payload = toBinary(DatagramDictReadySchema, create(DatagramDictReadySchema, { dictionaryId }));
        return frameWithVarintLength(payload);
      };
      let doorUplinkWriter: WritableStreamDefaultWriter<Uint8Array> | null = null;
      let doorUplinkEverOpened = false;
      let doorUplinkChain: Promise<void> = Promise.resolve();
      const sendDictReady = (dictionaryId: string) => {
        doorUplinkChain = doorUplinkChain.then(async () => {
          try {
            if (!doorUplinkWriter) {
              if (doorUplinkEverOpened) return;
              doorUplinkWriter = (await session!.createUnidirectionalStream()) as unknown as WritableStreamDefaultWriter<Uint8Array>;
              doorUplinkEverOpened = true;
            }
            await doorUplinkWriter.write(readyFrame(dictionaryId));
          } catch {
            doorUplinkWriter = null;
          }
        });
      };

      const incomingReader = session.incomingUnidirectionalStreams.getReader();
      void (async () => {
        // 第 1 条单向流 = 应用层下行;循环读后续流,+zstd-dict 套下第 2 条
        // 为门控下行(DatagramDictOffer)。plain/zstd 套不消费第 2 条流
        // (服务端不会开)——但必须持续 read 消费队列,防流在队列里堆积。
        let appStreamHandled = false;
        try {
          while (true) {
            const { done, value: incoming } = await incomingReader.read();
            if (done) throw new Error('state stream closed');
            if (!incoming) continue;
            if (!appStreamHandled) {
              appStreamHandled = true;
              void pumpAppStream(incoming, events.onMessage, streamDecoder, (error) => {
                fail(error instanceof Error ? error.message : 'state stream failed');
                closeSession(1006, 'state_stream_failed');
              });
              continue;
            }
            // 后续流:门控下行,仅字典套消费
            if (sessionSuite !== SUBPROTOCOL_ZSTD_DICT) continue;
            void pumpDoorControlStream(incoming, wasmZstd, dictStates, {
              onInstalled: (dictionaryId, ok) => {
                if (!ok) return;
                // dictStates 已由门控流泵写入;这里只推进激活指针并回执
                activeDictId = dictionaryId;
                void sendDictReady(dictionaryId);
              },
            });
          }
        } catch (error) {
          fail(error instanceof Error ? error.message : 'state stream failed');
          closeSession(1006, 'state_stream_failed');
        }
      })();

      // 不可靠 datagram 通道:datagram 自带报文边界(alpha.5 起),plain 套
      // 为裸 envelope,zstd 套为每块自包含独立 zstd 单帧,+zstd-dict 套在
      // ready 前为独立单帧、ready 后为字典单帧(见 decodeDatagram)。浏览器
      // 未提供 datagrams 或读取失败时静默跳过——位置仍由可靠流的低频保底
      // 刷新兜底。
      const unreliable = events.onUnreliableMessage;
      if (unreliable && session.datagrams) {
        const datagramReader = session.datagrams.readable.getReader();
        void (async () => {
          try {
            while (true) {
              const { done, value } = await datagramReader.read();
              if (done) break;
              if (!value) continue;
              const decoded = decodeDatagram(value);
              if (decoded) unreliable(decoded);
              // 解压失败(含字典帧早到)等价 UDP 丢包:丢帧,下一 tick 自愈
            }
          } catch {
            // datagram 读端失败只影响不可靠位置流,可靠流与会话保持不动
          }
        })();
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : 'webtransport setup failed');
      closeSession(1006, 'setup_failed');
    }
  }).catch((error: unknown) => {
    const detail = error instanceof Error ? `: ${error.message}` : '';
    fail(`WebTransport 建连失败，请检查 UDP 端口、服务支持及路径${detail}`);
    closeSession(1006, 'connect_failed');
  });

  void session.closed.catch((error: unknown) => {
    fail(error instanceof Error ? error.message : 'webtransport closed');
    events.onClose({ code: 1006, reason: 'session_closed', wasClean: false });
  });

  return {
    kind: 'webtransport',
    get state() {
      return state;
    },
    send(data) {
      if (state !== 'open' || !controlWriter) return false;
      // 上行恒为 plain(zstd 套仅压缩下行),只做 varint 分帧
      void controlWriter.write(frameWithVarintLength(data)).catch((error: unknown) => {
        fail(error instanceof Error ? error.message : 'control send failed');
        closeSession(1006, 'send_failed');
      });
      return true;
    },
    close(code = 1000, reason = '') {
      closeSession(code, reason);
    },
  };
}

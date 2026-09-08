import { decompress as zstdDecompress, Decompress as ZstdStreamDecoder } from 'fzstd';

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
// CONNECT),全程零额外 RTT。fzstd 纯解压且无字典支持,因此只提供 zstd/plain
// 两套、绝不提供 zstd-dict——服务端回执必须取自客户端列表,字典压缩的
// datagram 永远不会到达浏览器。
export const SUBPROTOCOL_ZSTD = 'teamviewrelay.zstd.v1';
export const SUBPROTOCOL_PLAIN = 'teamviewrelay.plain.v1';
const OFFERED_PROTOCOLS = [SUBPROTOCOL_ZSTD, SUBPROTOCOL_PLAIN];

const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const MAX_VARINT_HEADER_BYTES = 4;

// TS DOM 类型尚未收录 WebTransport 的协议协商(浏览器实现中,Chromium
// issue 435589295):选项先行传入,浏览器落地即自动激活,空回显按 plain。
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

export function createWebSocketTransport(url: string, events: WebMapTransportEvents): WebMapTransport & { socket: WebSocket | null } {
  let state: WebMapTransportState = 'connecting';
  let socket: WebSocket | null = null;
  // 服务端回执 zstd 子协议后,每条 binary 消息 = 连续 zstd 流的一个压缩块,
  // 经持久解压器顺序解码;上行恒为 plain envelope(压缩套单向语义)。
  let messageDecoder: ZstdStreamDecoder | null = null;

  try {
    socket = new WebSocket(url, OFFERED_PROTOCOLS);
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

  session = supportsWebTransport() ? new WebTransport(url, { protocols: OFFERED_PROTOCOLS }) : null;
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
      // extended CONNECT 回执的协议值即压缩套确认;浏览器尚未实现该头时为
      // 空串,按 plain 行为。压缩为单向语义:仅下行(服务端→客户端)压缩。
      const zstd = session!.protocol === SUBPROTOCOL_ZSTD;
      const streamDecoder = zstd ? new ZstdStreamDecoder((data) => events.onMessage(data)) : null;

      const stream = await session!.createBidirectionalStream();
      controlWriter = stream.writable.getWriter();
      state = 'open';
      events.onOpen();

      void controlWriter.closed.catch((error: unknown) => {
        fail(error instanceof Error ? error.message : 'control stream closed');
        closeSession(1006, 'control_stream_closed');
      });

      const incomingReader = session.incomingUnidirectionalStreams.getReader();
      void (async () => {
        const incoming = await incomingReader.read();
        if (incoming.done) throw new Error('state stream closed');
        const reader = incoming.value.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            // 字节通道恒为 varint 分帧;zstd 套的帧载荷是连续 zstd 流的
            // 压缩块,解压后经回调交付,plain 套的帧载荷即 envelope 本体
            if (streamDecoder) {
              decoder.push(value, (frame) => streamDecoder.push(frame));
            } else {
              decoder.push(value, events.onMessage);
            }
          }
        } catch (error) {
          fail(error instanceof Error ? error.message : 'state stream failed');
          closeSession(1006, 'state_stream_failed');
        }
      })();

      // 不可靠 datagram 通道:datagram 自带报文边界(alpha.5 起),plain 套
      // 为裸 envelope,zstd 套为每块自包含独立 zstd 单帧。浏览器未提供
      // datagrams 或读取失败时静默跳过——位置仍由可靠流的低频保底刷新兜底。
      const unreliable = events.onUnreliableMessage;
      if (unreliable && session.datagrams) {
        const datagramReader = session.datagrams.readable.getReader();
        void (async () => {
          try {
            while (true) {
              const { done, value } = await datagramReader.read();
              if (done) break;
              if (!value) continue;
              if (!zstd) {
                unreliable(value);
                continue;
              }
              try {
                unreliable(zstdDecompress(value));
              } catch {
                // 独立单帧解压失败等价 UDP 丢包:丢帧,下一 tick 自愈,会话不动
              }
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
    fail(error instanceof Error ? error.message : 'webtransport connect failed');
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

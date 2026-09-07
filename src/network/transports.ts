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

const FRAME_HEADER_BYTES = 4;
const MAX_FRAME_BYTES = 8 * 1024 * 1024;

export function supportsWebTransport() {
  return typeof window !== 'undefined' && typeof window.WebTransport === 'function';
}

export function createWebSocketTransport(url: string, events: WebMapTransportEvents): WebMapTransport & { socket: WebSocket | null } {
  let state: WebMapTransportState = 'connecting';
  let socket: WebSocket | null = null;

  try {
    socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
  } catch (error) {
    state = 'closed';
    setTimeout(() => events.onError(error instanceof Error ? error.message : 'create socket failed'), 0);
    setTimeout(() => events.onClose({ code: -1, reason: 'create_socket_failed', wasClean: false }), 0);
  }

  if (socket) {
    socket.onopen = () => {
      state = 'open';
      events.onOpen();
    };
    socket.onmessage = (event) => {
      void (async () => {
        const data = event?.data;
        try {
          if (data instanceof ArrayBuffer) {
            events.onMessage(new Uint8Array(data));
          } else if (data instanceof Uint8Array) {
            events.onMessage(data);
          } else if (typeof data === 'string') {
            events.onMessage(new TextEncoder().encode(data));
          } else if (data && typeof (data as Blob).arrayBuffer === 'function') {
            events.onMessage(new Uint8Array(await (data as Blob).arrayBuffer()));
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

class FrameDecoder {
  private buffer = new Uint8Array(0);

  push(chunk: Uint8Array, onFrame: (frame: Uint8Array) => void) {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;

    while (this.buffer.length >= FRAME_HEADER_BYTES) {
      const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
      const length = view.getUint32(0);
      if (length > MAX_FRAME_BYTES) throw new Error('webtransport frame too large');
      const end = FRAME_HEADER_BYTES + length;
      if (this.buffer.length < end) return;
      onFrame(this.buffer.slice(FRAME_HEADER_BYTES, end));
      this.buffer = this.buffer.slice(end);
    }
  }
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

  session = supportsWebTransport() ? new WebTransport(url) : null;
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
            if (value) decoder.push(value, events.onMessage);
          }
        } catch (error) {
          fail(error instanceof Error ? error.message : 'state stream failed');
          closeSession(1006, 'state_stream_failed');
        }
      })();

      // 不可靠 datagram 通道:服务端位置批,帧格式与可靠流一致(4B 长度前缀 +
      // envelope)。浏览器未提供 datagrams 或读取失败时静默跳过——位置仍由
      // 可靠流的低频保底刷新兜底,不影响结构数据。
      if (events.onUnreliableMessage && session.datagrams) {
        const datagramDecoder = new FrameDecoder();
        const datagramReader = session.datagrams.readable.getReader();
        void (async () => {
          try {
            while (true) {
              const { done, value } = await datagramReader.read();
              if (done) break;
              if (value) {
                datagramDecoder.push(value, (frame) => {
                  const handler = events.onUnreliableMessage;
                  if (handler) handler(frame);
                });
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
      const frame = new Uint8Array(FRAME_HEADER_BYTES + data.length);
      new DataView(frame.buffer).setUint32(0, data.length);
      frame.set(data, FRAME_HEADER_BYTES);
      void controlWriter.write(frame).catch((error: unknown) => {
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

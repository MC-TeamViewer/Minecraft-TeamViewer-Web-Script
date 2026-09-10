// wasm zstd 字典解码支持(zstd-codec,懒加载)。
//
// `+zstd-dict` 套的 datagram 是「用训练字典压缩的 zstd 单帧」,fzstd 只会
// 解无字典帧,必须引入真 zstd 实现。选用 zstd-codec(wasm libzstd):
// wasm 以 data URI 内嵌在其 JS 里,单文件可用,无需额外资源加载。
//
// 体积策略:zstd-codec 的 JS(内嵌 wasm)约 700KB,不值得打进常驻脚本,
// 因此从 jsDelivr 的 +esm 转换端点动态 import,失败(网络/CSP/超时)时
// 永久降级——只提供 [zstd, plain] 套,浏览器永远收不到字典压缩的 datagram,
// 行为与 alpha.3 完全一致。加载成功后按偏好序提供 zstd-dict 套。
//
// 加载一次即缓存;失败在本页面生命周期内不重试(重连风暴不放大网络请求),
// 下次页面加载重新尝试。

const ZSTD_CODEC_CDN_URL =
  'https://cdn.jsdelivr.net/npm/zstd-codec@0.1.5/lib/zstd-codec.js/+esm';
const LOAD_TIMEOUT_MS = 10_000;

/** 已安装的解压字典句柄(zstd-codec 内部对象,显式 delete 释放 wasm 内存)。 */
export type WasmZstdDict = { delete?: () => void };

/** 字典解码所需的 zstd-codec 最小表面。所有调用同步返回,失败返回 null
 * (zstd-codec 约定:rc<0 归一为 null,不抛异常)。 */
export type WasmZstd = {
  createDecompressionDict: (content: Uint8Array) => WasmZstdDict;
  decompressUsingDict: (data: Uint8Array, dict: WasmZstdDict) => Uint8Array | null;
};

type ZstdCodecModule = {
  run?: (ready: (zstd: unknown) => void) => void;
};

let loaded: WasmZstd | null = null;
let loadPromise: Promise<WasmZstd | null> | null = null;

/** 脚本启动时调用(连接建立前预热):触发懒加载,失败静默。 */
export function preloadWasmZstd(): void {
  void getWasmZstd();
}

/** 同步读取:已加载返回实例,否则 null(未就绪或加载失败)。
 * 建连时据此决定是否提供 zstd-dict 套——此刻 wasm 还没就绪就降级,
 * 不为字典阻塞连接建立。 */
export function getWasmZstdSync(): WasmZstd | null {
  return loaded;
}

/** 异步获取(幂等单例):成功返回实例,失败返回 null。 */
export function getWasmZstd(): Promise<WasmZstd | null> {
  if (loaded) return Promise.resolve(loaded);
  loadPromise ??= loadFromCdn();
  return loadPromise;
}

function loadFromCdn(): Promise<WasmZstd | null> {
  return (async () => {
    try {
      const mod = (await import(/* @vite-ignore */ ZSTD_CODEC_CDN_URL)) as ZstdCodecModule;
      if (typeof mod?.run !== 'function') throw new Error('zstd-codec unusable');
      const zstd = await instantiate(mod);
      loaded = zstd;
      return zstd;
    } catch {
      // 网络/CSP/超时:本页面生命周期内降级为无字典(不重试),下次加载重试
      loaded = null;
      return null;
    }
  })();
}

/** zstd-codec 的 run 是回调式(wasm 异步初始化);包一层 Promise + 超时,
 * 防止 onRuntimeInitialized 永不回调时挂死建连路径。 */
function instantiate(mod: ZstdCodecModule): Promise<WasmZstd | null> {
  const run = new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('zstd wasm init timeout')), LOAD_TIMEOUT_MS);
    try {
      mod.run!((zstd) => {
        clearTimeout(timer);
        resolve(zstd);
      });
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  });
  return run.then((zstd) => wrapZstdCodecInstance(zstd));
}

/** 从 zstd-codec 回调给的实例中抽取最小表面(保留类引用,Simple/Dict 均无
 * 实例态,直接持有即可)。形状不符返回 null(视为加载失败,降级)。 */
export function wrapZstdCodecInstance(zstd: unknown): WasmZstd | null {
  const candidate = zstd as {
    Simple?: new () => {
      decompressUsingDict: (data: Uint8Array, dict: WasmZstdDict) => Uint8Array | null;
    };
    Dict?: { Decompression?: new (content: Uint8Array) => WasmZstdDict };
  };
  const Simple = candidate?.Simple;
  const Decompression = candidate?.Dict?.Decompression;
  if (typeof Simple !== 'function' || typeof Decompression !== 'function') return null;
  const simple = new Simple();
  if (typeof simple?.decompressUsingDict !== 'function') return null;
  return {
    createDecompressionDict: (content) => new Decompression(content),
    decompressUsingDict: (data, dict) => simple.decompressUsingDict(data, dict),
  };
}

/** 测试接缝:注入真实(或桩)实例并标记为已就绪;null 模拟加载失败。 */
export function __setWasmZstdForTests(value: WasmZstd | null): void {
  loaded = value;
  loadPromise = Promise.resolve(value);
}

/** 测试接缝:还原未加载状态(下次 getWasmZstd 重新走 CDN 路径)。 */
export function __resetWasmZstdForTests(): void {
  loaded = null;
  loadPromise = null;
}

import { afterEach, describe, expect, it } from 'vitest';
import { decompress as fzstdDecompress } from 'fzstd';
import {
  getWasmZstd,
  getWasmZstdSync,
  preloadWasmZstd,
  wrapZstdCodecInstance,
  __resetWasmZstdForTests,
  __setWasmZstdForTests,
  type WasmZstd,
} from './zstdDict';
import {
  fromBase64,
  ZSTD_DICT_CONTENT_B64,
  ZSTD_DICT_FRAMES_B64,
  ZSTD_DICT_PROBE_TEXTS,
  ZSTD_PLAIN_FRAMES_B64,
} from './fixtures/zstdDictFixtures';

const decode = (data: Uint8Array) => new TextDecoder().decode(data);

afterEach(() => {
  __resetWasmZstdForTests();
});

/** 加载真实 zstd-codec(wasm libzstd)并经 wrapZstdCodecInstance 抽取最小表面。
 * 与服务端 Rust zstd crate 的跨实现等价性全靠这份真实 wasm 背书。 */
async function loadRealZstd(): Promise<WasmZstd> {
  const mod = (await import('zstd-codec')) as unknown as {
    ZstdCodec: { run: (ready: (zstd: unknown) => void) => void };
  };
  const instance = await new Promise<unknown>((resolve, reject) => {
    try {
      mod.ZstdCodec.run((zstd) => resolve(zstd));
    } catch (error) {
      reject(error);
    }
  });
  const wrapped = wrapZstdCodecInstance(instance);
  if (!wrapped) throw new Error('zstd-codec instance shape mismatch');
  return wrapped;
}

describe('wrapZstdCodecInstance', () => {
  const SimpleStub = function (this: { decompressUsingDict: () => Uint8Array }) {
    this.decompressUsingDict = () => new Uint8Array();
  };
  const DecompressionStub = function (this: { tag: string }) {
    this.tag = 'dict';
  };

  it('rejects instances without the Simple/Dict.Decompression surface', () => {
    expect(wrapZstdCodecInstance(null)).toBeNull();
    expect(wrapZstdCodecInstance(undefined)).toBeNull();
    expect(wrapZstdCodecInstance({})).toBeNull();
    // Simple 实例缺 decompressUsingDict → 视为形状不符
    expect(wrapZstdCodecInstance({ Simple: function () {}, Dict: { Decompression: DecompressionStub } })).toBeNull();
    // 缺 Dict.Decompression → 无法装字典,同样视为不可用
    expect(wrapZstdCodecInstance({ Simple: SimpleStub, Dict: {} })).toBeNull();
  });

  it('extracts the minimal surface from a well-shaped instance', () => {
    const wrapped = wrapZstdCodecInstance({ Simple: SimpleStub, Dict: { Decompression: DecompressionStub } });
    expect(wrapped).not.toBeNull();
    const dict = wrapped!.createDecompressionDict(new Uint8Array([1]));
    expect((dict as { tag?: string }).tag).toBe('dict');
    expect(wrapped!.decompressUsingDict(new Uint8Array([2]), dict)).toEqual(new Uint8Array());
  });
});

describe('wasm zstd lifecycle seams', () => {
  it('reports unloaded state as null and preloading stays silent without wasm', () => {
    expect(getWasmZstdSync()).toBeNull();
    expect(() => preloadWasmZstd()).not.toThrow();
  });

  it('getWasmZstd resolves the injected instance and getWasmZstdSync mirrors it', async () => {
    const stub: WasmZstd = {
      createDecompressionDict: () => ({}),
      decompressUsingDict: () => new Uint8Array(),
    };
    __setWasmZstdForTests(stub);
    expect(getWasmZstdSync()).toBe(stub);
    await expect(getWasmZstd()).resolves.toBe(stub);
  });
});

describe('cross-implementation dict fixtures (real zstd-codec wasm)', () => {
  it('decodes foreign-trained dict frames to the probe texts', async () => {
    const zstd = await loadRealZstd();
    const dict = zstd.createDecompressionDict(fromBase64(ZSTD_DICT_CONTENT_B64));
    const frames = ZSTD_DICT_FRAMES_B64.map(fromBase64);
    expect(frames).toHaveLength(ZSTD_DICT_PROBE_TEXTS.length);
    frames.forEach((frame, index) => {
      const decoded = zstd.decompressUsingDict(frame, dict);
      expect(decoded).not.toBeNull();
      expect(decode(decoded!)).toBe(ZSTD_DICT_PROBE_TEXTS[index]);
    });
  });

  it('decodes dict-free zstd frames via fzstd on the same fixtures', () => {
    ZSTD_PLAIN_FRAMES_B64.map(fromBase64).forEach((frame, index) => {
      expect(decode(fzstdDecompress(frame))).toBe(ZSTD_DICT_PROBE_TEXTS[index]);
    });
  });

  it('cannot decode dict frames without the dictionary (drop semantics)', () => {
    // fzstd 不认字典帧:要么抛错要么产出错误内容,两种情况都等价丢帧——
    // 这是 decodeDatagram「失败按丢包」分支存在的原因
    ZSTD_DICT_FRAMES_B64.map(fromBase64).forEach((frame, index) => {
      let recovered: string | null = null;
      try {
        recovered = decode(fzstdDecompress(frame));
      } catch {
        recovered = null;
      }
      expect(recovered).not.toBe(ZSTD_DICT_PROBE_TEXTS[index]);
    });
  });
});

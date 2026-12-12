import { describe, expect, it, vi } from 'vitest';
import { sanitizeConfig } from '../utils/overlayUtils';
import { createSettingsUi } from './settingsUi';

// createSettingsUi 的依赖全是惰性回调,创建期只有 reactive 生效;代理兜底即可
function createUi() {
  return createSettingsUi(new Proxy({}, { get: () => () => {} }) as any);
}

it('keeps the player list available for offline search with no live rows', async () => {
  vi.stubGlobal('document', { getElementById: () => null });
  try {
    const ui = createUi();
    ui.setPanelVisible(true);
    ui.setPlayerListVisible(true);
    ui.refreshMapPlayerList([]);
    await Promise.resolve();
    expect(ui.isPlayerListVisible()).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('accepts server relations by default and preserves an opt-out through the form', () => {
  const ui = createUi();
  const legacy = sanitizeConfig({});
  expect(legacy.ACCEPT_SERVER_RELATIONS).toBe(true);
  ui.fillFormFromConfig({ ...legacy, ACCEPT_SERVER_RELATIONS: false }, () => '#ffffff');
  expect(sanitizeConfig(ui.readFormCandidate(legacy)).ACCEPT_SERVER_RELATIONS).toBe(false);
});

const PROFILE = {
  id: 'p1',
  name: '主服',
  url: 'https://example.test/',
  roomCode: 'room-1',
  reconnectIntervalMs: 1000,
  targetDimension: 'minecraft:overworld',
};

describe('server profile form round-trip', () => {
  it('keeps saved profiles through fillForm + readForm + sanitize', () => {
    const ui = createUi();
    const config = sanitizeConfig({
      SERVER_URL: PROFILE.url,
      SERVER_PROFILES: [PROFILE],
      ACTIVE_SERVER_PROFILE_ID: 'p1',
    });

    ui.fillFormFromConfig(config, () => '#ffffff');
    const next = sanitizeConfig(ui.readFormCandidate(config));

    // 回归锁:表单往返不得清空已存配置(候选里 profiles 经 ...config 展开带入)
    expect(next.SERVER_PROFILES).toHaveLength(1);
    expect(next.SERVER_PROFILES[0]).toMatchObject({ id: 'p1', name: '主服' });
    expect(next.ACTIVE_SERVER_PROFILE_ID).toBe('p1');
  });

  it('syncConnectionFormFromConfig rewrites connection fields but keeps other page inputs', () => {
    const ui = createUi();
    const configA = sanitizeConfig({
      SERVER_URL: 'wss://a.test/',
      SERVER_PROFILES: [PROFILE],
      ACTIVE_SERVER_PROFILE_ID: 'p1',
      SHOW_CAPTURE_INFO: true,
    });
    const configB = sanitizeConfig({
      SERVER_URL: 'wss://b.test/',
      SERVER_PROFILES: [{ ...PROFILE, id: 'p2', url: 'wss://b.test/' }],
      ACTIVE_SERVER_PROFILE_ID: 'p2',
      SHOW_CAPTURE_INFO: false,
    });

    ui.fillFormFromConfig(configA, () => '#ffffff');
    ui.syncConnectionFormFromConfig(configB);

    const next = sanitizeConfig(ui.readFormCandidate(configB));
    // 连接页四项已被同步为 configB
    expect(next.SERVER_URL).toBe('wss://b.test/');
    expect(next.ACTIVE_SERVER_PROFILE_ID).toBe('p2');
    // 显示页输入仍停留在 fillFormFromConfig(configA) 时的值,未被连带覆写
    expect(next.SHOW_CAPTURE_INFO).toBe(true);
  });
});

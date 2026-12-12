import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, SERVER_PROFILE_LIMIT } from '../constants';
import {
  filterMapPlayerList,
  normalizeServerUrl,
  sanitizeConfig,
  transportKindFromUrl,
} from './overlayUtils';

describe('player display setting migration', () => {
  it('migrates legacy shared player display settings to online and offline settings', () => {
    const config = sanitizeConfig({
      SHOW_PLAYER_ICON: false,
      SHOW_PLAYER_TEXT: true,
      SHOW_LAST_SEEN_PLAYERS: true,
    });

    expect(config.SHOW_ONLINE_PLAYER_ICON).toBe(false);
    expect(config.SHOW_OFFLINE_PLAYER_ICON).toBe(false);
    expect(config.SHOW_ONLINE_PLAYER_TEXT).toBe(true);
    expect(config.SHOW_OFFLINE_PLAYER_TEXT).toBe(true);
    expect(config.SHOW_LAST_SEEN_PLAYERS).toBe(true);
    expect(config.SHOW_OFFLINE_PLAYER_TOOLTIP).toBe(false);
    expect('SHOW_PLAYER_ICON' in config).toBe(false);
    expect('SHOW_PLAYER_TEXT' in config).toBe(false);
  });

  it('prefers explicit independent settings over legacy shared values', () => {
    const config = sanitizeConfig({
      SHOW_PLAYER_ICON: false,
      SHOW_PLAYER_TEXT: false,
      SHOW_ONLINE_PLAYER_ICON: true,
      SHOW_OFFLINE_PLAYER_TEXT: true,
      SHOW_OFFLINE_PLAYER_TOOLTIP: true,
    });

    expect(config.SHOW_ONLINE_PLAYER_ICON).toBe(true);
    expect(config.SHOW_OFFLINE_PLAYER_ICON).toBe(false);
    expect(config.SHOW_ONLINE_PLAYER_TEXT).toBe(false);
    expect(config.SHOW_OFFLINE_PLAYER_TEXT).toBe(true);
    expect(config.SHOW_OFFLINE_PLAYER_TOOLTIP).toBe(true);
  });
});

describe('normalizeServerUrl', () => {
  it('preserves legacy WS paths and upgrades remote ws to wss', () => {
    expect(normalizeServerUrl('ws://127.0.0.1:8765/web-map/ws')).toBe('ws://127.0.0.1:8765/web-map/ws');
    expect(normalizeServerUrl('ws://example.test/web-map/ws')).toBe('wss://example.test/web-map/ws');
    expect(normalizeServerUrl('wss://example.test:8443/web-map/ws')).toBe('wss://example.test:8443/web-map/ws');
  });

  it('preserves legacy WebTransport paths when upgrading http to https', () => {
    expect(normalizeServerUrl('http://example.test:8766/web-map/wt')).toBe('https://example.test:8766/web-map/wt');
    expect(normalizeServerUrl('https://example.test:8766/web-map/wt')).toBe('https://example.test:8766/web-map/wt');
  });

  it('uses the root endpoint for both transports and keeps explicit paths and queries', () => {
    expect(normalizeServerUrl('relay.test')).toBe('https://relay.test/');
    expect(normalizeServerUrl('relay.test:8766?suite=plain')).toBe('https://relay.test:8766/?suite=plain');
    expect(normalizeServerUrl('ws://127.0.0.1:8765')).toBe('ws://127.0.0.1:8765/');
    expect(normalizeServerUrl('ws://[::1]:8765')).toBe('ws://[::1]:8765/');
    expect(normalizeServerUrl('wss://relay.test/')).toBe('wss://relay.test/');
    expect(normalizeServerUrl('ws://host/p?q=%2F')).toBe('wss://host/p?q=%2F');
  });

  it('returns empty for blank or unsupported input', () => {
    expect(normalizeServerUrl('')).toBe('');
    expect(normalizeServerUrl('   ')).toBe('');
    expect(normalizeServerUrl('ftp://example.test/x')).toBe('');
    expect(normalizeServerUrl('https://user@host')).toBe('');
    expect(normalizeServerUrl('https://host#fragment')).toBe('');
    expect(normalizeServerUrl('https://host:0')).toBe('');
    expect(normalizeServerUrl('not a url :://')).toBe('');
  });
});

describe('transportKindFromUrl', () => {
  it('maps the final scheme to the transport kind', () => {
    expect(transportKindFromUrl('ws://127.0.0.1:8765/web-map/ws')).toBe('websocket');
    expect(transportKindFromUrl('wss://example.test/web-map/ws')).toBe('websocket');
    expect(transportKindFromUrl('https://example.test/web-map/wt?suite=zstd-dict')).toBe('webtransport');
    expect(transportKindFromUrl('http://example.test/web-map/wt')).toBe(null);
    expect(transportKindFromUrl('')).toBe(null);
    expect(transportKindFromUrl('garbage')).toBe(null);
  });
});

describe('filterMapPlayerList', () => {
  const items = [
    { playerName: 'Alice', town: '[归灵庭]' },
    { playerName: 'bob', town: '-' },
    { playerName: 'Carol', town: '[NorthTown]' },
  ];

  it('returns the full list for blank queries', () => {
    expect(filterMapPlayerList(items, '')).toHaveLength(3);
    expect(filterMapPlayerList(items, '   ')).toHaveLength(3);
    expect(filterMapPlayerList(items, null)).toHaveLength(3);
  });

  it('matches player names case-insensitively', () => {
    expect(filterMapPlayerList(items, 'ali').map((item) => item.playerName)).toEqual(['Alice']);
    expect(filterMapPlayerList(items, 'BOB').map((item) => item.playerName)).toEqual(['bob']);
  });

  it('matches town substrings including bracketed names', () => {
    expect(filterMapPlayerList(items, '归灵').map((item) => item.playerName)).toEqual(['Alice']);
    expect(filterMapPlayerList(items, '[north').map((item) => item.playerName)).toEqual(['Carol']);
  });

  it('keeps rows matching either field and drops rows matching neither', () => {
    expect(filterMapPlayerList(items, '-').map((item) => item.playerName)).toEqual(['bob']);
    expect(filterMapPlayerList(items, 'zzz')).toEqual([]);
  });
});

describe('sanitizeConfig server URL migration', () => {
  it('migrates the legacy webtransport selection to SERVER_URL', () => {
    const next = sanitizeConfig({
      ADMIN_WS_URL: 'ws://legacy.test/web-map/ws',
      WEB_MAP_TRANSPORT: 'webtransport',
      WEB_TRANSPORT_URL: 'https://legacy.test:8766/web-map/wt',
      ROOM_CODE: 'room-1',
    });
    expect(next.SERVER_URL).toBe('https://legacy.test:8766/web-map/wt');
    expect(next).not.toHaveProperty('ADMIN_WS_URL');
    expect(next).not.toHaveProperty('WEB_MAP_TRANSPORT');
    expect(next).not.toHaveProperty('WEB_TRANSPORT_URL');
    expect(next.ROOM_CODE).toBe('room-1');
  });

  it('migrates the legacy websocket selection', () => {
    const next = sanitizeConfig({
      ADMIN_WS_URL: 'wss://legacy.test/web-map/ws',
      WEB_MAP_TRANSPORT: 'websocket',
      WEB_TRANSPORT_URL: 'https://legacy.test:8766/web-map/wt',
    });
    expect(next.SERVER_URL).toBe('wss://legacy.test/web-map/ws');
  });

  it('falls back to the ws URL when the legacy WT URL is missing', () => {
    const next = sanitizeConfig({
      ADMIN_WS_URL: 'ws://127.0.0.1:8765/web-map/ws',
      WEB_MAP_TRANSPORT: 'webtransport',
    });
    expect(next.SERVER_URL).toBe('ws://127.0.0.1:8765/web-map/ws');
  });

  it('keeps SERVER_URL when present and ignores legacy keys', () => {
    const next = sanitizeConfig({
      SERVER_URL: 'https://new.test/web-map/wt',
      ADMIN_WS_URL: 'wss://legacy.test/web-map/ws',
      WEB_MAP_TRANSPORT: 'websocket',
    });
    expect(next.SERVER_URL).toBe('https://new.test/web-map/wt');
  });

  it('falls back to the default when the candidate URL is unusable', () => {
    const next = sanitizeConfig({ SERVER_URL: 'ftp://nope' });
    expect(next.SERVER_URL).toBe(DEFAULT_CONFIG.SERVER_URL);
  });
});

describe('sanitizeConfig server profiles', () => {
  it('sanitizes profiles, synthesizes missing ids and drops invalid entries', () => {
    const next = sanitizeConfig({
      SERVER_PROFILES: [
        {
          id: 'p1',
          name: '主服',
          url: 'team-view-relay.example.test',
          roomCode: 'room-1',
          reconnectIntervalMs: 999,
          targetDimension: 'minecraft:overworld',
        },
        { id: '', name: '自动 id', url: 'wss://auto.test/web-map/ws' },
        { name: '没有 URL' },
        { id: 'p2', name: '   ', url: 'wss://x.test/web-map/ws' },
        'garbage',
      ],
      ACTIVE_SERVER_PROFILE_ID: 'p1',
    });
    expect(next.SERVER_PROFILES).toHaveLength(2);
    expect(next.SERVER_PROFILES[0]).toMatchObject({
      id: 'p1',
      name: '主服',
      url: 'https://team-view-relay.example.test/',
      roomCode: 'room-1',
      reconnectIntervalMs: 999,
      targetDimension: 'minecraft:overworld',
    });
    expect(next.SERVER_PROFILES[1].id).toBeTruthy();
    expect(next.SERVER_PROFILES[1].url).toBe('wss://auto.test/web-map/ws');
    expect(next.SERVER_PROFILES[1].reconnectIntervalMs).toBe(DEFAULT_CONFIG.RECONNECT_INTERVAL_MS);
    expect(next.SERVER_PROFILES[1].targetDimension).toBe(DEFAULT_CONFIG.TARGET_DIMENSION);
    expect(next.ACTIVE_SERVER_PROFILE_ID).toBe('p1');
  });

  it('clears the active id when it points nowhere', () => {
    const next = sanitizeConfig({
      SERVER_PROFILES: [{ id: 'p1', name: '主服', url: 'wss://a.test/web-map/ws' }],
      ACTIVE_SERVER_PROFILE_ID: 'missing',
    });
    expect(next.ACTIVE_SERVER_PROFILE_ID).toBe('');
  });

  it('caps saved profiles at the configured limit', () => {
    const profiles = Array.from({ length: 25 }, (_, index) => ({
      id: `p${index}`,
      name: `配置 ${index}`,
      url: 'wss://host.test/web-map/ws',
    }));
    const next = sanitizeConfig({ SERVER_PROFILES: profiles });
    expect(next.SERVER_PROFILES).toHaveLength(SERVER_PROFILE_LIMIT);
    expect(next.SERVER_PROFILES[0].id).toBe('p0');
  });

  it('recognizes bracketed IPv6 loopback as a local host', () => {
    expect(normalizeServerUrl('ws://[::1]:8765/web-map/ws')).toBe('ws://[::1]:8765/web-map/ws');
    expect(transportKindFromUrl('ws://[::1]:8765/web-map/ws')).toBe('websocket');
  });
});

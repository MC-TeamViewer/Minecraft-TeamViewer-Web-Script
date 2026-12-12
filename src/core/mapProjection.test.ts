import { describe, expect, it } from 'vitest';
import { buildLastSeenMarkerContent, formatPlayerPositionSource, formatPlayerUuidSource } from './mapProjection';

it('labels derived UUIDs without adding a label for legacy records', () => {
  expect(formatPlayerUuidSource(6)).toContain('离线名称推导');
  expect(formatPlayerUuidSource()).toBe('');
});

const playerId = '123e4567-e89b-42d3-a456-426614174000';

function buildContent(overrides: Record<string, unknown> = {}) {
  const { config: configOverrides, ...restOverrides } = overrides as {
    config?: Record<string, unknown>;
  };
  return buildLastSeenMarkerContent({
    playerId,
    data: {
      playerName: 'Player',
      playerUUID: playerId,
      x: 120,
      y: 64,
      z: -80,
      lastSeenAtUtcMs: 0,
      positionObservedAtUtcMs: 0,
      offlineDetectedAtUtcMs: 0,
    },
    tabInfo: {
      name: 'Player',
      teamText: '[利雅得]',
    },
    relation: {
      team: 'enemy',
      color: '#dc2626',
      label: '',
    },
    config: {
      SHOW_LABEL_TEAM_INFO: true,
      SHOW_LABEL_TOWN_INFO: true,
      SHOW_OFFLINE_PLAYER_ICON: true,
      SHOW_OFFLINE_PLAYER_TEXT: true,
      SHOW_OFFLINE_PLAYER_TOOLTIP: false,
      ...configOverrides,
    },
    getConfiguredTeamColor: (team) => ({
      friendly: '#2563eb',
      enemy: '#dc2626',
      neutral: '#64748b',
    }[team] || '#64748b'),
    ...restOverrides,
  });
}

describe('last seen marker presentation', () => {
  it('shows manual color and note even without a historical Tab entry', () => {
    const marker = buildContent({
      tabInfo: null,
      relation: { team: 'friendly', source: 'local_mark', color: '#112233', label: '同盟' },
    });
    expect(marker.html).toContain('background:#112233');
    expect(marker.html).toContain('[友军]');
    expect(marker.html).toContain('同盟');
  });

  it('shows the source enemy color without a historical Tab entry', () => {
    const marker = buildContent({ tabInfo: null, relation: { team: 'enemy', source: 'position_override' } });
    expect(marker.html).toContain('background:#dc2626');
    expect(marker.html).toContain('[敌军]');
    expect(marker.tooltip).not.toContain('历史 Tab 城镇');
  });

  it('uses historical Tab town and relation color in a fully translucent offline marker', () => {
    const marker = buildContent();

    expect(marker.html).toContain('opacity:.62');
    expect(marker.html).toContain('border:1px dashed #dc2626');
    expect(marker.html).toContain('[最后出现]');
    expect(marker.html).toContain('[敌军]');
    expect(marker.html).toContain('[利雅得]');
    expect(marker.tooltip).toContain('历史 Tab 城镇: [利雅得]');
  });

  it('keeps historical town metadata in the tooltip when label display is disabled', () => {
    const marker = buildContent({
      config: {
        SHOW_LABEL_TEAM_INFO: false,
        SHOW_LABEL_TOWN_INFO: false,
      },
    });

    expect(marker.html).not.toContain('[敌军]');
    expect(marker.html).not.toContain('[利雅得]');
    expect(marker.tooltip).toContain('历史 Tab 城镇: [利雅得]');
  });

  it('falls back to the neutral last-seen presentation when no historical Tab exists', () => {
    const marker = buildContent({ tabInfo: null, relation: null });

    expect(marker.html).toContain('opacity:.62');
    expect(marker.html).toContain('background:#6b7280');
    expect(marker.html).toContain('border:1px solid #f59e0b');
    expect(marker.html).not.toContain('[利雅得]');
    expect(marker.tooltip).not.toContain('历史 Tab 城镇:');
  });

  it('renders offline icons and labels independently', () => {
    const iconOnly = buildContent({
      config: { SHOW_OFFLINE_PLAYER_ICON: true, SHOW_OFFLINE_PLAYER_TEXT: false },
    });
    const textOnly = buildContent({
      config: { SHOW_OFFLINE_PLAYER_ICON: false, SHOW_OFFLINE_PLAYER_TEXT: true },
    });
    const hidden = buildContent({
      config: { SHOW_OFFLINE_PLAYER_ICON: false, SHOW_OFFLINE_PLAYER_TEXT: false },
    });

    expect(iconOnly.html).toContain('<span class="n-icon"');
    expect(iconOnly.html).not.toContain('[最后出现]');
    expect(textOnly.html).not.toContain('<span class="n-icon"');
    expect(textOnly.html).toContain('data-align="left-anchor"');
    expect(hidden.html).toBe('');
  });

  it('only enables the offline tooltip interaction when configured', () => {
    const marker = buildContent({
      config: { SHOW_OFFLINE_PLAYER_TOOLTIP: true },
    });

    expect(marker.tooltipEnabled).toBe(true);
    expect(marker.html).toContain('nodemc-last-seen-anchor is-tooltip-enabled');
    expect(marker.tooltip).toContain('最后在线:');
    expect(marker.tooltip).toContain('坐标: 120, 64, -80');
  });
});

describe('online player position source', () => {
  it('formats negotiated source metadata for hover details', () => {
    expect(formatPlayerPositionSource({ positionSourceKind: 1 })).toBe('本人自报');
    expect(formatPlayerPositionSource({
      positionSourceKind: 2,
      positionSourceDisplayName: 'Alice',
    })).toBe('玩家代报 · Alice');
    expect(formatPlayerPositionSource({
      positionSourceKind: 'PLAYER_POSITION_SOURCE_KIND_EXTERNAL_SOURCE',
      positionSourceDisplayName: 'Squaremap directly',
    })).toBe('外部来源 · Squaremap directly');
  });
});

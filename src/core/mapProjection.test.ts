import { describe, expect, it } from 'vitest';
import { buildLastSeenMarkerContent } from './mapProjection';

const playerId = '123e4567-e89b-42d3-a456-426614174000';

function buildContent(overrides: Record<string, unknown> = {}) {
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
    },
    getConfiguredTeamColor: (team) => ({
      friendly: '#2563eb',
      enemy: '#dc2626',
      neutral: '#64748b',
    }[team] || '#64748b'),
    ...overrides,
  });
}

describe('last seen marker presentation', () => {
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
});

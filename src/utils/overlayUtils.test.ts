import { describe, expect, it } from 'vitest';
import { sanitizeConfig } from './overlayUtils';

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

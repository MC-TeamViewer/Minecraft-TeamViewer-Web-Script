import { describe, expect, it } from 'vitest';
import {
  createTabPlayerInfoFromNode,
  createTabPlayerLabelCandidate,
  selectTabPlayerLabel,
} from './tabPlayerLabel';

const PLAYER_ID = '123e4567-e89b-42d3-a456-426614174000';

function info(node: Record<string, unknown>) {
  const value = createTabPlayerInfoFromNode({ uuid: PLAYER_ID, name: 'Player', ...node });
  if (!value) throw new Error('missing tab info');
  return value;
}

describe('Tab player labels', () => {
  it('uses the resolved display name instead of an internal scoreboard prefix', () => {
    const value = info({
      displayName: '[利雅得] Player',
      prefixedName: 'nt00011bf146084c',
      scoreboardPrefix: 'nt00011bf146084c',
    });
    expect(value.teamText).toBe('[利雅得]');
  });

  it('does not turn a legacy scoreboard prefix into a town label', () => {
    const value = info({
      displayName: 'nt00011bf146084c',
      prefixedName: 'nt00011bf146084c',
      scoreboardPrefix: 'nt00011bf146084c',
    });
    expect(value.teamText).toBe('');
  });

  it('selects the resolved label regardless of report traversal order', () => {
    const resolved = createTabPlayerLabelCandidate(info({
      displayName: '[利雅得] Player',
      scoreboardPrefix: 'nt00011bf146084c',
    }), 'good-source', 10);
    const legacy = createTabPlayerLabelCandidate(info({
      displayName: 'nt00011bf146084c',
      scoreboardPrefix: 'nt00011bf146084c',
    }), 'legacy-source', 20);

    expect(selectTabPlayerLabel([legacy, resolved])?.teamText).toBe('[利雅得]');
    expect(selectTabPlayerLabel([resolved, legacy])?.teamText).toBe('[利雅得]');
  });
});

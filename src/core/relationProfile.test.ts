import { describe, expect, it } from 'vitest';
import * as networkSchemas from '../network/networkSchemas';
import { compileRelationRules } from './relationRules';
import {
  normalizePlayerId,
  parseManualRelationTags,
  parseRelationProfileText,
  resolvePersonalRelation,
  sanitizeLocalPlayerMarks,
  type RelationProfileV1,
} from './relationProfile';

const PLAYER_ID = '123e4567-e89b-42d3-a456-426614174000';

function profile(overrides: Partial<RelationProfileV1> = {}): RelationProfileV1 {
  return {
    kind: 'team_view_relay_relation_profile',
    schemaVersion: 1,
    sourcePlugin: 'teamviewer.tab-label-relations',
    exportedAtUtcMs: 2000,
    collectedAtUtcMs: 1000,
    localTown: '马德里',
    friendlyTowns: ['马德里', '罗马'],
    enemyTowns: ['东京'],
    friendlyPlayerNames: ['Alice'],
    ...overrides,
  };
}

describe('relation profile import', () => {
  it('normalizes a valid profile and lets friendly win town conflicts', () => {
    const parsed = parseRelationProfileText(JSON.stringify(profile({
      localTown: ' ＭＡＤＲＩＤ ',
      friendlyTowns: ['ＭＡＤＲＩＤ', 'Rome', 'rome'],
      enemyTowns: ['ROME', 'Tokyo'],
      friendlyPlayerNames: ['§aAlice', 'ALICE'],
    })));
    expect(parsed.ok).toBe(true);
    expect(parsed.profile?.localTown).toBe('madrid');
    expect(parsed.profile?.friendlyTowns).toEqual(['madrid', 'rome']);
    expect(parsed.profile?.enemyTowns).toEqual(['tokyo']);
    expect(parsed.profile?.friendlyPlayerNames).toEqual(['alice']);
  });

  it('rejects unrelated, future, malformed and oversized data', () => {
    expect(parseRelationProfileText('{}').ok).toBe(false);
    expect(parseRelationProfileText(JSON.stringify({ ...profile(), schemaVersion: 2 })).error)
      .toContain('版本过新');
    expect(parseRelationProfileText('{').ok).toBe(false);
    expect(parseRelationProfileText(' '.repeat(256 * 1024 + 1)).error).toContain('256 KiB');
  });
});

describe('personal relation precedence', () => {
  it('accepts compact Minecraft UUIDs and strips RGB format codes', () => {
    expect(normalizePlayerId(PLAYER_ID.replace(/-/g, ''))).toBe(PLAYER_ID);
    expect(parseManualRelationTags('§x§f§f§0§0§0§0Enemy')).toEqual(['enemy']);
  });

  it('does not expose room player-mark write commands', () => {
    expect('buildCommandPlayerMarkSet' in networkSchemas).toBe(false);
    expect('buildCommandPlayerMarkClear' in networkSchemas).toBe(false);
    expect('buildCommandPlayerMarkClearAll' in networkSchemas).toBe(false);
  });

  it('uses a hostile position only when no player mark is present', () => {
    const options = {
      player: { playerId: PLAYER_ID, playerName: 'Alice', townCandidates: [] },
      localMarks: {},
      automaticEnabled: false, profile: null, rules: compileRelationRules([]),
    };
    for (const team of ['friendly', 'neutral', 'enemy']) {
      const localMarks = sanitizeLocalPlayerMarks({ [PLAYER_ID]: { team, label: 'custom', color: '#112233' } });
      expect(resolvePersonalRelation({ ...options, localMarks, relationOverride: 3 })).toMatchObject({
        team, source: 'local_mark', mark: { label: 'custom', color: '#112233' },
      });
    }
    expect(resolvePersonalRelation({ ...options, relationOverride: 3 })).toEqual({
      team: 'enemy', source: 'position_override', mark: null,
    });
    for (const relationOverride of [undefined, null, 99]) {
      expect(resolvePersonalRelation({ ...options, relationOverride })).toMatchObject({
        team: 'neutral', source: 'none',
      });
    }
  });

  it('uses local mark, server override, custom rules and Mod profile in that order', () => {
    const player = {
      playerId: PLAYER_ID,
      playerName: 'Alice',
      townCandidates: ['东京'],
    };
    const localMarks = sanitizeLocalPlayerMarks({
      [PLAYER_ID]: { team: 'neutral', color: '#999999', label: '例外', updatedAt: 10 },
    });
    const common = {
      player,
      profile: profile(),
      automaticEnabled: true,
      rules: compileRelationRules([{ id: 'a', enabled: true, field: 'name', operator: 'equals', value: 'alice', team: 'neutral' }]),
    };
    expect(resolvePersonalRelation({ ...common, localMarks }).source).toBe('local_mark');
    expect(resolvePersonalRelation({ ...common, localMarks: {}, relationOverride: 3 }).source).toBe('position_override');
    expect(resolvePersonalRelation({ ...common, localMarks: {} })).toMatchObject({
      team: 'neutral', source: 'custom_rule', ruleNumber: 1,
    });
    expect(resolvePersonalRelation({ ...common, localMarks: {}, rules: compileRelationRules([]) })).toMatchObject({
      team: 'friendly',
      source: 'mod_profile',
    });
    expect(resolvePersonalRelation({
      ...common,
      localMarks: {},
      automaticEnabled: false,
    })).toMatchObject({ team: 'neutral', source: 'none' });
  });

  it('keeps explicit local marks active when automatic recognition is disabled', () => {
    const marks = sanitizeLocalPlayerMarks({
      [PLAYER_ID]: { team: 'enemy', color: '#ff0000', label: '', updatedAt: 10 },
    });
    expect(resolvePersonalRelation({
      player: { playerId: PLAYER_ID, playerName: 'Alice', townCandidates: ['罗马'] },
      localMarks: marks,
      profile: profile(),
      automaticEnabled: false,
      rules: compileRelationRules([]),
    })).toMatchObject({ team: 'enemy', source: 'local_mark' });
  });
});

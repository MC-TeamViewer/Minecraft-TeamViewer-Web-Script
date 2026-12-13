import { describe, expect, it } from 'vitest';
import { createTabPlayerInfoFromNode } from './tabPlayerLabel';
import { compileLabelRule, defaultLabelRule, labelScope, type LabelRule } from './serverLabel';
import { sanitizeConfig } from '../utils/overlayUtils';

function resolve(rule: Partial<LabelRule>, fields = {}) {
  const info = createTabPlayerInfoFromNode({
    uuid: 'test', name: 'NotDianthus', displayName: 'NotDianthus',
    scoreboardPrefix: '§6[韩遂] §b[金城]', scoreboardTeamId: 'nametag_NotDianthus', ...fields,
  })!;
  return compileLabelRule({ ...defaultLabelRule, ...rule }).resolve(info).text;
}

describe('server label rules', () => {
  it('resolves tags from display or the single normalized prefix', () => {
    expect(resolve({})).toBe('[韩遂] [金城]');
    expect(resolve({}, { displayName: '[A][B] NotDianthus' })).toBe('[A] [B]');
    expect(resolve({}, { scoreboardPrefix: '', prefixedName: '[古城]' })).toBe('[古城]');
    expect(resolve({ source: 'scoreboardPrefix' }, { scoreboardPrefix: '', prefixedName: '[古城]' })).toBe('[古城]');
    expect(resolve({}, { scoreboardPrefix: 'other', prefixedName: '[古城]' })).toBe('');
    expect(resolve({ source: 'displayNameRaw' })).toBe('');
    expect(resolve({ source: 'scoreboardSuffix' })).toBe('');
  });
  it('does not guess which identifiers to hide', () => {
    const fields = { scoreboardPrefix: 'nt00011bf146084c' };
    expect(resolve({}, fields)).toBe('');
    expect(resolve({ source: 'scoreboardPrefix', mode: 'full' }, fields)).toBe(fields.scoreboardPrefix);
    expect(resolve({ source: 'scoreboardTeamId', mode: 'full' })).toBe('nametag_NotDianthus');
    expect(resolve({ mode: 'full' }, { displayName: '§b[玩家] NotDianthus' })).toBe('[玩家]');
  });
  it('selects positions with optional brackets', () => {
    expect(resolve({ range: 'first' })).toBe('[韩遂]');
    expect(resolve({ range: 'second', keepBrackets: false })).toBe('金城');
    expect(resolve({ range: 'last' })).toBe('[金城]');
    expect(resolve({ range: 'second' }, { scoreboardPrefix: '[韩遂]' })).toBe('');
  });
  it('matches a capture or the complete match and rejects invalid patterns', () => {
    expect(resolve({ mode: 'regex', pattern: '\\[([^\\]]+)\\]$' })).toBe('金城');
    expect(resolve({ mode: 'regex', pattern: '韩遂' })).toBe('韩遂');
    expect(compileLabelRule({ ...defaultLabelRule, mode: 'regex', pattern: '(' }).error).toBeTruthy();
  });
  it('isolates settings by profile, server and room and preserves rules across config loading', () => {
    const base = { ACTIVE_SERVER_PROFILE_ID: 'a', SERVER_URL: 'ws://localhost', ROOM_CODE: '1' };
    const key = labelScope(base);
    const rule = { ...defaultLabelRule, range: 'last' };
    const rules = sanitizeConfig({ SERVER_LABEL_RULES: { [key]: rule } }).SERVER_LABEL_RULES;
    expect(rules[key]).toEqual(rule);
    for (const change of [{ ROOM_CODE: '2' }, { SERVER_URL: 'ws://other' }, { ACTIVE_SERVER_PROFILE_ID: 'b' }]) {
      expect(rules[labelScope({ ...base, ...change })]).toBeUndefined();
    }
  });
});

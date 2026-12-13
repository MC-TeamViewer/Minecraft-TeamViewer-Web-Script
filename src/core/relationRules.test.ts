import { describe, expect, it } from 'vitest';
import { createConfigExportPayload, parseImportedConfigText } from '../config/configTransfer';
import { sanitizeConfig } from '../utils/overlayUtils';
import { compileRelationRules, type RelationRule } from './relationRules';
import { createTabPlayerInfoFromNode } from './tabPlayerLabel';

const tab = createTabPlayerInfoFromNode({
  uuid: 'a', name: 'Wu', displayName: '[Wu] Wu', prefixedName: '[old]',
  scoreboardPrefix: '§6[孙策] [吴城]', scoreboardSuffix: 'Wu', scoreboardTeamId: 'nt00011bf146084c', scoreboardColorRgb: 0x00ffee,
})!;
const first: RelationRule = { id: 'a', field: 'scoreboardPrefix', operator: 'contains', value: '孙策', team: 'enemy', enabled: true };
const second: RelationRule = { ...first, id: 'b', field: 'name', value: 'ＷＵ', team: 'friendly' };
const match = (changes: Partial<RelationRule>) => compileRelationRules([{ ...first, ...changes }]).match('Wu', tab);

describe('field-based relation rules', () => {
  it('never uses the map label or an unrelated column as a fallback', () => {
    expect(match({ value: 'Wu' })).toBeNull();
    expect(match({ value: 'nt00011bf146084c' })).toBeNull();
    expect(match({ field: 'scoreboardTeamId', value: 'nt00011bf146084c' })).toBeTruthy();
    expect(compileRelationRules([first]).match('Wu', { ...tab, scoreboardPrefix: '', serverLabel: '孙策' })).toBeNull();
    expect(compileRelationRules([first]).match('孙策', null)).toBeNull();
    expect(compileRelationRules([second]).match('Wu', null)?.team).toBe('friendly');
  });
  it('compares raw columns after removing formatting and supports RE2', () => {
    expect(match({ operator: 'starts', value: '[孙策]' })).toBeTruthy();
    expect(match({ operator: 'ends', value: '[吴城]' })).toBeTruthy();
    expect(match({ operator: 'equals', value: '[吴城]' })).toBeNull();
    expect(match({ operator: 'regex', value: '^\\[孙策\\]\\s' })).toBeTruthy();
    expect(match({ field: 'all', value: '[old]' })).toBeNull();
    expect(match({ field: 'scoreboardSuffix', value: 'wu' })).toBeTruthy();
    expect(match({ field: 'displayNameRaw', value: '[Wu]' })).toBeTruthy();
    expect(match({ field: 'scoreboardColor', value: '#00FFEE', operator: 'equals' })).toBeTruthy();
    expect(match({ field: 'scoreboardColor', value: '#00FF' })).toBeNull();
  });
  it('uses the first enabled match and keeps its visible row number', () => {
    expect(compileRelationRules([first, second]).match('Wu', tab)).toMatchObject({ team: 'enemy', number: 1 });
    expect(compileRelationRules([second, first]).match('Wu', tab)?.team).toBe('friendly');
    expect(compileRelationRules([{ ...first, enabled: false }, second]).match('Wu', tab)).toMatchObject({ team: 'friendly', number: 2 });
  });
  it('rejects invalid expressions and empty values without matching missing data', () => {
    const compiled = compileRelationRules([{ ...first, operator: 'regex', value: '(' }, { ...second, value: '  ' }]);
    expect(compiled.errors.size).toBe(2);
    expect(compiled.match('Wu', tab)).toBeNull();
    expect(compileRelationRules([{ ...first, operator: 'regex', value: '.*' }]).match('Wu', null)).toBeNull();
  });
  it('upgrades prefix references once without changing rule order, values or room settings', () => {
    const label = { source: 'prefixedName', mode: 'brackets', range: 'second', pattern: '', keepBrackets: false };
    const legacy = {
      RELATION_RULES: [{ ...first, field: 'prefixedName' }, second, { ...first, id: 'c', enabled: false, field: 'prefixedName', value: 'prefixedName' }],
      SERVER_LABEL_RULES: { '["a"]': label, '["b"]': { ...label, mode: 'full' } },
    };
    const config = sanitizeConfig(legacy);
    expect(config.RELATION_RULES).toEqual([first, second, { ...first, id: 'c', enabled: false, value: 'prefixedName' }]);
    expect(config.SERVER_LABEL_RULES).toEqual({
      '["a"]': { ...label, source: 'scoreboardPrefix' }, '["b"]': { ...label, source: 'scoreboardPrefix', mode: 'full' },
    });
    expect(parseImportedConfigText(JSON.stringify(legacy)).config).toEqual(config);
    const reloaded = sanitizeConfig(config);
    expect(reloaded.RELATION_RULES).toEqual(config.RELATION_RULES);
    expect(reloaded.SERVER_LABEL_RULES).toEqual(config.SERVER_LABEL_RULES);
  });
  it('migrates legacy text once and keeps rules on room changes and config transfers', () => {
    const legacy = { FRIENDLY_TAGS: '吴城，罗马,吴城', ENEMY_TAGS: '孙策' };
    const config = sanitizeConfig(legacy);
    expect(config.RELATION_RULES.map(r => r.value)).toEqual(['吴城', '罗马', '孙策']);
    expect(compileRelationRules(config.RELATION_RULES).match('Wu', tab)?.team).toBe('friendly');
    expect(sanitizeConfig({ ...config, ROOM_CODE: 'other' }).RELATION_RULES).toEqual(config.RELATION_RULES);
    expect(parseImportedConfigText(JSON.stringify(createConfigExportPayload(config))).config?.RELATION_RULES).toEqual(config.RELATION_RULES);
    expect(sanitizeConfig({ ...legacy, RELATION_RULES: [] }).RELATION_RULES).toEqual([]);
    expect(sanitizeConfig({ RELATION_RULES: [null, { ...first, field: 'serverLabel' }, first, first] }).RELATION_RULES).toEqual([first]);
  });
});

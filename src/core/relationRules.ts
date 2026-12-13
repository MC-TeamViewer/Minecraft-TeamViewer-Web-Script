import { RE2JS } from 're2js';
import { labelFields, type LabelSamples } from './serverLabel';
import { normalizeRelationText, parseManualRelationTags, stripMinecraftFormatting, type LocalPlayerMark } from './relationProfile';
import type { TabPlayerInfo } from './tabPlayerLabel';

export const relationFields = {
  name: '玩家原名', ...labelFields, scoreboardColor: '队伍颜色', all: '全部文本字段',
} as const;
export const operators = { contains: '包含', equals: '等于', starts: '开头是', ends: '结尾是', regex: '正则表达式' } as const;
export const teamNames = { friendly: '友军', enemy: '敌军', neutral: '中立' } as const;
export type RelationField = keyof typeof relationFields;
export type RelationRule = {
  id: string;
  enabled: boolean;
  field: RelationField;
  operator: keyof typeof operators;
  value: string;
  team: LocalPlayerMark['team'];
};
export type CompiledRules = ReturnType<typeof compileRelationRules>;
export type RelationEditor = {
  read: () => RelationRule[];
  apply: (rules: RelationRule[]) => void;
  preview: (row: LabelSamples['rows'][number], rules: CompiledRules) => {
    team: RelationRule['team']; sourceLabel: string; color: string;
  };
};

export function sanitizeRelationRules(config: Record<string, unknown>): RelationRule[] {
  // An explicitly empty list is a saved choice, never re-import old keywords.
  if (!('RELATION_RULES' in config)) {
    return (['friendly', 'enemy'] as const).flatMap(team =>
      parseManualRelationTags(config[team === 'friendly' ? 'FRIENDLY_TAGS' : 'ENEMY_TAGS'])
        .map((value, i): RelationRule => ({ id: `legacy-${team}-${i}`, enabled: true, field: 'all', operator: 'contains', value, team })));
  }
  if (!Array.isArray(config.RELATION_RULES)) return [];
  const seen = new Set<string>();
  const rules: RelationRule[] = [];
  for (const item of config.RELATION_RULES) {
    if (!item || typeof item !== 'object') continue;
    const field = item.field === 'prefixedName' ? 'scoreboardPrefix' : item.field;
    if (typeof item.id !== 'string' || !item.id || seen.has(item.id)
      || typeof item.value !== 'string' || typeof item.enabled !== 'boolean'
      || !Object.keys(relationFields).includes(field)
      || !Object.keys(operators).includes(item.operator)
      || !Object.keys(teamNames).includes(item.team)) continue;
    seen.add(item.id);
    const { id, enabled, operator, value, team } = item;
    rules.push({ id, enabled, field, operator: field === 'scoreboardColor' ? 'equals' : operator, value, team });
  }
  return rules;
}

export function compileRelationRules(rules: readonly RelationRule[]) {
  const errors = new Map<string, string>();
  const checks: { field: RelationField; test: (text: string) => boolean; team: RelationRule['team']; number: number }[] = [];
  rules.forEach(({ id, field, operator, value, team, enabled }, i) => {
    if (!enabled) return;
    const key = normalizeRelationText(value);
    if (!key) return errors.set(id, '请输入匹配值');
    if (field === 'scoreboardColor' && !/^#[\da-f]{6}$/.test(key)) return errors.set(id, '请选择队伍颜色');
    let test: (text: string) => boolean;
    if (operator === 'regex' && field !== 'scoreboardColor') {
      if (value.length > 256) return errors.set(id, '正则表达式最多 256 个字符');
      try {
        const re = RE2JS.compile(value);
        test = text => re.matcher(text).find();
      } catch (e) {
        return errors.set(id, `表达式无效：${e instanceof Error ? e.message : String(e)}`);
      }
    } else {
      test = text => {
        const normalized = text.toLowerCase();
        if (field === 'scoreboardColor' || operator === 'equals') return normalized === key;
        if (operator === 'starts') return normalized.startsWith(key);
        if (operator === 'ends') return normalized.endsWith(key);
        return normalized.includes(key);
      };
    }
    checks.push({ field, test, team, number: i + 1 });
  });

  function match(name: string, tab?: TabPlayerInfo | null) {
    if (!checks.length) return null;
    const fields: Partial<Record<RelationField, string>> = {};
    for (const check of checks) {
      const field = check.field;
      // The legacy all-text input deliberately excludes the derived map label and color.
      const text = fields[field] ??= stripMinecraftFormatting(field === 'all'
        ? [tab?.displayNameRaw, tab?.scoreboardPrefix, tab?.scoreboardSuffix,
          tab?.scoreboardTeamId, tab?.teamText, name].filter(Boolean).join(' ')
        : field === 'name' ? name : tab?.[field]).normalize('NFKC').trim();
      if (text && check.test(text)) return check;
    }
    return null;
  }
  return { match, errors };
}

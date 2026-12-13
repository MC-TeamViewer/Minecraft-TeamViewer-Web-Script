import { RE2JS } from 're2js';
import type { TabPlayerInfo } from './tabPlayerLabel';

export const labelFields = {
  displayNameRaw: 'Tab 显示名', scoreboardPrefix: '计分板前缀', scoreboardSuffix: '计分板后缀',
  scoreboardTeamId: '队伍 ID',
} as const;
export type LabelField = keyof typeof labelFields;
export type LabelRule = {
  source: 'auto' | LabelField;
  mode: 'brackets' | 'full' | 'regex';
  range: 'all' | 'first' | 'second' | 'last';
  keepBrackets: boolean;
  pattern: string;
};
export const defaultLabelRule: LabelRule = {
  source: 'auto', mode: 'brackets', range: 'all', keepBrackets: true, pattern: '',
};
export type LabelSamples = {
  scope: string;
  room: string;
  rule: LabelRule;
  rows: { id: string; info: TabPlayerInfo; live: boolean; noTab?: boolean; relationOverride?: number }[];
};

export function labelScope(config: { ACTIVE_SERVER_PROFILE_ID: string; SERVER_URL: string; ROOM_CODE: string }) {
  return JSON.stringify([config.ACTIVE_SERVER_PROFILE_ID, config.SERVER_URL, config.ROOM_CODE]);
}

export function sanitizeLabelRules(input: unknown): Record<string, LabelRule> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const rules: Record<string, LabelRule> = {};
  for (const [key, rule] of Object.entries(input)) {
    if (!key.startsWith('[') || !rule || typeof rule !== 'object') continue;
    const source = rule.source === 'prefixedName' ? 'scoreboardPrefix' : rule.source;
    rules[key] = {
      source: Object.keys(labelFields).includes(source) ? source : 'auto',
      mode: ['full', 'regex'].includes(rule.mode) ? rule.mode : 'brackets',
      range: ['first', 'second', 'last'].includes(rule.range) ? rule.range : 'all',
      keepBrackets: rule.keepBrackets !== false,
      pattern: typeof rule.pattern === 'string' ? rule.pattern.slice(0, 256) : '',
    };
  }
  return rules;
}

export function plainLabel(text: string) {
  return text.replace(/§[0-9a-fk-orx]/gi, '').trim();
}

export function compileLabelRule(rule: LabelRule) {
  let regex: RE2JS | undefined;
  let error = '';
  if (rule.mode === 'regex') {
    if (!rule.pattern) error = '请输入正则表达式';
    else {
      try { regex = RE2JS.compile(rule.pattern); }
      catch (e) { error = `表达式无效：${e instanceof Error ? e.message : String(e)}`; }
    }
  }
  function extract(text: string) {
    if (!text || error) return '';
    if (rule.mode === 'full') return text;
    if (regex) {
      const match = regex.matcher(text);
      return match.find() ? (match.group(match.groupCount() ? 1 : 0) || '').trim() : '';
    }
    const tags = text.match(/\[[^\[\]]+\]/g) || [];
    const selected = rule.range === 'all' ? tags : [tags[rule.range === 'first' ? 0 : rule.range === 'second' ? 1 : tags.length - 1]];
    return selected.filter(Boolean).map(tag => rule.keepBrackets ? tag : tag.slice(1, -1).trim()).join(' ');
  }
  const fields: LabelField[] = rule.source === 'auto' ? ['displayNameRaw', 'scoreboardPrefix'] : [rule.source];
  function resolve(info: TabPlayerInfo) {
    for (const field of fields) {
      let text = extract(plainLabel(info[field]));
      // The map already prints the profile name after the label.
      if (field === 'displayNameRaw' && rule.mode === 'full' && info.name && text.endsWith(info.name)) {
        text = text.slice(0, -info.name.length).trim();
      }
      if (text) return { text, field };
    }
    return { text: '', field: null };
  }
  return { resolve, error };
}

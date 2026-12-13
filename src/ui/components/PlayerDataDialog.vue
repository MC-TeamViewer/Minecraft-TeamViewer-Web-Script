<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Check, ChevronLeft, ChevronRight, RefreshCw, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-vue-next';
import { MC_COLOR_CODE_MAP } from '../../constants';
import { compileRelationRules, teamNames, type RelationEditor, type RelationRule } from '../../core/relationRules';
import RelationRuleList from './RelationRuleList.vue';
import type { TabPlayerInfo } from '../../core/tabPlayerLabel';
import {
  compileLabelRule, defaultLabelRule, labelFields, plainLabel,
  type LabelField, type LabelRule, type LabelSamples,
} from '../../core/serverLabel';

const props = defineProps<{
  read: (includePositions?: boolean) => LabelSamples;
  apply?: (scope: string, rule: LabelRule) => boolean;
  relations?: RelationEditor;
  hasRules?: boolean;
  enabled: boolean;
}>();
const dialog = ref<HTMLDialogElement>();
const titleId = props.relations ? 'relation-editor-title' : 'label-editor-title';
const list = ref<InstanceType<typeof RelationRuleList>>();
const rules = ref<RelationRule[]>([]);
const compiled = computed(() => compileRelationRules(rules.value));
const samples = shallowRef<LabelSamples>();
const draft = reactive({ ...defaultLabelRule });
const query = ref('');
const more = ref(false);
const hideEmpty = ref(false);
const formatted = ref(false);
const titles = {
  name: props.relations ? '玩家原名' : '预览玩家', ...labelFields,
  scoreboardColor: '队伍颜色', result: props.relations ? '识别结果' : '显示预览',
};
type Column = keyof typeof titles;
const sort = ref<'live' | Column>('live');
const descending = ref(false);
function toggleSort(field: Column) {
  descending.value = sort.value === field && !descending.value;
  sort.value = field;
}
const page = ref(0);
const pageSize = 8;
const warning = ref('');
const fields = Object.keys(labelFields) as LabelField[];
const resolver = computed(() => compileLabelRule({ ...draft }));
const invalid = computed(() => props.relations ? compiled.value.errors.size > 0 : !!resolver.value.error);
const rows = computed(() => samples.value?.rows || []);
const chosen = (field: Column) => !props.relations && field === draft.source;
const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase();
  return rows.value.filter(({ info }) => !needle || [info.name, info.scoreboardColor || '', ...fields.map(field => info[field])]
    .some(value => value.toLowerCase().includes(needle)));
});
const populated = computed(() => {
  const counts: Partial<Record<Column, number>> = {};
  if (hideEmpty.value) {
    for (const field of [...fields, 'scoreboardColor'] as const) {
      counts[field] = filtered.value.filter(({ info }) => plainLabel(info[field] || '')).length;
    }
  }
  return counts;
});
const showColor = computed(() => more.value && populated.value.scoreboardColor !== 0);
const columns = computed(() => fields.filter(field => populated.value[field] !== 0
  && (field !== 'scoreboardTeamId' || more.value || chosen(field))));
const headers = computed<Column[]>(() => ['name', ...columns.value, ...(showColor.value ? ['scoreboardColor' as const] : []), 'result']);
function selectField(field: Column) {
  if (field === 'result') return;
  if (props.relations) list.value?.add(field);
  else if (field !== 'name' && field !== 'scoreboardColor') draft.source = field;
}
const preview = computed(() => filtered.value.map(row => ({
  ...row,
  label: props.relations ? null : resolver.value.resolve(row.info),
  result: props.relations?.preview(row, compiled.value),
})));
const matched = computed(() => preview.value.filter(row => row.label?.text).length);
const counts = computed(() => {
  const totals = { friendly: 0, enemy: 0, neutral: 0 };
  for (const { result } of preview.value) if (result) totals[result.team]++;
  return totals;
});
const sorted = computed(() => {
  const key = sort.value;
  const direction = descending.value ? -1 : 1;
  const byName = (a: typeof preview.value[number], b: typeof preview.value[number]) => a.info.name.localeCompare(b.info.name);
  if (key === 'live') return preview.value.slice().sort((a, b) => Number(b.live) - Number(a.live) || byName(a, b));
  return preview.value.map(row => ({ row, value: key === 'result'
    ? (row.result ? teamNames[row.result.team] : row.label?.text || '')
    : plainLabel(row.info[key] || '') }))
    .sort((a, b) => Number(!a.value) - Number(!b.value) || direction * a.value.localeCompare(b.value) || byName(a.row, b.row))
    .map(item => item.row);
});
const visible = computed(() => sorted.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
watch([query, sort, descending], () => { page.value = 0; });

const selectedId = ref('');
watch(visible, () => {
  if (props.relations || visible.value.some(row => row.id === selectedId.value)) return;
  selectedId.value = (visible.value.find(row => row.label?.text) ?? visible.value[0])?.id ?? '';
});
const sample = computed(() => visible.value.find(row => row.id === selectedId.value));
const choices = { all: '全部标签', first: '第一个标签', second: '第二个标签', last: '最后一个标签', full: '完整文本', regex: '自定义正则' } as const;
type Choice = keyof typeof choices;
const choice = computed<Choice>({
  get: () => draft.mode === 'brackets' ? draft.range : draft.mode,
  set(value) {
    if (value === 'full' || value === 'regex') draft.mode = value;
    else { draft.mode = 'brackets'; draft.range = value; }
  },
});
function example(key: Choice) {
  if (key === 'regex') return 'RE2';
  if (!sample.value) return '暂无样本';
  const rule: LabelRule = key === 'full' ? { ...draft, mode: 'full' } : { ...draft, mode: 'brackets', range: key };
  return compileLabelRule(rule).resolve(sample.value.info).text || '无匹配';
}
const sourceField = computed(() => {
  if (draft.source !== 'auto') return draft.source;
  if (!sample.value) return null;
  return sample.value.label?.field ?? compileLabelRule(defaultLabelRule).resolve(sample.value.info).field;
});

function textRuns(info: TabPlayerInfo, field: LabelField) {
  const spans = field === 'scoreboardTeamId' ? null : info.spans[field];
  if (spans?.length && !info[field].includes('§')) {
    return spans.map(span => ({
      text: span.text,
      style: {
        color: span.colorArgb == null ? undefined : `#${(span.colorArgb & 0xffffff).toString(16).padStart(6, '0')}`,
        fontWeight: span.bold ? 'bold' : undefined,
        fontStyle: span.italic ? 'italic' : undefined,
      },
    }));
  }
  return info[field].split(/(?=§[0-9a-fr])/i).map(part => ({
    text: plainLabel(part),
    style: { color: part.startsWith('§') ? MC_COLOR_CODE_MAP[part[1]?.toLowerCase() as keyof typeof MC_COLOR_CODE_MAP] : undefined },
  }));
}

function refresh() {
  const data = props.read(!!props.relations);
  if (data.scope !== samples.value?.scope) {
    Object.assign(draft, data.rule);
    query.value = '';
    selectedId.value = '';
  }
  samples.value = data;
  page.value = 0;
  warning.value = '';
}
function open() {
  if (props.relations) rules.value = props.relations.read();
  refresh();
  dialog.value?.showModal();
}
function save() {
  if (!samples.value || invalid.value) return;
  if (props.relations) {
    props.relations.apply(rules.value);
    dialog.value?.close();
  } else if (props.apply?.(samples.value.scope, { ...draft })) dialog.value?.close();
  else warning.value = '连接已变化，请刷新样本。';
}
</script>

<template>
  <button v-if="relations" type="button" class="full-width n-btn-primary rule-open" @click="open">
    <SlidersHorizontal :size="16" />{{ hasRules ? '配置' : '添加' }}敌友识别规则<ChevronRight :size="16" />
  </button>
  <button v-else type="button" class="n-link-btn label-open" @click="open">设置玩家标签<ChevronRight :size="15" /></button>
  <dialog ref="dialog" class="label-editor" :class="{ 'relation-dialog': relations }" :aria-labelledby="titleId" @close="samples = undefined" @keydown.stop>
    <template v-if="samples">
      <header>
        <strong :id="titleId">{{ relations ? '敌友识别规则' : '玩家标签设置' }}</strong>
        <span class="room">房间 · {{ samples.room }}</span>
        <button class="n-btn-ghost" title="关闭" aria-label="关闭" @click="dialog?.close()"><X /></button>
      </header>
      <section v-if="!relations" class="label-options">
        <div class="label-source">
          <label>标签来源<select v-model="draft.source">
            <option value="auto">自动识别 · Tab 优先</option>
            <option v-for="field in fields" :key="field" :value="field">{{ labelFields[field] }}</option>
          </select></label>
          <label v-if="draft.mode === 'brackets'"><input type="checkbox" v-model="draft.keepBrackets" />保留方括号</label>
        </div>
        <fieldset>
          <legend>显示内容</legend>
          <label v-for="(title, key) in choices" :key="key" :class="{ chosen: choice === key }">
            <input type="radio" name="label-content" v-model="choice" :value="key" />
            <span>{{ title }}<small>{{ example(key) }}</small></span>
          </label>
        </fieldset>
        <label v-if="draft.mode === 'regex'" class="pattern">正则表达式 · RE2（第一捕获组或完整匹配）
          <input type="text" v-model="draft.pattern" maxlength="256" spellcheck="false" placeholder="\[([^\]]+)\]" />
        </label>
        <div v-if="resolver.error || warning" role="alert">{{ resolver.error || warning }}</div>
        <div v-if="sample" class="label-preview" aria-live="polite">
          <div><small>原始数据{{ sourceField ? ` · ${labelFields[sourceField]}` : '' }}</small>
            {{ sourceField ? sample.info[sourceField] || '字段为空' : '未匹配到标签' }}
          </div>
          <ArrowRight />
          <div><small>地图预览{{ sample.label?.text ? '' : ' · 无标签' }}</small>
            <b class="result">{{ sample.label?.text }}</b> {{ sample.info.name || sample.id }}
          </div>
        </div>
        <strong v-if="!enabled">玩家标签已隐藏 · 仅预览</strong>
      </section>
      <div class="tools">
        <label class="search"><Search /><input v-model="query" type="text" aria-label="搜索样本" placeholder="搜索玩家或字段内容" /></label>
        <button class="n-btn-ghost" title="刷新样本" aria-label="刷新样本" @click="refresh"><RefreshCw /></button>
        <select v-model="sort" aria-label="排序" @change="descending = false">
          <option value="live">实时优先</option>
          <option v-for="(title, field) in titles" :key="field" :value="field">按{{ title }}</option>
        </select>
        <label><input type="checkbox" v-model="more" />更多字段</label>
        <label title="按全部搜索结果统计，跨页保留有值的列"><input type="checkbox" v-model="hideEmpty" />隐藏空列</label>
        <label><input type="checkbox" v-model="formatted" />格式预览</label>
      </div>
      <div class="sample-grid">
        <table>
          <thead><tr>
            <th v-for="field in headers" :key="field" :class="{ chosen: chosen(field) }"
                :aria-sort="sort !== field ? undefined : descending ? 'descending' : 'ascending'">
              <div class="column-heading">
                <button v-if="field !== 'result' && (relations || field in labelFields)" :aria-pressed="relations ? undefined : chosen(field)"
                  :title="relations ? `添加${titles[field]}规则` : `将${titles[field]}设为标签来源`" @click="selectField(field)">
                  <Check v-if="chosen(field)" />{{ titles[field] }}
                </button>
                <template v-else>{{ titles[field] }}</template>
                <button type="button" class="column-sort" :title="`按${titles[field]}${sort === field && !descending ? '降序' : '升序'}排列`" @click="toggleSort(field)">
                  <ArrowUpDown v-if="sort !== field" /><ArrowDown v-else-if="descending" /><ArrowUp v-else />
                </button>
              </div>
              <small v-if="populated[field]">{{ populated[field] }} / {{ filtered.length }} 人有值</small>
            </th>
          </tr></thead>
          <tbody><tr v-for="{id, live, info, label, result, noTab} in visible" :key="id" :class="{ selected: !relations && sample?.id === id }" @click="!relations && (selectedId = id)">
            <td :title="id"><b v-if="relations">{{ info.name || id }}</b>
              <label v-else><input type="radio" name="preview-player" :checked="sample?.id === id" @change="selectedId = id" />{{ info.name || id }}</label>
              <small :class="{ live }">{{ noTab ? '无 Tab' : live ? '实时' : '历史' }}</small>
              <small class="mobile-label" v-if="result"><i :style="{background: result.color}" />{{ teamNames[result.team] }} · {{ result.sourceLabel }}</small>
              <small class="mobile-label" v-else>{{ label?.text || '无标签' }}</small>
            </td>
            <td v-for="field in columns" :key="field" :class="{ chosen: chosen(field) }" :title="info[field]">
              <span v-if="formatted && info[field]" class="mc"><span v-for="(run, index) of textRuns(info, field)" :key="index" :style="run.style">{{ run.text }}</span></span>
              <span v-else>{{ info[field] || '–' }}</span>
            </td>
            <td v-if="showColor"><i v-if="info.scoreboardColor" :style="{background: info.scoreboardColor}" />{{ info.scoreboardColor || '–' }}</td>
            <td v-if="result" class="rule-result"><i :style="{background: result.color}" /><b>{{ teamNames[result.team] }}</b><small>{{ result.sourceLabel }}</small></td>
            <td v-else-if="label"><b class="result">{{ label.text }}</b> {{ info.name }}<small>{{ label.field ? labelFields[label.field] : '无标签' }}</small></td>
          </tr></tbody>
        </table>
        <p v-if="!visible.length">{{ rows.length ? '没有符合搜索条件的玩家' : '尚未收到 Tab 数据' }}</p>
      </div>
      <div class="pager">
        <strong v-if="relations">友军 {{ counts.friendly }} · 敌军 {{ counts.enemy }} · 中立 {{ counts.neutral }}</strong>
        <strong v-else>匹配 {{ matched }} / {{ filtered.length }} 人</strong>
        <button class="n-btn-ghost" title="上一页" aria-label="上一页" :disabled="!page" @click="page--"><ChevronLeft /></button>
        {{ page + 1 }} / {{ Math.max(1, Math.ceil(filtered.length / pageSize)) }}
        <button class="n-btn-ghost" title="下一页" aria-label="下一页" :disabled="(page + 1) * pageSize >= filtered.length" @click="page++"><ChevronRight /></button>
      </div>
      <RelationRuleList v-if="relations" ref="list" v-model="rules" :errors="compiled.errors" />
      <p v-if="relations && !enabled">自动识别已关闭，预览仅显示逐玩家标记和服务端标记</p>
      <footer>
        <button v-if="relations" class="n-btn-ghost" :disabled="!rules.length" @click="rules = []"><RotateCcw />清空规则</button>
        <button v-else class="n-btn-ghost" @click="Object.assign(draft, defaultLabelRule)"><RotateCcw />恢复默认</button>
        <button class="n-btn-ghost" @click="dialog?.close()">取消</button>
        <button class="apply-label" :disabled="invalid" @click="save"><Check />{{ relations ? '应用' : '应用设置' }}</button>
      </footer>
    </template>
  </dialog>
</template>

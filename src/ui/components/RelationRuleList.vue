<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-vue-next';
import { operators, relationFields, teamNames, type RelationField, type RelationRule } from '../../core/relationRules';

const rules = defineModel<RelationRule[]>({ required: true });
defineProps<{ errors: Map<string, string> }>();
const list = ref<HTMLElement>();

function add(field: RelationField = 'scoreboardPrefix') {
  const color = field === 'scoreboardColor';
  rules.value.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, enabled: true, field,
    operator: color ? 'equals' : 'contains', value: color ? '#ff5555' : '', team: 'friendly',
  });
  nextTick(() => list.value?.querySelector<HTMLInputElement>('.rule-row:last-child .rule-value')?.focus());
}
defineExpose({ add });

function changeField(rule: RelationRule, event: Event) {
  const field = (event.target as HTMLSelectElement).value as RelationField;
  if (field === 'scoreboardColor') {
    rule.operator = 'equals';
    rule.value = /^#[\da-f]{6}$/i.test(rule.value) ? rule.value : '#ff5555';
  } else if (rule.field === 'scoreboardColor') {
    rule.operator = 'contains';
    rule.value = '';
  }
  rule.field = field;
}

function move(index: number, offset: number) {
  const [rule] = rules.value.splice(index, 1);
  rules.value.splice(index + offset, 0, rule);
  nextTick(() => list.value?.children[index + offset]?.scrollIntoView({ block: 'nearest' }));
}
</script>

<template>
  <div class="rule-editor">
    <div class="rule-heading">
      <strong>识别规则</strong><span>本站共用 · 首条命中生效</span>
      <button type="button" class="n-link-btn" @click="add()"><Plus />添加规则</button>
    </div>
    <div ref="list" class="rule-list">
      <div v-for="(rule, i) in rules" :key="rule.id" class="rule-row" :class="{ muted: !rule.enabled }">
        <label><input v-model="rule.enabled" type="checkbox" :aria-label="`启用规则 ${i+1}`" />{{ i + 1 }}</label>
        <select :value="rule.field" aria-label="识别字段" @change="changeField(rule, $event)">
          <option v-for="(name, field) in relationFields" :key="field" :value="field">{{ name }}</option>
        </select>
        <select v-model="rule.operator" aria-label="匹配方式" :disabled="rule.field === 'scoreboardColor'">
          <option v-for="(name, key) in operators" :key="key" :value="key">{{ name }}</option>
        </select>
        <input v-if="rule.field === 'scoreboardColor'" v-model="rule.value" type="color" class="rule-value" aria-label="队伍颜色" :title="rule.value" />
        <input v-else v-model="rule.value" type="text" class="rule-value" aria-label="匹配值" :aria-invalid="errors.has(rule.id)"
          :placeholder="rule.operator === 'regex' ? 'RE2 正则表达式' : '匹配值'" :maxlength="rule.operator === 'regex' ? 256 : undefined" spellcheck="false" />
        <select v-model="rule.team" aria-label="判定阵营">
          <option v-for="(name, key) in teamNames" :key="key" :value="key">{{ name }}</option>
        </select>
        <div class="rule-actions">
          <button class="n-btn-ghost" title="上移" aria-label="上移" :disabled="!i" @click="move(i, -1)"><ArrowUp /></button>
          <button class="n-btn-ghost" title="下移" aria-label="下移" :disabled="i === rules.length - 1" @click="move(i, 1)"><ArrowDown /></button>
          <button class="n-btn-ghost" title="删除规则" aria-label="删除规则" @click="rules.splice(i, 1)"><Trash2 /></button>
        </div>
        <span v-if="errors.has(rule.id)" role="alert">{{ errors.get(rule.id) }}</span>
      </div>
    </div>
  </div>
</template>

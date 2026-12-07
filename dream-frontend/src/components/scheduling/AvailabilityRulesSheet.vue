<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    :title="t('scheduling.rulesTitle')"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="space-y-2">
      <div
        v-for="card in ruleCards"
        :key="card.key"
        class="rounded-xl border border-slate-300 bg-slate-50/70 p-2.5"
      >
        <div class="flex items-center gap-1.5">
          <span
            :class="[
              'grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-slate-200 bg-white',
              card.iconTone,
            ]"
          >
            <t-icon :name="card.icon" size="14px" />
          </span>
          <p class="text-[14px] font-bold text-slate-900">{{ card.title }}</p>
        </div>
        <p class="mt-1 text-[12px] font-medium leading-relaxed text-slate-600">
          {{ card.body }}
        </p>
      </div>
    </div>

    <template #footer>
      <DreamButton
        variant="primary"
        block
        data-testid="rules-got-it-btn"
        @click="emit('update:visible', false)"
      >
        {{ t('scheduling.rulesGotIt') }}
      </DreamButton>
    </template>
  </DreamBottomSheet>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { DreamBottomSheet, DreamButton } from '../ui';

defineProps<{
  visible: boolean;
}>();

const emit = defineEmits<{
  'update:visible': [value: boolean];
}>();

const { t } = useI18n();

const ruleCards = computed(() => [
  {
    key: 'r1',
    icon: 'calendar',
    iconTone: 'text-indigo-600',
    title: t('scheduling.rulesCards.r1Title'),
    body: t('scheduling.rulesCards.r1Body'),
  },
  {
    key: 'r2',
    icon: 'refresh',
    iconTone: 'text-amber-600',
    title: t('scheduling.rulesCards.r2Title'),
    body: t('scheduling.rulesCards.r2Body'),
  },
  {
    key: 'r3',
    icon: 'view-module',
    iconTone: 'text-emerald-700',
    title: t('scheduling.rulesCards.r3Title'),
    body: t('scheduling.rulesCards.r3Body'),
  },
  {
    key: 'r4',
    icon: 'check-circle',
    iconTone: 'text-emerald-700',
    title: t('scheduling.rulesCards.r4Title'),
    body: t('scheduling.rulesCards.r4Body'),
  },
  {
    key: 'r5',
    icon: 'error-circle',
    iconTone: 'text-rose-600',
    title: t('scheduling.rulesCards.r5Title'),
    body: t('scheduling.rulesCards.r5Body'),
  },
  {
    key: 'r6',
    icon: 'usergroup',
    iconTone: 'text-amber-600',
    title: t('scheduling.rulesCards.r6Title'),
    body: t('scheduling.rulesCards.r6Body'),
  },
  {
    key: 'r7',
    icon: 'layers',
    iconTone: 'text-slate-700',
    title: t('scheduling.rulesCards.r7Title'),
    body: t('scheduling.rulesCards.r7Body'),
  },
  {
    key: 'r8',
    icon: 'cursor',
    iconTone: 'text-slate-700',
    title: t('scheduling.rulesCards.r8Title'),
    body: t('scheduling.rulesCards.r8Body'),
  },
]);
</script>

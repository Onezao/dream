<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomSheet
    :visible="visible"
    body-tone="white"
    @update:visible="emit('update:visible', $event)"
    @close="emit('close')"
  >
    <template #header>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="truncate text-[16px] font-bold text-slate-900">
            {{ resolvedTitle }}
          </h3>
          <span
            v-if="helpResult"
            :class="[
              'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold',
              roleBadgeClass,
            ]"
          >
            {{ roleLabel }}
          </span>
        </div>
        <p
          v-if="helpResult?.document.frontmatter.subtitle"
          class="mt-0.5 text-[12px] font-medium text-slate-600 leading-snug"
        >
          {{ helpResult.document.frontmatter.subtitle }}
        </p>
      </div>
    </template>

    <div v-if="loading" class="py-10 text-center text-[13px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <div v-else-if="!helpResult" class="py-10 text-center text-[13px] text-slate-600">
      {{ t('help.emptyState') }}
    </div>

    <div v-else class="space-y-4">
      <!-- Fallback locale notice -->
      <div
        v-if="helpResult.isFallbackLocale"
        class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-medium text-amber-900"
      >
        {{ t('help.fallbackLocaleNotice') }}
      </div>

      <!-- Subtle smooth-scroll anchor links (no jumpy tab switching) -->
      <div
        v-if="sections.length > 1"
        class="flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-3"
      >
        <button
          v-for="sec in sections"
          :key="sec.id"
          type="button"
          class="rounded-full bg-slate-100 px-2.5 py-1 text-[12px] font-medium text-slate-700 transition hover:bg-slate-200"
          @click="scrollToSection(sec.id)"
        >
          {{ sec.title }}
        </button>
      </div>

      <!-- Continuous single-scroll document flow -->
      <div class="divide-y divide-slate-100">
        <section
          v-for="sec in sections"
          :key="sec.id"
          :ref="(el) => setSectionRef(sec.id, el)"
          class="py-4 first:pt-0 last:pb-0 space-y-2.5"
        >
          <h4 class="border-l-2 border-indigo-500 pl-2 text-[14px] font-bold text-slate-900">
            {{ sec.title }}
          </h4>
          <div class="space-y-2.5">
            <HelpBlockItem
              v-for="(block, idx) in sec.blocks"
              :key="`${sec.id}-${idx}`"
              :block="block"
              @preview-image="openImagePreview"
            />
          </div>
        </section>
      </div>
    </div>

    <template #footer>
      <DreamButton
        variant="primary"
        block
        data-testid="help-sheet-got-it"
        @click="handleClose"
      >
        {{ t('help.gotIt') }}
      </DreamButton>
    </template>
  </DreamBottomSheet>

  <DreamImagePreviewModal
    :visible="previewVisible"
    :src="previewSrc"
    :title="previewAlt"
    @update:visible="previewVisible = $event"
  />
</template>

<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from 'vue';
import { useI18n } from 'vue-i18n';
import type { HelpRole, HelpSection, ResolvedHelpResult } from '../../types/help';
import {
  DreamBottomSheet,
  DreamButton,
  DreamImagePreviewModal,
} from '../ui';
import HelpBlockItem from './HelpBlockItem.vue';

const props = withDefaults(
  defineProps<{
    visible: boolean;
    loading?: boolean;
    helpResult: ResolvedHelpResult | null;
  }>(),
  {
    loading: false,
  }
);

const emit = defineEmits<{
  'update:visible': [value: boolean];
  close: [];
}>();

const { t } = useI18n();
const previewVisible = ref(false);
const previewSrc = ref('');
const previewAlt = ref('');
const sectionRefs = new Map<string, HTMLElement>();

const ROLE_BADGE_MAP: Record<HelpRole, string> = {
  parent: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200',
  teacher: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200',
  monitor: 'bg-fuchsia-50 text-fuchsia-700 ring-1 ring-inset ring-fuchsia-200',
  admin: 'bg-violet-50 text-violet-700 ring-1 ring-inset ring-violet-200',
};

const resolvedTitle = computed(
  () => props.helpResult?.document.frontmatter.title || t('help.defaultTitle')
);

const roleLabel = computed(() => {
  const role = props.helpResult?.role ?? 'parent';
  return t(`help.rolePerspective.${role}`);
});

const roleBadgeClass = computed(() => {
  const role = props.helpResult?.role ?? 'parent';
  return ROLE_BADGE_MAP[role];
});

const sections = computed<HelpSection[]>(() => props.helpResult?.document.sections ?? []);

function setSectionRef(id: string, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLElement) {
    sectionRefs.set(id, el);
  } else {
    sectionRefs.delete(id);
  }
}

function scrollToSection(id: string) {
  const target = sectionRefs.get(id);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function handleClose() {
  emit('update:visible', false);
  emit('close');
}

function openImagePreview(payload: { src: string; alt: string }) {
  previewSrc.value = payload.src;
  previewAlt.value = payload.alt;
  previewVisible.value = true;
}
</script>

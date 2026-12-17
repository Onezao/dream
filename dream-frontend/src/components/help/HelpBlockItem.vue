<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div>
    <!-- Sub-headings -->
    <h4
      v-if="block.type === 'heading' && block.level === 3"
      class="mt-3 mb-1.5 text-[14px] font-bold text-slate-900"
    >
      {{ block.text }}
    </h4>
    <h5
      v-else-if="block.type === 'heading' && block.level === 4"
      class="mt-2.5 mb-1 text-[13px] font-bold text-slate-800"
    >
      {{ block.text }}
    </h5>

    <!-- Paragraph -->
    <p
      v-else-if="block.type === 'paragraph'"
      class="text-[13px] leading-relaxed text-slate-700"
    >
      <HelpInlineSpans :spans="block.spans" />
    </p>

    <!-- Ordered / Unordered List -->
    <ol
      v-else-if="block.type === 'list' && block.ordered"
      class="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-700"
    >
      <li v-for="(item, idx) in block.items" :key="idx" class="pl-0.5">
        <HelpInlineSpans :spans="item" />
      </li>
    </ol>
    <ul
      v-else-if="block.type === 'list' && !block.ordered"
      class="list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-slate-700"
    >
      <li v-for="(item, idx) in block.items" :key="idx" class="pl-0.5">
        <HelpInlineSpans :spans="item" />
      </li>
    </ul>

    <!-- Callout Card -->
    <DreamCard
      v-else-if="block.type === 'callout'"
      :variant="calloutVariant(block.tone)"
      padding="p-3 space-y-1.5"
    >
      <div
        v-if="block.title"
        class="text-[12px] font-bold text-slate-900"
      >
        {{ block.title }}
      </div>
      <div class="space-y-1.5">
        <HelpBlockItem
          v-for="(child, cIdx) in block.blocks"
          :key="cIdx"
          :block="child"
          @preview-image="emit('previewImage', $event)"
        />
      </div>
    </DreamCard>

    <!-- Scrollable Table -->
    <div
      v-else-if="block.type === 'table'"
      class="overflow-x-auto rounded-xl border border-slate-200 bg-white"
    >
      <table class="min-w-full border-collapse text-left text-[12px]">
        <thead class="bg-slate-100 text-slate-800">
          <tr>
            <th
              v-for="(header, hIdx) in block.headers"
              :key="hIdx"
              class="whitespace-nowrap border-b border-slate-200 px-3 py-2 font-bold"
            >
              <HelpInlineSpans :spans="header" />
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 text-slate-700">
          <tr v-for="(row, rIdx) in block.rows" :key="rIdx">
            <td
              v-for="(cell, cIdx) in row"
              :key="cIdx"
              class="px-3 py-2 align-top leading-snug"
            >
              <HelpInlineSpans :spans="cell" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Flowchart -->
    <HelpFlowchart v-else-if="block.type === 'flowchart'" :graph="block.graph" />

    <!-- Code block -->
    <pre
      v-else-if="block.type === 'code'"
      class="overflow-x-auto rounded-xl bg-slate-900 p-3 text-[12px] leading-relaxed text-slate-100"
    ><code>{{ block.content }}</code></pre>

    <!-- Image with click-to-preview -->
    <button
      v-else-if="block.type === 'image'"
      type="button"
      class="block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-left transition hover:border-indigo-300"
      @click="emit('previewImage', { src: block.src, alt: block.alt })"
    >
      <img :src="block.src" :alt="block.alt" class="max-h-56 w-full object-contain" />
      <div v-if="block.alt" class="border-t border-slate-200 bg-white px-3 py-1.5 text-[11px] text-slate-600">
        {{ block.alt }}
      </div>
    </button>

    <!-- Collapsible FAQ Accordion -->
    <div
      v-else-if="block.type === 'faq'"
      class="rounded-xl border border-slate-200 bg-white overflow-hidden"
    >
      <button
        type="button"
        class="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-slate-50"
        :aria-expanded="faqOpen"
        @click="faqOpen = !faqOpen"
      >
        <span class="text-[13px] font-bold text-slate-900 leading-snug">
          {{ block.question }}
        </span>
        <t-icon
          :name="faqOpen ? 'chevron-up' : 'chevron-down'"
          size="16px"
          class="shrink-0 text-slate-500"
        />
      </button>
      <div v-if="faqOpen" class="border-t border-slate-100 bg-slate-50/50 px-3.5 py-2.5 space-y-2">
        <HelpBlockItem
          v-for="(child, cIdx) in block.blocks"
          :key="cIdx"
          :block="child"
          @preview-image="emit('previewImage', $event)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import type { CalloutTone, HelpBlock } from '../../types/help';
import { DreamCard, type DreamCardVariant } from '../ui';
import HelpFlowchart from './HelpFlowchart.vue';
import HelpInlineSpans from './HelpInlineSpans.vue';

defineOptions({ name: 'HelpBlockItem' });

defineProps<{
  block: HelpBlock;
}>();

const emit = defineEmits<{
  previewImage: [payload: { src: string; alt: string }];
}>();

const faqOpen = ref(false);

function calloutVariant(tone: CalloutTone): DreamCardVariant {
  if (tone === 'important') return 'indigo-info';
  if (tone === 'warning') return 'amber';
  return 'neutral';
}
</script>

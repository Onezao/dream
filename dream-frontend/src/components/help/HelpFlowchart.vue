<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div class="py-1">
    <div
      v-if="graph.parseError || treeItems.length === 0"
      class="text-[12px] text-slate-600"
    >
      {{ t('help.flowchartUnavailable') }}
    </div>

    <div v-else class="space-y-3">
      <template v-for="item in treeItems" :key="item.node.id">
        <!-- Decision node with grouped branches -->
        <div v-if="item.branches.length > 0" class="space-y-2">
          <div class="flex items-center gap-2">
            <span class="grid h-4 w-4 shrink-0 place-items-center rounded bg-amber-100 text-[10px] font-bold text-amber-900">
              ?
            </span>
            <span class="text-[13px] font-bold text-slate-900">
              {{ item.node.title }}
            </span>
          </div>

          <div class="ml-2 space-y-2 border-l-2 border-slate-200 pl-3.5">
            <div
              v-for="branch in item.branches"
              :key="`${item.node.id}-${branch.node.id}`"
              class="rounded-xl bg-slate-50 px-3 py-2 space-y-1.5"
            >
              <div class="flex flex-wrap items-baseline gap-1.5">
                <span
                  v-if="branch.edgeLabel"
                  class="shrink-0 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700"
                >
                  {{ branch.edgeLabel }}
                </span>
                <span class="text-[13px] font-semibold text-slate-900">
                  {{ branch.node.title }}
                </span>
              </div>
              <p
                v-if="branch.node.description"
                class="text-[12px] leading-relaxed text-slate-600"
              >
                {{ branch.node.description }}
              </p>

              <!-- Nested sub-branches (1 level deep) -->
              <div
                v-if="branch.subBranches.length > 0"
                class="mt-1.5 space-y-1.5 border-l-2 border-slate-200 pl-2.5"
              >
                <div
                  v-for="sub in branch.subBranches"
                  :key="`${branch.node.id}-${sub.node.id}`"
                  class="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200/80"
                >
                  <div class="flex flex-wrap items-baseline gap-1.5">
                    <span
                      v-if="sub.edgeLabel"
                      class="shrink-0 text-[11px] font-semibold text-indigo-700"
                    >
                      {{ sub.edgeLabel }}：
                    </span>
                    <span class="text-[12px] font-semibold text-slate-900">
                      {{ sub.node.title }}
                    </span>
                  </div>
                  <p v-if="sub.node.description" class="mt-0.5 text-[11px] text-slate-600">
                    {{ sub.node.description }}
                  </p>
                  <div
                    v-for="(back, bIdx) in sub.backEdges"
                    :key="bIdx"
                    class="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-800"
                  >
                    <t-icon name="rollback" size="11px" />
                    <span>{{ back.label ? `${back.label} → ` : '' }}{{ t('help.returnToStep', { target: back.targetTitle }) }}</span>
                  </div>
                </div>
              </div>

              <!-- Back-edges on branch -->
              <div
                v-for="(back, bIdx) in branch.backEdges"
                :key="bIdx"
                class="flex items-center gap-1 text-[11px] font-medium text-amber-800"
              >
                <t-icon name="rollback" size="11px" />
                <span>{{ back.label ? `${back.label} → ` : '' }}{{ t('help.returnToStep', { target: back.targetTitle }) }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Sequential step -->
        <div v-else class="relative flex items-start gap-2.5 pl-0.5">
          <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-500" />
          <div class="min-w-0 flex-1">
            <div class="text-[13px] font-semibold text-slate-900 leading-snug">
              {{ item.node.title }}
            </div>
            <p
              v-if="item.node.description"
              class="mt-0.5 text-[12px] text-slate-600 leading-relaxed"
            >
              {{ item.node.description }}
            </p>
            <div
              v-for="(back, bIdx) in item.backEdges"
              :key="bIdx"
              class="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-800"
            >
              <t-icon name="rollback" size="11px" />
              <span>{{ back.label ? `${back.label} → ` : '' }}{{ t('help.returnToStep', { target: back.targetTitle }) }}</span>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import type { FlowEdge, FlowGraph, FlowNode } from '../../types/help';

const props = defineProps<{
  graph: FlowGraph;
}>();

const { t } = useI18n();

interface BackEdgeInfo {
  label: string;
  targetTitle: string;
}

interface SubBranchItem {
  edgeLabel: string;
  node: FlowNode;
  backEdges: BackEdgeInfo[];
}

interface BranchItem {
  edgeLabel: string;
  node: FlowNode;
  subBranches: SubBranchItem[];
  backEdges: BackEdgeInfo[];
}

interface TreeStepItem {
  node: FlowNode;
  branches: BranchItem[];
  backEdges: BackEdgeInfo[];
}

const treeItems = computed<TreeStepItem[]>(() => {
  const forwardOut = new Map<string, FlowEdge[]>();
  const backOut = new Map<string, BackEdgeInfo[]>();

  for (const edge of props.graph.edges) {
    if (edge.isBackEdge) {
      const target = props.graph.nodes[edge.to];
      const list = backOut.get(edge.from) ?? [];
      list.push({
        label: edge.label,
        targetTitle: target?.title ?? edge.to,
      });
      backOut.set(edge.from, list);
    } else {
      const list = forwardOut.get(edge.from) ?? [];
      list.push(edge);
      forwardOut.set(edge.from, list);
    }
  }

  const consumed = new Set<string>();
  const items: TreeStepItem[] = [];

  for (const id of props.graph.nodeOrder) {
    if (consumed.has(id)) continue;
    const node = props.graph.nodes[id];
    if (!node) continue;

    consumed.add(id);
    const outEdges = forwardOut.get(id) ?? [];

    if (node.shape === 'decision' || outEdges.length > 1) {
      const branches: BranchItem[] = [];
      for (const edge of outEdges) {
        const targetNode = props.graph.nodes[edge.to];
        if (!targetNode) continue;
        consumed.add(targetNode.id);

        const subBranches: SubBranchItem[] = [];
        const nestedOut = forwardOut.get(targetNode.id) ?? [];
        if (targetNode.shape === 'decision' || nestedOut.length > 1) {
          for (const subEdge of nestedOut) {
            const subNode = props.graph.nodes[subEdge.to];
            if (!subNode) continue;
            consumed.add(subNode.id);
            subBranches.push({
              edgeLabel: subEdge.label,
              node: subNode,
              backEdges: backOut.get(subNode.id) ?? [],
            });
          }
        }

        branches.push({
          edgeLabel: edge.label,
          node: targetNode,
          subBranches,
          backEdges: backOut.get(targetNode.id) ?? [],
        });
      }

      items.push({
        node,
        branches,
        backEdges: backOut.get(id) ?? [],
      });
    } else {
      items.push({
        node,
        branches: [],
        backEdges: backOut.get(id) ?? [],
      });
    }
  }

  return items;
});
</script>

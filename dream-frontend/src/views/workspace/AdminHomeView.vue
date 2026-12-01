<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="max-w-2xl mx-auto px-4 py-4 pb-10 space-y-4">
    <!-- Greeting & Teaching Cycle -->
    <section class="flex items-end justify-between gap-2 px-1">
      <div class="min-w-0">
        <h2 class="text-[18px] font-bold tracking-tight text-slate-900 truncate">
          {{ greetingTitle }}
        </h2>
        <p v-if="cycle" class="mt-0.5 text-[12px] font-medium text-slate-600 truncate">
          {{
            t('workspaceShell.teachingCycleLabel', {
              week: cycle.currentCycle.weekIndex,
              start: cycle.currentCycle.startDate,
              end: cycle.currentCycle.endDate,
            })
          }}
        </p>
      </div>
      <router-link
        to="/policies"
        class="shrink-0 text-[12px] font-semibold text-indigo-600 hover:underline"
      >
        {{ t('policies.linkLabel') }}
      </router-link>
    </section>

    <!-- 3-Metric Admin Capsule -->
    <section class="grid grid-cols-3 gap-2.5">
      <DreamCard variant="neutral" padding="p-3 text-center">
        <div class="text-[20px] font-bold text-slate-900">{{ capsule?.studentCount ?? 0 }}</div>
        <div class="text-[11px] font-medium text-slate-600">
          {{ t('workspaceShell.ops.studentCount') }}
        </div>
      </DreamCard>
      <DreamCard variant="neutral" padding="p-3 text-center">
        <div class="text-[20px] font-bold text-slate-900">{{ capsule?.teacherCount ?? 0 }}</div>
        <div class="text-[11px] font-medium text-slate-600">
          {{ t('workspaceShell.ops.teacherCount') }}
        </div>
      </DreamCard>
      <DreamCard variant="neutral" padding="p-3 text-center">
        <div class="text-[20px] font-bold text-slate-900">{{ capsule?.classCount ?? 0 }}</div>
        <div class="text-[11px] font-medium text-slate-600">
          {{ t('workspaceShell.ops.classCount') }}
        </div>
      </DreamCard>
    </section>

    <!-- Admin Ops Quick Grid with 1:1 7px Red Dots (Permanent Primary Admin Isolated) -->
    <DreamCard variant="neutral" padding="p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-[14px] font-bold text-slate-900">
          {{ t('workspaceShell.ops.quickActionsTitle') }}
        </h3>
        <router-link
          to="/admin/ops-todos"
          class="text-[12px] font-semibold text-indigo-600 hover:underline"
        >
          {{ t('workspaceShell.ops.viewAllTodos') }}
        </router-link>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <button
          v-for="item in quickOps"
          :key="item.badgeKey"
          type="button"
          :data-testid="`admin-ops-${item.badgeKey}`"
          class="relative flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-left transition hover:bg-slate-50 active:scale-[0.99] min-h-[44px]"
          @click="router.push(item.to)"
        >
          <div class="flex items-center gap-2 min-w-0">
            <t-icon :name="item.icon" size="18px" class="text-indigo-600 shrink-0" />
            <span class="text-[13px] font-bold text-slate-800 truncate">{{ item.label }}</span>
          </div>
          <OpsRedDot :visible="showDot(item.badgeKey)" />
        </button>
      </div>

      <div class="pt-1 flex items-center justify-between border-t border-slate-200">
        <span class="text-[12px] text-slate-600">
          {{
            authStore.isPermanentPrimary
              ? t('workspace.permanentMasterBadge')
              : t('adminGovernance.readonlyShort')
          }}
        </span>
        <DreamButton variant="compact-pill" tone="indigo" @click="router.push('/admin/admins')">
          {{ t('home.goAdminGovernance') }}
        </DreamButton>
      </div>
    </DreamCard>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { useBadgeStore } from '../../stores/badge';
import type { OpsBadgesDto } from '../../api/badges';
import {
  fetchAdminHomeCapsule,
  fetchTeachingCycle,
  type AdminHomeCapsuleDto,
  type TeachingCycleDto,
} from '../../api/workspace';
import { DreamButton, DreamCard } from '../../components/ui';
import OpsRedDot from '../../components/workspace/OpsRedDot.vue';
import { hasOpsRedDot } from '../../components/workspace/workspaceNav';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const badgeStore = useBadgeStore();

const capsule = ref<AdminHomeCapsuleDto | null>(null);
const cycle = ref<TeachingCycleDto | null>(null);

const greetingTitle = computed(() => {
  const displayName =
    authStore.dreamContext?.adminAccount?.displayName ||
    authStore.userInfo?.nickname ||
    authStore.userInfo?.username;
  return displayName ? t('home.greeting', { name: displayName }) : t('home.greetingDefault');
});

const quickOps = computed<
  Array<{ badgeKey: keyof OpsBadgesDto; icon: string; label: string; to: string }>
>(() => {
  const base: Array<{ badgeKey: keyof OpsBadgesDto; icon: string; label: string; to: string }> = [
    {
      badgeKey: 'dailyDispatch',
      icon: 'time',
      label: t('workspaceShell.ops.dailyDispatch'),
      to: '/admin/ops-todos?category=SCHEDULING',
    },
    {
      badgeKey: 'courseOrders',
      icon: 'cart',
      label: t('workspaceShell.ops.courseOrders'),
      to: '/admin/ops-todos?category=RENEWAL',
    },
    {
      badgeKey: 'refundOrders',
      icon: 'rollback',
      label: t('workspaceShell.ops.refundOrders'),
      to: '/admin/ops-todos?category=REFUND',
    },
    {
      badgeKey: 'abnormalRollback',
      icon: 'error-circle',
      label: t('workspaceShell.ops.abnormalRollback'),
      to: '/admin/ops-todos?category=SCHEDULING',
    },
  ];
  if (authStore.isPermanentPrimary) {
    base.push(
      {
        badgeKey: 'weeklySettlements',
        icon: 'money-circle',
        label: t('workspaceShell.ops.weeklySettlements'),
        to: '/admin/ops-todos?category=SALARY',
      },
      {
        badgeKey: 'adminTransferAudit',
        icon: 'wallet',
        label: t('workspaceShell.ops.adminTransferAudit'),
        to: '/admin/ops-todos?category=TRANSFER',
      }
    );
  }
  return base;
});

function showDot(key: keyof OpsBadgesDto): boolean {
  return hasOpsRedDot(key, badgeStore.opsBadges, 'admin', authStore.isPermanentPrimary);
}

onMounted(async () => {
  const [cycleRes, capRes] = await Promise.allSettled([
    fetchTeachingCycle(),
    fetchAdminHomeCapsule(),
  ]);
  if (cycleRes.status === 'fulfilled') {
    cycle.value = cycleRes.value;
  }
  if (capRes.status === 'fulfilled') {
    capsule.value = capRes.value;
  }
});
</script>

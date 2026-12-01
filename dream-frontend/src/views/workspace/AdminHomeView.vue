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

    <!-- 36px Admin Micro-Capsule -->
    <section
      class="flex h-9 items-center justify-between gap-1.5 rounded-xl border border-slate-300 bg-slate-50/70 px-2.5 text-[12px] text-slate-600"
    >
      <div class="flex min-w-0 items-center gap-2.5 overflow-x-auto">
        <router-link
          to="/admin/students"
          class="whitespace-nowrap font-medium transition active:scale-95"
        >
          <span class="text-slate-600">{{ t('home.capsule.allStudents') }}</span>
          <span class="ml-1 font-bold text-slate-800">
            {{ t('home.capsule.studentUnit', { count: capsule?.studentCount ?? 0 }) }}
          </span>
        </router-link>
        <router-link
          to="/admin/teachers"
          class="whitespace-nowrap font-medium transition active:scale-95"
        >
          <span class="text-slate-600">{{ t('home.capsule.certifiedTeachers') }}</span>
          <span class="ml-1 font-bold text-slate-800">
            {{ t('home.capsule.teacherUnit', { count: capsule?.teacherCount ?? 0 }) }}
          </span>
        </router-link>
        <router-link
          to="/admin/classes"
          class="whitespace-nowrap font-medium transition active:scale-95"
        >
          <span class="text-slate-600">{{ t('home.capsule.activeClasses') }}</span>
          <span class="ml-1 font-bold text-slate-800">
            {{ t('home.capsule.classUnit', { count: capsule?.classCount ?? 0 }) }}
          </span>
        </router-link>
      </div>
      <router-link
        to="/profile"
        class="shrink-0 whitespace-nowrap font-bold text-indigo-600 hover:underline"
      >
        {{ t('home.capsule.adminConsoleLink') }}
      </router-link>
    </section>

    <!-- Partitioned Quick King Tiles -->
    <section class="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3">
      <div v-for="group in partitionedRows" :key="group.key" class="space-y-1.5">
        <div class="px-0.5 text-[11px] font-bold text-slate-600">
          {{ group.partitionLabel }} · {{ group.title }}
        </div>
        <div class="grid grid-cols-4 gap-2">
          <button
            v-for="item in group.items"
            :key="item.id"
            type="button"
            :data-testid="item.badgeKey ? `admin-ops-${item.badgeKey}` : undefined"
            class="relative flex flex-col items-center gap-1 rounded-xl border border-slate-200 bg-slate-50/70 px-0.5 py-2 transition active:scale-95"
            @click="router.push(item.to)"
          >
            <span
              class="grid h-8 w-8 place-items-center rounded-full border border-slate-200 bg-white text-indigo-600"
            >
              <t-icon :name="item.icon" size="16px" />
            </span>
            <span class="max-w-full truncate text-[11px] font-semibold text-slate-700">
              {{ item.label }}
            </span>
            <OpsRedDot
              v-if="item.badgeKey"
              :visible="showDot(item.badgeKey)"
              class="absolute right-2 top-2 ring-2 ring-white"
            />
          </button>
        </div>
      </div>

      <div class="pt-2 flex items-center justify-between border-t border-slate-200">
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
    </section>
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
import { DreamButton } from '../../components/ui';
import OpsRedDot from '../../components/workspace/OpsRedDot.vue';
import { hasOpsRedDot } from '../../components/workspace/workspaceNav';

interface QuickTileItem {
  id: string;
  icon: string;
  label: string;
  to: string;
  badgeKey?: keyof OpsBadgesDto;
}

interface PartitionedRow {
  key: string;
  partitionLabel: string;
  title: string;
  items: QuickTileItem[];
}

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

const partitionedRows = computed<PartitionedRow[]>(() => {
  const platformItems: QuickTileItem[] = [];
  if (authStore.isPermanentPrimary) {
    platformItems.push(
      {
        id: 'transferReview',
        badgeKey: 'adminTransferAudit',
        icon: 'wallet',
        label: t('home.quick.transferReview'),
        to: '/admin/ops-todos?category=TRANSFER',
      },
      {
        id: 'payroll',
        badgeKey: 'weeklySettlements',
        icon: 'money-circle',
        label: t('home.quick.payroll'),
        to: '/admin/ops-todos?category=SALARY',
      }
    );
  }
  platformItems.push(
    {
      id: 'operationRecords',
      icon: 'history',
      label: t('home.quick.operationRecords'),
      to: '/admin/ops-todos',
    },
    {
      id: 'abnormalRollback',
      badgeKey: 'abnormalRollback',
      icon: 'error-circle',
      label: t('home.quick.abnormalRollback'),
      to: '/admin/ops-todos?category=SCHEDULING',
    }
  );

  return [
    {
      key: 'platform-ops',
      partitionLabel: t('home.partitions.business'),
      title: t('home.partitions.platformOps'),
      items: platformItems,
    },
    {
      key: 'academic-dispatch',
      partitionLabel: t('home.partitions.business'),
      title: t('home.partitions.academicDispatch'),
      items: [
        {
          id: 'renewal',
          badgeKey: 'courseOrders',
          icon: 'cart',
          label: t('home.quick.renewal'),
          to: '/admin/ops-todos?category=RENEWAL',
        },
        {
          id: 'scheduling',
          icon: 'calendar',
          label: t('home.quick.scheduling'),
          to: '/admin/schedule',
        },
        {
          id: 'todayDispatch',
          badgeKey: 'dailyDispatch',
          icon: 'time',
          label: t('home.quick.todayDispatch'),
          to: '/admin/ops-todos?category=SCHEDULING',
        },
        {
          id: 'teachers',
          icon: 'user-circle',
          label: t('home.quick.teachers'),
          to: '/admin/teachers',
        },
      ],
    },
    {
      key: 'family-children',
      partitionLabel: t('home.partitions.family'),
      title: t('home.partitions.myChildren'),
      items: [
        {
          id: 'bookLesson',
          icon: 'add-circle',
          label: t('home.quick.bookLesson'),
          to: '/parent/teachers',
        },
        {
          id: 'buyCourse',
          icon: 'wallet',
          label: t('home.quick.buyCourse'),
          to: '/parent/assets',
        },
        {
          id: 'profileMgmt',
          icon: 'user',
          label: t('home.quick.profileMgmt'),
          to: '/parent/students',
        },
        {
          id: 'historyRecords',
          icon: 'history',
          label: t('home.quick.historyRecords'),
          to: '/parent/assets?tab=movements',
        },
      ],
    },
  ];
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

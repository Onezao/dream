<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="mx-auto max-w-2xl space-y-4 px-4 pb-12 pt-4">
    <!-- Top Summary Card -->
    <DreamCard variant="neutral" padding="p-4">
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 items-center gap-2.5">
          <span
            class="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-slate-200 bg-white text-indigo-600"
          >
            <t-icon name="setting" size="18px" />
          </span>
          <div class="min-w-0">
            <p class="truncate text-[14px] font-bold text-slate-900">
              {{ t('adminSettings.pageTitle') }}
            </p>
            <p class="truncate text-[12px] font-medium text-slate-600">
              {{ t('adminSettings.pageSubtitle') }}
            </p>
          </div>
        </div>
        <span
          class="shrink-0 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[12px] font-bold text-amber-900"
        >
          {{ t('adminSettings.readonlyShort') }}
        </span>
      </div>
    </DreamCard>

    <!-- Loading State -->
    <div v-if="loading" class="py-10 text-center text-[12px] font-medium text-slate-600">
      {{ t('common.loading') }}
    </div>

    <!-- Load Error State -->
    <DreamCard v-else-if="loadError" variant="rose" padding="p-4 space-y-3">
      <p class="text-[13px] font-medium text-rose-800">{{ loadError }}</p>
      <DreamButton variant="secondary" @click="loadConfigs">
        {{ t('adminSettings.retry') }}
      </DreamButton>
    </DreamCard>

    <template v-else>
      <!-- Section 1: Immutable Cycle Anchor -->
      <section class="space-y-2">
        <div class="flex items-center gap-2 px-1">
          <h2 class="text-[12px] font-bold text-slate-600">
            {{ t('adminSettings.sectionAnchorTitle') }}
          </h2>
        </div>

        <DreamCard variant="neutral" padding="p-4 space-y-2.5">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <p class="text-[14px] font-bold text-slate-900">
                  {{ t('adminSettings.anchorLabel') }}
                </p>
                <span
                  class="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-800"
                >
                  <t-icon name="lock-on" size="12px" />
                  <span>{{ t('adminSettings.immutableBadge') }}</span>
                </span>
              </div>
              <p class="text-[12px] font-medium leading-relaxed text-slate-600">
                {{ t('adminSettings.anchorHint') }}
              </p>
            </div>
          </div>

          <div class="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
            <p class="font-mono text-[15px] font-bold text-slate-900">
              {{ anchorDisplayValue }}
            </p>
            <p v-if="anchorConfig?.updatedAt" class="mt-0.5 text-[11px] text-slate-500">
              {{ t('adminSettings.lastUpdated', { time: formatUpdatedAt(anchorConfig.updatedAt) }) }}
            </p>
          </div>
        </DreamCard>
      </section>

      <!-- Section 2: Scheduling & Renewal Operational Parameters -->
      <section class="space-y-2">
        <div class="px-1">
          <h2 class="text-[12px] font-bold text-slate-600">
            {{ t('adminSettings.sectionParamsTitle') }}
          </h2>
        </div>

        <div class="space-y-3">
          <DreamCard
            v-for="item in parameterCards"
            :key="item.key"
            variant="neutral"
            padding="p-4 space-y-2.5"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 space-y-1">
                <p class="text-[14px] font-bold text-slate-900">
                  {{ item.title }}
                </p>
                <p class="text-[12px] font-medium leading-relaxed text-slate-600">
                  {{ item.description }}
                </p>
              </div>
            </div>

            <div class="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
              <span class="font-mono text-[14px] font-bold text-slate-900">
                {{ item.formattedValue }}
              </span>
              <span class="text-[11px] font-medium text-slate-500">
                {{ item.rangeHint }}
              </span>
            </div>

            <p v-if="item.config?.updatedAt" class="text-[11px] text-slate-500">
              {{ t('adminSettings.lastUpdated', { time: formatUpdatedAt(item.config.updatedAt) }) }}
            </p>
          </DreamCard>
        </div>
      </section>

      <!-- Section 3: Other Read-only Config Keys (forward compatibility) -->
      <section v-if="otherConfigs.length > 0" class="space-y-2">
        <div class="px-1">
          <h2 class="text-[12px] font-bold text-slate-600">
            {{ t('adminSettings.sectionOtherTitle') }}
          </h2>
        </div>

        <div class="space-y-3">
          <DreamCard
            v-for="item in otherConfigs"
            :key="item.configKey"
            variant="neutral"
            padding="p-4 space-y-2"
          >
            <div class="flex items-center justify-between gap-2">
              <p class="truncate font-mono text-[13px] font-bold text-slate-800">
                {{ item.configKey }}
              </p>
              <span class="shrink-0 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                {{ t('adminSettings.readonlyShort') }}
              </span>
            </div>
            <p v-if="item.description" class="text-[12px] text-slate-600">
              {{ item.description }}
            </p>
            <pre class="overflow-x-auto rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-[12px] text-slate-700">{{ formatJsonValue(item.valueJson) }}</pre>
          </DreamCard>
        </div>
      </section>
    </template>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import {
  fetchAdminConfigs,
  type SystemConfigItemDto,
  type TeacherAnomalyThresholdValue,
  type TempBookingWindowValue,
} from '../../api/adminConfigs';
import { resolveApiErrorMessage } from '../../utils/apiError';
import { DreamButton, DreamCard } from '../../components/ui';

type OperationalParamKey =
  | 'temp_booking_window_days'
  | 'parent_leave_cutoff_hours'
  | 'parent_reschedule_cutoff_hours'
  | 'auto_renewal_overdue_cancel_hours'
  | 'auto_renewal_urgent_remind_hours'
  | 'teacher_anomaly_alert_threshold';

const ANCHOR_KEY = 'global_4week_anchor_monday';

const OPERATIONAL_PARAM_KEYS: readonly OperationalParamKey[] = [
  'temp_booking_window_days',
  'parent_leave_cutoff_hours',
  'parent_reschedule_cutoff_hours',
  'auto_renewal_overdue_cancel_hours',
  'auto_renewal_urgent_remind_hours',
  'teacher_anomaly_alert_threshold',
];

const KNOWN_KEYS = new Set<string>([ANCHOR_KEY, ...OPERATIONAL_PARAM_KEYS]);

const { t, locale } = useI18n();

const loading = ref(true);
const loadError = ref('');
const configs = ref<SystemConfigItemDto[]>([]);

const configByKey = computed(() => {
  const map = new Map<string, SystemConfigItemDto>();
  for (const item of configs.value) {
    map.set(item.configKey, item);
  }
  return map;
});

const anchorConfig = computed(() => configByKey.value.get(ANCHOR_KEY) ?? null);

const otherConfigs = computed(() =>
  configs.value.filter((item) => !KNOWN_KEYS.has(item.configKey))
);

function parseTempBookingWindow(value: unknown): TempBookingWindowValue | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.minDays !== 'number' || typeof record.maxDays !== 'number') {
    return null;
  }
  return {
    minDays: record.minDays,
    maxDays: record.maxDays,
  };
}

function parseTeacherAnomalyThreshold(value: unknown): TeacherAnomalyThresholdValue | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.rollingDays !== 'number' ||
    typeof record.ratioLimit !== 'number' ||
    typeof record.countLimit !== 'number'
  ) {
    return null;
  }
  return {
    rollingDays: record.rollingDays,
    ratioLimit: record.ratioLimit,
    countLimit: record.countLimit,
  };
}

const anchorDisplayValue = computed(() => {
  const raw = anchorConfig.value?.valueJson;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    if (typeof record.date === 'string' && record.date.trim()) {
      return record.date.trim();
    }
    if (typeof record.anchorMonday === 'string' && record.anchorMonday.trim()) {
      return record.anchorMonday.trim();
    }
  }
  return t('adminSettings.notSet');
});

function formatParamValue(key: OperationalParamKey, value: unknown): string {
  if (key === 'temp_booking_window_days') {
    const parsed = parseTempBookingWindow(value);
    if (!parsed) return t('adminSettings.notSet');
    return t('adminSettings.params.temp_booking_window_days.format', {
      minDays: parsed.minDays,
      maxDays: parsed.maxDays,
    });
  }

  if (key === 'teacher_anomaly_alert_threshold') {
    const parsed = parseTeacherAnomalyThreshold(value);
    if (!parsed) return t('adminSettings.notSet');
    const percent = Math.round(parsed.ratioLimit * 10000) / 100;
    return t('adminSettings.params.teacher_anomaly_alert_threshold.format', {
      rollingDays: parsed.rollingDays,
      ratioPercent: percent,
      countLimit: parsed.countLimit,
    });
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return t('adminSettings.hoursUnit', { hours: value });
  }
  return t('adminSettings.notSet');
}

const parameterCards = computed(() =>
  OPERATIONAL_PARAM_KEYS.map((key) => {
    const config = configByKey.value.get(key) ?? null;
    return {
      key,
      config,
      title: t(`adminSettings.params.${key}.title`),
      description: t(`adminSettings.params.${key}.desc`),
      rangeHint: t(`adminSettings.params.${key}.range`),
      formattedValue: config ? formatParamValue(key, config.valueJson) : t('adminSettings.notSet'),
    };
  })
);

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(locale.value === 'en-US' ? 'en-US' : 'zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatJsonValue(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function extractErrorMessage(error: unknown): string {
  const errData = (error as { response?: { data?: unknown } })?.response?.data;
  if (errData) {
    return resolveApiErrorMessage(errData, undefined, t('common.failed'));
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return t('common.failed');
}

async function loadConfigs() {
  loading.value = true;
  loadError.value = '';
  try {
    configs.value = await fetchAdminConfigs();
  } catch (error: unknown) {
    loadError.value = extractErrorMessage(error);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void loadConfigs();
});
</script>

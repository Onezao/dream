<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import DreamButton from '../ui/DreamButton.vue';
import DreamCard from '../ui/DreamCard.vue';
import ParentClassOwnerContactModal from './ParentClassOwnerContactModal.vue';
import {
  getParentOpenClassContact,
  listParentOpenClasses,
  type ParentOpenClassChildDto,
  type ParentOpenClassContactDto,
  type ParentOpenClassItemDto,
} from '../../api/parentOpenClasses';
import { extractApiErrorCode, parseApiFormError } from '../../utils/apiError';
import {
  formatOpenClassCoursewareLine,
  formatOpenClassScheduleLine,
  getClassEnrollmentSummary,
} from '../../utils/parentOpenClasses';

const emit = defineEmits<{
  (e: 'formal-required'): void;
}>();

const { t } = useI18n();

const loading = ref(false);
const errorMessage = ref('');
const noticeMessage = ref('');
const children = ref<ParentOpenClassChildDto[]>([]);
const items = ref<ParentOpenClassItemDto[]>([]);

const contactModalVisible = ref(false);
const contactLoading = ref(false);
const contactError = ref('');
const activeContact = ref<ParentOpenClassContactDto | null>(null);
const activeUnenrolledChildren = ref<ParentOpenClassChildDto[]>([]);
const pendingContactClass = ref<ParentOpenClassItemDto | null>(null);

function formatScheduleText(item: ParentOpenClassItemDto): string {
  if (!item.scheduleSummaries || item.scheduleSummaries.length === 0) {
    return t('parentGroupClasses.scheduleTbd');
  }
  return item.scheduleSummaries
    .map((slot) =>
      formatOpenClassScheduleLine(slot, t(`parentGroupClasses.weekdays.${slot.weekday}`))
    )
    .join(' / ');
}

function formatCoursewareText(item: ParentOpenClassItemDto): string {
  if (!item.coursewares || item.coursewares.length === 0) {
    return t('parentGroupClasses.coursewareTbd');
  }
  const formatted = item.coursewares
    .map((cw) => formatOpenClassCoursewareLine(cw))
    .filter((text) => text.length > 0);
  return formatted.length > 0 ? formatted.join(' / ') : t('parentGroupClasses.coursewareTbd');
}

function getEnrollment(item: ParentOpenClassItemDto) {
  return getClassEnrollmentSummary(item, children.value);
}

async function loadOpenClasses(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await listParentOpenClasses();
    children.value = res.children;
    items.value = res.items;
  } catch (err) {
    const code = extractApiErrorCode(err);
    if (code === 'FORMAL_STUDENT_REQUIRED') {
      emit('formal-required');
      return;
    }
    const parsed = parseApiFormError(err);
    errorMessage.value = parsed.summary || t('parentGroupClasses.loadFailedTitle');
  } finally {
    loading.value = false;
  }
}

async function openContactForClass(item: ParentOpenClassItemDto): Promise<void> {
  noticeMessage.value = '';
  contactError.value = '';
  activeContact.value = null;
  pendingContactClass.value = item;
  activeUnenrolledChildren.value = getEnrollment(item).unenrolledChildren;
  contactModalVisible.value = true;
  contactLoading.value = true;

  try {
    const contact = await getParentOpenClassContact(item.id);
    activeContact.value = contact;
  } catch (err) {
    const code = extractApiErrorCode(err);
    if (code === 'CLASS_NO_LONGER_OPEN') {
      contactModalVisible.value = false;
      items.value = items.value.filter((entry) => entry.id !== item.id);
      noticeMessage.value = t('errors.CLASS_NO_LONGER_OPEN');
      return;
    }
    if (code === 'FORMAL_STUDENT_REQUIRED') {
      contactModalVisible.value = false;
      emit('formal-required');
      return;
    }
    const parsed = parseApiFormError(err);
    contactError.value = parsed.summary || t('common.loadFailed');
  } finally {
    contactLoading.value = false;
  }
}

function retryContact(): void {
  if (pendingContactClass.value) {
    void openContactForClass(pendingContactClass.value);
  }
}

onMounted(() => {
  void loadOpenClasses();
});
</script>

<template>
  <div class="space-y-2.5" data-testid="parent-open-classes-section">
    <div
      class="flex items-start gap-2 rounded-xl border border-slate-300 bg-slate-50/70 px-3 py-2 text-[12px] font-medium leading-relaxed text-slate-600"
      data-testid="open-classes-disclaimer"
    >
      <t-icon name="info-circle" size="14px" class="mt-0.5 shrink-0 text-slate-500" />
      <span>{{ t('parentGroupClasses.disclaimer') }}</span>
    </div>

    <div
      v-if="noticeMessage"
      class="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-[12px] font-semibold text-amber-900"
      data-testid="open-classes-notice"
    >
      {{ noticeMessage }}
    </div>

    <div
      v-if="loading"
      class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
      data-testid="open-classes-loading"
    >
      <div
        v-for="idx in 3"
        :key="idx"
        class="animate-pulse space-y-2.5 rounded-2xl border border-slate-300 bg-slate-50/70 p-3.5"
      >
        <div class="flex items-center justify-between gap-3">
          <div class="h-5 w-40 rounded bg-slate-200" />
          <div class="h-5 w-24 rounded-full bg-slate-200" />
        </div>
        <div class="h-4 w-52 rounded bg-slate-200" />
        <div class="h-4 w-36 rounded bg-slate-200" />
        <div class="h-4 w-44 rounded bg-slate-200" />
        <div class="flex justify-end pt-1">
          <div class="h-9 w-36 rounded-xl bg-slate-200" />
        </div>
      </div>
    </div>

    <div
      v-else-if="errorMessage"
      class="flex flex-col items-center justify-center rounded-2xl border border-slate-300 bg-slate-50/70 px-6 py-12 text-center"
      data-testid="open-classes-error"
    >
      <div
        class="grid h-12 w-12 place-items-center rounded-2xl border border-slate-300 bg-white text-slate-600"
      >
        <t-icon name="wifi-off" size="24px" />
      </div>
      <p class="mt-3 text-[16px] font-bold text-slate-900">
        {{ t('parentGroupClasses.loadFailedTitle') }}
      </p>
      <p class="mt-1 text-[14px] font-medium text-slate-500">
        {{ errorMessage }}
      </p>
      <DreamButton
        variant="primary"
        class="mt-4"
        data-testid="open-classes-retry-btn"
        @click="loadOpenClasses"
      >
        {{ t('parentGroupClasses.retryBtn') }}
      </DreamButton>
    </div>

    <div
      v-else-if="items.length === 0"
      class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center"
      data-testid="open-classes-empty"
    >
      <div
        class="grid h-12 w-12 place-items-center rounded-2xl border border-slate-300 bg-slate-50 text-slate-500"
      >
        <t-icon name="usergroup" size="24px" />
      </div>
      <p class="mt-3 text-[16px] font-bold text-slate-900">
        {{ t('parentGroupClasses.emptyTitle') }}
      </p>
      <p class="mt-1 text-[14px] font-medium text-slate-500">
        {{ t('parentGroupClasses.emptyDesc') }}
      </p>
    </div>

    <div
      v-else
      class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
      data-testid="open-classes-list"
    >
      <DreamCard
        v-for="item in items"
        :key="item.id"
        variant="neutral"
        padding="flex h-full flex-col p-3.5"
        :data-testid="`open-class-card-${item.id}`"
      >
        <div class="flex items-start justify-between gap-2">
          <h3 class="min-w-0 text-[16px] font-bold leading-snug text-slate-900">
            {{ item.name }}
            <span class="font-medium text-slate-600">（{{ item.shortName }}）</span>
          </h3>
          <span
            class="shrink-0 whitespace-nowrap rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[12px] font-bold text-slate-700"
          >
            {{
              t('parentGroupClasses.capacityBadge', {
                max: item.maxStudents,
                remaining: item.remainingSeats,
              })
            }}
          </span>
        </div>

        <div
          v-if="getEnrollment(item).isAllEnrolled"
          class="mt-2 inline-flex w-fit items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[12px] font-semibold text-emerald-800"
          :data-testid="`open-class-all-enrolled-${item.id}`"
        >
          <t-icon name="check-circle" size="14px" class="shrink-0" />
          <span>{{ t('parentGroupClasses.allEnrolledBadge') }}</span>
        </div>
        <div
          v-else-if="getEnrollment(item).isPartialEnrolled"
          class="mt-2 inline-flex w-fit items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[12px] font-semibold text-indigo-800"
          :data-testid="`open-class-partial-enrolled-${item.id}`"
        >
          <t-icon name="check" size="14px" class="shrink-0" />
          <span>
            {{
              t('parentGroupClasses.partialEnrolledBadge', {
                names: getEnrollment(item).enrolledNames.join('、'),
              })
            }}
          </span>
        </div>

        <dl class="mt-2.5 space-y-1 text-[14px] font-medium text-slate-700">
          <div class="flex items-center gap-2">
            <dt class="w-16 shrink-0 text-[12px] font-medium text-slate-500">
              {{ t('parentGroupClasses.teacherLabel') }}
            </dt>
            <dd
              :class="[
                'truncate',
                item.teacherDisplayName ? 'text-slate-800' : 'text-slate-500',
              ]"
            >
              {{ item.teacherDisplayName || t('parentGroupClasses.teacherTbd') }}
            </dd>
          </div>
          <div class="flex items-center gap-2">
            <dt class="w-16 shrink-0 text-[12px] font-medium text-slate-500">
              {{ t('parentGroupClasses.scheduleLabel') }}
            </dt>
            <dd
              :class="[
                'truncate',
                item.scheduleSummaries.length > 0 ? 'text-slate-800' : 'text-slate-500',
              ]"
            >
              {{ formatScheduleText(item) }}
            </dd>
          </div>
          <div class="flex items-center gap-2">
            <dt class="w-16 shrink-0 text-[12px] font-medium text-slate-500">
              {{ t('parentGroupClasses.coursewareLabel') }}
            </dt>
            <dd
              :class="[
                'truncate',
                item.coursewares.length > 0 ? 'text-slate-800' : 'text-slate-500',
              ]"
            >
              {{ formatCoursewareText(item) }}
            </dd>
          </div>
          <div class="flex items-center gap-2">
            <dt class="w-16 shrink-0 text-[12px] font-medium text-slate-500">
              {{ t('parentGroupClasses.ownerLabel') }}
            </dt>
            <dd class="flex min-w-0 items-center gap-1.5 text-slate-800">
              <span class="truncate">{{ item.monitorDisplayName }}</span>
              <span
                v-if="!item.hasMonitorWechatQr"
                class="shrink-0 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[12px] font-semibold text-amber-800"
              >
                {{ t('parentGroupClasses.ownerMissingQrTag') }}
              </span>
            </dd>
          </div>
        </dl>

        <p class="mt-2.5 border-t border-slate-200 pt-2 text-[12px] font-medium text-slate-600">
          {{ t('parentGroupClasses.tuitionOfflineNote') }}
        </p>

        <div class="mt-2.5 flex justify-end">
          <DreamButton
            v-if="getEnrollment(item).isAllEnrolled"
            variant="secondary"
            size="sm"
            disabled
            :data-testid="`open-class-enrolled-btn-${item.id}`"
          >
            {{ t('parentGroupClasses.enrolledBtn') }}
          </DreamButton>
          <DreamButton
            v-else
            variant="primary"
            size="sm"
            :data-testid="`open-class-contact-btn-${item.id}`"
            @click="openContactForClass(item)"
          >
            {{ t('parentGroupClasses.contactBtn') }}
          </DreamButton>
        </div>
      </DreamCard>
    </div>

    <ParentClassOwnerContactModal
      v-model:visible="contactModalVisible"
      :contact="activeContact"
      :unenrolled-children="activeUnenrolledChildren"
      :loading="contactLoading"
      :error-message="contactError"
      @retry-contact="retryContact"
    />
  </div>
</template>

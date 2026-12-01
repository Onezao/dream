<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import {
  DreamBottomSheet,
  DreamButton,
  DreamDrawerSelect,
  DreamFormInput,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import {
  createGroupOrder,
  createOneOnOneOrder,
  listOrders,
  transferCredits,
  type CourseOrderDto,
  type OrderKind,
  type OrderStatus,
} from '../../api/orders';
import {
  listAdminStudents,
  listMonitorStudents,
  type AdminStudentDto,
  type MonitorStudentDto,
} from '../../api/students';
import { listClasses, type GroupClassDto } from '../../api/classesCourseware';
import {
  getPublicTeachers,
  listAdminPriceTiers,
  type PriceTierDto,
  type PublicTeacherCardDto,
} from '../../api/staff';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();

const isStaff = computed(() => authStore.hasAnyRole(['admin', 'monitor']));
const isAdmin = computed(() => authStore.hasAnyRole(['admin']));

const loading = ref(false);
const pageError = ref('');
const orders = ref<CourseOrderDto[]>([]);
const statusFilter = ref<'ALL' | OrderStatus>('ALL');
const searchKeyword = ref('');

const students = ref<Array<MonitorStudentDto | AdminStudentDto>>([]);
const classesList = ref<GroupClassDto[]>([]);
const teachers = ref<PublicTeacherCardDto[]>([]);
const priceTiers = ref<PriceTierDto[]>([]);

const studentNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const s of students.value) {
    map.set(s.id, s.nickname);
  }
  return map;
});

const classNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const c of classesList.value) {
    map.set(c.id, c.name);
  }
  return map;
});

const studentOptions = computed<DreamSelectOption[]>(() =>
  students.value
    .filter((s) => s.status !== 'ARCHIVED')
    .map((s) => ({
      value: s.id,
      label: s.nickname,
      description: s.status === 'UNBOUND' ? 'Trial' : undefined,
    }))
);

const classOptions = computed<DreamSelectOption[]>(() =>
  classesList.value
    .filter((c) => c.status === 'ACTIVE')
    .map((c) => ({
      value: c.id,
      label: c.name,
      description: `${c.feePointsPerLesson} ${t('orders.pointsUnit')}`,
    }))
);

const teacherOptions = computed<DreamSelectOption[]>(() => [
  { value: '', label: t('orders.selectTeacherPlaceholder') },
  ...teachers.value.map((tc) => ({
    value: tc.id,
    label: tc.displayName,
  })),
]);

const priceTierOptions = computed<DreamSelectOption[]>(() =>
  priceTiers.value
    .filter((pt) => pt.status === 'ACTIVE')
    .map((pt) => ({
      value: pt.id,
      label: `${pt.points} ${t('orders.pointsUnit')}`,
    }))
);

const filteredOrders = computed(() => {
  const kw = searchKeyword.value.trim().toLowerCase();
  return orders.value.filter((item) => {
    if (statusFilter.value !== 'ALL' && item.status !== statusFilter.value) {
      return false;
    }
    if (!kw) return true;
    const studentName = item.studentProfileId
      ? (studentNameMap.value.get(item.studentProfileId) ?? '').toLowerCase()
      : '';
    const className = item.classId ? (classNameMap.value.get(item.classId) ?? '').toLowerCase() : '';
    return (
      item.id.toLowerCase().includes(kw) ||
      studentName.includes(kw) ||
      className.includes(kw)
    );
  });
});

async function fetchOrders(): Promise<void> {
  loading.value = true;
  pageError.value = '';
  try {
    const res = await listOrders({
      status: statusFilter.value === 'ALL' ? undefined : statusFilter.value,
      limit: 100,
      offset: 0,
    });
    orders.value = res.items;
  } catch (err) {
    pageError.value = parseApiFormError(err).summary;
  } finally {
    loading.value = false;
  }
}

async function fetchReferenceData(): Promise<void> {
  if (!isStaff.value) return;
  try {
    const [stuList, clsList, tcList, tierList] = await Promise.all([
      isAdmin.value ? listAdminStudents() : listMonitorStudents(),
      listClasses().catch(() => []),
      getPublicTeachers().catch(() => []),
      listAdminPriceTiers().catch(() => []),
    ]);
    students.value = stuList;
    classesList.value = clsList;
    teachers.value = tcList;
    priceTiers.value = tierList;
  } catch {
    // Non-blocking reference data
  }
}

onMounted(async () => {
  await Promise.all([fetchOrders(), fetchReferenceData()]);
});

function statusBadgeClass(status: OrderStatus): string {
  if (status === 'PAID') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  if (status === 'CANCELLED') return 'bg-slate-100 text-slate-600 border-slate-200';
  return 'bg-amber-100 text-amber-800 border-amber-200';
}

function statusLabel(status: OrderStatus): string {
  if (status === 'PAID') return t('orders.statusPaid');
  if (status === 'CANCELLED') return t('orders.statusCancelled');
  return t('orders.statusPending');
}

function orderTitle(order: CourseOrderDto): string {
  if (order.orderKind === 'GROUP') {
    return (order.classId && classNameMap.value.get(order.classId)) || t('orders.kindGroup');
  }
  return (
    (order.studentProfileId && studentNameMap.value.get(order.studentProfileId)) ||
    t('orders.kindOneOnOne')
  );
}

// Create Order BottomSheet
const showCreateSheet = ref(false);
const createSaving = ref(false);
const createModalError = ref('');
const createFieldErrors = ref<Record<string, string>>({});
const createKind = ref<OrderKind>('ONE_ON_ONE');
const createForm = ref({
  studentProfileId: '',
  classId: '',
  intendedTeacherProfileId: '',
  priceTierId: '',
  lessonCount: 8,
  receivedPoints: 144,
  hasExtraPrepFee: false,
  forceSubmit: false,
  forceReason: '',
  businessRemark: '',
});

function openCreateSheet(): void {
  createModalError.value = '';
  createFieldErrors.value = {};
  createKind.value = 'ONE_ON_ONE';
  const defaultTier = priceTiers.value.find((pt) => pt.status === 'ACTIVE');
  createForm.value = {
    studentProfileId: studentOptions.value[0]?.value ? String(studentOptions.value[0].value) : '',
    classId: classOptions.value[0]?.value ? String(classOptions.value[0].value) : '',
    intendedTeacherProfileId: '',
    priceTierId: defaultTier?.id ?? '',
    lessonCount: 8,
    receivedPoints: defaultTier ? defaultTier.points * 8 : 144,
    hasExtraPrepFee: false,
    forceSubmit: false,
    forceReason: '',
    businessRemark: '',
  };
  showCreateSheet.value = true;
}

async function submitCreateOrder(): Promise<void> {
  createSaving.value = true;
  createModalError.value = '';
  createFieldErrors.value = {};
  try {
    if (createKind.value === 'GROUP') {
      await createGroupOrder({
        classId: createForm.value.classId,
        lessonCount: Number(createForm.value.lessonCount),
        receivedPoints: Number(createForm.value.receivedPoints),
        businessRemark: createForm.value.businessRemark.trim() || undefined,
      });
    } else {
      await createOneOnOneOrder({
        studentProfileId: createForm.value.studentProfileId,
        intendedTeacherProfileId: createForm.value.intendedTeacherProfileId || undefined,
        hasExtraPrepFee: createForm.value.hasExtraPrepFee,
        items: [
          {
            priceTierId: createForm.value.priceTierId,
            lessonCount: Number(createForm.value.lessonCount),
          },
        ],
        receivedPoints: Number(createForm.value.receivedPoints),
        forceSubmit: createForm.value.forceSubmit,
        forceReason: createForm.value.forceSubmit
          ? createForm.value.forceReason.trim()
          : undefined,
      });
    }
    showCreateSheet.value = false;
    await fetchOrders();
  } catch (err) {
    const parsed = parseApiFormError(err);
    createModalError.value = parsed.summary;
    createFieldErrors.value = parsed.fieldErrors;
  } finally {
    createSaving.value = false;
  }
}

// Transfer Credits BottomSheet
const showTransferSheet = ref(false);
const transferSaving = ref(false);
const transferModalError = ref('');
const transferFieldErrors = ref<Record<string, string>>({});
const transferForm = ref({
  fromStudentProfileId: '',
  toStudentProfileId: '',
  priceTierPoints: 18,
  extraPrepFeePoints: 0 as 0 | 10,
  lessonCount: 1,
  remark: '',
});

function openTransferSheet(): void {
  transferModalError.value = '';
  transferFieldErrors.value = {};
  transferForm.value = {
    fromStudentProfileId: '',
    toStudentProfileId: '',
    priceTierPoints: 18,
    extraPrepFeePoints: 0,
    lessonCount: 1,
    remark: '',
  };
  showTransferSheet.value = true;
}

async function submitTransfer(): Promise<void> {
  transferSaving.value = true;
  transferModalError.value = '';
  transferFieldErrors.value = {};
  try {
    await transferCredits({
      fromStudentProfileId: transferForm.value.fromStudentProfileId,
      toStudentProfileId: transferForm.value.toStudentProfileId,
      groups: [
        {
          priceTierPoints: Number(transferForm.value.priceTierPoints),
          extraPrepFeePoints: transferForm.value.extraPrepFeePoints,
          lessonCount: Number(transferForm.value.lessonCount),
        },
      ],
      remark: transferForm.value.remark.trim(),
    });
    showTransferSheet.value = false;
    await fetchOrders();
  } catch (err) {
    const parsed = parseApiFormError(err);
    transferModalError.value = parsed.summary;
    transferFieldErrors.value = parsed.fieldErrors;
  } finally {
    transferSaving.value = false;
  }
}

function goDetail(orderId: string): void {
  void router.push(`/orders/${orderId}`);
}

function goDeductions(): void {
  void router.push(isAdmin.value ? '/admin/deductions' : '/monitor/deductions');
}
</script>

<template>
  <div class="min-h-screen bg-slate-50 pb-24">
    <div class="mx-auto max-w-2xl px-4 py-4 space-y-4">
      <!-- Top Action Bar -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 overflow-x-auto py-0.5">
          <button
            v-for="tab in (['ALL', 'PENDING_CONFIRM', 'PAID', 'CANCELLED'] as const)"
            :key="tab"
            type="button"
            :class="[
              'h-8 px-3 text-[12px] rounded-full whitespace-nowrap shrink-0 transition',
              statusFilter === tab
                ? 'bg-slate-900 text-white font-semibold'
                : 'bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-medium',
            ]"
            @click="
              statusFilter = tab;
              fetchOrders();
            "
          >
            {{
              tab === 'ALL'
                ? t('orders.statusAll')
                : tab === 'PENDING_CONFIRM'
                  ? t('orders.statusPending')
                  : tab === 'PAID'
                    ? t('orders.statusPaid')
                    : t('orders.statusCancelled')
            }}
          </button>
        </div>

        <div v-if="isStaff" class="flex items-center gap-2">
          <DreamButton variant="secondary" size="sm" @click="goDeductions">
            {{ t('orders.deductionsLink') }}
          </DreamButton>
          <DreamButton variant="secondary" size="sm" @click="openTransferSheet">
            {{ t('orders.transferBtn') }}
          </DreamButton>
          <DreamButton variant="primary" size="sm" @click="openCreateSheet">
            {{ t('orders.newOrderBtn') }}
          </DreamButton>
        </div>
      </div>

      <!-- Search -->
      <DreamFormInput
        v-model="searchKeyword"
        :placeholder="t('common.search')"
        type="search"
      />

      <!-- Error Banner -->
      <div
        v-if="pageError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-700"
      >
        {{ pageError }}
      </div>

      <!-- Loading -->
      <div v-if="loading" class="py-12 text-center text-[13px] text-slate-500">
        {{ t('common.loading') }}
      </div>

      <!-- Empty -->
      <div
        v-else-if="filteredOrders.length === 0"
        class="rounded-2xl border border-slate-200/80 bg-white p-8 text-center text-[13px] text-slate-500"
      >
        {{ t('orders.empty') }}
      </div>

      <!-- Orders List -->
      <div v-else class="space-y-3">
        <button
          v-for="order in filteredOrders"
          :key="order.id"
          type="button"
          class="w-full text-left rounded-2xl border border-slate-200/80 bg-white p-4 transition hover:border-indigo-200 active:scale-[0.99]"
          @click="goDetail(order.id)"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-[15px] font-bold text-slate-900 truncate">
                  {{ orderTitle(order) }}
                </span>
                <span
                  :class="[
                    'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                    statusBadgeClass(order.status),
                  ]"
                >
                  {{ statusLabel(order.status) }}
                </span>
                <span
                  v-if="order.source === 'AUTO_RENEWAL'"
                  class="inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700"
                >
                  {{ t('orders.sourceAutoRenewal') }}
                </span>
              </div>
              <p class="mt-1 text-[12px] text-slate-500">
                {{ order.orderKind === 'GROUP' ? t('orders.kindGroup') : t('orders.kindOneOnOne') }}
                · {{ order.totalLessons }} {{ t('orders.lessonsUnit') }}
                · {{ order.id }}
              </p>
            </div>
            <div class="text-right shrink-0">
              <div class="text-[16px] font-bold text-slate-900">
                {{ order.receivedPoints }}
                <span class="text-[11px] font-medium text-slate-500">
                  {{ t('orders.pointsUnit') }}
                </span>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-500">
                {{ order.hasProof ? t('orders.proofUploaded') : t('orders.proofMissing') }}
              </div>
            </div>
          </div>
        </button>
      </div>
    </div>

    <!-- Create Order BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showCreateSheet"
      :title="t('orders.createSheetTitle')"
      :error-message="createModalError"
    >
      <div class="space-y-4">
        <div>
          <label class="block text-[12px] font-semibold text-slate-700 mb-1.5">
            {{ t('orders.orderKindLabel') }}
          </label>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="kind in (['ONE_ON_ONE', 'GROUP'] as const)"
              :key="kind"
              type="button"
              :class="[
                'h-11 rounded-xl border text-[13px] font-semibold transition',
                createKind === kind
                  ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                  : 'border-slate-200 bg-slate-50/60 text-slate-700',
              ]"
              @click="createKind = kind"
            >
              {{ kind === 'ONE_ON_ONE' ? t('orders.kindOneOnOne') : t('orders.kindGroup') }}
            </button>
          </div>
        </div>

        <template v-if="createKind === 'ONE_ON_ONE'">
          <DreamDrawerSelect
            v-model="createForm.studentProfileId"
            :label="t('orders.studentLabel')"
            :placeholder="t('orders.selectStudentPlaceholder')"
            :options="studentOptions"
            :error="createFieldErrors.studentProfileId"
            searchable
          />
          <DreamDrawerSelect
            v-model="createForm.intendedTeacherProfileId"
            :label="t('orders.teacherLabel')"
            :placeholder="t('orders.selectTeacherPlaceholder')"
            :options="teacherOptions"
            searchable
          />
          <DreamDrawerSelect
            v-model="createForm.priceTierId"
            :label="t('orders.priceTierLabel')"
            :placeholder="t('orders.selectTierPlaceholder')"
            :options="priceTierOptions"
            :error="createFieldErrors.items"
          />
        </template>
        <template v-else>
          <DreamDrawerSelect
            v-model="createForm.classId"
            :label="t('orders.classLabel')"
            :placeholder="t('orders.selectClassPlaceholder')"
            :options="classOptions"
            :error="createFieldErrors.classId"
            searchable
          />
        </template>

        <div class="grid grid-cols-2 gap-3">
          <DreamFormInput
            v-model="createForm.lessonCount"
            type="number"
            :label="t('orders.lessonCountLabel')"
            :error="createFieldErrors.lessonCount"
          />
          <DreamFormInput
            v-model="createForm.receivedPoints"
            type="number"
            :label="t('orders.receivedPointsLabel')"
            :error="createFieldErrors.receivedPoints"
          />
        </div>

        <template v-if="createKind === 'ONE_ON_ONE'">
          <label class="flex items-center gap-2 text-[13px] font-medium text-slate-700">
            <input v-model="createForm.hasExtraPrepFee" type="checkbox" class="h-4 w-4 rounded" />
            <span>{{ t('orders.extraPrepLabel') }}</span>
          </label>
          <label class="flex items-center gap-2 text-[13px] font-medium text-slate-700">
            <input v-model="createForm.forceSubmit" type="checkbox" class="h-4 w-4 rounded" />
            <span>{{ t('orders.forceSubmitLabel') }}</span>
          </label>
          <DreamFormInput
            v-if="createForm.forceSubmit"
            v-model="createForm.forceReason"
            :label="t('orders.forceReasonLabel')"
            :placeholder="t('orders.forceReasonPlaceholder')"
            :error="createFieldErrors.forceReason"
          />
        </template>
        <template v-else>
          <DreamFormInput
            v-model="createForm.businessRemark"
            :label="t('orders.remarkLabel')"
            :error="createFieldErrors.businessRemark"
          />
        </template>
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showCreateSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="createSaving"
            @click="submitCreateOrder"
          >
            {{ t('orders.submitCreateBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Transfer Credits BottomSheet -->
    <DreamBottomSheet
      v-model:visible="showTransferSheet"
      :title="t('orders.transferSheetTitle')"
      :error-message="transferModalError"
    >
      <div class="space-y-4">
        <DreamDrawerSelect
          v-model="transferForm.fromStudentProfileId"
          :label="t('orders.fromStudentLabel')"
          :placeholder="t('orders.selectStudentPlaceholder')"
          :options="studentOptions"
          :error="transferFieldErrors.fromStudentProfileId"
          searchable
        />
        <DreamDrawerSelect
          v-model="transferForm.toStudentProfileId"
          :label="t('orders.toStudentLabel')"
          :placeholder="t('orders.selectStudentPlaceholder')"
          :options="studentOptions"
          :error="transferFieldErrors.toStudentProfileId"
          searchable
        />
        <div class="grid grid-cols-2 gap-3">
          <DreamFormInput
            v-model="transferForm.priceTierPoints"
            type="number"
            :label="t('orders.tierPointsLabel')"
          />
          <DreamFormInput
            v-model="transferForm.lessonCount"
            type="number"
            :label="t('orders.transferLessonsLabel')"
          />
        </div>
        <DreamFormInput
          v-model="transferForm.remark"
          :label="t('orders.transferRemarkLabel')"
          :error="transferFieldErrors.remark"
        />
      </div>

      <template #footer>
        <div class="flex gap-2">
          <DreamButton variant="secondary" class="flex-1" @click="showTransferSheet = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-1"
            :loading="transferSaving"
            @click="submitTransfer"
          >
            {{ t('orders.submitTransferBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>
  </div>
</template>

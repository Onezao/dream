<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import DreamBottomSheet from '../../components/ui/DreamBottomSheet.vue';
import DreamButton from '../../components/ui/DreamButton.vue';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
import DreamFormInput from '../../components/ui/DreamFormInput.vue';
import DreamModal from '../../components/ui/DreamModal.vue';
import { parseApiFormError } from '../../utils/apiError';
import {
  createAdminTeacher,
  getAdminTeacherWeeklyTemplate,
  getMyWeeklyTemplate,
  getPublicTeachers,
  listAdminPriceTiers,
  listAdminTeachers,
  listMonitorTeachers,
  lookupTeacherAccountByEmail,
  resignAdminTeacher,
  scheduleTeacherPrice,
  updateAdminTeacher,
  updateAdminTeacherWeeklyTemplate,
  updateMonitorTeacher,
  updateMyWeeklyTemplate,
  updateTeacherImmediatePrice,
  uploadProportionalWebpAsset,
  type PriceTierDto,
  type PublicTeacherCardDto,
  type SlotsByDayMap,
  type StaffAccountLookupResult,
  type TeacherProfileDto,
} from '../../api/staff';

const { t, locale } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

const TIME_SLOTS = [
  '08:00',
  '08:30',
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '19:00',
  '19:30',
  '20:00',
  '20:30',
  '21:00',
  '21:30',
];
const WEEKDAYS: Array<keyof SlotsByDayMap> = ['1', '2', '3', '4', '5', '6', '7'];

const viewMode = computed<'admin' | 'monitor' | 'teacher' | 'parent'>(() => {
  if (route.path.startsWith('/admin/')) return 'admin';
  if (route.path.startsWith('/monitor/')) return 'monitor';
  if (route.path.startsWith('/teacher/')) return 'teacher';
  const role = authStore.primaryRole;
  if (role === 'admin' || role === 'monitor' || role === 'teacher') return role;
  return 'parent';
});

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

const publicTeachers = ref<PublicTeacherCardDto[]>([]);
const staffTeachers = ref<TeacherProfileDto[]>([]);
const priceTiers = ref<PriceTierDto[]>([]);
const selectedTierFilter = ref('');

// Teacher form modal
const showTeacherModal = ref(false);
const editingTeacherId = ref<string | null>(null);
const teacherModalError = ref('');
const teacherFieldErrors = ref<Record<string, string>>({});
const teacherForm = ref({
  accountEmail: '',
  displayName: '',
  nationalityTimezone: 'Asia/Manila',
  currentPriceTierId: '',
  introZh: '',
  introEn: '',
  photoKey: null as string | null,
});
const uploadingPhoto = ref(false);
const lookingUpAccount = ref(false);
const teacherLookupResult = ref<StaffAccountLookupResult | null>(null);
const teacherVerifiedEmail = ref('');

const isTeacherLookupReady = computed(() => {
  if (!teacherLookupResult.value) return false;
  if (teacherVerifiedEmail.value !== teacherForm.value.accountEmail.trim().toLowerCase()) {
    return false;
  }
  return (
    teacherLookupResult.value.eligibility === 'ELIGIBLE' ||
    teacherLookupResult.value.eligibility === 'ELIGIBLE_REHIRE'
  );
});

const isTeacherEmailStale = computed(() => {
  const current = teacherForm.value.accountEmail.trim().toLowerCase();
  return Boolean(current && teacherLookupResult.value && teacherVerifiedEmail.value !== current);
});

// Weekly template editor
const showTemplateEditor = ref(false);
const templateTeacherId = ref<string | null>(null);
const templateVersion = ref(0);
const slotsByDay = ref<SlotsByDayMap>({
  '1': [],
  '2': [],
  '3': [],
  '4': [],
  '5': [],
  '6': [],
  '7': [],
});

// Pricing / resignation modal
const showPricingModal = ref(false);
const pricingTeacherId = ref<string | null>(null);
const pricingModalError = ref('');
const pricingFieldErrors = ref<Record<string, string>>({});
const pricingForm = ref({
  priceTierId: '',
  reason: '',
});

const showResignModal = ref(false);
const resignTeacherId = ref<string | null>(null);
const resignModalError = ref('');
const resignFieldErrors = ref<Record<string, string>>({});
const resignForm = ref({
  resignationDate: '',
  reason: '',
});

function createEmptySlots(): SlotsByDayMap {
  return { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] };
}

function formatTierLabel(
  points?: number | null,
  labelZh?: string | null,
  labelEn?: string | null
): string {
  if (!points) return '';
  return locale.value === 'en-US' ? labelEn || `${points}` : labelZh || `${points}`;
}

function statusBadgeClass(status: string): string {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'RESIGNING') return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function statusLabel(status: string): string {
  if (status === 'ACTIVE') return t('staff.statusActive');
  if (status === 'RESIGNING') return t('staff.statusResigning');
  return t('staff.statusResigned');
}

async function loadData(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (viewMode.value === 'teacher') {
      const tpl = await getMyWeeklyTemplate();
      slotsByDay.value = tpl.slotsByDay;
      templateVersion.value = tpl.version;
      showTemplateEditor.value = true;
    } else if (viewMode.value === 'admin') {
      const [teachers, tiers] = await Promise.all([listAdminTeachers(), listAdminPriceTiers()]);
      staffTeachers.value = teachers;
      priceTiers.value = tiers;
    } else if (viewMode.value === 'monitor') {
      staffTeachers.value = await listMonitorTeachers();
    } else {
      publicTeachers.value = await getPublicTeachers(selectedTierFilter.value || undefined);
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function openCreateTeacher(): void {
  editingTeacherId.value = null;
  teacherModalError.value = '';
  teacherFieldErrors.value = {};
  teacherForm.value = {
    accountEmail: '',
    displayName: '',
    nationalityTimezone: 'Asia/Manila',
    currentPriceTierId: priceTiers.value[0]?.id ?? '',
    introZh: '',
    introEn: '',
    photoKey: null,
  };
  teacherLookupResult.value = null;
  teacherVerifiedEmail.value = '';
  showTeacherModal.value = true;
}

function openEditTeacher(teacher: TeacherProfileDto): void {
  editingTeacherId.value = teacher.id;
  teacherModalError.value = '';
  teacherFieldErrors.value = {};
  teacherForm.value = {
    accountEmail: '',
    displayName: teacher.displayName,
    nationalityTimezone: teacher.nationalityTimezone,
    currentPriceTierId: teacher.currentPriceTierId ?? '',
    introZh: teacher.introZh,
    introEn: teacher.introEn,
    photoKey: teacher.photoKey,
  };
  teacherLookupResult.value = null;
  teacherVerifiedEmail.value = '';
  showTeacherModal.value = true;
}

async function handleLookupTeacherEmail(): Promise<void> {
  const email = teacherForm.value.accountEmail.trim().toLowerCase();
  if (!email) {
    teacherFieldErrors.value = {
      ...teacherFieldErrors.value,
      accountEmail: t('staff.validationEmailRequired'),
    };
    teacherModalError.value = t('staff.validationEmailRequired');
    return;
  }
  lookingUpAccount.value = true;
  teacherModalError.value = '';
  if (teacherFieldErrors.value.accountEmail) {
    const { accountEmail: _ignored, ...rest } = teacherFieldErrors.value;
    teacherFieldErrors.value = rest;
  }
  try {
    const result = await lookupTeacherAccountByEmail(email);
    teacherLookupResult.value = result;
    teacherVerifiedEmail.value = email;
    if (
      (result.eligibility === 'ELIGIBLE' || result.eligibility === 'ELIGIBLE_REHIRE') &&
      result.displayName &&
      !teacherForm.value.displayName.trim()
    ) {
      teacherForm.value.displayName = result.displayName;
    }
  } catch (err) {
    const parsed = parseApiFormError(err, {
      accountEmail: t('staff.optionalAccountEmail'),
    });
    teacherFieldErrors.value = {
      ...teacherFieldErrors.value,
      ...parsed.fieldErrors,
    };
    teacherModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    lookingUpAccount.value = false;
  }
}

async function handlePhotoSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  uploadingPhoto.value = true;
  teacherModalError.value = '';
  try {
    const key = await uploadProportionalWebpAsset(file, 'teacher_photo', `${file.name}.webp`);
    teacherForm.value.photoKey = key;
    successMessage.value = t('staff.photoUploaded');
  } catch (err) {
    const parsed = parseApiFormError(err);
    teacherModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    uploadingPhoto.value = false;
    input.value = '';
  }
}

async function saveTeacher(): Promise<void> {
  teacherModalError.value = '';
  const errors: Record<string, string> = {};
  if (
    !editingTeacherId.value &&
    viewMode.value === 'admin' &&
    teacherForm.value.accountEmail.trim() &&
    !isTeacherLookupReady.value
  ) {
    errors.accountEmail = t('staff.validationEmailVerifyRequired');
  }
  if (!teacherForm.value.displayName.trim()) {
    errors.displayName = t('staff.validationDisplayNameRequired');
  }
  if (!teacherForm.value.nationalityTimezone.trim()) {
    errors.nationalityTimezone = t('staff.validationTimezoneRequired');
  }
  if (
    !editingTeacherId.value &&
    viewMode.value === 'admin' &&
    !teacherForm.value.currentPriceTierId
  ) {
    errors.currentPriceTierId = t('staff.validationPriceTierRequired');
  }
  if (Object.keys(errors).length > 0) {
    teacherFieldErrors.value = errors;
    teacherModalError.value = Object.values(errors)[0];
    return;
  }

  saving.value = true;
  teacherFieldErrors.value = {};
  successMessage.value = '';
  try {
    if (editingTeacherId.value) {
      const payload = {
        displayName: teacherForm.value.displayName.trim(),
        nationalityTimezone: teacherForm.value.nationalityTimezone.trim(),
        introZh: teacherForm.value.introZh,
        introEn: teacherForm.value.introEn,
        photoKey: teacherForm.value.photoKey,
      };
      if (viewMode.value === 'monitor') {
        await updateMonitorTeacher(editingTeacherId.value, payload);
      } else {
        await updateAdminTeacher(editingTeacherId.value, payload);
      }
    } else {
      await createAdminTeacher({
        accountEmail:
          viewMode.value === 'admin' && isTeacherLookupReady.value
            ? teacherForm.value.accountEmail.trim().toLowerCase()
            : undefined,
        displayName: teacherForm.value.displayName.trim(),
        nationalityTimezone: teacherForm.value.nationalityTimezone.trim(),
        currentPriceTierId: teacherForm.value.currentPriceTierId || null,
        introZh: teacherForm.value.introZh,
        introEn: teacherForm.value.introEn,
        photoKey: teacherForm.value.photoKey,
      });
    }
    showTeacherModal.value = false;
    successMessage.value = t('staff.teacherSaved');
    await loadData();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      accountEmail: t('staff.optionalAccountEmail'),
      displayName: t('staff.displayName'),
      nationalityTimezone: t('staff.timezone'),
      currentPriceTierId: t('staff.priceTier'),
      introZh: t('staff.introZh'),
      introEn: t('staff.introEn'),
      photoKey: t('staff.uploadPhoto'),
    });
    teacherFieldErrors.value = parsed.fieldErrors;
    teacherModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

async function openTeacherTemplate(teacherId: string): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    const tpl = await getAdminTeacherWeeklyTemplate(teacherId);
    templateTeacherId.value = teacherId;
    slotsByDay.value = tpl.slotsByDay ?? createEmptySlots();
    templateVersion.value = tpl.version;
    showTemplateEditor.value = true;
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function isSlotSelected(day: keyof SlotsByDayMap, slot: string): boolean {
  return slotsByDay.value[day]?.includes(slot) ?? false;
}

function toggleSlot(day: keyof SlotsByDayMap, slot: string): void {
  const current = slotsByDay.value[day] ?? [];
  if (current.includes(slot)) {
    slotsByDay.value = {
      ...slotsByDay.value,
      [day]: current.filter((item) => item !== slot),
    };
  } else {
    slotsByDay.value = {
      ...slotsByDay.value,
      [day]: [...current, slot].sort(),
    };
  }
}

async function saveWeeklyTemplate(): Promise<void> {
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const updated =
      viewMode.value === 'teacher'
        ? await updateMyWeeklyTemplate(slotsByDay.value, templateVersion.value)
        : await updateAdminTeacherWeeklyTemplate(
            templateTeacherId.value!,
            slotsByDay.value,
            templateVersion.value
          );
    slotsByDay.value = updated.slotsByDay;
    templateVersion.value = updated.version;
    successMessage.value = t('staff.templateSaved');
    if (viewMode.value === 'admin') {
      showTemplateEditor.value = false;
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    saving.value = false;
  }
}

function openPricingModal(teacher: TeacherProfileDto): void {
  pricingTeacherId.value = teacher.id;
  pricingModalError.value = '';
  pricingFieldErrors.value = {};
  pricingForm.value = {
    priceTierId: teacher.currentPriceTierId ?? priceTiers.value[0]?.id ?? '',
    reason: '',
  };
  showPricingModal.value = true;
}

async function submitPricing(mode: 'immediate' | 'schedule'): Promise<void> {
  if (!pricingTeacherId.value) return;
  pricingModalError.value = '';
  if (!pricingForm.value.priceTierId) {
    const msg = t('staff.validationPriceTierRequired');
    pricingFieldErrors.value = { priceTierId: msg };
    pricingModalError.value = msg;
    return;
  }
  saving.value = true;
  pricingFieldErrors.value = {};
  successMessage.value = '';
  try {
    if (mode === 'immediate') {
      await updateTeacherImmediatePrice(
        pricingTeacherId.value,
        pricingForm.value.priceTierId,
        pricingForm.value.reason.trim() || undefined
      );
      successMessage.value = t('staff.priceUpdated');
    } else {
      await scheduleTeacherPrice(
        pricingTeacherId.value,
        pricingForm.value.priceTierId,
        pricingForm.value.reason.trim() || undefined
      );
      successMessage.value = t('staff.priceScheduled');
    }
    showPricingModal.value = false;
    await loadData();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      priceTierId: t('staff.priceTier'),
      reason: t('staff.reasonLabel'),
    });
    pricingFieldErrors.value = parsed.fieldErrors;
    pricingModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function openResignModal(teacher: TeacherProfileDto): void {
  resignTeacherId.value = teacher.id;
  resignModalError.value = '';
  resignFieldErrors.value = {};
  resignForm.value = {
    resignationDate: '',
    reason: '',
  };
  showResignModal.value = true;
}

async function submitResign(): Promise<void> {
  if (!resignTeacherId.value) return;
  resignModalError.value = '';
  if (!resignForm.value.resignationDate) {
    const msg = t('staff.validationResignationDateRequired');
    resignFieldErrors.value = { resignationDate: msg };
    resignModalError.value = msg;
    return;
  }
  saving.value = true;
  resignFieldErrors.value = {};
  successMessage.value = '';
  try {
    await resignAdminTeacher(
      resignTeacherId.value,
      resignForm.value.resignationDate,
      resignForm.value.reason.trim() || undefined
    );
    showResignModal.value = false;
    successMessage.value = t('staff.resignSubmitted');
    await loadData();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      resignationDate: t('staff.resignationDate'),
      reason: t('staff.reasonLabel'),
    });
    resignFieldErrors.value = parsed.fieldErrors;
    resignModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void loadData();
});
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-bold text-slate-900">
        {{
          viewMode === 'teacher'
            ? t('staff.teacherAvailabilityTitle')
            : viewMode === 'parent'
              ? t('staff.teacherDirectoryTitle')
              : t('staff.teacherManagementTitle')
        }}
      </h1>

      <button
        v-if="viewMode === 'admin'"
        type="button"
        class="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700"
        @click="openCreateTeacher"
      >
        {{ t('staff.addTeacher') }}
      </button>
    </div>

    <div
      v-if="errorMessage"
      class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
    >
      {{ errorMessage }}
    </div>

    <div
      v-if="successMessage"
      class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
    >
      {{ successMessage }}
    </div>

    <div v-if="loading" class="py-8 text-center text-sm text-slate-500">
      {{ t('common.loading') }}
    </div>

    <!-- Weekly Availability 2-Color Template Editor -->
    <div
      v-if="!loading && showTemplateEditor"
      class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-slate-900">
            {{ t('staff.weeklyTemplateTitle') }}
          </h2>
          <div class="mt-1 flex items-center gap-4 text-xs text-slate-600">
            <span class="inline-flex items-center gap-1.5">
              <span class="h-3 w-3 rounded bg-emerald-500"></span>
              {{ t('staff.slotAvailable') }}
            </span>
            <span class="inline-flex items-center gap-1.5">
              <span class="h-3 w-3 rounded border border-slate-300 bg-slate-100"></span>
              {{ t('staff.slotUnavailable') }}
            </span>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <button
            v-if="viewMode === 'admin'"
            type="button"
            class="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
            @click="showTemplateEditor = false"
          >
            {{ t('common.close') }}
          </button>
          <button
            type="button"
            :disabled="saving"
            class="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            @click="saveWeeklyTemplate"
          >
            {{ saving ? t('common.saving') : t('staff.saveTemplate') }}
          </button>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th class="border border-slate-200 bg-slate-50 px-2 py-2 text-left text-slate-600">
                UTC+8
              </th>
              <th
                v-for="day in WEEKDAYS"
                :key="day"
                class="border border-slate-200 bg-slate-50 px-2 py-2 text-center font-medium text-slate-700"
              >
                {{ t(`staff.weekdays.${day}`) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="slot in TIME_SLOTS" :key="slot">
              <td class="border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-slate-700">
                {{ slot }}
              </td>
              <td v-for="day in WEEKDAYS" :key="`${day}-${slot}`" class="border border-slate-200 p-1">
                <button
                  type="button"
                  :class="
                    isSlotSelected(day, slot)
                      ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                  "
                  class="w-full rounded py-1.5 font-medium transition-colors"
                  @click="toggleSlot(day, slot)"
                >
                  {{ isSlotSelected(day, slot) ? t('staff.slotAvailable') : '—' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Public Directory (Parent) -->
    <div v-if="!loading && viewMode === 'parent'" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <div
        v-for="teacher in publicTeachers"
        :key="teacher.id"
        class="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4"
      >
        <div class="space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h3 class="text-base font-semibold text-slate-900">{{ teacher.displayName }}</h3>
              <p class="text-xs text-slate-500">{{ teacher.nationalityTimezone }}</p>
            </div>
            <span
              v-if="teacher.priceTierPoints"
              class="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700"
            >
              {{
                formatTierLabel(
                  teacher.priceTierPoints,
                  teacher.priceTierLabelZh,
                  teacher.priceTierLabelEn
                )
              }}
            </span>
          </div>
          <p class="line-clamp-3 text-sm text-slate-600">
            {{ locale === 'en-US' ? teacher.introEn || teacher.introZh : teacher.introZh || teacher.introEn }}
          </p>
        </div>
      </div>

      <div
        v-if="publicTeachers.length === 0"
        class="col-span-full rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500"
      >
        {{ t('staff.emptyTeachers') }}
      </div>
    </div>

    <!-- Admin / Monitor Staff List -->
    <div
      v-if="!loading && (viewMode === 'admin' || viewMode === 'monitor')"
      class="grid gap-4 sm:grid-cols-2"
    >
      <div
        v-for="teacher in staffTeachers"
        :key="teacher.id"
        class="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <h3 class="text-base font-semibold text-slate-900">{{ teacher.displayName }}</h3>
            <p class="text-xs text-slate-500">
              {{ teacher.nationalityTimezone }}
              <span v-if="teacher.priceTierPoints">
                ·
                {{
                  formatTierLabel(
                    teacher.priceTierPoints,
                    teacher.priceTierLabelZh,
                    teacher.priceTierLabelEn
                  )
                }}
              </span>
            </p>
          </div>
          <span
            :class="statusBadgeClass(teacher.status)"
            class="rounded-full border px-2.5 py-0.5 text-[11px] font-bold"
          >
            {{ statusLabel(teacher.status) }}
          </span>
        </div>

        <p class="text-sm text-slate-600">
          {{ locale === 'en-US' ? teacher.introEn || teacher.introZh : teacher.introZh || teacher.introEn }}
        </p>

        <div class="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            class="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openEditTeacher(teacher)"
          >
            {{ t('staff.editTeacher') }}
          </button>
          <button
            v-if="viewMode === 'admin'"
            type="button"
            class="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            @click="openTeacherTemplate(teacher.id)"
          >
            {{ t('staff.weeklyTemplateTitle') }}
          </button>
          <button
            v-if="viewMode === 'admin'"
            type="button"
            class="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
            @click="openPricingModal(teacher)"
          >
            {{ t('staff.pricingAction') }}
          </button>
          <button
            v-if="viewMode === 'admin' && teacher.status !== 'RESIGNED'"
            type="button"
            class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
            @click="openResignModal(teacher)"
          >
            {{ t('staff.scheduleResign') }}
          </button>
        </div>
      </div>

      <div
        v-if="staffTeachers.length === 0"
        class="col-span-full rounded-2xl border border-dashed border-slate-200 py-12 text-center text-sm text-slate-500"
      >
        {{ t('staff.emptyTeachers') }}
      </div>
    </div>

    <!-- Teacher Edit/Create Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showTeacherModal"
      body-tone="muted"
      :title="editingTeacherId ? t('staff.editTeacher') : t('staff.addTeacher')"
      :error-message="teacherModalError"
    >
      <div class="space-y-3.5">
        <div v-if="!editingTeacherId && viewMode === 'admin'" class="space-y-1.5">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('staff.optionalAccountEmail') }}
          </label>
          <div class="flex items-start gap-2">
            <div class="min-w-0 flex-1">
              <DreamFormInput
                v-model="teacherForm.accountEmail"
                inputmode="email"
                :placeholder="t('staff.optionalAccountEmailPlaceholder')"
                :error="teacherFieldErrors.accountEmail"
              />
            </div>
            <DreamButton
              variant="secondary"
              :disabled="lookingUpAccount || !teacherForm.accountEmail.trim()"
              :loading="lookingUpAccount"
              class="shrink-0"
              @click="handleLookupTeacherEmail"
            >
              {{ lookingUpAccount ? t('staff.lookupChecking') : t('staff.lookupVerify') }}
            </DreamButton>
          </div>
          <p v-if="isTeacherEmailStale" class="px-0.5 text-xs font-medium text-amber-700">
            {{ t('staff.lookupReverifyHint') }}
          </p>
          <div
            v-else-if="teacherLookupResult"
            :class="
              isTeacherLookupReady
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            "
            class="mt-2 space-y-1 rounded-xl border px-3 py-2 text-xs"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-semibold">
                {{ teacherLookupResult.emailMasked || teacherForm.accountEmail.trim() }}
              </span>
              <span
                :class="
                  isTeacherLookupReady
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                "
                class="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
              >
                {{ teacherLookupResult.eligibility }}
              </span>
            </div>
            <p v-if="teacherLookupResult.displayName" class="text-[11px] opacity-90">
              {{ teacherLookupResult.displayName }}
            </p>
            <p>{{ t(`staff.lookupEligibility.${teacherLookupResult.eligibility}`) }}</p>
          </div>
        </div>

        <DreamFormInput
          v-model="teacherForm.displayName"
          required
          :label="t('staff.displayName')"
          :placeholder="t('staff.displayNamePlaceholder')"
          :error="teacherFieldErrors.displayName"
        />

        <DreamFormInput
          v-model="teacherForm.nationalityTimezone"
          required
          :label="t('staff.timezone')"
          :placeholder="t('staff.timezonePlaceholder')"
          :error="teacherFieldErrors.nationalityTimezone"
        />

        <div v-if="!editingTeacherId && viewMode === 'admin'">
          <DreamDrawerSelect
            v-model="teacherForm.currentPriceTierId"
            required
            :label="t('staff.priceTier')"
            :placeholder="t('staff.selectPriceTier')"
            :error="teacherFieldErrors.currentPriceTierId"
            :options="
              priceTiers.map((tier) => ({
                value: tier.id,
                label: formatTierLabel(tier.points, tier.labelZh, tier.labelEn),
              }))
            "
          />
        </div>

        <div class="space-y-1.5">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('staff.introZh') }}
          </label>
          <textarea
            v-model="teacherForm.introZh"
            rows="2"
            :placeholder="t('staff.introZhPlaceholder')"
            :class="[
              'w-full rounded-xl border bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
              teacherFieldErrors.introZh
                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
            ]"
          ></textarea>
          <p v-if="teacherFieldErrors.introZh" class="px-0.5 text-[12px] font-medium text-rose-600">
            {{ teacherFieldErrors.introZh }}
          </p>
        </div>

        <div class="space-y-1.5">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('staff.introEn') }}
          </label>
          <textarea
            v-model="teacherForm.introEn"
            rows="2"
            :placeholder="t('staff.introEnPlaceholder')"
            :class="[
              'w-full rounded-xl border bg-slate-50/70 px-3.5 py-2.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
              teacherFieldErrors.introEn
                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
            ]"
          ></textarea>
          <p v-if="teacherFieldErrors.introEn" class="px-0.5 text-[12px] font-medium text-rose-600">
            {{ teacherFieldErrors.introEn }}
          </p>
        </div>

        <div class="space-y-1.5">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            {{ t('staff.uploadPhoto') }}
          </label>
          <input
            type="file"
            accept="image/*"
            :disabled="uploadingPhoto"
            class="block w-full text-xs text-slate-600"
            @change="handlePhotoSelected"
          />
          <p v-if="teacherForm.photoKey" class="mt-1 truncate text-xs text-emerald-700">
            {{ teacherForm.photoKey }}
          </p>
          <p v-if="teacherFieldErrors.photoKey" class="px-0.5 text-[12px] font-medium text-rose-600">
            {{ teacherFieldErrors.photoKey }}
          </p>
        </div>
      </div>

      <template #footer>
        <div class="flex justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showTeacherModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :disabled="saving || uploadingPhoto"
            :loading="saving"
            @click="saveTeacher"
          >
            {{ saving ? t('common.saving') : t('common.save') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Pricing Modal -->
    <DreamModal
      v-model:visible="showPricingModal"
      :title="t('staff.pricingAction')"
      :error-message="pricingModalError"
    >
      <div class="space-y-3.5">
        <DreamDrawerSelect
          v-model="pricingForm.priceTierId"
          required
          :label="t('staff.priceTier')"
          :placeholder="t('staff.selectPriceTier')"
          :error="pricingFieldErrors.priceTierId"
          :options="
            priceTiers.map((tier) => ({
              value: tier.id,
              label: formatTierLabel(tier.points, tier.labelZh, tier.labelEn),
            }))
          "
        />

        <DreamFormInput
          v-model="pricingForm.reason"
          :label="t('staff.reasonLabel')"
          :placeholder="t('staff.reasonPlaceholder')"
          :error="pricingFieldErrors.reason"
        />
      </div>

      <template #footer>
        <div class="flex flex-wrap justify-end gap-2">
          <DreamButton variant="secondary" @click="showPricingModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="secondary"
            :disabled="saving"
            @click="submitPricing('schedule')"
          >
            {{ t('staff.scheduleNextCycle') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :disabled="saving"
            :loading="saving"
            @click="submitPricing('immediate')"
          >
            {{ t('staff.immediatePrice') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Resignation Modal -->
    <DreamModal
      v-model:visible="showResignModal"
      :title="t('staff.scheduleResign')"
      :error-message="resignModalError"
    >
      <div class="space-y-3.5">
        <div class="space-y-1.5">
          <label class="block px-0.5 text-[12px] font-bold text-slate-600">
            <span>{{ t('staff.resignationDate') }}</span>
            <span class="ml-0.5 text-rose-600">*</span>
          </label>
          <input
            v-model="resignForm.resignationDate"
            type="date"
            :class="[
              'h-11 min-h-[44px] w-full rounded-xl border bg-slate-50/70 px-3.5 text-[16px] text-slate-900 outline-none transition focus:bg-white focus:ring-2',
              resignFieldErrors.resignationDate
                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
            ]"
          />
          <p
            v-if="resignFieldErrors.resignationDate"
            class="px-0.5 text-[12px] font-medium text-rose-600"
          >
            {{ resignFieldErrors.resignationDate }}
          </p>
        </div>

        <DreamFormInput
          v-model="resignForm.reason"
          :label="t('staff.reasonLabel')"
          :placeholder="t('staff.reasonPlaceholder')"
          :error="resignFieldErrors.reason"
        />
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showResignModal = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :disabled="saving"
          :loading="saving"
          @click="submitResign"
        >
          {{ t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>

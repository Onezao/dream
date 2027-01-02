<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="min-h-full bg-white">
    <div class="mx-auto w-full max-w-[640px] space-y-4 px-4 py-4 pb-12">
      <!-- Top Action Bar (Zero role-explanatory subtitle per DESIGN.md §7.7) -->
      <section class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-[18px] font-bold tracking-tight text-slate-900">
            {{ role === 'parent' ? t('students.parentPageTitle') : t('students.pageTitle') }}
          </h1>
          <p v-if="role === 'parent'" class="mt-0.5 text-[12px] font-medium text-slate-600">
            {{ t('students.childCountSummary', { count: activeParentStudents.length }) }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <DreamButton
            v-if="visibility.canSelfClaim"
            variant="compact-pill"
            tone="indigo"
            :disabled="isParentLimitReached"
            @click="openSelfClaimModal"
          >
            {{ t('students.selfClaimBtn') }}
          </DreamButton>

          <DreamButton
            v-if="visibility.canCreateOfficial"
            variant="primary"
            :disabled="isParentLimitReached"
            @click="openCreateOfficialModal"
          >
            {{ t('students.createOfficialBtn') }}
          </DreamButton>

          <DreamButton
            v-if="visibility.canCreateTrial"
            variant="primary"
            @click="openCreateTrialModal"
          >
            {{ t('students.createTrialBtn') }}
          </DreamButton>
        </div>
      </section>

      <!-- Parent 10/10 Limit Warning Banner -->
      <DreamCard v-if="role === 'parent' && isParentLimitReached" variant="amber" padding="px-3.5 py-3">
        <div class="space-y-0.5 text-[12px] font-medium text-amber-900">
          <p class="font-bold">{{ t('students.childLimitBannerTitle') }}</p>
          <p>{{ t('students.childLimitBannerDesc') }}</p>
        </div>
      </DreamCard>

      <!-- Parent Multi-Child Switcher (when >= 2 active children) -->
      <section v-if="role === 'parent' && activeParentStudents.length > 1" class="overflow-x-auto">
        <DreamFilterPills
          v-model="selectedChildId"
          :options="parentChildSwitcherOptions"
          size="md"
        />
      </section>

      <!-- Search Bar + Filter Pills (Admin / Monitor / Teacher) -->
      <section v-if="role !== 'parent'" class="space-y-2.5">
        <DreamFormInput
          v-model="searchQuery"
          type="text"
          inputmode="search"
          clearable
          :placeholder="role === 'teacher' ? t('students.searchPlaceholder') : t('students.searchTrialPlaceholder')"
        />

        <DreamFilterPills
          v-if="role === 'admin'"
          v-model="activeAdminTab"
          :options="adminSegmentTabs"
          size="md"
        />

        <DreamDrawerSelect
          v-if="role === 'admin'"
          v-model="selectedMonitorFilter"
          :options="monitorFilterOptions"
          variant="pill"
          :placeholder="t('students.monitorFilterAll')"
          :title="t('students.monitorFilterLabel')"
          data-testid="admin-monitor-filter"
        />

        <DreamFilterPills
          v-if="role === 'monitor'"
          v-model="activeMonitorTab"
          :options="monitorRelationTabs"
          size="md"
        />
      </section>

      <!-- Error Banner -->
      <DreamCard v-if="errorMessage" variant="rose" padding="p-3">
        <p class="text-[12px] font-medium text-rose-700">{{ errorMessage }}</p>
      </DreamCard>

      <!-- Student List -->
      <section class="space-y-2.5">
        <DreamCard v-if="loading" variant="neutral" padding="py-10 text-center">
          <p class="text-[13px] font-medium text-slate-600">{{ t('common.loading') }}</p>
        </DreamCard>

        <DreamCard
          v-else-if="displayedStudents.length === 0"
          variant="archived"
          padding="px-5 py-8 text-center"
        >
          <p class="text-[14px] font-semibold text-slate-700">
            {{ role === 'parent' ? t('students.emptyParentTitle') : t('students.emptyList') }}
          </p>
          <p v-if="role === 'parent'" class="mt-1 text-[12px] font-medium text-slate-600">
            {{ t('students.emptyParentDesc') }}
          </p>
          <div
            v-else-if="
              searchQuery ||
              activeAdminTab !== 'all' ||
              activeMonitorTab !== 'all' ||
              selectedMonitorFilter !== 'all'
            "
            class="mt-3"
          >
            <DreamButton variant="secondary" @click="resetStaffFilters">
              {{ t('students.resetFilter') }}
            </DreamButton>
          </div>
        </DreamCard>

        <div v-else class="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <DreamCard
            v-for="student in displayedStudents"
            :key="student.id"
            :variant="student.status === 'ARCHIVED' ? 'archived' : 'neutral'"
            padding="p-3.5 space-y-2.5"
            class="cursor-pointer transition hover:border-indigo-300"
            @click="goToStudentDetail(student.id)"
          >
            <div class="flex items-start gap-3">
              <!-- Avatar / Initial -->
              <div
                class="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full border border-slate-300 bg-white text-[15px] font-bold text-indigo-700"
              >
                <button
                  v-if="avatarUrlMap[student.id]"
                  type="button"
                  class="h-full w-full cursor-pointer"
                  :title="t('common.clickToZoom')"
                  :aria-label="t('common.clickToZoom')"
                  @click.stop="openAvatarPreview(avatarUrlMap[student.id], student.nickname)"
                >
                  <img
                    :src="avatarUrlMap[student.id]"
                    :alt="student.nickname"
                    class="h-full w-full object-cover"
                  />
                </button>
                <span v-else>{{ getAvatarInitial(student) }}</span>
              </div>

              <!-- Primary Info -->
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h3 class="truncate font-mono text-[16px] font-bold text-slate-900">
                    {{ student.nickname }}
                  </h3>
                  <span
                    v-if="role === 'parent'"
                    class="shrink-0 rounded-full border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                  >
                    {{ t('students.familyTag') }}
                  </span>
                  <span
                    :class="[
                      'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold',
                      student.status === 'ACTIVE'
                        ? 'bg-emerald-100 text-emerald-800'
                        : student.status === 'UNBOUND'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-200 text-slate-700',
                    ]"
                  >
                    {{ t(`students.status.${student.status}`) }}
                  </span>
                </div>

                <p class="truncate text-[12px] font-medium text-slate-600">
                  <span v-if="visibility.canSeeRealName && 'realName' in student && student.realName">
                    {{ student.realName }} ·
                  </span>
                  <span>{{ t(`students.gender.${student.gender}`) }}</span>
                  <span> · {{ formatStudentAge(student.age, t) }}</span>
                </p>

                <div
                  v-if="visibility.canSeeContactInfo && role !== 'parent' && (resolveStudentContact(student) || ('classinQrKey' in student && student.classinQrKey))"
                  class="flex flex-wrap items-center gap-1.5 pt-0.5"
                >
                  <span
                    v-if="resolveStudentContact(student)"
                    data-testid="card-contact-info"
                    class="truncate text-[12px] font-medium text-slate-700"
                  >
                    {{ resolveStudentContact(student) }}
                  </span>
                  <DreamButton
                    v-if="resolveStudentContact(student)"
                    variant="compact-pill"
                    tone="neutral"
                    data-testid="card-copy-contact-btn"
                    @click.stop="handleCopyCardContact(student)"
                  >
                    {{ copiedStudentId === student.id ? t('students.contactCopied') : t('students.copyContact') }}
                  </DreamButton>
                  <DreamButton
                    v-if="'classinQrKey' in student && student.classinQrKey"
                    variant="compact-pill"
                    tone="indigo"
                    data-testid="card-view-qr-btn"
                    @click.stop="openClassinQrLightbox(student)"
                  >
                    {{ t('students.viewClassinQr') }}
                  </DreamButton>
                </div>

                <p
                  v-if="role === 'teacher' && teacherCycleText(student)"
                  data-testid="card-teacher-cycle"
                  class="truncate text-[12px] font-semibold text-indigo-700"
                >
                  {{ teacherCycleText(student) }}
                </p>
              </div>
            </div>

            <!-- Admin: associated monitor tags (deduped, first 2 + overflow) -->
            <div
              v-if="role === 'admin' && getMonitorTagView(student).visible.length > 0"
              class="flex flex-wrap items-center gap-1.5"
            >
              <span
                v-for="(tag, tagIndex) in getMonitorTagView(student).visible"
                :key="`${tag}-${tagIndex}`"
                data-testid="card-monitor-tag"
                class="rounded-full border border-indigo-200 bg-indigo-50/60 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
              >
                {{ tag }}
              </span>
              <span
                v-if="getMonitorTagView(student).overflow > 0"
                data-testid="card-monitor-tag-overflow"
                class="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600"
              >
                +{{ getMonitorTagView(student).overflow }}
              </span>
            </div>

            <!-- Compact Student Note Preview -->
            <p
              v-if="student.studentNote"
              class="line-clamp-1 rounded-xl border border-slate-200/80 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-600"
            >
              <span class="font-semibold text-slate-700">{{ t('students.studentNote') }}: </span>{{ student.studentNote }}
            </p>

            <!-- Card Actions -->
            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
              <DreamButton variant="text-link" @click.stop="goToStudentDetail(student.id)">
                {{ t('students.openDrawer') }} →
              </DreamButton>

              <div class="flex flex-wrap items-center gap-1.5">
                <DreamButton
                  v-if="canViewSchedule(student)"
                  variant="compact-pill"
                  tone="neutral"
                  data-testid="card-view-schedule-btn"
                  @click.stop="openStudentSchedule(student)"
                >
                  {{ t('students.viewSchedule') }}
                </DreamButton>

                <DreamButton
                  v-if="visibility.canClaimByEmail && student.status === 'UNBOUND' && isTrialOwnerOrAdmin(student)"
                  variant="compact-pill"
                  tone="indigo"
                  @click.stop="openClaimByEmailModal(student.id)"
                >
                  {{ t('students.claimByEmailBtn') }}
                </DreamButton>
              </div>
            </div>
          </DreamCard>
        </div>

        <!-- Parent Quick Add Child Row -->
        <button
          v-if="role === 'parent'"
          type="button"
          :disabled="isParentLimitReached"
          class="flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 text-[14px] font-semibold text-indigo-700 transition hover:bg-indigo-50/50 disabled:cursor-not-allowed disabled:text-slate-600 disabled:opacity-60"
          @click="openCreateOfficialModal"
        >
          <span>+ {{ isParentLimitReached ? t('students.addChildLimitReached') : t('students.addChildRow', { count: activeParentStudents.length }) }}</span>
        </button>
      </section>

      <!-- Parent Self-Claim Entry Card -->
      <DreamCard v-if="role === 'parent'" variant="neutral" padding="p-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1 space-y-1">
            <h2 class="text-[15px] font-bold text-slate-900">
              {{ t('students.selfClaimCardTitle') }}
            </h2>
            <p class="text-[12px] font-medium leading-relaxed text-slate-600">
              {{ t('students.selfClaimCardDesc') }}
            </p>
          </div>
          <DreamButton
            variant="compact-pill"
            tone="indigo"
            :disabled="isParentLimitReached"
            @click="openSelfClaimModal"
          >
            {{ t('students.selfClaimStartBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <!-- Parent Collapsible Archived Children Section -->
      <details
        v-if="role === 'parent' && archivedParentStudents.length > 0"
        class="group rounded-2xl border border-slate-300 bg-slate-50/70"
      >
        <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span class="text-[15px] font-bold text-slate-900">
            {{ t('students.archivedChildrenTitle', { count: archivedParentStudents.length }) }}
          </span>
          <span class="text-[12px] font-bold text-slate-600">
            <span class="group-open:hidden">▾</span>
            <span class="hidden group-open:inline">▴</span>
          </span>
        </summary>
        <div class="space-y-2 px-3 pb-3">
          <DreamCard
            v-for="archivedChild in archivedParentStudents"
            :key="archivedChild.id"
            variant="archived"
            padding="p-3 space-y-2 bg-white"
            class="cursor-pointer transition hover:border-indigo-300"
            @click="goToStudentDetail(archivedChild.id)"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="truncate font-mono text-[14px] font-bold text-slate-900">
                    {{ archivedChild.nickname }}
                  </span>
                  <span class="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                    {{ t('students.status.ARCHIVED') }}
                  </span>
                </div>
                <p class="mt-0.5 text-[12px] font-medium text-slate-600">
                  {{ archivedChild.realName || '-' }} · {{ t('students.archivedAtLabel', { date: formatShortDate(archivedChild.archivedAt) }) }}
                </p>
              </div>
            </div>
            <div class="flex items-center justify-between gap-2">
              <DreamButton variant="text-link" @click.stop="goToStudentDetail(archivedChild.id)">
                {{ t('students.openDrawer') }} →
              </DreamButton>
            </div>
          </DreamCard>
        </div>
      </details>
    </div>

    <!-- Self-Claim 2-Step Wizard Modal (Parent) -->
    <DreamModal
      v-model:visible="selfClaimModalVisible"
      :title="t('students.selfClaimTitle')"
      :subtitle="t('students.selfClaimHint')"
      :error-message="selfClaimModalError"
    >
      <div class="space-y-3">
        <!-- 2-Step Indicator -->
        <div class="flex items-center gap-2 px-1">
          <div class="flex items-center gap-1.5">
            <span class="grid h-6 w-6 place-items-center rounded-full bg-indigo-600 text-[12px] font-bold text-white">
              1
            </span>
            <span class="text-[12px] font-semibold text-indigo-700">
              {{ t('students.selfClaimStep1') }}
            </span>
          </div>
          <div class="h-px flex-1 bg-slate-200" />
          <div class="flex items-center gap-1.5">
            <span
              :class="[
                'grid h-6 w-6 place-items-center rounded-full text-[12px] font-bold',
                selfClaimStep === 2 ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600',
              ]"
            >
              2
            </span>
            <span
              :class="[
                'text-[12px] font-semibold',
                selfClaimStep === 2 ? 'text-indigo-700' : 'text-slate-600',
              ]"
            >
              {{ t('students.selfClaimStep2') }}
            </span>
          </div>
        </div>

        <!-- Step 1: Verify -->
        <template v-if="selfClaimStep === 1">
          <DreamFormInput
            v-model="selfClaimForm.nickname"
            required
            :label="t('students.fields.nickname')"
            :placeholder="t('students.selfClaimNicknamePlaceholder')"
            :error="selfClaimFieldErrors.nickname"
          />
          <DreamFormInput
            v-model="selfClaimForm.contactLast4"
            required
            :maxlength="4"
            inputmode="numeric"
            :label="t('students.fields.contactLast4')"
            :error="selfClaimFieldErrors.contactLast4"
          />
        </template>

        <!-- Step 2: Confirm & 5-Category Inheritance Notice -->
        <template v-else-if="selfClaimPreview">
          <DreamCard variant="neutral" padding="p-3 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-[16px] font-bold text-slate-900">
                {{ selfClaimPreview.nickname }}
              </span>
              <span class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                {{ t('students.status.UNBOUND') }}
              </span>
            </div>
            <p class="text-[12px] font-medium text-slate-600">
              {{ t(`students.gender.${selfClaimPreview.gender}`) }} · {{ formatStudentAge(selfClaimPreview.age, t) }}
            </p>
          </DreamCard>

          <DreamCard variant="indigo-info" padding="p-3 space-y-1.5">
            <p class="text-[12px] font-bold text-indigo-950">
              {{ t('students.selfClaimInheritTitle') }}
            </p>
            <ul class="space-y-0.5 text-[12px] font-medium text-slate-700">
              <li>{{ t('students.selfClaimInherit1') }}</li>
              <li>{{ t('students.selfClaimInherit2') }}</li>
              <li>{{ t('students.selfClaimInherit3') }}</li>
              <li>{{ t('students.selfClaimInherit4') }}</li>
              <li>{{ t('students.selfClaimInherit5') }}</li>
            </ul>
          </DreamCard>
        </template>
      </div>

      <template #footer>
        <template v-if="selfClaimStep === 1">
          <DreamButton variant="secondary" @click="selfClaimModalVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="previewingSelfClaim" @click="handlePreviewSelfClaim">
            {{ t('students.previewClaim') }}
          </DreamButton>
        </template>
        <template v-else>
          <DreamButton variant="secondary" @click="selfClaimStep = 1">
            {{ t('students.backToVerify') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="savingSelfClaim" @click="handleConfirmSelfClaim">
            {{ t('students.confirmClaim') }}
          </DreamButton>
        </template>
      </template>
    </DreamModal>

    <!-- ClassIn QR Lightbox Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="qrLightboxVisible"
      :title="t('students.classinQrPreviewTitle')"
      :subtitle="qrLightboxNickname"
      :error-message="qrLightboxError"
    >
      <div class="flex flex-col items-center justify-center py-2">
        <p v-if="qrLightboxLoading" class="py-8 text-[13px] text-slate-600">
          {{ t('common.loading') }}
        </p>
        <img
          v-else-if="qrLightboxUrl"
          :src="qrLightboxUrl"
          :alt="t('students.classinQr')"
          data-testid="card-qr-lightbox-img"
          class="max-h-64 w-auto rounded-xl border border-slate-200 object-contain"
        />
      </div>
      <template #footer>
        <DreamButton variant="secondary" @click="qrLightboxVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Claim By Email Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="claimEmailModalVisible"
      :title="t('students.claimByEmailTitle')"
      :error-message="claimEmailModalError"
    >
      <DreamFormInput
        v-model="claimEmailTarget.email"
        required
        :label="t('students.fields.parentEmail')"
        :error="claimEmailFieldErrors.email"
      />

      <template #footer>
        <DreamButton variant="secondary" @click="claimEmailModalVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="savingClaimEmail" @click="submitClaimByEmail">
          {{ t('students.confirmClaim') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Avatar Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="avatarPreviewVisible"
      :src="avatarPreviewUrl"
      :title="avatarPreviewTitle"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';
import {
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
} from '../../components/ui';
import { listAdminMonitors, type MonitorProfileDto } from '../../api/staff';
import { parseApiFormError } from '../../utils/apiError';
import { formatStudentAge } from '../../utils/studentAge';
import {
  copyTextToClipboard,
  fetchStudentClassinQrReadUrl,
  resolvePublicStudentAvatarUrl,
  resolveStudentContact,
} from '../../utils/studentContact';
import {
  claimByEmail,
  confirmSelfClaim,
  getStudentRoleVisibility,
  listAdminStudents,
  listAdminTrialSegments,
  listMonitorStudents,
  listMonitorTrialStudents,
  listParentStudents,
  listTeacherStudents,
  previewSelfClaim,
  type AdminStudentDto,
  type AdminTrialSegmentsDto,
  type MonitorStudentDto,
  type ParentStudentDto,
  type RoleScopedStudentDto,
  type SelfClaimPreviewDto,
  type StudentRole,
  type TeacherStudentDto,
} from '../../api/students';

type AdminTabKey = 'all' | 'active' | 'inTrial' | 'pendingClaim' | 'archived';
type MonitorTabKey = 'all' | 'trial' | 'group' | 'holder';

const VALID_ADMIN_TABS: readonly AdminTabKey[] = [
  'all',
  'active',
  'inTrial',
  'pendingClaim',
  'archived',
];
const VALID_MONITOR_TABS: readonly MonitorTabKey[] = ['all', 'trial', 'group', 'holder'];

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const role = computed<StudentRole>(() => {
  const path = route.path;
  if (path.startsWith('/admin/')) return 'admin';
  if (path.startsWith('/monitor/')) return 'monitor';
  if (path.startsWith('/teacher/')) return 'teacher';
  return 'parent';
});

const visibility = computed(() => getStudentRoleVisibility(role.value));

const currentMonitorProfileId = computed(
  () => authStore.dreamContext?.monitorProfile?.id ?? null
);

function isTrialOwnerOrAdmin(student: RoleScopedStudentDto): boolean {
  if (role.value === 'admin') return true;
  if (role.value !== 'monitor') return false;
  if (!('trialOwnerMonitorId' in student)) return false;
  return Boolean(
    student.trialOwnerMonitorId &&
      currentMonitorProfileId.value &&
      student.trialOwnerMonitorId === currentMonitorProfileId.value
  );
}

const loading = ref(false);
const errorMessage = ref('');
const students = ref<RoleScopedStudentDto[]>([]);
const adminAllStudents = ref<AdminStudentDto[]>([]);
const adminSegments = ref<AdminTrialSegmentsDto>({
  pendingClaim: [],
  inTrial: [],
  converted: [],
  archived: [],
});
const activeAdminTab = ref<AdminTabKey>('all');
const activeMonitorTab = ref<MonitorTabKey>('all');
const adminMonitors = ref<MonitorProfileDto[]>([]);
const selectedMonitorFilter = ref<string>('all');
const searchQuery = ref('');
const selectedChildId = ref<string>('all');
const avatarUrlMap = reactive<Record<string, string>>({});

function parseQueryString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function syncFiltersFromQuery() {
  searchQuery.value = parseQueryString(route.query.q);
  const rawSegment = parseQueryString(route.query.segment);
  const normalizedSegment = rawSegment === 'converted' ? 'active' : rawSegment;
  activeAdminTab.value = VALID_ADMIN_TABS.includes(normalizedSegment as AdminTabKey)
    ? (normalizedSegment as AdminTabKey)
    : 'all';
  const rawTab = parseQueryString(route.query.tab);
  activeMonitorTab.value = VALID_MONITOR_TABS.includes(rawTab as MonitorTabKey)
    ? (rawTab as MonitorTabKey)
    : 'all';
  const rawMonitorId = parseQueryString(route.query.monitorId);
  selectedMonitorFilter.value = rawMonitorId || 'all';
  const rawChildId = parseQueryString(route.query.childId);
  selectedChildId.value = rawChildId || 'all';
}

syncFiltersFromQuery();

const selfClaimModalVisible = ref(false);
const selfClaimStep = ref<1 | 2>(1);
const previewingSelfClaim = ref(false);
const savingSelfClaim = ref(false);
const selfClaimModalError = ref('');
const selfClaimFieldErrors = ref<Record<string, string>>({});
const selfClaimPreview = ref<SelfClaimPreviewDto | null>(null);
const selfClaimForm = reactive({ nickname: '', contactLast4: '' });

const copiedStudentId = ref<string | null>(null);
let cardCopyTimer: ReturnType<typeof setTimeout> | null = null;

const qrLightboxVisible = ref(false);
const qrLightboxNickname = ref('');
const qrLightboxUrl = ref('');

const avatarPreviewVisible = ref(false);
const avatarPreviewUrl = ref('');
const avatarPreviewTitle = ref('');

function openAvatarPreview(url: string, title = ''): void {
  if (!url) return;
  avatarPreviewUrl.value = url;
  avatarPreviewTitle.value = title;
  avatarPreviewVisible.value = true;
}
const qrLightboxLoading = ref(false);
const qrLightboxError = ref('');

const claimEmailModalVisible = ref(false);
const savingClaimEmail = ref(false);
const claimEmailModalError = ref('');
const claimEmailFieldErrors = ref<Record<string, string>>({});
const claimEmailTarget = reactive({ studentId: '', email: '' });

const activeParentStudents = computed<ParentStudentDto[]>(() => {
  if (role.value !== 'parent') return [];
  return (students.value as ParentStudentDto[]).filter((s) => s.status !== 'ARCHIVED');
});

const archivedParentStudents = computed<ParentStudentDto[]>(() => {
  if (role.value !== 'parent') return [];
  return (students.value as ParentStudentDto[]).filter((s) => s.status === 'ARCHIVED');
});

const isParentLimitReached = computed(
  () => role.value === 'parent' && activeParentStudents.value.length >= 10
);

const parentChildSwitcherOptions = computed(() => [
  { value: 'all', label: `${t('students.tabs.all')} (${activeParentStudents.value.length})` },
  ...activeParentStudents.value.map((child) => ({
    value: child.id,
    label: child.nickname,
  })),
]);

const adminPartitionedSegments = computed<
  Record<Exclude<AdminTabKey, 'all'>, AdminStudentDto[]>
>(() => {
  const inTrialIds = new Set(adminSegments.value.inTrial.map((student) => student.id));
  const pendingClaim: AdminStudentDto[] = [];
  const inTrial: AdminStudentDto[] = [];
  const active: AdminStudentDto[] = [];
  const archived: AdminStudentDto[] = [];

  for (const student of adminAllStudents.value) {
    if (student.status === 'ACTIVE') {
      active.push(student);
    } else if (student.status === 'ARCHIVED') {
      archived.push(student);
    } else if (student.status === 'UNBOUND' && inTrialIds.has(student.id)) {
      inTrial.push(student);
    } else if (student.status === 'UNBOUND') {
      pendingClaim.push(student);
    }
  }

  return { active, inTrial, pendingClaim, archived };
});

const adminSegmentTabs = computed(() => [
  { value: 'all', label: `${t('students.tabs.all')} (${adminAllStudents.value.length})` },
  { value: 'active', label: `${t('students.status.ACTIVE')} (${adminPartitionedSegments.value.active.length})` },
  { value: 'inTrial', label: `${t('students.tabs.inTrial')} (${adminPartitionedSegments.value.inTrial.length})` },
  { value: 'pendingClaim', label: `${t('students.tabs.pendingClaim')} (${adminPartitionedSegments.value.pendingClaim.length})` },
  { value: 'archived', label: `${t('students.tabs.archived')} (${adminPartitionedSegments.value.archived.length})` },
]);

const monitorRelationTabs = computed(() => {
  const list = students.value as MonitorStudentDto[];
  return [
    { value: 'all', label: `${t('students.tabs.all')} (${list.length})` },
    { value: 'trial', label: `${t('students.tabs.trialPending')} (${list.filter((s) => s.status === 'UNBOUND').length})` },
    { value: 'group', label: `${t('students.tabs.groupEnrolled')} (${list.filter((s) => s.status === 'ACTIVE').length})` },
    { value: 'holder', label: `${t('students.tabs.holdingCredits')} (${list.filter((s) => Boolean(s.trialOwnerMonitorId)).length})` },
  ];
});

const monitorFilterOptions = computed(() => [
  { value: 'all', label: t('students.monitorFilterAll') },
  ...adminMonitors.value
    .filter((monitor) => monitor.status !== 'RESIGNED')
    .map((monitor) => ({ value: monitor.id, label: monitor.displayName })),
]);

function isTeacherCycleStudent(
  student: RoleScopedStudentDto
): student is TeacherStudentDto & { completedCount: number; totalCount: number } {
  return (
    'completedCount' in student &&
    typeof (student as { completedCount?: unknown }).completedCount === 'number' &&
    'totalCount' in student &&
    typeof (student as { totalCount?: unknown }).totalCount === 'number'
  );
}

function teacherCycleText(student: RoleScopedStudentDto): string {
  if (!isTeacherCycleStudent(student)) return '';
  if (student.totalCount === 0) return t('students.teacherCycleEmpty');
  return t('students.teacherCycleProgress', {
    completed: student.completedCount,
    total: student.totalCount,
  });
}

function getMonitorTagView(student: RoleScopedStudentDto): { visible: string[]; overflow: number } {
  if (role.value !== 'admin' || !('monitorAssociations' in student)) {
    return { visible: [], overflow: 0 };
  }
  const associations = student.monitorAssociations ?? [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const association of associations) {
    if (!association?.monitorProfileId || seen.has(association.monitorProfileId)) continue;
    const displayName = association.displayName.trim();
    if (!displayName) continue;
    seen.add(association.monitorProfileId);
    names.push(displayName);
  }
  return {
    visible: names.slice(0, 2),
    overflow: Math.max(0, names.length - 2),
  };
}

function compareStudentEnglishName(a: RoleScopedStudentDto, b: RoleScopedStudentDto): number {
  const primaryA = (a.englishName || a.nickname || '').trim();
  const primaryB = (b.englishName || b.nickname || '').trim();
  const primaryCompare = primaryA.localeCompare(primaryB, undefined, { sensitivity: 'base' });
  if (primaryCompare !== 0) return primaryCompare;
  const nicknameCompare = (a.nickname || '').localeCompare(b.nickname || '', undefined, {
    sensitivity: 'base',
  });
  if (nicknameCompare !== 0) return nicknameCompare;
  return a.id.localeCompare(b.id);
}

function matchesSearchQuery(student: RoleScopedStudentDto, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (student.nickname.toLowerCase().includes(q)) return true;
  if (student.englishName && student.englishName.toLowerCase().includes(q)) return true;
  if (
    visibility.value.canSeeRealName &&
    'realName' in student &&
    student.realName &&
    student.realName.toLowerCase().includes(q)
  ) {
    return true;
  }
  return false;
}

const displayedStudents = computed<RoleScopedStudentDto[]>(() => {
  if (role.value === 'parent') {
    if (selectedChildId.value !== 'all') {
      return activeParentStudents.value.filter((s) => s.id === selectedChildId.value);
    }
    return activeParentStudents.value;
  }

  let base: RoleScopedStudentDto[] = [];
  if (role.value === 'admin') {
    base =
      activeAdminTab.value === 'all'
        ? adminAllStudents.value
        : (adminPartitionedSegments.value[activeAdminTab.value] ?? []);
  } else if (role.value === 'monitor') {
    const list = students.value as MonitorStudentDto[];
    if (activeMonitorTab.value === 'trial') {
      base = list.filter((s) => s.status === 'UNBOUND');
    } else if (activeMonitorTab.value === 'group') {
      base = list.filter((s) => s.status === 'ACTIVE');
    } else if (activeMonitorTab.value === 'holder') {
      base = list.filter((s) => Boolean(s.trialOwnerMonitorId));
    } else {
      base = list;
    }
  } else {
    base = students.value;
  }

  if (role.value === 'admin' && selectedMonitorFilter.value !== 'all') {
    base = (base as AdminStudentDto[]).filter((student) =>
      (student.monitorAssociations ?? []).some(
        (association) => association.monitorProfileId === selectedMonitorFilter.value
      )
    );
  }

  return base
    .filter((student) => matchesSearchQuery(student, searchQuery.value))
    .sort(compareStudentEnglishName);
});

function getAvatarInitial(student: RoleScopedStudentDto): string {
  return (student.englishName || student.nickname || '?').slice(0, 1).toUpperCase();
}

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  return iso.slice(0, 10);
}

function resolveAvatarUrls(list: RoleScopedStudentDto[]) {
  for (const student of list) {
    if (avatarUrlMap[student.id]) continue;
    const url = resolvePublicStudentAvatarUrl(student);
    if (url) {
      avatarUrlMap[student.id] = url;
    }
  }
}

async function loadStudents() {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (role.value === 'parent') {
      students.value = await listParentStudents(true);
      resolveAvatarUrls(students.value);
    } else if (role.value === 'monitor') {
      const [allList, trialList] = await Promise.all([
        listMonitorStudents().catch(() => [] as MonitorStudentDto[]),
        listMonitorTrialStudents().catch(() => [] as MonitorStudentDto[]),
      ]);
      const merged = new Map<string, MonitorStudentDto>();
      for (const item of [...allList, ...trialList]) {
        merged.set(item.id, item);
      }
      students.value = Array.from(merged.values());
      resolveAvatarUrls(students.value);
    } else if (role.value === 'teacher') {
      students.value = await listTeacherStudents();
      resolveAvatarUrls(students.value);
    } else {
      const [allList, segments, monitors] = await Promise.all([
        listAdminStudents().catch(() => [] as AdminStudentDto[]),
        listAdminTrialSegments(),
        listAdminMonitors().catch(() => [] as MonitorProfileDto[]),
      ]);
      adminSegments.value = segments;
      adminMonitors.value = monitors;
      const merged = new Map<string, AdminStudentDto>();
      for (const item of [
        ...allList,
        ...segments.pendingClaim,
        ...segments.inTrial,
        ...segments.converted,
        ...segments.archived,
      ]) {
        merged.set(item.id, item);
      }
      adminAllStudents.value = Array.from(merged.values());
      resolveAvatarUrls(adminAllStudents.value);
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function resetStaffFilters() {
  searchQuery.value = '';
  activeAdminTab.value = 'all';
  activeMonitorTab.value = 'all';
  selectedMonitorFilter.value = 'all';
}

function goToStudentDetail(id: string) {
  void router.push(`/${role.value}/students/${id}`);
}

function canViewSchedule(student: RoleScopedStudentDto): boolean {
  if (role.value === 'parent') return student.status === 'ACTIVE';
  if (role.value === 'monitor' || role.value === 'admin') {
    return student.status !== 'ARCHIVED';
  }
  return false;
}

function openStudentSchedule(student: RoleScopedStudentDto): void {
  if (role.value === 'parent') {
    void router.push({
      path: '/parent/schedule',
      query: { studentProfileId: student.id },
    });
    return;
  }
  if (role.value === 'monitor' || role.value === 'admin') {
    void router.push({
      path: '/calendar',
      query: { studentProfileId: student.id, from: 'students' },
    });
  }
}

function openCreateOfficialModal() {
  void router.push('/parent/students/new');
}

function openSelfClaimModal() {
  selfClaimStep.value = 1;
  selfClaimPreview.value = null;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  selfClaimForm.nickname = '';
  selfClaimForm.contactLast4 = '';
  selfClaimModalVisible.value = true;
}

function validateSelfClaimForm(): boolean {
  const errors: Record<string, string> = {};
  if (!selfClaimForm.nickname.trim()) {
    errors.nickname = t('common.fieldRequired', { field: t('students.fields.nickname') });
  }
  if (selfClaimForm.contactLast4.trim().length !== 4) {
    errors.contactLast4 = t('students.validation.contactLast4Length');
  }
  selfClaimFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    selfClaimModalError.value = firstError;
    return false;
  }
  selfClaimModalError.value = '';
  return true;
}

async function handlePreviewSelfClaim() {
  if (!validateSelfClaimForm()) return;
  previewingSelfClaim.value = true;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  try {
    selfClaimPreview.value = await previewSelfClaim(
      selfClaimForm.nickname.trim(),
      selfClaimForm.contactLast4.trim()
    );
    selfClaimStep.value = 2;
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nickname: t('students.fields.nickname'),
      contactLast4: t('students.fields.contactLast4'),
    });
    selfClaimFieldErrors.value = parsed.fieldErrors;
    selfClaimModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    previewingSelfClaim.value = false;
  }
}

async function handleConfirmSelfClaim() {
  if (!validateSelfClaimForm()) return;
  savingSelfClaim.value = true;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  try {
    await confirmSelfClaim(selfClaimForm.nickname.trim(), selfClaimForm.contactLast4.trim());
    selfClaimModalVisible.value = false;
    await loadStudents();
    await authStore.fetchDreamContext().catch(() => null);
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nickname: t('students.fields.nickname'),
      contactLast4: t('students.fields.contactLast4'),
    });
    selfClaimFieldErrors.value = parsed.fieldErrors;
    selfClaimModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingSelfClaim.value = false;
  }
}

function openCreateTrialModal() {
  const rolePrefix = role.value === 'admin' ? 'admin' : 'monitor';
  void router.push(`/${rolePrefix}/students/new`);
}

async function handleCopyCardContact(student: RoleScopedStudentDto) {
  const contact = resolveStudentContact(student);
  if (!contact) return;
  const ok = await copyTextToClipboard(contact);
  if (ok) {
    copiedStudentId.value = student.id;
    if (cardCopyTimer) clearTimeout(cardCopyTimer);
    cardCopyTimer = setTimeout(() => {
      copiedStudentId.value = null;
    }, 2000);
  }
}

async function openClassinQrLightbox(student: RoleScopedStudentDto) {
  if (!('classinQrKey' in student) || !student.classinQrKey) return;
  qrLightboxNickname.value = student.nickname;
  qrLightboxUrl.value = '';
  qrLightboxError.value = '';
  qrLightboxVisible.value = true;
  qrLightboxLoading.value = true;
  try {
    qrLightboxUrl.value = await fetchStudentClassinQrReadUrl(student.classinQrKey, student.id);
  } catch (err) {
    qrLightboxError.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    qrLightboxLoading.value = false;
  }
}

function openClaimByEmailModal(studentId: string) {
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  claimEmailTarget.studentId = studentId;
  claimEmailTarget.email = '';
  claimEmailModalVisible.value = true;
}

function validateClaimEmailForm(): boolean {
  const errors: Record<string, string> = {};
  const email = claimEmailTarget.email.trim();
  if (!email) {
    errors.email = t('common.fieldRequired', { field: t('students.fields.parentEmail') });
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = t('common.invalidEmail');
  }
  claimEmailFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    claimEmailModalError.value = firstError;
    return false;
  }
  claimEmailModalError.value = '';
  return true;
}

async function submitClaimByEmail() {
  if (role.value !== 'monitor' && role.value !== 'admin') return;
  if (!validateClaimEmailForm()) return;
  savingClaimEmail.value = true;
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  try {
    await claimByEmail(role.value, claimEmailTarget.studentId, claimEmailTarget.email.trim());
    claimEmailModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      email: t('students.fields.parentEmail'),
      parentEmail: t('students.fields.parentEmail'),
    });
    claimEmailFieldErrors.value = {
      ...parsed.fieldErrors,
      ...(parsed.fieldErrors.parentEmail && !parsed.fieldErrors.email
        ? { email: parsed.fieldErrors.parentEmail }
        : {}),
    };
    claimEmailModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingClaimEmail.value = false;
  }
}

onMounted(() => {
  void loadStudents();
});

onBeforeUnmount(() => {
  if (cardCopyTimer) {
    clearTimeout(cardCopyTimer);
  }
});

function buildFilterQuery() {
  const next: Record<string, string> = {};
  const trimmedSearch = searchQuery.value.trim();
  if (trimmedSearch) next.q = trimmedSearch;
  if (role.value === 'admin') {
    if (activeAdminTab.value !== 'all') next.segment = activeAdminTab.value;
    if (selectedMonitorFilter.value !== 'all') next.monitorId = selectedMonitorFilter.value;
  } else if (role.value === 'monitor') {
    if (activeMonitorTab.value !== 'all') next.tab = activeMonitorTab.value;
  } else if (role.value === 'parent') {
    if (selectedChildId.value !== 'all') next.childId = selectedChildId.value;
  }
  return next;
}

watch(
  [searchQuery, activeAdminTab, activeMonitorTab, selectedMonitorFilter, selectedChildId],
  () => {
    const next = buildFilterQuery();
    const current = {
      ...(typeof route.query.q === 'string' && route.query.q ? { q: route.query.q } : {}),
      ...(typeof route.query.segment === 'string' && route.query.segment
        ? { segment: route.query.segment }
        : {}),
      ...(typeof route.query.tab === 'string' && route.query.tab ? { tab: route.query.tab } : {}),
      ...(typeof route.query.monitorId === 'string' && route.query.monitorId
        ? { monitorId: route.query.monitorId }
        : {}),
      ...(typeof route.query.childId === 'string' && route.query.childId
        ? { childId: route.query.childId }
        : {}),
    };
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      void router.replace({ query: next });
    }
  }
);

watch(role, () => {
  syncFiltersFromQuery();
  void loadStudents();
});
</script>

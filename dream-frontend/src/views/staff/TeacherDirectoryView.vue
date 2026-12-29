<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { usePriceTierStore } from '../../stores/priceTier';
import { useProfileStore } from '../../stores/profile';
import {
  formatPriceTierIconOnly,
  formatPriceTierWithPoints,
  sortPriceTiersAsc,
} from '../../utils/priceTierDisplay';
import ParentOpenClassesSection from '../../components/classes/ParentOpenClassesSection.vue';
import { DreamImagePreviewModal } from '../../components/ui';
import DreamBottomSheet from '../../components/ui/DreamBottomSheet.vue';
import DreamButton from '../../components/ui/DreamButton.vue';
import DreamCard from '../../components/ui/DreamCard.vue';
import DreamDrawerSelect from '../../components/ui/DreamDrawerSelect.vue';
import DreamFilterPills from '../../components/ui/DreamFilterPills.vue';
import DreamFormInput from '../../components/ui/DreamFormInput.vue';
import DreamModal from '../../components/ui/DreamModal.vue';
import type { DreamCardVariant, DreamFilterOption } from '../../components/ui/uiTokens';
import { extractApiErrorCode, parseApiFormError } from '../../utils/apiError';
import { getActiveFormalChildrenFromContext } from '../../utils/parentOpenClasses';
import { ALL_36_SLOTS } from '../../utils/schedulingStep2';
import { getPrivateReadUrl } from '../../api/file';
import {
  createAdminTeacher,
  createMonitorTeacher,
  getAdminTeacherWeeklyTemplate,
  getMonitorTeacherWeeklyTemplate,
  getMyWeeklyTemplate,
  getPublicTeachers,
  getTeacherClassinQrKey,
  ImageUploadValidationError,
  listAdminMonitors,
  listAdminTeachers,
  listMonitorTeachers,
  lookupTeacherAccountByEmail,
  resignAdminTeacher,
  scheduleTeacherPrice,
  updateAdminTeacher,
  updateAdminTeacherWeeklyTemplate,
  updateMonitorTeacher,
  updateMonitorTeacherWeeklyTemplate,
  updateMyWeeklyTemplate,
  updateTeacherImmediatePrice,
  uploadOriginalImageAsset,
  uploadProportionalWebpAsset,
  uploadTeacherVideoAsset,
  VideoUploadValidationError,
  type MonitorProfileDto,
  type PendingTeacherPriceScheduleSummary,
  type PriceTierDto,
  type PublicTeacherCardDto,
  type SlotsByDayMap,
  type StaffAccountLookupResult,
  type TeacherProfileDto,
} from '../../api/staff';

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();
const profileStore = useProfileStore();

function openParentTeacherSchedule(teacherId: string): void {
  const children = authStore.dreamContext?.studentProfiles ?? [];
  const activeChildId =
    (profileStore.currentProfileId &&
    children.some((c) => c.id === profileStore.currentProfileId)
      ? profileStore.currentProfileId
      : children[0]?.id) ?? '';
  void router.push({
    path: '/calendar',
    query: {
      teacherId,
      ...(activeChildId ? { studentProfileId: activeChildId } : {}),
      mode: 'parent-teacher-book',
    },
  });
}

const TIME_SLOTS = ALL_36_SLOTS;
const WEEKDAYS: Array<keyof SlotsByDayMap> = ['1', '2', '3', '4', '5', '6', '7'];
const WEEKDAY_KEYS: Array<keyof SlotsByDayMap> = ['1', '2', '3', '4', '5'];
const copySourceDay = ref<(typeof WEEKDAYS)[number]>('1');
const copySourceDayOptions = computed(() =>
  WEEKDAYS.map((day) => ({
    value: day,
    label: t(`staff.weekdays.${day}`),
  }))
);

function onCopySourceDayChange(value: string): void {
  const matched = WEEKDAYS.find((day) => day === value);
  if (matched) {
    copySourceDay.value = matched;
  }
}

const viewMode = computed<'admin' | 'monitor' | 'teacher' | 'parent'>(() => {
  if (route.path.startsWith('/parent/')) return 'parent';
  if (route.path.startsWith('/admin/')) return 'admin';
  if (route.path.startsWith('/monitor/')) return 'monitor';
  if (route.path.startsWith('/teacher/')) return 'teacher';
  const role = authStore.primaryRole;
  if (role === 'admin' || role === 'monitor' || role === 'teacher') return role;
  return 'parent';
});

const parentHallTab = ref<'1v1' | 'group'>('1v1');
const formalRequiredFallback = ref(false);
const formalRequiredNotice = ref('');

const activeFormalChildren = computed(() =>
  getActiveFormalChildrenFromContext(authStore.dreamContext?.studentProfiles)
);

const canShowParentGroupTab = computed(
  () =>
    viewMode.value === 'parent' &&
    activeFormalChildren.value.length > 0 &&
    !formalRequiredFallback.value
);

function syncParentHallHeaderOverride(): void {
  if (viewMode.value !== 'parent') return;
  const role = authStore.primaryRole;
  if (role === 'monitor' || role === 'admin') {
    pageHeaderStore.setOverride({
      title: t('home.quick.bookTemp'),
      showBack: true,
      activeTab: 'home',
      onBack: () => {
        void router.push(role === 'admin' ? '/admin/home' : '/monitor/home');
      },
    });
    return;
  }
  pageHeaderStore.setOverride({
    title: t('home.quick.bookTemp'),
    showBack: false,
  });
}

function syncParentHallTabFromQuery(): void {
  if (viewMode.value !== 'parent') return;
  if (route.query.tab !== 'group') {
    parentHallTab.value = '1v1';
    return;
  }
  if (canShowParentGroupTab.value) {
    parentHallTab.value = 'group';
    return;
  }
  parentHallTab.value = '1v1';
  formalRequiredNotice.value = t('errors.FORMAL_STUDENT_REQUIRED');
  const nextQuery = { ...route.query };
  delete nextQuery.tab;
  void router.replace({ path: route.path, query: nextQuery });
}

function selectParentHallTab(tab: '1v1' | 'group'): void {
  if (tab === 'group' && !canShowParentGroupTab.value) {
    formalRequiredNotice.value = t('errors.FORMAL_STUDENT_REQUIRED');
    return;
  }
  parentHallTab.value = tab;
  formalRequiredNotice.value = '';
  const nextQuery = { ...route.query };
  if (tab === 'group') {
    nextQuery.tab = 'group';
  } else {
    delete nextQuery.tab;
  }
  void router.replace({ path: route.path, query: nextQuery });
}

function handleOpenClassesFormalRequired(): void {
  formalRequiredFallback.value = true;
  parentHallTab.value = '1v1';
  formalRequiredNotice.value = t('errors.FORMAL_STUDENT_REQUIRED');
  const nextQuery = { ...route.query };
  delete nextQuery.tab;
  void router.replace({ path: route.path, query: nextQuery });
}

const isMonitorFrozen = computed(
  () =>
    viewMode.value === 'monitor' &&
    authStore.dreamContext?.monitorProfile?.status === 'HANDOVER_FROZEN'
);

const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

const publicTeachers = ref<PublicTeacherCardDto[]>([]);
const parentClassinQrNotice = ref('');
const staffTeachers = ref<TeacherProfileDto[]>([]);
const priceTiers = ref<PriceTierDto[]>([]);
const monitors = ref<MonitorProfileDto[]>([]);
const selectedTierFilter = ref('');
const searchQuery = ref('');
const selectedMonitorFilter = ref('ALL');
const selectedStatusFilter = ref<'ALL' | 'PENDING_BIND' | 'ACTIVE' | 'RESIGNING' | 'RESIGNED'>('ALL');

const monitorNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const monitor of monitors.value) {
    map.set(monitor.id, monitor.displayName);
  }
  return map;
});

function resolveTeacherMonitorName(teacher: TeacherProfileDto): string {
  if (!teacher.monitorProfileId) {
    return t('staff.platformDirect');
  }
  return (
    monitorNameMap.value.get(teacher.monitorProfileId) ||
    teacher.monitorDisplayName ||
    t('staff.platformDirect')
  );
}

const ownMonitorProfileId = computed<string | null>(
  () => authStore.dreamContext?.monitorProfile?.id ?? null
);

function isOwnMonitorTeacher(teacher: Pick<TeacherProfileDto, 'monitorProfileId'>): boolean {
  return (
    teacher.monitorProfileId === ownMonitorProfileId.value || teacher.monitorProfileId === null
  );
}

function compareStaffTeachers(a: TeacherProfileDto, b: TeacherProfileDto): number {
  const aResigned = a.status === 'RESIGNED' ? 1 : 0;
  const bResigned = b.status === 'RESIGNED' ? 1 : 0;
  if (aResigned !== bResigned) return aResigned - bResigned;

  const aOwn = isOwnMonitorTeacher(a) ? 0 : 1;
  const bOwn = isOwnMonitorTeacher(b) ? 0 : 1;
  if (aOwn !== bOwn) return aOwn - bOwn;

  const byName = (a.displayName || '').localeCompare(b.displayName || '', 'en', {
    sensitivity: 'base',
  });
  if (byName !== 0) return byName;
  return a.id.localeCompare(b.id);
}

const monitorFilterOptions = computed<DreamFilterOption[]>(() => {
  const options: DreamFilterOption[] = [];
  if (viewMode.value === 'admin') {
    options.push({ value: 'MINE', label: t('staff.mineManagedTeachers') });
  }
  return [
    ...options,
    { value: 'ALL', label: t('staff.allTeachers') },
    { value: 'PLATFORM', label: t('staff.platformDirect') },
    ...monitors.value.map((monitor) => ({
      value: monitor.id,
      label: monitor.displayName,
    })),
  ];
});

const statusFilterOptions = computed<DreamFilterOption[]>(() => [
  { value: 'ALL', label: t('staff.allStatuses') },
  { value: 'ACTIVE', label: t('staff.statusActive') },
  { value: 'PENDING_BIND', label: t('staff.statusPendingBind') },
  { value: 'RESIGNING', label: t('staff.statusResigning') },
  { value: 'RESIGNED', label: t('staff.statusResigned') },
]);

const monitorSelectOptions = computed(() => [
  { value: '', label: t('staff.platformDirect') },
  ...monitors.value
    .filter((monitor) => monitor.status === 'ACTIVE')
    .map((monitor) => ({
      value: monitor.id,
      label: monitor.displayName,
    })),
]);

const filteredStaffTeachers = computed(() => {
  const query = searchQuery.value.trim().toLowerCase();
  const filtered = staffTeachers.value.filter((teacher) => {
    if (viewMode.value === 'admin') {
      if (selectedMonitorFilter.value === 'MINE' && !isOwnMonitorTeacher(teacher)) {
        return false;
      }
      if (selectedMonitorFilter.value === 'PLATFORM' && teacher.monitorProfileId) {
        return false;
      }
      if (
        selectedMonitorFilter.value !== 'ALL' &&
        selectedMonitorFilter.value !== 'PLATFORM' &&
        selectedMonitorFilter.value !== 'MINE' &&
        teacher.monitorProfileId !== selectedMonitorFilter.value
      ) {
        return false;
      }
    }

    const rawStatus = teacher.status as string;
    if (selectedStatusFilter.value === 'PENDING_BIND' && rawStatus !== 'PENDING_BIND') {
      return false;
    }
    if (selectedStatusFilter.value === 'ACTIVE' && rawStatus !== 'ACTIVE') {
      return false;
    }
    if (
      selectedStatusFilter.value === 'RESIGNING' &&
      rawStatus !== 'RESIGNING' &&
      rawStatus !== 'PENDING_RESIGN'
    ) {
      return false;
    }
    if (selectedStatusFilter.value === 'RESIGNED' && rawStatus !== 'RESIGNED') {
      return false;
    }

    if (!query) return true;
    const monitorName = resolveTeacherMonitorName(teacher).toLowerCase();
    const extra = teacher as TeacherProfileDto & { accountEmail?: string; emailMasked?: string };
    const email = (extra.accountEmail || extra.emailMasked || '').toLowerCase();
    return (
      teacher.displayName.toLowerCase().includes(query) ||
      monitorName.includes(query) ||
      email.includes(query)
    );
  });
  return filtered.slice().sort(compareStaffTeachers);
});

// Teacher form modal
const showTeacherModal = ref(false);
const editingTeacherId = ref<string | null>(null);
const teacherModalError = ref('');
const teacherFieldErrors = ref<Record<string, string>>({});
const teacherForm = ref({
  accountEmail: '',
  displayName: '',
  monitorProfileId: '',
  nationalityTimezone: 'UTC+8',
  currentPriceTierId: '',
  introZh: '',
  introEn: '',
  photoKey: null as string | null,
  classinQrKey: null as string | null,
  videoKey: null as string | null,
});
const uploadingPhoto = ref(false);
const uploadingQr = ref(false);
const uploadingVideo = ref(false);
const galleryPhotosDraft = ref<Array<{ key: string; previewUrl: string }>>([]);
const classinQrPreviewUrl = ref<string | null>(null);
const videoPreviewUrl = ref<string | null>(null);
const parentVideoPlaying = ref<Record<string, boolean>>({});
const parentVideoError = ref<Record<string, boolean>>({});
const parentIntroLangByTeacher = ref<Record<string, string>>({});
let qrRestoreToken = 0;
let qrPreviewModalToken = 0;
let videoUploadToken = 0;
const imagePreview = ref({
  visible: false,
  src: '',
  images: [] as string[],
  initialIndex: 0,
  title: '',
  subtitle: '',
  alt: '',
  loading: false,
  errorMessage: '',
});
const lookingUpAccount = ref(false);
const teacherLookupResult = ref<StaffAccountLookupResult | null>(null);
const teacherVerifiedEmail = ref('');

const editingTeacherObj = computed(() =>
  editingTeacherId.value
    ? (staffTeachers.value.find((item) => item.id === editingTeacherId.value) ?? null)
    : null
);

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
const templateTeacherName = ref('');
const templateVersion = ref(0);
const templateErrorMessage = ref('');
const showStaleTemplateRefresh = ref(false);
const showTemplateConflictConfirm = ref(false);
const templateConflictError = ref('');
const templateConflictSummary = ref({ conflictCount: 0, closedSlotCount: 0 });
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
const showOverwritePriceConfirm = ref(false);
const overwritePriceError = ref('');

const pricingTeacherObj = computed(() =>
  pricingTeacherId.value
    ? (staffTeachers.value.find((item) => item.id === pricingTeacherId.value) ?? null)
    : null
);

const showResignModal = ref(false);
const resignTeacherId = ref<string | null>(null);
const resignModalError = ref('');
const resignFieldErrors = ref<Record<string, string>>({});
const resignForm = ref({
  resignationDate: '',
  reason: '',
});

const resignTeacherName = computed(() =>
  resignTeacherId.value
    ? (staffTeachers.value.find((item) => item.id === resignTeacherId.value)?.displayName ?? '')
    : ''
);

const resignDateOptions = computed(() => {
  void showResignModal.value;
  const baseMs = Date.now() + 8 * 3_600_000;
  const options: Array<{ iso: string; mmdd: string; weekday: string; isToday: boolean }> = [];
  for (let offset = 0; offset <= 60; offset += 1) {
    const dateObj = new Date(baseMs + offset * 86_400_000);
    const iso = dateObj.toISOString().slice(0, 10);
    const mmdd = iso.slice(5);
    const jsDay = dateObj.getUTCDay();
    const weekdayKey = jsDay === 0 ? '7' : String(jsDay);
    const weekday = offset === 0 ? t('staff.todayBadge') : t(`staff.weekdays.${weekdayKey}`);
    options.push({
      iso,
      mmdd,
      weekday,
      isToday: offset === 0,
    });
  }
  return options;
});

function createEmptySlots(): SlotsByDayMap {
  return { '1': [], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] };
}

function formatTierLabel(
  points?: number | null,
  _labelZh?: string | null,
  _labelEn?: string | null,
  directIcon?: string | null
): string {
  if (!points && !directIcon) return '';
  return formatPriceTierIconOnly(points, directIcon);
}

function formatTierDualLabel(
  points?: number | null,
  directIcon?: string | null
): string {
  if (!points) return '';
  return formatPriceTierWithPoints(points, locale.value, directIcon);
}

const isEditingUnboundDraft = computed(() =>
  Boolean(
    editingTeacherObj.value &&
      editingTeacherObj.value.status === 'PENDING_BIND' &&
      !editingTeacherObj.value.accountId
  )
);

function teacherCardVariant(status: string): DreamCardVariant {
  if (status === 'RESIGNING' || status === 'PENDING_RESIGN' || status === 'PENDING_BIND') {
    return 'amber';
  }
  if (status === 'RESIGNED') return 'archived';
  return 'neutral';
}

function statusBadgeClass(status: string): string {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'PENDING_BIND') return 'bg-sky-50 text-sky-700 border-sky-200';
  if (status === 'RESIGNING' || status === 'PENDING_RESIGN') {
    return 'bg-amber-100 text-amber-900 border-amber-300';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

function statusLabel(status: string): string {
  if (status === 'ACTIVE') return t('staff.statusActive');
  if (status === 'PENDING_BIND') return t('staff.statusPendingBind');
  if (status === 'RESIGNING' || status === 'PENDING_RESIGN') return t('staff.statusResigning');
  if (status === 'RESIGNED') return t('staff.statusResigned');
  return status;
}

function revokeIfBlobUrl(url?: string | null): void {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}

function revokePreviewUrls(): void {
  for (const item of galleryPhotosDraft.value) {
    revokeIfBlobUrl(item.previewUrl);
  }
  galleryPhotosDraft.value = [];
  revokeIfBlobUrl(classinQrPreviewUrl.value);
  classinQrPreviewUrl.value = null;
  revokeIfBlobUrl(videoPreviewUrl.value);
  videoPreviewUrl.value = null;
}

function resolveHttpUrl(candidate?: string | null): string {
  if (!candidate) return '';
  return /^https?:\/\//i.test(candidate) ? candidate : '';
}

function resolveTeacherGalleryItems(
  teacher: Pick<TeacherProfileDto | PublicTeacherCardDto, 'galleryPhotos' | 'photoKey' | 'photoUrl'>
): Array<{ key: string; previewUrl: string }> {
  const list = Array.isArray(teacher.galleryPhotos) ? teacher.galleryPhotos : [];
  if (list.length > 0) {
    const sorted = [...list].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    return sorted
      .slice(0, 6)
      .map((item) => ({
        key: item.key,
        previewUrl:
          item.url ||
          (item.key === teacher.photoKey ? teacher.photoUrl || '' : '') ||
          resolveHttpUrl(item.key),
      }))
      .filter((item) => Boolean(item.key));
  }
  if (teacher.photoKey) {
    return [
      {
        key: teacher.photoKey,
        previewUrl: teacher.photoUrl || resolveHttpUrl(teacher.photoKey),
      },
    ];
  }
  return [];
}

function resolveTeacherGalleryUrls(
  teacher: Pick<TeacherProfileDto | PublicTeacherCardDto, 'galleryPhotos' | 'photoKey' | 'photoUrl'>
): string[] {
  return resolveTeacherGalleryItems(teacher)
    .map((item) => item.previewUrl)
    .filter((url) => url.length > 0);
}

function resolveTeacherPrimaryPhotoUrl(
  teacher: Pick<TeacherProfileDto | PublicTeacherCardDto, 'galleryPhotos' | 'photoKey' | 'photoUrl'>
): string {
  return teacher.photoUrl || resolveTeacherGalleryUrls(teacher)[0] || '';
}

function resolveTeacherVideoUrl(
  teacher: Pick<TeacherProfileDto | PublicTeacherCardDto, 'videoKey' | 'videoUrl'>
): string {
  return resolveHttpUrl(teacher.videoUrl) || resolveHttpUrl(teacher.videoKey);
}

type ParentIntroLang = 'zh' | 'en';

function hasTeacherIntroZh(teacher: Pick<PublicTeacherCardDto, 'introZh'>): boolean {
  return Boolean(teacher.introZh && teacher.introZh.trim());
}

function hasTeacherIntroEn(teacher: Pick<PublicTeacherCardDto, 'introEn'>): boolean {
  return Boolean(teacher.introEn && teacher.introEn.trim());
}

function defaultParentIntroLang(
  teacher: Pick<PublicTeacherCardDto, 'introZh' | 'introEn'>
): ParentIntroLang {
  const preferred: ParentIntroLang = locale.value === 'en-US' ? 'en' : 'zh';
  if (preferred === 'en') {
    if (hasTeacherIntroEn(teacher)) return 'en';
    return hasTeacherIntroZh(teacher) ? 'zh' : 'en';
  }
  if (hasTeacherIntroZh(teacher)) return 'zh';
  return hasTeacherIntroEn(teacher) ? 'en' : 'zh';
}

function resolveParentIntroLang(
  teacher: Pick<PublicTeacherCardDto, 'id' | 'introZh' | 'introEn'>
): ParentIntroLang {
  const picked = parentIntroLangByTeacher.value[teacher.id];
  if (picked === 'zh' && hasTeacherIntroZh(teacher)) return 'zh';
  if (picked === 'en' && hasTeacherIntroEn(teacher)) return 'en';
  return defaultParentIntroLang(teacher);
}

function resolveParentIntroOptions(
  teacher: Pick<PublicTeacherCardDto, 'introZh' | 'introEn'>
): DreamFilterOption[] {
  return [
    {
      value: 'zh',
      label: t('staff.parentIntroZhTab'),
      disabled: !hasTeacherIntroZh(teacher),
    },
    {
      value: 'en',
      label: t('staff.parentIntroEnTab'),
      disabled: !hasTeacherIntroEn(teacher),
    },
  ];
}

function setParentIntroLang(
  teacher: Pick<PublicTeacherCardDto, 'id' | 'introZh' | 'introEn'>,
  lang: string
): void {
  if (lang !== 'zh' && lang !== 'en') return;
  if (lang === 'zh' && !hasTeacherIntroZh(teacher)) return;
  if (lang === 'en' && !hasTeacherIntroEn(teacher)) return;
  parentIntroLangByTeacher.value = {
    ...parentIntroLangByTeacher.value,
    [teacher.id]: lang,
  };
}

function resolveParentIntroText(
  teacher: Pick<PublicTeacherCardDto, 'id' | 'introZh' | 'introEn'>
): string {
  const lang = resolveParentIntroLang(teacher);
  if (lang === 'en') return (teacher.introEn || teacher.introZh || '').trim();
  return (teacher.introZh || teacher.introEn || '').trim();
}

function startParentVideo(teacher: PublicTeacherCardDto): void {
  if (!resolveTeacherVideoUrl(teacher)) return;
  parentVideoPlaying.value = { [teacher.id]: true };
  parentVideoError.value = { ...parentVideoError.value, [teacher.id]: false };
}

function handleParentVideoError(teacherId: string): void {
  parentVideoPlaying.value = { ...parentVideoPlaying.value, [teacherId]: false };
  parentVideoError.value = { ...parentVideoError.value, [teacherId]: true };
}

function openGalleryPreview(
  urls: string[],
  initialIndex: number,
  title: string,
  subtitle = ''
): void {
  const validUrls = urls.filter((url) => url.length > 0);
  if (validUrls.length === 0) return;
  qrPreviewModalToken += 1;
  imagePreview.value = {
    visible: true,
    src: '',
    images: validUrls,
    initialIndex: Math.min(Math.max(0, initialIndex), validUrls.length - 1),
    title,
    subtitle,
    alt: title,
    loading: false,
    errorMessage: '',
  };
}

function openTeacherGalleryPreview(
  teacher: Pick<TeacherProfileDto | PublicTeacherCardDto, 'displayName' | 'galleryPhotos' | 'photoKey' | 'photoUrl'>,
  initialIndex = 0
): void {
  const urls = resolveTeacherGalleryUrls(teacher);
  openGalleryPreview(urls, initialIndex, teacher.displayName);
}

function openEditGalleryPreview(draftIndex: number): void {
  const target = galleryPhotosDraft.value[draftIndex];
  if (!target?.previewUrl) return;
  const urls = galleryPhotosDraft.value.map((item) => item.previewUrl).filter((u) => u.length > 0);
  const resolvedIdx = urls.indexOf(target.previewUrl);
  openGalleryPreview(
    urls,
    resolvedIdx >= 0 ? resolvedIdx : 0,
    teacherForm.value.displayName || t('staff.photoPreviewAlt')
  );
}

function openSingleImagePreview(src: string, title: string, subtitle = ''): void {
  if (!src) return;
  qrPreviewModalToken += 1;
  imagePreview.value = {
    visible: true,
    src,
    images: [src],
    initialIndex: 0,
    title,
    subtitle,
    alt: title,
    loading: false,
    errorMessage: '',
  };
}

async function openClassinQrPreview(teacher: TeacherProfileDto): Promise<void> {
  if (!teacher.classinQrKey) return;
  qrPreviewModalToken += 1;
  const currentToken = qrPreviewModalToken;
  imagePreview.value = {
    visible: true,
    src: '',
    images: [],
    initialIndex: 0,
    title: t('staff.viewClassinQr'),
    subtitle: teacher.displayName,
    alt: t('staff.classinQrLabel'),
    loading: true,
    errorMessage: '',
  };
  try {
    const res = await getPrivateReadUrl({
      key: teacher.classinQrKey,
      resourceType: 'teacher_classin_qr',
      resourceId: teacher.id,
    });
    if (currentToken !== qrPreviewModalToken || !imagePreview.value.visible) return;
    imagePreview.value.src = res.readUrl;
  } catch (err) {
    if (currentToken !== qrPreviewModalToken || !imagePreview.value.visible) return;
    imagePreview.value.errorMessage = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    if (currentToken === qrPreviewModalToken) {
      imagePreview.value.loading = false;
    }
  }
}

async function openParentClassinQrPreview(teacher: PublicTeacherCardDto): Promise<void> {
  if (!teacher.hasClassinQr) return;
  parentClassinQrNotice.value = '';
  qrPreviewModalToken += 1;
  const currentToken = qrPreviewModalToken;
  imagePreview.value = {
    visible: true,
    src: '',
    images: [],
    initialIndex: 0,
    title: t('staff.viewClassinQr'),
    subtitle: teacher.displayName,
    alt: t('staff.classinQrLabel'),
    loading: true,
    errorMessage: '',
  };
  try {
    const { key } = await getTeacherClassinQrKey(teacher.id);
    if (currentToken !== qrPreviewModalToken || !imagePreview.value.visible) return;
    const res = await getPrivateReadUrl({
      key,
      resourceType: 'teacher_classin_qr',
      resourceId: teacher.id,
    });
    if (currentToken !== qrPreviewModalToken || !imagePreview.value.visible) return;
    imagePreview.value.src = res.readUrl;
  } catch (err) {
    if (currentToken !== qrPreviewModalToken || !imagePreview.value.visible) return;
    const code = extractApiErrorCode(err);
    if (code === 'CLASSIN_QR_REQUIRES_PURCHASE') {
      imagePreview.value.visible = false;
      imagePreview.value.loading = false;
      parentClassinQrNotice.value = t('staff.classinQrRequiresPurchase');
      return;
    }
    if (code === 'CLASSIN_QR_NOT_SET' || code === 'TEACHER_NOT_FOUND') {
      imagePreview.value.visible = false;
      imagePreview.value.loading = false;
      parentClassinQrNotice.value = t('staff.classinQrUnavailable');
      return;
    }
    imagePreview.value.errorMessage = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    if (currentToken === qrPreviewModalToken) {
      imagePreview.value.loading = false;
    }
  }
}

function resolveQrUploadErrorMessage(err: unknown): string {
  if (err instanceof ImageUploadValidationError) {
    return err.code === 'IMAGE_TOO_LARGE'
      ? t('staff.qrUploadTooLarge')
      : t('staff.qrUploadInvalid');
  }
  const parsed = parseApiFormError(err);
  return parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
}

function resolveVideoUploadErrorMessage(err: unknown): string {
  if (err instanceof VideoUploadValidationError) {
    return err.code === 'VIDEO_TOO_LARGE'
      ? t('staff.videoUploadTooLarge')
      : t('staff.videoUploadInvalid');
  }
  const parsed = parseApiFormError(err);
  return parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
}

async function loadData(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (viewMode.value === 'teacher') {
      const tpl = await getMyWeeklyTemplate();
      templateTeacherId.value = null;
      templateTeacherName.value = '';
      templateErrorMessage.value = '';
      showStaleTemplateRefresh.value = false;
      showTemplateConflictConfirm.value = false;
      templateConflictError.value = '';
      slotsByDay.value = tpl.slotsByDay;
      templateVersion.value = tpl.version;
      showTemplateEditor.value = true;
    } else if (viewMode.value === 'admin') {
      const priceTierStore = usePriceTierStore();
      const [teachers, tiers, monitorList] = await Promise.all([
        listAdminTeachers(),
        priceTierStore.ensureLoaded(),
        listAdminMonitors(),
      ]);
      staffTeachers.value = teachers;
      priceTiers.value = tiers;
      monitors.value = monitorList;
    } else if (viewMode.value === 'monitor') {
      const priceTierStore = usePriceTierStore();
      const [teachers, tiers] = await Promise.all([
        listMonitorTeachers(),
        priceTierStore.ensureLoaded(),
      ]);
      staffTeachers.value = teachers;
      priceTiers.value = tiers;
    } else {
      parentClassinQrNotice.value = '';
      parentVideoPlaying.value = {};
      parentVideoError.value = {};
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
  qrRestoreToken += 1;
  videoUploadToken += 1;
  uploadingVideo.value = false;
  revokePreviewUrls();
  teacherForm.value = {
    accountEmail: '',
    displayName: '',
    monitorProfileId: '',
    nationalityTimezone: 'UTC+8',
    currentPriceTierId: priceTiers.value[0]?.id ?? '',
    introZh: '',
    introEn: '',
    photoKey: null,
    classinQrKey: null,
    videoKey: null,
  };
  teacherLookupResult.value = null;
  teacherVerifiedEmail.value = '';
  showTeacherModal.value = true;
}

function openEditTeacher(teacher: TeacherProfileDto): void {
  editingTeacherId.value = teacher.id;
  teacherModalError.value = '';
  teacherFieldErrors.value = {};
  qrRestoreToken += 1;
  const currentToken = qrRestoreToken;
  videoUploadToken += 1;
  uploadingVideo.value = false;
  revokePreviewUrls();
  galleryPhotosDraft.value = resolveTeacherGalleryItems(teacher);
  const initialPrimaryPhotoKey =
    teacher.photoKey && galleryPhotosDraft.value.some((item) => item.key === teacher.photoKey)
      ? teacher.photoKey
      : galleryPhotosDraft.value[0]?.key ?? null;
  teacherForm.value = {
    accountEmail: '',
    displayName: teacher.displayName,
    monitorProfileId: teacher.monitorProfileId ?? '',
    nationalityTimezone: teacher.nationalityTimezone || 'UTC+8',
    currentPriceTierId: teacher.currentPriceTierId ?? '',
    introZh: teacher.introZh,
    introEn: teacher.introEn,
    photoKey: initialPrimaryPhotoKey,
    classinQrKey: teacher.classinQrKey ?? null,
    videoKey: teacher.videoKey ?? null,
  };
  videoPreviewUrl.value = resolveTeacherVideoUrl(teacher) || null;
  teacherLookupResult.value = null;
  teacherVerifiedEmail.value = '';
  showTeacherModal.value = true;

  if (teacher.classinQrKey) {
    void (async () => {
      try {
        const res = await getPrivateReadUrl({
          key: teacher.classinQrKey!,
          resourceType: 'teacher_classin_qr',
          resourceId: teacher.id,
        });
        if (
          currentToken !== qrRestoreToken ||
          !showTeacherModal.value ||
          editingTeacherId.value !== teacher.id
        ) {
          return;
        }
        classinQrPreviewUrl.value = res.readUrl;
      } catch (err) {
        if (
          currentToken !== qrRestoreToken ||
          !showTeacherModal.value ||
          editingTeacherId.value !== teacher.id
        ) {
          return;
        }
        teacherModalError.value = err instanceof Error ? err.message : t('common.loadFailed');
      }
    })();
  }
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
      accountEmail: t('staff.registeredEmailRequired'),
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

function isPrimaryGalleryPhoto(key: string): boolean {
  return teacherForm.value.photoKey === key;
}

function setPrimaryGalleryPhoto(key: string): void {
  if (!galleryPhotosDraft.value.some((item) => item.key === key)) return;
  teacherForm.value.photoKey = key;
}

function moveGalleryPhoto(index: number, delta: -1 | 1): void {
  const targetIndex = index + delta;
  if (index < 0 || index >= galleryPhotosDraft.value.length) return;
  if (targetIndex < 0 || targetIndex >= galleryPhotosDraft.value.length) return;
  const next = [...galleryPhotosDraft.value];
  const [moved] = next.splice(index, 1);
  next.splice(targetIndex, 0, moved);
  galleryPhotosDraft.value = next;
}

function removeGalleryPhoto(index: number): void {
  const target = galleryPhotosDraft.value[index];
  if (!target) return;
  const wasPrimary = teacherForm.value.photoKey === target.key;
  revokeIfBlobUrl(target.previewUrl);
  galleryPhotosDraft.value = galleryPhotosDraft.value.filter((_, idx) => idx !== index);
  if (wasPrimary) {
    teacherForm.value.photoKey = galleryPhotosDraft.value[0]?.key ?? null;
  }
}

async function handlePhotoSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (files.length === 0) return;

  const remaining = Math.max(0, 6 - galleryPhotosDraft.value.length);
  if (remaining === 0) {
    input.value = '';
    return;
  }

  uploadingPhoto.value = true;
  teacherModalError.value = '';
  try {
    for (const file of files.slice(0, remaining)) {
      const key = await uploadProportionalWebpAsset(file, 'teacher_photo', `${file.name}.webp`);
      const previewUrl = URL.createObjectURL(file);
      galleryPhotosDraft.value = [...galleryPhotosDraft.value, { key, previewUrl }];
      const currentPrimary = teacherForm.value.photoKey;
      const primaryStillPresent = Boolean(
        currentPrimary && galleryPhotosDraft.value.some((item) => item.key === currentPrimary)
      );
      if (!primaryStillPresent) {
        teacherForm.value.photoKey = galleryPhotosDraft.value[0]?.key ?? null;
      }
    }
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

async function handleClassinQrSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  uploadingQr.value = true;
  teacherModalError.value = '';
  qrRestoreToken += 1;
  try {
    const key = await uploadOriginalImageAsset(file, 'teacher_classin_qr', file.name);
    teacherForm.value.classinQrKey = key;
    revokeIfBlobUrl(classinQrPreviewUrl.value);
    classinQrPreviewUrl.value = URL.createObjectURL(file);
    successMessage.value = t('staff.classinQrUploaded');
  } catch (err) {
    teacherModalError.value = resolveQrUploadErrorMessage(err);
  } finally {
    uploadingQr.value = false;
    input.value = '';
  }
}

async function handleVideoSelected(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;

  videoUploadToken += 1;
  const currentToken = videoUploadToken;
  const expectedTeacherId = editingTeacherId.value;
  uploadingVideo.value = true;
  teacherModalError.value = '';
  try {
    const key = await uploadTeacherVideoAsset(file);
    const previewUrl = URL.createObjectURL(file);
    if (
      currentToken !== videoUploadToken ||
      !showTeacherModal.value ||
      editingTeacherId.value !== expectedTeacherId
    ) {
      revokeIfBlobUrl(previewUrl);
      return;
    }
    teacherForm.value.videoKey = key;
    revokeIfBlobUrl(videoPreviewUrl.value);
    videoPreviewUrl.value = previewUrl;
    successMessage.value = t('staff.videoUploaded');
  } catch (err) {
    if (currentToken === videoUploadToken && showTeacherModal.value) {
      teacherModalError.value = resolveVideoUploadErrorMessage(err);
    }
  } finally {
    if (currentToken === videoUploadToken) {
      uploadingVideo.value = false;
    }
    input.value = '';
  }
}

function removeVideo(): void {
  revokeIfBlobUrl(videoPreviewUrl.value);
  videoPreviewUrl.value = null;
  teacherForm.value.videoKey = null;
}

function openPricingFromEdit(): void {
  if (!editingTeacherObj.value) return;
  const target = editingTeacherObj.value;
  showTeacherModal.value = false;
  openPricingModal(target);
}

async function saveTeacher(): Promise<void> {
  teacherModalError.value = '';
  const errors: Record<string, string> = {};
  if (!editingTeacherId.value && viewMode.value === 'admin') {
    if (!teacherForm.value.accountEmail.trim()) {
      errors.accountEmail = t('staff.validationEmailRequired');
    } else if (!isTeacherLookupReady.value) {
      errors.accountEmail = t('staff.validationEmailVerifyRequired');
    }
  }
  if (!teacherForm.value.displayName.trim()) {
    errors.displayName = t('staff.validationDisplayNameRequired');
  }
  if (
    !editingTeacherId.value &&
    (viewMode.value === 'admin' || viewMode.value === 'monitor') &&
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
    const primaryPhotoKey =
      teacherForm.value.photoKey &&
      galleryPhotosDraft.value.some((item) => item.key === teacherForm.value.photoKey)
        ? teacherForm.value.photoKey
        : galleryPhotosDraft.value[0]?.key ?? null;
    const galleryPhotosPayload = galleryPhotosDraft.value.map((item, idx) => ({
      key: item.key,
      sortOrder: idx,
    }));
    teacherForm.value.photoKey = primaryPhotoKey;

    if (editingTeacherId.value) {
      const basePayload = {
        displayName: teacherForm.value.displayName.trim(),
        nationalityTimezone: teacherForm.value.nationalityTimezone.trim() || 'UTC+8',
        introZh: teacherForm.value.introZh,
        introEn: teacherForm.value.introEn,
        photoKey: primaryPhotoKey,
        galleryPhotos: galleryPhotosPayload,
        classinQrKey: teacherForm.value.classinQrKey,
        videoKey: teacherForm.value.videoKey,
        ...(isEditingUnboundDraft.value && teacherForm.value.currentPriceTierId
          ? { currentPriceTierId: teacherForm.value.currentPriceTierId }
          : {}),
      };
      if (viewMode.value === 'monitor') {
        await updateMonitorTeacher(editingTeacherId.value, basePayload);
      } else {
        await updateAdminTeacher(editingTeacherId.value, {
          ...basePayload,
          monitorProfileId: teacherForm.value.monitorProfileId || null,
        });
      }
    } else if (viewMode.value === 'monitor') {
      await createMonitorTeacher({
        displayName: teacherForm.value.displayName.trim(),
        nationalityTimezone: teacherForm.value.nationalityTimezone.trim() || 'UTC+8',
        currentPriceTierId: teacherForm.value.currentPriceTierId,
        introZh: teacherForm.value.introZh,
        introEn: teacherForm.value.introEn,
        photoKey: primaryPhotoKey,
        galleryPhotos: galleryPhotosPayload,
        classinQrKey: teacherForm.value.classinQrKey,
        videoKey: teacherForm.value.videoKey,
      });
    } else {
      await createAdminTeacher({
        accountEmail: teacherForm.value.accountEmail.trim().toLowerCase(),
        displayName: teacherForm.value.displayName.trim(),
        monitorProfileId: teacherForm.value.monitorProfileId || null,
        nationalityTimezone: teacherForm.value.nationalityTimezone.trim() || 'UTC+8',
        currentPriceTierId: teacherForm.value.currentPriceTierId || null,
        introZh: teacherForm.value.introZh,
        introEn: teacherForm.value.introEn,
        photoKey: primaryPhotoKey,
        galleryPhotos: galleryPhotosPayload,
        classinQrKey: teacherForm.value.classinQrKey,
        videoKey: teacherForm.value.videoKey,
      });
    }
    showTeacherModal.value = false;
    successMessage.value = t('staff.teacherSaved');
    await loadData();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      accountEmail: t('staff.registeredEmailRequired'),
      displayName: t('staff.displayName'),
      monitorProfileId: t('staff.attributionMonitor'),
      nationalityTimezone: t('staff.timezone'),
      currentPriceTierId: t('staff.priceTier'),
      introZh: t('staff.introZh'),
      introEn: t('staff.introEn'),
      photoKey: t('staff.uploadPhoto'),
      classinQrKey: t('staff.classinQrLabel'),
      videoKey: t('staff.videoLabel'),
    });
    teacherFieldErrors.value = parsed.fieldErrors;
    teacherModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

function openTeacherWeekSchedule(teacher: TeacherProfileDto, event?: MouseEvent): void {
  event?.stopPropagation();
  const from = viewMode.value === 'admin' ? 'admin-teachers' : 'monitor-teachers';
  void router.push({
    path: '/calendar',
    query: {
      teacherId: teacher.id,
      from,
    },
  });
}

async function openTeacherTemplate(teacherId: string): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  templateErrorMessage.value = '';
  showStaleTemplateRefresh.value = false;
  showTemplateConflictConfirm.value = false;
  templateConflictError.value = '';
  templateConflictSummary.value = { conflictCount: 0, closedSlotCount: 0 };
  try {
    const tpl =
      viewMode.value === 'monitor'
        ? await getMonitorTeacherWeeklyTemplate(teacherId)
        : await getAdminTeacherWeeklyTemplate(teacherId);
    templateTeacherId.value = teacherId;
    templateTeacherName.value =
      staffTeachers.value.find((item) => item.id === teacherId)?.displayName ?? '';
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

function copyDaySlotsTo(
  sourceDay: keyof SlotsByDayMap,
  targetDays: Array<keyof SlotsByDayMap>
): void {
  const source = slotsByDay.value[sourceDay] ?? [];
  const next: SlotsByDayMap = { ...slotsByDay.value };
  for (const day of targetDays) {
    next[day] = [...source];
  }
  slotsByDay.value = next;
}

function copyDayToWeekdays(day: keyof SlotsByDayMap): void {
  copyDaySlotsTo(day, WEEKDAY_KEYS);
}

function copyDayToFullWeek(day: keyof SlotsByDayMap): void {
  copyDaySlotsTo(day, WEEKDAYS);
}

async function fetchCurrentWeeklyTemplate() {
  if (viewMode.value === 'teacher') {
    return getMyWeeklyTemplate();
  }
  if (viewMode.value === 'monitor') {
    return getMonitorTeacherWeeklyTemplate(templateTeacherId.value!);
  }
  return getAdminTeacherWeeklyTemplate(templateTeacherId.value!);
}

async function refreshWeeklyTemplate(): Promise<void> {
  saving.value = true;
  templateErrorMessage.value = '';
  templateConflictError.value = '';
  try {
    const tpl = await fetchCurrentWeeklyTemplate();
    slotsByDay.value = tpl.slotsByDay ?? createEmptySlots();
    templateVersion.value = tpl.version;
    showStaleTemplateRefresh.value = false;
    showTemplateConflictConfirm.value = false;
  } catch (err) {
    const parsed = parseApiFormError(err);
    templateErrorMessage.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    saving.value = false;
  }
}

async function saveWeeklyTemplate(confirmConflicts = false): Promise<void> {
  const confirmed = confirmConflicts === true;
  saving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  templateErrorMessage.value = '';
  templateConflictError.value = '';
  showStaleTemplateRefresh.value = false;
  try {
    const updated =
      viewMode.value === 'teacher'
        ? await updateMyWeeklyTemplate(slotsByDay.value, templateVersion.value, confirmed)
        : viewMode.value === 'monitor'
          ? await updateMonitorTeacherWeeklyTemplate(
              templateTeacherId.value!,
              slotsByDay.value,
              templateVersion.value,
              confirmed
            )
          : await updateAdminTeacherWeeklyTemplate(
              templateTeacherId.value!,
              slotsByDay.value,
              templateVersion.value,
              confirmed
            );
    slotsByDay.value = updated.slotsByDay;
    templateVersion.value = updated.version;
    showTemplateConflictConfirm.value = false;
    successMessage.value = t('staff.templateSaved');
    if (viewMode.value === 'admin' || viewMode.value === 'monitor') {
      showTemplateEditor.value = false;
    }
  } catch (err) {
    const code = extractApiErrorCode(err);
    if (code === 'WEEKLY_TEMPLATE_CONFLICTS') {
      const errData = err as {
        response?: {
          data?: { details?: { conflictCount?: unknown; closedSlotCount?: unknown } };
        };
        details?: { conflictCount?: unknown; closedSlotCount?: unknown };
      };
      const details = errData?.response?.data?.details ?? errData?.details;
      const conflictCount = typeof details?.conflictCount === 'number' ? details.conflictCount : 0;
      const closedSlotCount =
        typeof details?.closedSlotCount === 'number' ? details.closedSlotCount : 0;
      templateConflictSummary.value = { conflictCount, closedSlotCount };
      showTemplateConflictConfirm.value = true;
      return;
    }
    if (code === 'STALE_DATA_CONFLICT') {
      showTemplateConflictConfirm.value = false;
      showStaleTemplateRefresh.value = true;
      templateErrorMessage.value = t('staff.staleTemplateConflictHint');
      return;
    }
    const parsed = parseApiFormError(err);
    const msg = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
    if (showTemplateConflictConfirm.value) {
      templateConflictError.value = msg;
    } else {
      templateErrorMessage.value = msg;
    }
  } finally {
    saving.value = false;
  }
}

function formatTierById(tierId?: string | null): string {
  if (!tierId) return '';
  const tier = priceTiers.value.find((item) => item.id === tierId);
  if (!tier) return '';
  return formatTierDualLabel(tier.points, tier.icon);
}

function formatPendingTierOnly(schedule: PendingTeacherPriceScheduleSummary): string {
  if (schedule.toPriceTierPoints) {
    return formatTierDualLabel(schedule.toPriceTierPoints, schedule.toPriceTierIcon);
  }
  return formatTierById(schedule.toPriceTierId) || schedule.toPriceTierId;
}

function formatPendingScheduleSummary(schedule: PendingTeacherPriceScheduleSummary): string {
  return `${formatPendingTierOnly(schedule)} (${schedule.effectiveDate} ${t('staff.effectiveDateSuffix')})`;
}

const overwritePriceWarningText = computed(() => {
  const pending = pricingTeacherObj.value?.pendingPriceSchedule;
  if (!pending) return '';
  const current = formatPendingTierOnly(pending);
  const next = formatTierById(pricingForm.value.priceTierId) || pricingForm.value.priceTierId;
  return t('staff.overwritePriceDesc', {
    current,
    date: pending.effectiveDate,
    next,
  });
});

function openPricingModal(teacher: TeacherProfileDto): void {
  pricingTeacherId.value = teacher.id;
  pricingModalError.value = '';
  pricingFieldErrors.value = {};
  showOverwritePriceConfirm.value = false;
  overwritePriceError.value = '';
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
  if (mode === 'schedule' && pricingTeacherObj.value?.pendingPriceSchedule) {
    overwritePriceError.value = '';
    showOverwritePriceConfirm.value = true;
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
      priceTierId: t('staff.targetPriceTier'),
      reason: t('staff.reasonLabel'),
    });
    pricingFieldErrors.value = parsed.fieldErrors;
    pricingModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

async function confirmOverwriteScheduledPrice(): Promise<void> {
  if (!pricingTeacherId.value || !pricingForm.value.priceTierId) return;
  saving.value = true;
  overwritePriceError.value = '';
  successMessage.value = '';
  try {
    await scheduleTeacherPrice(
      pricingTeacherId.value,
      pricingForm.value.priceTierId,
      pricingForm.value.reason.trim() || undefined,
      true
    );
    showOverwritePriceConfirm.value = false;
    showPricingModal.value = false;
    successMessage.value = t('staff.priceScheduled');
    await loadData();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      priceTierId: t('staff.targetPriceTier'),
      reason: t('staff.reasonLabel'),
    });
    overwritePriceError.value =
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

function selectResignDate(iso: string): void {
  resignForm.value.resignationDate = iso;
  if (resignFieldErrors.value.resignationDate) {
    const { resignationDate: _ignored, ...rest } = resignFieldErrors.value;
    resignFieldErrors.value = rest;
  }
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

watch(showTeacherModal, (visible) => {
  if (!visible) {
    videoUploadToken += 1;
    uploadingVideo.value = false;
    revokeIfBlobUrl(videoPreviewUrl.value);
    videoPreviewUrl.value = null;
  }
});

watch(
  () => [route.query.tab, activeFormalChildren.value.length, viewMode.value] as const,
  () => {
    syncParentHallTabFromQuery();
  }
);

watch(
  () => [viewMode.value, authStore.primaryRole, locale.value] as const,
  () => {
    syncParentHallHeaderOverride();
  }
);

onMounted(() => {
  syncParentHallHeaderOverride();
  syncParentHallTabFromQuery();
  void loadData();
});

onBeforeUnmount(() => {
  if (viewMode.value === 'parent') {
    pageHeaderStore.reset();
  }
  revokePreviewUrls();
});
</script>

<template>
  <div class="min-h-screen bg-white">
    <div class="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-xl font-bold text-slate-900">
          {{
            viewMode === 'teacher'
              ? t('staff.teacherAvailabilityTitle')
              : viewMode === 'parent'
                ? t('home.quick.bookTemp')
                : t('staff.teacherManagementTitle')
          }}
        </h1>

        <div
          v-if="viewMode === 'admin' || viewMode === 'monitor'"
          class="flex flex-wrap items-center gap-2"
        >
          <DreamButton
            v-if="viewMode === 'admin' && authStore.isPermanentPrimary"
            variant="secondary"
            @click="router.push('/admin/price-tiers')"
          >
            {{ t('staff.priceTierDictAction') }}
          </DreamButton>
          <DreamButton variant="primary" :disabled="isMonitorFrozen" @click="openCreateTeacher">
            {{ t('staff.addTeacher') }}
          </DreamButton>
        </div>
      </div>

    <div
      v-if="isMonitorFrozen"
      class="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
    >
      {{ t('staff.handoverFrozenBanner') }}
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
          <div class="flex items-center gap-1.5">
            <button
              v-if="viewMode === 'admin' || viewMode === 'monitor'"
              type="button"
              :aria-label="t('common.back')"
              class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
              @click="showTemplateEditor = false"
            >
              <t-icon name="chevron-left" size="16px" />
            </button>
            <h2 class="text-base font-semibold text-slate-900">
              {{ t('staff.weeklyTemplateTitle') }}
            </h2>
          </div>
          <p v-if="templateTeacherName" class="mt-0.5 text-xs font-medium text-slate-600">
            {{ templateTeacherName }}
          </p>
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
            v-if="viewMode === 'admin' || viewMode === 'monitor'"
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
            @click="saveWeeklyTemplate(false)"
          >
            {{ saving ? t('common.saving') : t('staff.saveTemplate') }}
          </button>
        </div>
      </div>

      <div
        v-if="templateErrorMessage"
        class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
      >
        <span>{{ templateErrorMessage }}</span>
        <DreamButton
          v-if="showStaleTemplateRefresh"
          variant="compact-pill"
          tone="neutral"
          :disabled="saving"
          @click="refreshWeeklyTemplate"
        >
          {{ t('staff.refreshTemplateBtn') }}
        </DreamButton>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <span class="text-xs font-medium text-slate-600">
          {{ t('staff.copyFromLabel') }}
        </span>
        <DreamDrawerSelect
          :model-value="copySourceDay"
          variant="pill"
          :title="t('staff.copyFromLabel')"
          :options="copySourceDayOptions"
          @update:model-value="onCopySourceDayChange"
        />
        <DreamButton
          variant="compact-pill"
          tone="neutral"
          @click="copyDayToWeekdays(copySourceDay)"
        >
          {{ t('staff.copyToWeekdaysShort') }}
        </DreamButton>
        <DreamButton
          variant="compact-pill"
          tone="neutral"
          @click="copyDayToFullWeek(copySourceDay)"
        >
          {{ t('staff.copyToFullWeekShort') }}
        </DreamButton>
      </div>

      <div class="overflow-x-auto">
        <table class="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th class="border border-slate-200 bg-slate-50 px-2 py-2 text-left text-slate-600 whitespace-nowrap">
                {{ t('staff.timeColumnLabel') }}
              </th>
              <th
                v-for="day in WEEKDAYS"
                :key="day"
                class="border border-slate-200 bg-slate-50 px-2 py-2 text-center font-medium text-slate-700 whitespace-nowrap"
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

    <!-- Public Directory (Parent Booking Hall) -->
    <div v-if="viewMode === 'parent'" class="space-y-3" data-testid="parent-booking-hall">
      <div
        v-if="canShowParentGroupTab"
        class="grid grid-cols-2 rounded-2xl border border-slate-300 bg-slate-100 p-1"
        role="tablist"
        :aria-label="t('parentGroupClasses.tabLabel')"
        data-testid="parent-hall-segmented-switch"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="parentHallTab === '1v1'"
          data-testid="parent-hall-tab-1v1"
          :class="[
            'h-10 rounded-xl text-[14px] font-bold transition',
            parentHallTab === '1v1'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900',
          ]"
          @click="selectParentHallTab('1v1')"
        >
          {{ t('parentGroupClasses.tab1v1') }}
        </button>
        <button
          type="button"
          role="tab"
          :aria-selected="parentHallTab === 'group'"
          data-testid="parent-hall-tab-group"
          :class="[
            'h-10 rounded-xl text-[14px] font-bold transition',
            parentHallTab === 'group'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900',
          ]"
          @click="selectParentHallTab('group')"
        >
          {{ t('parentGroupClasses.tabGroup') }}
        </button>
      </div>

      <div
        v-if="formalRequiredNotice"
        class="flex items-center gap-2 rounded-2xl border border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-[12px] font-medium text-slate-700"
        data-testid="parent-hall-formal-required-notice"
      >
        <t-icon name="info-circle" size="16px" class="shrink-0 text-slate-500" />
        <span>{{ formalRequiredNotice }}</span>
      </div>

      <ParentOpenClassesSection
        v-if="canShowParentGroupTab && parentHallTab === 'group'"
        @formal-required="handleOpenClassesFormalRequired"
      />
    </div>

    <div
      v-if="!loading && viewMode === 'parent'"
      v-show="!(canShowParentGroupTab && parentHallTab === 'group')"
      class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
    >
      <div
        v-if="parentClassinQrNotice"
        class="col-span-full rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
        data-testid="parent-classin-qr-notice"
      >
        {{ parentClassinQrNotice }}
      </div>
      <DreamCard
        v-for="teacher in publicTeachers"
        :key="teacher.id"
        variant="neutral"
        padding="flex flex-col justify-between p-4"
      >
        <div class="space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2.5">
              <button
                v-if="resolveTeacherPrimaryPhotoUrl(teacher)"
                type="button"
                class="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-indigo-100 bg-indigo-50"
                :aria-label="teacher.displayName"
                @click="openTeacherGalleryPreview(teacher, 0)"
              >
                <img
                  :src="resolveTeacherPrimaryPhotoUrl(teacher)"
                  :alt="teacher.displayName"
                  class="h-full w-full object-cover"
                />
              </button>
              <div
                v-else
                class="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-indigo-100 bg-indigo-50 text-[14px] font-bold text-indigo-700"
              >
                {{ teacher.displayName.slice(0, 1).toUpperCase() }}
              </div>
              <div class="min-w-0">
                <h3 class="truncate text-base font-bold text-slate-900">{{ teacher.displayName }}</h3>
                <p class="text-xs text-slate-600">{{ teacher.nationalityTimezone }}</p>
              </div>
            </div>
            <span
              v-if="teacher.priceTierPoints"
              class="shrink-0 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700"
            >
              {{
                formatTierLabel(
                  teacher.priceTierPoints,
                  teacher.priceTierLabelZh,
                  teacher.priceTierLabelEn,
                  teacher.priceTierIcon
                )
              }}
            </span>
          </div>
          <div
            v-if="resolveTeacherGalleryUrls(teacher).length > 1"
            class="flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            <button
              v-for="(photoUrl, idx) in resolveTeacherGalleryUrls(teacher)"
              :key="`${teacher.id}-pub-photo-${idx}`"
              type="button"
              class="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
              @click="openTeacherGalleryPreview(teacher, idx)"
            >
              <img :src="photoUrl" :alt="teacher.displayName" class="h-full w-full object-cover" />
            </button>
          </div>
          <div class="space-y-1.5">
            <DreamFilterPills
              :model-value="resolveParentIntroLang(teacher)"
              :options="resolveParentIntroOptions(teacher)"
              size="sm"
              :data-testid="`parent-teacher-intro-lang-${teacher.id}`"
              @update:model-value="(value: string) => setParentIntroLang(teacher, value)"
            />
            <p
              v-if="resolveParentIntroText(teacher)"
              class="line-clamp-3 text-sm text-slate-700"
              :data-testid="`parent-teacher-intro-${teacher.id}`"
            >
              {{ resolveParentIntroText(teacher) }}
            </p>
          </div>
          <div v-if="resolveTeacherVideoUrl(teacher)" class="space-y-1.5">
            <div
              v-if="parentVideoError[teacher.id]"
              class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[12px] font-medium text-amber-800"
              :data-testid="`parent-teacher-video-fallback-${teacher.id}`"
            >
              {{ t('staff.parentVideoFallback') }}
            </div>
            <div
              v-else-if="parentVideoPlaying[teacher.id]"
              class="overflow-hidden rounded-xl border border-slate-200 bg-black"
            >
              <video
                controls
                playsinline
                autoplay
                preload="metadata"
                class="aspect-video w-full"
                :src="resolveTeacherVideoUrl(teacher)"
                :data-testid="`parent-teacher-video-${teacher.id}`"
                @error="handleParentVideoError(teacher.id)"
              />
            </div>
            <button
              v-else
              type="button"
              class="relative block aspect-video w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-900"
              :aria-label="t('staff.parentVideoPlay')"
              :data-testid="`parent-teacher-video-play-${teacher.id}`"
              @click="startParentVideo(teacher)"
            >
              <img
                v-if="resolveTeacherPrimaryPhotoUrl(teacher)"
                :src="resolveTeacherPrimaryPhotoUrl(teacher)"
                :alt="teacher.displayName"
                class="h-full w-full object-cover opacity-80"
              />
              <span class="absolute inset-0 grid place-items-center">
                <span
                  class="grid h-12 w-12 place-items-center rounded-full bg-black/60 text-white"
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" class="h-7 w-7 translate-x-0.5">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </span>
              </span>
              <span
                class="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white"
              >
                {{ t('staff.introVideoTitle') }}
              </span>
            </button>
          </div>
        </div>
        <div class="mt-3 flex items-center gap-2 border-t border-slate-100 pt-2">
          <DreamButton
            v-if="teacher.hasClassinQr"
            variant="compact-pill"
            tone="neutral"
            class="shrink-0"
            :data-testid="`parent-teacher-classin-qr-${teacher.id}`"
            @click="openParentClassinQrPreview(teacher)"
          >
            {{ t('staff.classinQrButton') }}
          </DreamButton>
          <DreamButton
            variant="secondary"
            size="sm"
            class="flex-1"
            :data-testid="`parent-teacher-book-${teacher.id}`"
            @click="openParentTeacherSchedule(teacher.id)"
          >
            {{ t('staff.bookTeacherSchedule') }}
          </DreamButton>
        </div>
      </DreamCard>

      <div
        v-if="publicTeachers.length === 0"
        class="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white py-12 text-center text-sm text-slate-600"
      >
        {{ t('staff.emptyTeachers') }}
      </div>
    </div>

    <!-- Admin / Monitor Staff Filters & List -->
    <div v-if="!loading && (viewMode === 'admin' || viewMode === 'monitor')" class="space-y-3">
      <DreamFormInput
        v-model="searchQuery"
        clearable
        :placeholder="t('staff.teacherSearchPlaceholder')"
      />

      <DreamFilterPills
        v-if="viewMode === 'admin'"
        v-model="selectedMonitorFilter"
        :options="monitorFilterOptions"
        size="md"
      />

      <DreamFilterPills
        v-model="selectedStatusFilter"
        :options="statusFilterOptions"
        size="md"
      />

      <div class="grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-2">
        <DreamCard
          v-for="teacher in filteredStaffTeachers"
          :key="teacher.id"
          :variant="teacherCardVariant(teacher.status)"
          padding="flex h-full flex-col justify-between space-y-3 p-4"
        >
          <div class="space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2.5">
                <button
                  v-if="resolveTeacherPrimaryPhotoUrl(teacher)"
                  type="button"
                  class="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-indigo-100 bg-indigo-50"
                  :aria-label="teacher.displayName"
                  @click="openTeacherGalleryPreview(teacher, 0)"
                >
                  <img
                    :src="resolveTeacherPrimaryPhotoUrl(teacher)"
                    :alt="teacher.displayName"
                    class="h-full w-full object-cover"
                  />
                </button>
                <div
                  v-else
                  class="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-indigo-100 bg-indigo-50 text-[14px] font-bold text-indigo-700"
                >
                  {{ teacher.displayName.slice(0, 1).toUpperCase() }}
                </div>
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <h3 class="truncate text-[15px] font-bold text-slate-900">
                      {{ teacher.displayName }}
                    </h3>
                    <span
                      v-if="teacher.priceTierPoints"
                      class="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                    >
                      {{
                        formatTierLabel(
                          teacher.priceTierPoints,
                          teacher.priceTierLabelZh,
                          teacher.priceTierLabelEn,
                          teacher.priceTierIcon
                        )
                      }}
                    </span>
                  </div>
                  <p class="mt-0.5 text-[12px] font-medium text-slate-600">
                    {{ t('staff.attributionMonitor') }}:
                    <span class="font-semibold text-slate-800">
                      {{ resolveTeacherMonitorName(teacher) }}
                    </span>
                  </p>
                  <p
                    v-if="teacher.emailMasked"
                    class="mt-0.5 truncate text-[12px] font-medium text-slate-500"
                  >
                    {{ teacher.emailMasked }}
                  </p>
                </div>
              </div>
              <span
                :class="statusBadgeClass(teacher.status)"
                class="shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold"
              >
                {{ statusLabel(teacher.status) }}
              </span>
            </div>

            <div
              v-if="resolveTeacherGalleryUrls(teacher).length > 1"
              class="flex items-center gap-1.5 overflow-x-auto pb-0.5"
            >
              <button
                v-for="(photoUrl, idx) in resolveTeacherGalleryUrls(teacher)"
                :key="`${teacher.id}-staff-photo-${idx}`"
                type="button"
                class="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                @click="openTeacherGalleryPreview(teacher, idx)"
              >
                <img :src="photoUrl" :alt="teacher.displayName" class="h-full w-full object-cover" />
              </button>
            </div>

            <p
              v-if="teacher.introZh || teacher.introEn"
              class="line-clamp-2 text-[13px] text-slate-700"
            >
              {{
                locale === 'en-US'
                  ? teacher.introEn || teacher.introZh
                  : teacher.introZh || teacher.introEn
              }}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2.5">
            <DreamButton
              v-if="viewMode === 'admin' || viewMode === 'monitor'"
              variant="compact-pill"
              tone="indigo"
              :data-testid="`teacher-week-schedule-${teacher.id}`"
              @click="openTeacherWeekSchedule(teacher, $event)"
            >
              {{ t('staff.weekScheduleBtn') }}
            </DreamButton>
            <DreamButton
              v-if="(viewMode === 'admin' || viewMode === 'monitor') && teacher.status !== 'RESIGNED'"
              variant="compact-pill"
              tone="neutral"
              :disabled="isMonitorFrozen"
              class="disabled:cursor-not-allowed disabled:opacity-50"
              @click="openEditTeacher(teacher)"
            >
              {{ t('staff.editTeacher') }}
            </DreamButton>
            <DreamButton
              v-if="(viewMode === 'admin' || viewMode === 'monitor') && teacher.status !== 'RESIGNED'"
              variant="compact-pill"
              tone="neutral"
              :disabled="isMonitorFrozen"
              class="disabled:cursor-not-allowed disabled:opacity-50"
              @click="openTeacherTemplate(teacher.id)"
            >
              {{ t('staff.weeklyTemplateBtn') }}
            </DreamButton>
            <DreamButton
              v-if="viewMode === 'admin' && authStore.isPermanentPrimary"
              variant="compact-pill"
              tone="indigo"
              @click="openPricingModal(teacher)"
            >
              {{ t('staff.pricingAction') }}
            </DreamButton>
            <DreamButton
              v-if="teacher.classinQrKey"
              variant="compact-pill"
              tone="neutral"
              @click="openClassinQrPreview(teacher)"
            >
              {{ t('staff.viewClassinQr') }}
            </DreamButton>
            <DreamButton
              v-if="viewMode === 'admin' && teacher.status !== 'RESIGNED'"
              variant="compact-pill"
              tone="rose"
              @click="openResignModal(teacher)"
            >
              {{ t('staff.scheduleResign') }}
            </DreamButton>
          </div>
        </DreamCard>

        <div
          v-if="filteredStaffTeachers.length === 0"
          class="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white py-12 text-center text-sm text-slate-600"
        >
          {{ t('staff.emptyTeachers') }}
        </div>
      </div>
    </div>

    <!-- Teacher Edit/Create Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showTeacherModal"
      body-tone="muted"
      :title="editingTeacherId ? t('staff.editTeacher') : t('staff.addTeacher')"
      :error-message="teacherModalError"
    >
      <div class="space-y-3">
        <!-- Section 1: Basic Info -->
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span
              class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600"
            >
              1
            </span>
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('staff.sectionBasicInfo') }}
            </h3>
          </div>

          <div v-if="!editingTeacherId && viewMode === 'admin'" class="space-y-1.5">
            <label class="block px-0.5 text-[12px] font-bold text-slate-600">
              {{ t('staff.registeredEmailRequired') }}
            </label>
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <DreamFormInput
                  v-model="teacherForm.accountEmail"
                  inputmode="email"
                  :placeholder="t('staff.registeredEmailPlaceholder')"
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
                  {{ t(`staff.lookupEligibilityBadge.${teacherLookupResult.eligibility}`) }}
                </span>
              </div>
              <p v-if="teacherLookupResult.displayName" class="text-[11px] opacity-90">
                {{ teacherLookupResult.displayName }}
              </p>
              <p>{{ t(`staff.lookupEligibility.${teacherLookupResult.eligibility}`) }}</p>
            </div>
          </div>

          <div
            v-else-if="!editingTeacherId && viewMode === 'monitor'"
            class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-indigo-900"
          >
            {{ t('staff.monitorCreateNoAccountHint') }}
          </div>

          <DreamFormInput
            v-model="teacherForm.displayName"
            required
            :maxlength="50"
            :label="t('staff.displayName')"
            :placeholder="t('staff.displayNamePlaceholder')"
            :error="teacherFieldErrors.displayName"
          />

          <div v-if="(!editingTeacherId || isEditingUnboundDraft) && (viewMode === 'admin' || viewMode === 'monitor')">
            <DreamDrawerSelect
              v-model="teacherForm.currentPriceTierId"
              required
              :label="isEditingUnboundDraft ? t('staff.draftPriceTierEditableLabel') : t('staff.priceTier')"
              :placeholder="t('staff.selectPriceTier')"
              :error="teacherFieldErrors.currentPriceTierId"
              :options="
                sortPriceTiersAsc(priceTiers).map((tier) => ({
                  value: tier.id,
                  label: formatTierLabel(tier.points, tier.labelZh, tier.labelEn, tier.icon),
                }))
              "
            />
          </div>

          <div
            v-else-if="editingTeacherId && (viewMode === 'admin' || viewMode === 'monitor')"
            class="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5"
          >
            <div class="min-w-0">
              <div class="text-[12px] font-bold text-slate-600">
                {{ t('staff.currentPriceTierLockedHint') }}
              </div>
              <div class="truncate text-[14px] font-semibold text-slate-900">
                {{
                  editingTeacherObj?.priceTierPoints
                    ? formatTierLabel(
                        editingTeacherObj.priceTierPoints,
                        editingTeacherObj.priceTierLabelZh,
                        editingTeacherObj.priceTierLabelEn,
                        editingTeacherObj.priceTierIcon
                      )
                    : '—'
                }}
              </div>
            </div>
            <DreamButton
              v-if="viewMode === 'admin' && authStore.isPermanentPrimary"
              variant="compact-pill"
              tone="indigo"
              @click="openPricingFromEdit"
            >
              {{ t('staff.adjustPriceQuickBtn') }}
            </DreamButton>
          </div>

          <div v-if="viewMode === 'admin'">
            <DreamDrawerSelect
              v-model="teacherForm.monitorProfileId"
              :label="t('staff.attributionMonitor')"
              :placeholder="t('staff.selectMonitor')"
              :error="teacherFieldErrors.monitorProfileId"
              :options="monitorSelectOptions"
            />
          </div>
        </DreamCard>

        <!-- Section 2: Bilingual Intro -->
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span
              class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600"
            >
              2
            </span>
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('staff.sectionBilingualIntro') }}
            </h3>
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between px-0.5">
              <label class="block text-[12px] font-bold text-slate-600">
                {{ t('staff.introZh') }}
              </label>
              <span class="font-mono text-[12px] text-slate-600">
                {{ teacherForm.introZh.length }}/2000
              </span>
            </div>
            <textarea
              v-model="teacherForm.introZh"
              rows="3"
              maxlength="2000"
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
            <div class="flex items-center justify-between px-0.5">
              <label class="block text-[12px] font-bold text-slate-600">
                {{ t('staff.introEn') }}
              </label>
              <span class="font-mono text-[12px] text-slate-600">
                {{ teacherForm.introEn.length }}/2000
              </span>
            </div>
            <textarea
              v-model="teacherForm.introEn"
              rows="3"
              maxlength="2000"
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
        </DreamCard>

        <!-- Section 3: Media Profile -->
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span
              class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600"
            >
              3
            </span>
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('staff.sectionMediaProfile') }}
            </h3>
          </div>

          <div class="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[13px] font-semibold text-slate-800">
                {{ t('staff.galleryPhotosLabel') }}
              </span>
              <span
                :class="galleryPhotosDraft.length > 0 ? 'text-emerald-700' : 'text-slate-600'"
                class="text-[12px] font-semibold tabular-nums"
              >
                {{ galleryPhotosDraft.length }}/6
              </span>
            </div>
            <p class="text-[12px] text-slate-600">
              {{ t('staff.galleryLimitHint') }}
            </p>
            <div v-if="galleryPhotosDraft.length > 0" class="flex flex-wrap gap-3">
              <div
                v-for="(photo, idx) in galleryPhotosDraft"
                :key="`${photo.key}-${idx}`"
                class="relative w-20 shrink-0 space-y-1"
              >
                <div class="relative h-20 w-20">
                  <button
                    type="button"
                    :disabled="!photo.previewUrl"
                    :aria-label="t('staff.setPrimaryPhoto')"
                    :class="
                      isPrimaryGalleryPhoto(photo.key)
                        ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                        : 'border-slate-200'
                    "
                    class="h-20 w-20 overflow-hidden rounded-xl border-2 bg-white disabled:cursor-default"
                    @click="setPrimaryGalleryPhoto(photo.key)"
                  >
                    <img
                      v-if="photo.previewUrl"
                      :src="photo.previewUrl"
                      :alt="t('staff.photoPreviewAlt')"
                      class="h-full w-full object-cover"
                    />
                    <span v-else class="grid h-full w-full place-items-center text-[11px] text-slate-500">
                      #{{ idx + 1 }}
                    </span>
                  </button>
                  <span
                    v-if="isPrimaryGalleryPhoto(photo.key)"
                    class="absolute left-1 top-1 rounded-md bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-sm"
                  >
                    {{ t('staff.primaryPhotoBadge') }}
                  </span>
                  <button
                    type="button"
                    :aria-label="t('common.delete')"
                    class="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-white bg-slate-800 text-[12px] font-bold leading-none text-white shadow-sm hover:bg-rose-600"
                    @click.stop="removeGalleryPhoto(idx)"
                  >
                    ×
                  </button>
                </div>
                <div class="flex items-center justify-between gap-1">
                  <button
                    type="button"
                    :disabled="idx === 0"
                    :aria-label="t('staff.movePhotoLeft')"
                    class="grid h-6 w-6 place-items-center rounded-md border border-slate-200 bg-white text-[12px] font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    @click="moveGalleryPhoto(idx, -1)"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    :aria-label="t('staff.previewPhoto')"
                    class="grid h-6 w-6 place-items-center rounded-md border border-slate-200 bg-white text-[12px] font-semibold text-slate-600 hover:bg-slate-50"
                    @click="openEditGalleryPreview(idx)"
                  >
                    ⤢
                  </button>
                  <button
                    type="button"
                    :disabled="idx === galleryPhotosDraft.length - 1"
                    :aria-label="t('staff.movePhotoRight')"
                    class="grid h-6 w-6 place-items-center rounded-md border border-slate-200 bg-white text-[12px] font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                    @click="moveGalleryPhoto(idx, 1)"
                  >
                    →
                  </button>
                </div>
                <button
                  v-if="!isPrimaryGalleryPhoto(photo.key)"
                  type="button"
                  class="w-full rounded-md border border-indigo-200 bg-indigo-50 px-1 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                  @click="setPrimaryGalleryPhoto(photo.key)"
                >
                  {{ t('staff.setPrimaryPhoto') }}
                </button>
              </div>
            </div>
            <div>
              <label
                :class="[
                  'inline-flex h-10 items-center justify-center rounded-xl border px-3.5 text-[13px] font-semibold transition',
                  uploadingPhoto || galleryPhotosDraft.length >= 6
                    ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500'
                    : 'cursor-pointer border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
                ]"
              >
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  :disabled="uploadingPhoto || galleryPhotosDraft.length >= 6"
                  class="hidden"
                  @change="handlePhotoSelected"
                />
                {{ uploadingPhoto ? t('common.saving') : t('staff.clickToUploadPhoto') }}
              </label>
            </div>
            <p v-if="teacherFieldErrors.photoKey" class="text-[12px] font-medium text-rose-600">
              {{ teacherFieldErrors.photoKey }}
            </p>
          </div>

          <div class="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[13px] font-semibold text-slate-800">
                {{ t('staff.videoLabel') }}
              </span>
              <span
                :class="teacherForm.videoKey ? 'text-emerald-700' : 'text-amber-700'"
                class="text-[12px] font-semibold"
              >
                {{ teacherForm.videoKey ? t('staff.videoReady') : t('staff.videoPending') }}
              </span>
            </div>
            <div v-if="videoPreviewUrl" class="overflow-hidden rounded-xl border border-slate-200 bg-black">
              <video
                controls
                playsinline
                preload="metadata"
                class="aspect-video w-full"
                :src="videoPreviewUrl"
              />
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <label
                :class="[
                  'inline-flex h-10 items-center justify-center rounded-xl border px-3.5 text-[13px] font-semibold transition',
                  uploadingVideo
                    ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500'
                    : 'cursor-pointer border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
                ]"
              >
                <input
                  type="file"
                  accept="video/mp4"
                  :disabled="uploadingVideo"
                  class="hidden"
                  @change="handleVideoSelected"
                />
                {{ uploadingVideo ? t('common.saving') : t('staff.clickToUploadVideo') }}
              </label>
              <DreamButton
                v-if="teacherForm.videoKey"
                variant="compact-pill"
                tone="rose"
                :disabled="uploadingVideo"
                @click="removeVideo"
              >
                {{ t('staff.removeVideo') }}
              </DreamButton>
            </div>
            <p class="text-[12px] text-slate-600" data-testid="teacher-video-iphone-hint">
              {{ t('staff.videoIphoneHint') }}
            </p>
            <p v-if="teacherFieldErrors.videoKey" class="text-[12px] font-medium text-rose-600">
              {{ teacherFieldErrors.videoKey }}
            </p>
          </div>

          <div class="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[13px] font-semibold text-slate-800">
                {{ t('staff.classinQrLabel') }}
              </span>
              <span
                :class="teacherForm.classinQrKey ? 'text-emerald-700' : 'text-amber-700'"
                class="text-[12px] font-semibold"
              >
                {{
                  teacherForm.classinQrKey ? t('staff.classinQrReady') : t('staff.classinQrPending')
                }}
              </span>
            </div>
            <div class="flex items-center gap-3">
              <button
                v-if="classinQrPreviewUrl"
                type="button"
                class="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 transition hover:border-indigo-400"
                :aria-label="t('staff.classinQrLabel')"
                @click="
                  openSingleImagePreview(
                    classinQrPreviewUrl,
                    t('staff.classinQrLabel'),
                    teacherForm.displayName
                  )
                "
              >
                <img
                  :src="classinQrPreviewUrl"
                  :alt="t('staff.classinQrLabel')"
                  class="h-full w-full object-contain"
                />
              </button>
              <label
                class="inline-flex h-10 cursor-pointer items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 text-[13px] font-semibold text-slate-800 transition hover:bg-slate-50"
              >
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  :disabled="uploadingQr"
                  class="hidden"
                  @change="handleClassinQrSelected"
                />
                {{ uploadingQr ? t('common.saving') : t('staff.clickToUploadQr') }}
              </label>
            </div>
            <p v-if="teacherForm.classinQrKey" class="text-xs font-medium text-emerald-700">
              {{ t('staff.classinQrUploaded') }}
            </p>
            <p
              v-if="teacherFieldErrors.classinQrKey"
              class="text-[12px] font-medium text-rose-600"
            >
              {{ teacherFieldErrors.classinQrKey }}
            </p>
          </div>
        </DreamCard>
      </div>

      <template #footer>
        <div class="flex justify-end gap-2.5">
          <DreamButton variant="secondary" @click="showTeacherModal = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :disabled="saving || uploadingPhoto || uploadingQr || uploadingVideo"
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
      :subtitle="pricingTeacherObj?.displayName || ''"
      :error-message="pricingModalError"
    >
      <div class="space-y-3.5">
        <div class="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-slate-600">{{ t('staff.currentPriceLabel') }}</span>
            <span class="font-bold text-slate-900">
              {{
                pricingTeacherObj?.priceTierPoints
                  ? formatTierDualLabel(
                      pricingTeacherObj.priceTierPoints,
                      pricingTeacherObj.priceTierIcon
                    )
                  : '—'
              }}
            </span>
          </div>
          <div class="flex items-center justify-between gap-2 border-t border-slate-200/80 pt-2">
            <span class="font-semibold text-slate-600">{{ t('staff.pendingPriceLabel') }}</span>
            <span
              :class="
                pricingTeacherObj?.pendingPriceSchedule
                  ? 'font-bold text-amber-800'
                  : 'font-medium text-slate-500'
              "
            >
              {{
                pricingTeacherObj?.pendingPriceSchedule
                  ? formatPendingScheduleSummary(pricingTeacherObj.pendingPriceSchedule)
                  : t('staff.noPendingPrice')
              }}
            </span>
          </div>
        </div>

        <DreamDrawerSelect
          v-model="pricingForm.priceTierId"
          required
          :label="t('staff.targetPriceTier')"
          :placeholder="t('staff.selectPriceTier')"
          :error="pricingFieldErrors.priceTierId"
          :options="
            sortPriceTiersAsc(priceTiers).map((tier) => ({
              value: tier.id,
              label: formatTierDualLabel(tier.points, tier.icon),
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
            @click="submitPricing('immediate')"
          >
            {{ t('staff.immediatePrice') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :disabled="saving"
            :loading="saving"
            @click="submitPricing('schedule')"
          >
            {{ t('staff.scheduleNextCycle') }}
          </DreamButton>
        </div>
      </template>
    </DreamModal>

    <!-- Overwrite Pending Scheduled Price Confirmation Modal -->
    <DreamModal
      v-model:visible="showOverwritePriceConfirm"
      :title="t('staff.overwritePriceTitle')"
      :error-message="overwritePriceError"
    >
      <div
        class="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-[13px] font-medium leading-relaxed text-amber-900"
      >
        {{ overwritePriceWarningText }}
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showOverwritePriceConfirm = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :disabled="saving"
          :loading="saving"
          @click="confirmOverwriteScheduledPrice"
        >
          {{ t('staff.confirmOverwriteBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Resignation Bottom Sheet -->
    <DreamBottomSheet
      v-model:visible="showResignModal"
      :title="t('staff.scheduleResign')"
      :subtitle="resignTeacherName"
      :error-message="resignModalError"
    >
      <div class="space-y-3.5">
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2 px-0.5">
            <label class="block text-[12px] font-bold text-slate-600">
              <span>{{ t('staff.resignationDate') }}</span>
              <span class="ml-0.5 text-rose-600">*</span>
            </label>
            <span class="text-[11px] font-medium text-slate-500">
              {{ t('staff.resignDateWindowHint') }}
            </span>
          </div>
          <div class="grid max-h-60 grid-cols-4 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-5">
            <button
              v-for="opt in resignDateOptions"
              :key="opt.iso"
              type="button"
              :class="[
                'flex flex-col items-center justify-center rounded-xl border px-1.5 py-2 text-center transition',
                resignForm.resignationDate === opt.iso
                  ? 'border-rose-500 bg-rose-50 text-rose-800 ring-1 ring-rose-500/30'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50',
              ]"
              @click="selectResignDate(opt.iso)"
            >
              <span
                :class="[
                  'text-[11px] font-semibold',
                  opt.isToday ? 'text-indigo-700' : 'text-slate-600',
                ]"
              >
                {{ opt.weekday }}
              </span>
              <span class="mt-0.5 font-mono text-[12px] font-bold tabular-nums">
                {{ opt.mmdd }}
              </span>
            </button>
          </div>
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
        <div class="flex justify-end gap-2.5">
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
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Weekly Template Conflict Confirmation Modal -->
    <DreamModal
      v-model:visible="showTemplateConflictConfirm"
      :title="t('staff.weeklyTemplateCloseConfirmTitle')"
      :subtitle="templateTeacherName"
      :error-message="templateConflictError"
    >
      <div
        class="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-[13px] font-medium leading-relaxed text-amber-900"
      >
        {{
          t('staff.weeklyTemplateCloseConfirmDesc', {
            conflictCount: templateConflictSummary.conflictCount,
            closedSlotCount: templateConflictSummary.closedSlotCount,
          })
        }}
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="showTemplateConflictConfirm = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :disabled="saving"
          :loading="saving"
          @click="saveWeeklyTemplate(true)"
        >
          {{ t('staff.confirmSaveTemplateBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Fullscreen Image Preview Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="imagePreview.visible"
      :src="imagePreview.src"
      :images="imagePreview.images"
      :initial-index="imagePreview.initialIndex"
      :title="imagePreview.title"
      :subtitle="imagePreview.subtitle"
      :alt="imagePreview.alt"
      :loading="imagePreview.loading"
      :error-message="imagePreview.errorMessage"
    />
    </div>
  </div>
</template>

<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { usePriceTierStore } from '../../stores/priceTier';
import { useUnsavedChangesGuard } from '../../composables/useUnsavedChangesGuard';
import {
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamEntityErrorState,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
  type DreamEntityErrorKind,
  type DreamSelectOption,
} from '../../components/ui';
import { parseApiFormError } from '../../utils/apiError';
import { formatPriceTierIconOnly, sortPriceTiersAsc } from '../../utils/priceTierDisplay';
import { getPrivateReadUrl } from '../../api/file';
import {
  activateInactiveTeacher,
  createAdminTeacher,
  deleteInactiveTeacher,
  getAdminTeacherById,
  getMonitorTeacherById,
  ImageUploadValidationError,
  listAdminMonitors,
  lookupTeacherAccountByEmail,
  updateAdminTeacher,
  updateMonitorTeacher,
  uploadOriginalImageAsset,
  uploadProportionalWebpAsset,
  uploadTeacherVideoAsset,
  VideoUploadValidationError,
  type MonitorProfileDto,
  type PriceTierDto,
  type StaffAccountLookupResult,
  type TeacherProfileDto,
} from '../../api/staff';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();
const priceTierStore = usePriceTierStore();

const viewMode = computed<'admin' | 'monitor'>(() => {
  if (route.path.startsWith('/admin/')) return 'admin';
  if (route.path.startsWith('/monitor/')) return 'monitor';
  return authStore.hasAnyRole(['admin']) ? 'admin' : 'monitor';
});
const rolePrefix = computed(() => (viewMode.value === 'admin' ? 'admin' : 'monitor'));

const editingTeacherId = computed(() => {
  const raw = route.params.id;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
});
const isEditMode = computed(() => Boolean(editingTeacherId.value));
const fallbackListPath = computed(() => `/${rolePrefix.value}/teachers`);

const loading = ref(false);
const saving = ref(false);
const errorKind = ref<DreamEntityErrorKind | null>(null);
const errorDescription = ref('');
const formError = ref('');
const fieldErrors = ref<Record<string, string>>({});

const editingTeacher = ref<TeacherProfileDto | null>(null);
const priceTiers = ref<PriceTierDto[]>([]);
const monitors = ref<MonitorProfileDto[]>([]);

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

const galleryPhotosDraft = ref<Array<{ key: string; previewUrl: string }>>([]);
const classinQrPreviewUrl = ref<string | null>(null);
const videoPreviewUrl = ref<string | null>(null);
const uploadingPhoto = ref(false);
const uploadingQr = ref(false);
const uploadingVideo = ref(false);

const lookingUpAccount = ref(false);
const teacherLookupResult = ref<StaffAccountLookupResult | null>(null);
const teacherVerifiedEmail = ref('');
const teacherLookupError = ref('');

let qrRestoreToken = 0;
let videoUploadToken = 0;
let isAlive = true;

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

const { showLeaveModal, resetBaseline, markClean, confirmLeave, cancelLeave } =
  useUnsavedChangesGuard(() =>
    JSON.stringify({
      ...teacherForm.value,
      galleryPhotoKeys: galleryPhotosDraft.value.map((item) => item.key),
    })
  );

const platformDirectMonitorId = computed<string | null>(
  () => monitors.value.find((m) => m.isPlatformDirect)?.id ?? null
);

const monitorSelectOptions = computed<DreamSelectOption[]>(() =>
  monitors.value
    .filter((monitor) => monitor.status === 'ACTIVE')
    .slice()
    .sort((a, b) => (a.isPlatformDirect ? 0 : 1) - (b.isPlatformDirect ? 0 : 1))
    .map((monitor) => ({
      value: monitor.id,
      label: monitor.isPlatformDirect ? t('staff.platformDirect') : monitor.displayName,
    }))
);

const priceTierSelectOptions = computed<DreamSelectOption[]>(() =>
  sortPriceTiersAsc(priceTiers.value).map((tier) => ({
    value: tier.id,
    label: formatTierLabel(tier.points, tier.labelZh, tier.labelEn, tier.icon),
  }))
);

const isEditingInactiveTeacher = computed(
  () => editingTeacher.value?.status === 'INACTIVE'
);

const isMonitorFrozen = computed(
  () =>
    viewMode.value === 'monitor' &&
    authStore.dreamContext?.monitorProfile?.status === 'HANDOVER_FROZEN'
);

const activatingTeacher = ref(false);
const activationMissingFields = ref<string[]>([]);
const showDeleteInactiveConfirm = ref(false);
const deletingInactive = ref(false);
const deleteInactiveError = ref('');

function missingFieldLabel(fieldKey: string): string {
  const key = `staff.activateMissingFieldLabels.${fieldKey}`;
  const translated = t(key);
  return translated === key ? fieldKey : translated;
}

async function handleActivateTeacher(): Promise<void> {
  if (!editingTeacherId.value || activatingTeacher.value || isMonitorFrozen.value) return;
  formError.value = '';
  activationMissingFields.value = [];
  activatingTeacher.value = true;
  try {
    await activateInactiveTeacher(editingTeacherId.value);
    markClean();
    Toast({ message: t('staff.activateTeacherSuccess'), theme: 'success' });
    navigateBackToList();
  } catch (err) {
    const errObj = err as { response?: { data?: { details?: { missingFields?: unknown } } } };
    const missing = errObj?.response?.data?.details?.missingFields;
    if (Array.isArray(missing)) {
      activationMissingFields.value = missing.filter((v): v is string => typeof v === 'string');
    }
    const parsed = parseApiFormError(err);
    formError.value = parsed.summary || (err instanceof Error ? err.message : t('common.failed'));
  } finally {
    activatingTeacher.value = false;
  }
}

async function handleDeleteInactiveTeacher(): Promise<void> {
  if (!editingTeacherId.value || deletingInactive.value || isMonitorFrozen.value) return;
  deleteInactiveError.value = '';
  deletingInactive.value = true;
  try {
    await deleteInactiveTeacher(editingTeacherId.value);
    showDeleteInactiveConfirm.value = false;
    markClean();
    Toast({ message: t('staff.deleteInactiveSuccess'), theme: 'success' });
    navigateBackToList();
  } catch (err) {
    const parsed = parseApiFormError(err);
    deleteInactiveError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.failed'));
  } finally {
    deletingInactive.value = false;
  }
}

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

function formatTierLabel(
  points?: number | null,
  _labelZh?: string | null,
  _labelEn?: string | null,
  directIcon?: string | null
): string {
  if (!points && !directIcon) return '';
  return formatPriceTierIconOnly(points, directIcon);
}

function resolveHttpUrl(candidate?: string | null): string {
  if (!candidate) return '';
  return /^https?:\/\//i.test(candidate) ? candidate : '';
}

function resolveTeacherGalleryItems(
  teacher: Pick<TeacherProfileDto, 'galleryPhotos' | 'photoKey' | 'photoUrl'>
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

function resolveTeacherVideoUrl(teacher: Pick<TeacherProfileDto, 'videoKey' | 'videoUrl'>): string {
  return resolveHttpUrl(teacher.videoUrl) || resolveHttpUrl(teacher.videoKey);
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

function resolveErrorKind(err: unknown): DreamEntityErrorKind {
  const errObj = err as { response?: { status?: number }; status?: number; statusCode?: number };
  const status = errObj?.response?.status ?? errObj?.status ?? errObj?.statusCode;
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  const code = parseApiFormError(err).code ?? '';
  if (code.includes('FORBIDDEN')) return 'forbidden';
  if (code.includes('NOT_FOUND')) return 'not_found';
  return 'error';
}

function isAuthRoute(path: string): boolean {
  return ['/login', '/register', '/signup', '/forgot-password'].some((prefix) =>
    path.startsWith(prefix)
  );
}

function navigateBackToList(): void {
  const historyBack: unknown =
    typeof window !== 'undefined' ? window.history.state?.back : undefined;
  if (typeof historyBack === 'string' && historyBack.length > 0 && !isAuthRoute(historyBack)) {
    router.back();
    return;
  }
  void router.replace(fallbackListPath.value);
}

function goBackToList(): void {
  markClean();
  void router.push(fallbackListPath.value);
}

function handleCancel(): void {
  navigateBackToList();
}

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: isEditMode.value ? t('staff.editTeacher') : t('staff.addTeacher'),
    showBack: true,
    hideBottomTabs: true,
    activeTab: 'workbench',
    onBack: () => {
      handleCancel();
    },
  });
}

function openGalleryPreview(
  urls: string[],
  initialIndex: number,
  title: string,
  subtitle = ''
): void {
  const validUrls = urls.filter((url) => url.length > 0);
  if (validUrls.length === 0) return;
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

async function initForm(): Promise<void> {
  loading.value = true;
  errorKind.value = null;
  errorDescription.value = '';
  formError.value = '';
  fieldErrors.value = {};
  editingTeacher.value = null;
  teacherLookupResult.value = null;
  teacherVerifiedEmail.value = '';
  teacherLookupError.value = '';
  qrRestoreToken += 1;
  videoUploadToken += 1;
  uploadingVideo.value = false;
  revokePreviewUrls();

  try {
    if (viewMode.value === 'admin') {
      const [tiers, monitorList] = await Promise.all([
        priceTierStore.ensureLoaded(),
        listAdminMonitors(),
      ]);
      priceTiers.value = tiers;
      monitors.value = monitorList;
    } else {
      priceTiers.value = await priceTierStore.ensureLoaded();
      monitors.value = [];
    }

    if (!editingTeacherId.value) {
      const firstActiveMonitorId = monitors.value.find((m) => m.status === 'ACTIVE')?.id ?? '';
      teacherForm.value = {
        accountEmail: '',
        displayName: '',
        monitorProfileId: platformDirectMonitorId.value || firstActiveMonitorId || '',
        nationalityTimezone: 'UTC+8',
        currentPriceTierId: priceTiers.value[0]?.id ?? '',
        introZh: '',
        introEn: '',
        photoKey: null,
        classinQrKey: null,
        videoKey: null,
      };
      resetBaseline();
      return;
    }

    const teacher =
      viewMode.value === 'admin'
        ? await getAdminTeacherById(editingTeacherId.value)
        : await getMonitorTeacherById(editingTeacherId.value);

    editingTeacher.value = teacher;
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
    resetBaseline();

    if (teacher.classinQrKey) {
      const currentToken = qrRestoreToken;
      const teacherId = teacher.id;
      const qrKey = teacher.classinQrKey;
      void (async () => {
        try {
          const res = await getPrivateReadUrl({
            key: qrKey,
            resourceType: 'teacher_classin_qr',
            resourceId: teacherId,
          });
          if (!isAlive || currentToken !== qrRestoreToken || editingTeacherId.value !== teacherId) {
            return;
          }
          classinQrPreviewUrl.value = res.readUrl;
        } catch (err) {
          if (!isAlive || currentToken !== qrRestoreToken || editingTeacherId.value !== teacherId) {
            return;
          }
          formError.value = err instanceof Error ? err.message : t('common.loadFailed');
        }
      })();
    }
  } catch (err) {
    errorKind.value = resolveErrorKind(err);
    errorDescription.value = err instanceof Error ? err.message : '';
  } finally {
    loading.value = false;
  }
}

async function handleLookupTeacherEmail(): Promise<void> {
  const email = teacherForm.value.accountEmail.trim().toLowerCase();
  if (!email) {
    teacherLookupError.value = '';
    fieldErrors.value = {
      ...fieldErrors.value,
      accountEmail: t('staff.validationEmailRequired'),
    };
    formError.value = t('staff.validationEmailRequired');
    return;
  }
  lookingUpAccount.value = true;
  formError.value = '';
  teacherLookupError.value = '';
  teacherLookupResult.value = null;
  teacherVerifiedEmail.value = '';
  if (fieldErrors.value.accountEmail) {
    const { accountEmail: _ignored, ...rest } = fieldErrors.value;
    fieldErrors.value = rest;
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
    teacherLookupResult.value = null;
    teacherVerifiedEmail.value = '';
    fieldErrors.value = {
      ...fieldErrors.value,
      ...parsed.fieldErrors,
    };
    const rawSummary = (parsed.summary || '').trim();
    const isGenericSummary =
      !rawSummary ||
      rawSummary === 'Request failed' ||
      rawSummary.startsWith('Request failed with ') ||
      rawSummary === 'Network Error' ||
      rawSummary === 'Failed to fetch' ||
      rawSummary === 'Load failed';
    const message = isGenericSummary ? t('staff.lookupFailed') : rawSummary;
    teacherLookupError.value = message;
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
  formError.value = '';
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
    Toast({ message: t('staff.photoUploaded'), theme: 'success' });
  } catch (err) {
    const parsed = parseApiFormError(err);
    formError.value =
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
  formError.value = '';
  qrRestoreToken += 1;
  try {
    const key = await uploadOriginalImageAsset(file, 'teacher_classin_qr', file.name);
    teacherForm.value.classinQrKey = key;
    revokeIfBlobUrl(classinQrPreviewUrl.value);
    classinQrPreviewUrl.value = URL.createObjectURL(file);
    Toast({ message: t('staff.classinQrUploaded'), theme: 'success' });
  } catch (err) {
    formError.value = resolveQrUploadErrorMessage(err);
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
  formError.value = '';
  try {
    const key = await uploadTeacherVideoAsset(file);
    const previewUrl = URL.createObjectURL(file);
    if (!isAlive || currentToken !== videoUploadToken || editingTeacherId.value !== expectedTeacherId) {
      revokeIfBlobUrl(previewUrl);
      return;
    }
    teacherForm.value.videoKey = key;
    revokeIfBlobUrl(videoPreviewUrl.value);
    videoPreviewUrl.value = previewUrl;
    Toast({ message: t('staff.videoUploaded'), theme: 'success' });
  } catch (err) {
    if (isAlive && currentToken === videoUploadToken) {
      formError.value = resolveVideoUploadErrorMessage(err);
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

async function saveTeacher(): Promise<void> {
  formError.value = '';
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
    fieldErrors.value = errors;
    formError.value = Object.values(errors)[0];
    return;
  }

  saving.value = true;
  fieldErrors.value = {};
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

    const normalizedMonitorProfileId = teacherForm.value.monitorProfileId.trim();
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
        ...(isEditingInactiveTeacher.value && teacherForm.value.currentPriceTierId
          ? { currentPriceTierId: teacherForm.value.currentPriceTierId }
          : {}),
      };
      if (viewMode.value === 'monitor') {
        await updateMonitorTeacher(editingTeacherId.value, basePayload);
      } else {
        await updateAdminTeacher(editingTeacherId.value, {
          ...basePayload,
          ...(normalizedMonitorProfileId &&
          normalizedMonitorProfileId !== editingTeacher.value?.monitorProfileId
            ? { monitorProfileId: normalizedMonitorProfileId }
            : {}),
        });
      }
    } else {
      await createAdminTeacher({
        accountEmail: teacherForm.value.accountEmail.trim().toLowerCase(),
        displayName: teacherForm.value.displayName.trim(),
        ...(normalizedMonitorProfileId ? { monitorProfileId: normalizedMonitorProfileId } : {}),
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
    markClean();
    Toast({ message: t('staff.teacherSaved'), theme: 'success' });
    navigateBackToList();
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
    fieldErrors.value = parsed.fieldErrors;
    formError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    saving.value = false;
  }
}

watch(
  () => teacherForm.value.accountEmail,
  () => {
    teacherLookupError.value = '';
    formError.value = '';
    if (fieldErrors.value.accountEmail) {
      const { accountEmail: _ignored, ...rest } = fieldErrors.value;
      fieldErrors.value = rest;
    }
  }
);

watch([editingTeacherId, viewMode], () => {
  syncPageHeader();
  void initForm();
});

onMounted(() => {
  syncPageHeader();
  void initForm();
});

onUnmounted(() => {
  isAlive = false;
  videoUploadToken += 1;
  qrRestoreToken += 1;
  pageHeaderStore.reset();
  revokePreviewUrls();
});
</script>

<template>
  <div class="min-h-full bg-slate-50">
    <div
      v-if="loading"
      class="mx-auto max-w-2xl px-4 py-12 text-center text-[13px] font-medium text-slate-600"
    >
      {{ t('common.loading') }}
    </div>

    <DreamEntityErrorState
      v-else-if="errorKind"
      :kind="errorKind"
      :description="errorDescription || undefined"
      @back="goBackToList"
    />

    <form v-else class="mx-auto max-w-2xl space-y-4 px-4 py-4 pb-28" @submit.prevent="saveTeacher">
      <div
        v-if="formError"
        class="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-[13px] font-medium text-rose-700"
      >
        {{ formError }}
      </div>

      <!-- INACTIVE Teacher Activation / Cleanup Card -->
      <DreamCard
        v-if="isEditingInactiveTeacher"
        variant="amber"
        padding="p-4 space-y-3"
        data-testid="inactive-teacher-panel"
      >
        <p class="text-[13px] font-medium leading-relaxed text-amber-900">
          {{ t('staff.inactiveTeacherNotice') }}
        </p>
        <div
          v-if="activationMissingFields.length > 0"
          data-testid="activate-missing-fields"
          class="rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-[12px] text-rose-800 space-y-1"
        >
          <p class="font-bold">{{ t('staff.activateMissingFieldsTitle') }}</p>
          <ul class="list-disc pl-4 space-y-0.5">
            <li v-for="fieldKey in activationMissingFields" :key="fieldKey">
              {{ missingFieldLabel(fieldKey) }}
            </li>
          </ul>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <DreamButton
            variant="primary"
            size="sm"
            type="button"
            data-testid="activate-teacher-btn"
            :disabled="isMonitorFrozen || activatingTeacher || saving"
            :loading="activatingTeacher"
            @click="handleActivateTeacher"
          >
            {{ activatingTeacher ? t('staff.activatingTeacher') : t('staff.activateTeacherBtn') }}
          </DreamButton>
          <DreamButton
            variant="danger"
            size="sm"
            type="button"
            data-testid="delete-inactive-teacher-btn"
            :disabled="isMonitorFrozen || deletingInactive || saving"
            @click="
              deleteInactiveError = '';
              showDeleteInactiveConfirm = true;
            "
          >
            {{ t('staff.deleteInactiveTeacherBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <!-- Section 1: Account Binding & Basic Info -->
      <DreamCard variant="form-section" padding="p-4 space-y-3.5">
        <div class="flex items-center gap-2">
          <span
            class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600"
          >
            1
          </span>
          <h2 class="text-[14px] font-bold text-slate-900">
            {{ t('staff.sectionBasicInfo') }}
          </h2>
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
                :error="fieldErrors.accountEmail"
              />
            </div>
            <DreamButton
              variant="secondary"
              type="button"
              :disabled="lookingUpAccount || !teacherForm.accountEmail.trim()"
              :loading="lookingUpAccount"
              class="shrink-0"
              @click="handleLookupTeacherEmail"
            >
              {{ lookingUpAccount ? t('staff.lookupChecking') : t('staff.lookupVerify') }}
            </DreamButton>
          </div>
          <p
            v-if="teacherLookupError"
            class="px-0.5 text-xs font-medium text-rose-600"
            data-testid="teacher-lookup-error"
          >
            {{ teacherLookupError }}
          </p>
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
          :error="fieldErrors.displayName"
        />

        <div
          v-if="(!editingTeacherId || isEditingInactiveTeacher) && (viewMode === 'admin' || viewMode === 'monitor')"
        >
          <DreamDrawerSelect
            v-model="teacherForm.currentPriceTierId"
            required
            :label="
              isEditingInactiveTeacher
                ? t('staff.inactivePriceTierEditableLabel')
                : t('staff.priceTier')
            "
            :placeholder="t('staff.selectPriceTier')"
            :error="fieldErrors.currentPriceTierId"
            :options="priceTierSelectOptions"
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
                editingTeacher?.priceTierPoints
                  ? formatTierLabel(
                      editingTeacher.priceTierPoints,
                      editingTeacher.priceTierLabelZh,
                      editingTeacher.priceTierLabelEn,
                      editingTeacher.priceTierIcon
                    )
                  : '—'
              }}
            </div>
          </div>
        </div>

        <div v-if="viewMode === 'admin'">
          <DreamDrawerSelect
            v-model="teacherForm.monitorProfileId"
            :label="t('staff.attributionMonitor')"
            :placeholder="t('staff.selectMonitor')"
            :error="fieldErrors.monitorProfileId"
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
          <h2 class="text-[14px] font-bold text-slate-900">
            {{ t('staff.sectionBilingualIntro') }}
          </h2>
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
              fieldErrors.introZh
                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
            ]"
          ></textarea>
          <p v-if="fieldErrors.introZh" class="px-0.5 text-[12px] font-medium text-rose-600">
            {{ fieldErrors.introZh }}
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
              fieldErrors.introEn
                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-500 focus:ring-rose-500/15'
                : 'border-slate-200 focus:border-indigo-500 focus:ring-indigo-500/15',
            ]"
          ></textarea>
          <p v-if="fieldErrors.introEn" class="px-0.5 text-[12px] font-medium text-rose-600">
            {{ fieldErrors.introEn }}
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
          <h2 class="text-[14px] font-bold text-slate-900">
            {{ t('staff.sectionMediaProfile') }}
          </h2>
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
          <p v-if="fieldErrors.photoKey" class="text-[12px] font-medium text-rose-600">
            {{ fieldErrors.photoKey }}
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
          <div
            v-if="videoPreviewUrl"
            class="overflow-hidden rounded-xl border border-slate-200 bg-black"
          >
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
              type="button"
              :disabled="uploadingVideo"
              @click="removeVideo"
            >
              {{ t('staff.removeVideo') }}
            </DreamButton>
          </div>
          <p class="text-[12px] text-slate-600" data-testid="teacher-video-iphone-hint">
            {{ t('staff.videoIphoneHint') }}
          </p>
          <p v-if="fieldErrors.videoKey" class="text-[12px] font-medium text-rose-600">
            {{ fieldErrors.videoKey }}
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
          <p v-if="fieldErrors.classinQrKey" class="text-[12px] font-medium text-rose-600">
            {{ fieldErrors.classinQrKey }}
          </p>
        </div>
      </DreamCard>

      <!-- Sticky Bottom CTA Bar -->
      <div class="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div class="mx-auto flex max-w-2xl gap-2.5">
          <DreamButton variant="secondary" type="button" class="flex-1" @click="handleCancel">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            type="submit"
            class="flex-[2]"
            data-testid="teacher-form-submit-btn"
            :disabled="saving || uploadingPhoto || uploadingQr || uploadingVideo"
            :loading="saving"
          >
            {{ saving ? t('common.saving') : t('common.save') }}
          </DreamButton>
        </div>
      </div>
    </form>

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

    <!-- Delete Inactive Teacher Confirmation Modal -->
    <DreamModal
      v-model:visible="showDeleteInactiveConfirm"
      :title="t('staff.deleteInactiveConfirmTitle')"
      :error-message="deleteInactiveError"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{
          t('staff.deleteInactiveConfirmDesc', {
            name: editingTeacher?.displayName || teacherForm.displayName,
          })
        }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="showDeleteInactiveConfirm = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :disabled="deletingInactive"
          :loading="deletingInactive"
          @click="handleDeleteInactiveTeacher"
        >
          {{ t('staff.deleteInactiveTeacherBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Unsaved Changes Guard Modal -->
    <DreamModal v-model:visible="showLeaveModal" :title="t('unsavedChanges.title')">
      <p class="text-[14px] leading-relaxed text-slate-700">
        {{ t('unsavedChanges.description') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" @click="cancelLeave">
          {{ t('unsavedChanges.stayBtn') }}
        </DreamButton>
        <DreamButton variant="danger" @click="confirmLeave">
          {{ t('unsavedChanges.leaveBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </div>
</template>

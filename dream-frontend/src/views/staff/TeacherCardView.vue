<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="mx-auto w-full max-w-[640px] space-y-3 px-4 py-3 pb-10">
    <!-- Loading Skeleton -->
    <div v-if="loading" class="space-y-3" data-testid="teacher-card-loading">
      <DreamCard variant="neutral" padding="p-4">
        <div class="flex items-start gap-3.5 animate-pulse">
          <div class="h-16 w-16 shrink-0 rounded-full bg-slate-200" />
          <div class="flex-1 space-y-2 py-1">
            <div class="h-5 w-40 rounded bg-slate-200" />
            <div class="h-3.5 w-32 rounded bg-slate-200" />
            <div class="h-3.5 w-24 rounded bg-slate-200" />
          </div>
        </div>
      </DreamCard>
      <DreamCard variant="neutral" padding="p-4">
        <div class="space-y-2.5 animate-pulse">
          <div class="h-4 w-28 rounded bg-slate-200" />
          <div class="grid grid-cols-2 gap-2">
            <div class="aspect-square rounded-xl bg-slate-200" />
            <div class="aspect-square rounded-xl bg-slate-200" />
          </div>
        </div>
      </DreamCard>
    </div>

    <!-- Error State -->
    <DreamCard v-else-if="errorMessage" variant="rose" padding="p-4 space-y-3" data-testid="teacher-card-error">
      <div class="flex items-start gap-2.5">
        <t-icon name="error-circle" size="18px" class="mt-0.5 shrink-0 text-rose-600" />
        <div class="min-w-0 flex-1 space-y-1">
          <p class="text-[14px] font-bold text-rose-800">{{ t('staff.cardLoadError') }}</p>
          <p class="text-[12px] font-medium text-rose-700">{{ errorMessage }}</p>
        </div>
      </div>
      <DreamButton variant="secondary" @click="loadProfile">
        {{ t('common.retry') }}
      </DreamButton>
    </DreamCard>

    <!-- Teacher Card Content -->
    <template v-else-if="profile">
      <!-- Identity Header Card -->
      <DreamCard variant="neutral" padding="p-4">
        <div class="flex items-start gap-3.5">
          <button
            v-if="primaryPhotoUrl"
            type="button"
            class="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-slate-200 bg-white transition hover:border-indigo-400"
            :aria-label="t('common.clickToZoom')"
            @click="openSinglePreview(primaryPhotoUrl, profile.displayName)"
          >
            <img
              :src="primaryPhotoUrl"
              :alt="profile.displayName"
              class="h-full w-full object-cover"
            />
          </button>
          <div
            v-else
            class="grid h-16 w-16 shrink-0 place-items-center rounded-full border border-indigo-200 bg-indigo-50 text-[20px] font-bold text-indigo-700"
          >
            {{ avatarInitial }}
          </div>

          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="flex flex-wrap items-center gap-1.5">
              <h1 class="truncate text-[18px] font-bold tracking-tight text-slate-900">
                {{ profile.displayName }}
              </h1>
              <span
                :class="[
                  'shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold',
                  statusBadgeClass(profile.status),
                ]"
              >
                {{ statusLabel(profile.status) }}
              </span>
              <span
                v-if="priceTierLabel"
                class="shrink-0 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
              >
                {{ priceTierLabel }}
              </span>
            </div>

            <div
              v-if="pendingPriceText"
              class="text-[12px] font-semibold text-amber-800"
            >
              {{ pendingPriceText }}
            </div>

            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-medium text-slate-600">
              <span v-if="profile.nationalityTimezone" class="inline-flex items-center gap-1">
                <t-icon name="time" size="13px" />
                <span>{{ profile.nationalityTimezone }}</span>
              </span>
              <span
                :class="[
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                  profile.monitor
                    ? 'border-slate-200 bg-white text-slate-700'
                    : 'border-amber-200 bg-amber-50 text-amber-800',
                ]"
              >
                <t-icon name="user" size="12px" />
                <span>
                  {{
                    profile.monitor
                      ? t('staff.monitorLabel', { name: profile.monitor.displayName })
                      : t('staff.unboundMonitor')
                  }}
                </span>
              </span>
            </div>
          </div>
        </div>
      </DreamCard>

      <!-- Gallery Photos -->
      <DreamCard variant="neutral" padding="p-4 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-[15px] font-bold text-slate-900">{{ t('staff.gallerySectionTitle') }}</h2>
          <span v-if="galleryUrls.length > 0" class="text-[12px] font-medium text-slate-600">
            {{ galleryUrls.length }}
          </span>
        </div>
        <div v-if="galleryUrls.length > 0" class="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <button
            v-for="(url, idx) in galleryUrls"
            :key="`${url}-${idx}`"
            type="button"
            class="relative aspect-square overflow-hidden rounded-xl border border-slate-200 bg-white transition hover:border-indigo-400"
            :aria-label="t('common.clickToZoom')"
            @click="openGalleryPreview(idx)"
          >
            <img :src="url" :alt="profile.displayName" class="h-full w-full object-cover" />
          </button>
        </div>
        <div
          v-else
          class="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-[12px] font-medium text-slate-600"
        >
          {{ t('staff.noPhotosPlaceholder') }}
        </div>
      </DreamCard>

      <!-- Bilingual Teaching Intro -->
      <DreamCard variant="neutral" padding="p-4 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-[15px] font-bold text-slate-900">{{ t('staff.introSectionTitle') }}</h2>
          <DreamFilterPills
            v-model="introLang"
            :options="introLangOptions"
            size="sm"
          />
        </div>
        <p
          v-if="activeIntroText"
          class="whitespace-pre-line text-[14px] font-medium leading-relaxed text-slate-700"
        >
          {{ activeIntroText }}
        </p>
        <p
          v-else
          class="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-3 text-[12px] font-medium text-slate-600"
        >
          {{ t('staff.noIntroPlaceholder') }}
        </p>
      </DreamCard>

      <!-- Intro Video -->
      <DreamCard variant="neutral" padding="p-4 space-y-2.5">
        <h2 class="text-[15px] font-bold text-slate-900">{{ t('staff.introVideoTitle') }}</h2>
        <div v-if="profile.videoUrl" class="overflow-hidden rounded-xl border border-slate-200 bg-black">
          <video
            controls
            playsinline
            preload="metadata"
            class="aspect-video w-full"
            :src="profile.videoUrl"
          />
        </div>
        <div
          v-else
          class="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-[12px] font-medium text-slate-600"
        >
          {{ t('staff.noVideoPlaceholder') }}
        </div>
      </DreamCard>

      <!-- ClassIn QR Code -->
      <DreamCard variant="neutral" padding="p-4 space-y-2.5">
        <h2 class="text-[15px] font-bold text-slate-900">{{ t('staff.classinQrLabel') }}</h2>
        <div v-if="profile.classinQrKey" class="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
          <div class="flex min-w-0 items-center gap-2.5">
            <span class="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700">
              <t-icon name="qrcode" size="20px" />
            </span>
            <div class="min-w-0">
              <div class="truncate text-[13px] font-bold text-slate-800">
                {{ t('staff.classinQrUploaded') }}
              </div>
              <div class="truncate text-[12px] font-medium text-slate-600">
                {{ profile.displayName }}
              </div>
            </div>
          </div>
          <DreamButton variant="compact-pill" tone="indigo" @click="openClassinQrPreview">
            {{ t('staff.viewClassinQr') }}
          </DreamButton>
        </div>
        <div
          v-else
          class="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-4 text-center text-[12px] font-medium text-slate-600"
        >
          {{ t('staff.classinQrPending') }}
        </div>
      </DreamCard>

      <!-- Sticky Read-Only Notice Bar -->
      <div class="sticky bottom-3 z-10">
        <DreamCard variant="indigo-info" padding="p-3.5">
          <div class="flex items-start gap-2">
            <t-icon name="info-circle" size="16px" class="mt-0.5 shrink-0 text-indigo-700" />
            <p class="text-[12px] font-medium leading-relaxed text-indigo-900">
              {{ t('staff.readonlyCardNotice') }}
            </p>
          </div>
        </DreamCard>
      </div>
    </template>

    <DreamImagePreviewModal
      v-model:visible="imagePreview.visible"
      :src="imagePreview.src"
      :images="imagePreview.images"
      :initial-index="imagePreview.initialIndex"
      :title="imagePreview.title"
      :subtitle="imagePreview.subtitle"
      :loading="imagePreview.loading"
      :error-message="imagePreview.errorMessage"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import { getMyTeacherProfile, type TeacherSelfProfileDto } from '../../api/staff';
import { getPrivateReadUrl } from '../../api/file';
import { resolveApiErrorMessage } from '../../utils/apiError';
import {
  DreamButton,
  DreamCard,
  DreamFilterPills,
  DreamImagePreviewModal,
} from '../../components/ui';

const { t, locale } = useI18n();

const loading = ref(false);
const errorMessage = ref('');
const profile = ref<TeacherSelfProfileDto | null>(null);
const introLang = ref<string>(locale.value === 'en-US' ? 'en' : 'zh');

let previewToken = 0;
const imagePreview = ref({
  visible: false,
  src: '',
  images: [] as string[],
  initialIndex: 0,
  title: '',
  subtitle: '',
  loading: false,
  errorMessage: '',
});

const introLangOptions = computed(() => [
  { value: 'zh', label: t('staff.introZhTab') },
  { value: 'en', label: t('staff.introEnTab') },
]);

const avatarInitial = computed(() => {
  const name = profile.value?.displayName?.trim() || 'T';
  return name.slice(0, 1).toUpperCase();
});

const galleryUrls = computed<string[]>(() => {
  if (!profile.value) return [];
  const sorted = [...(profile.value.galleryPhotos ?? [])].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  );
  const urls = sorted.map((item) => item.url || '').filter((url) => url.length > 0);
  if (urls.length === 0 && profile.value.photoUrl) {
    return [profile.value.photoUrl];
  }
  return urls;
});

const primaryPhotoUrl = computed(
  () => profile.value?.photoUrl || galleryUrls.value[0] || ''
);

const priceTierLabel = computed(() => {
  const p = profile.value;
  if (!p) return '';
  if (locale.value === 'en-US') {
    return p.priceTierLabelEn || (p.priceTierPoints ? `${p.priceTierPoints} Pts` : '');
  }
  return p.priceTierLabelZh || (p.priceTierPoints ? `${p.priceTierPoints} 积分` : '');
});

const pendingPriceText = computed(() => {
  const pending = profile.value?.pendingPriceSchedule;
  if (!pending) return '';
  const tierText =
    locale.value === 'en-US'
      ? pending.toPriceTierLabelEn || (pending.toPriceTierPoints ? `${pending.toPriceTierPoints} Pts` : '')
      : pending.toPriceTierLabelZh || (pending.toPriceTierPoints ? `${pending.toPriceTierPoints} 积分` : '');
  if (!tierText) return '';
  return `${t('staff.pendingPriceLabel')}: ${tierText} (${pending.effectiveDate} ${t('staff.effectiveDateSuffix')})`;
});

const activeIntroText = computed(() => {
  if (!profile.value) return '';
  return introLang.value === 'en'
    ? (profile.value.introEn || '').trim()
    : (profile.value.introZh || '').trim();
});

function statusBadgeClass(status: string): string {
  if (status === 'ACTIVE') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (status === 'PENDING_BIND') return 'border-sky-200 bg-sky-50 text-sky-700';
  if (status === 'RESIGNING' || status === 'PENDING_RESIGN') {
    return 'border-amber-300 bg-amber-100 text-amber-900';
  }
  return 'border-slate-200 bg-slate-100 text-slate-600';
}

function statusLabel(status: string): string {
  if (status === 'ACTIVE') return t('staff.statusActive');
  if (status === 'PENDING_BIND') return t('staff.statusPendingBind');
  if (status === 'RESIGNING' || status === 'PENDING_RESIGN') return t('staff.statusResigning');
  if (status === 'RESIGNED') return t('staff.statusResigned');
  return status;
}

function openSinglePreview(url: string, title: string): void {
  if (!url) return;
  previewToken += 1;
  imagePreview.value = {
    visible: true,
    src: url,
    images: [url],
    initialIndex: 0,
    title,
    subtitle: '',
    loading: false,
    errorMessage: '',
  };
}

function openGalleryPreview(initialIndex: number): void {
  if (!profile.value || galleryUrls.value.length === 0) return;
  previewToken += 1;
  imagePreview.value = {
    visible: true,
    src: '',
    images: galleryUrls.value,
    initialIndex: Math.min(Math.max(0, initialIndex), galleryUrls.value.length - 1),
    title: profile.value.displayName,
    subtitle: '',
    loading: false,
    errorMessage: '',
  };
}

async function openClassinQrPreview(): Promise<void> {
  if (!profile.value?.classinQrKey) return;
  previewToken += 1;
  const currentToken = previewToken;
  imagePreview.value = {
    visible: true,
    src: '',
    images: [],
    initialIndex: 0,
    title: t('staff.viewClassinQr'),
    subtitle: profile.value.displayName,
    loading: true,
    errorMessage: '',
  };
  try {
    const res = await getPrivateReadUrl({
      key: profile.value.classinQrKey,
      resourceType: 'teacher_classin_qr',
      resourceId: profile.value.id,
    });
    if (currentToken !== previewToken || !imagePreview.value.visible) return;
    imagePreview.value.src = res.readUrl;
  } catch (err: unknown) {
    if (currentToken !== previewToken || !imagePreview.value.visible) return;
    const errData = (err as { response?: { data?: unknown } })?.response?.data;
    imagePreview.value.errorMessage = resolveApiErrorMessage(
      errData,
      undefined,
      err instanceof Error ? err.message : t('common.loadFailed')
    );
  } finally {
    if (currentToken === previewToken) {
      imagePreview.value.loading = false;
    }
  }
}

async function loadProfile(): Promise<void> {
  loading.value = true;
  errorMessage.value = '';
  try {
    profile.value = await getMyTeacherProfile();
  } catch (err: unknown) {
    const errData = (err as { response?: { data?: unknown } })?.response?.data;
    errorMessage.value = resolveApiErrorMessage(
      errData,
      undefined,
      err instanceof Error ? err.message : t('staff.cardLoadError')
    );
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void loadProfile();
});
</script>

<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <div>
    <!-- Primary Locked Guide Modal -->
    <DreamModal
      :visible="gateStore.modalOpen"
      :title="t('parentBrowseGate.lockedTitle')"
      data-testid="parent-browse-locked-modal"
      @update:visible="handleLockedVisibleChange"
      @close="gateStore.closeLockedModal()"
    >
      <div class="space-y-3">
        <p class="text-[14px] leading-relaxed text-slate-700">
          {{ t('parentBrowseGate.lockedDescription') }}
        </p>

        <div
          v-if="!hasMonitorContact"
          data-testid="parent-browse-no-monitor-fallback"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[12px] leading-relaxed text-slate-600"
        >
          {{ t('parentBrowseGate.noMonitorFallback') }}
        </div>

        <div class="flex flex-col gap-2 pt-1">
          <DreamButton
            variant="primary"
            tone="indigo"
            block
            data-testid="parent-browse-manage-children-btn"
            @click="goTo('/parent/students')"
          >
            {{ t('parentBrowseGate.manageChildrenAction') }}
          </DreamButton>

          <DreamButton
            variant="secondary"
            block
            data-testid="parent-browse-view-orders-btn"
            @click="goTo('/parent/orders')"
          >
            {{ t('parentBrowseGate.viewOrdersAction') }}
          </DreamButton>

          <DreamButton
            v-if="hasMonitorContact"
            variant="secondary"
            block
            data-testid="parent-browse-contact-monitor-btn"
            @click="gateStore.openMonitorContactQr()"
          >
            {{ t('parentBrowseGate.contactMonitorAction') }}
          </DreamButton>

          <DreamButton
            variant="text-link"
            block
            data-testid="parent-browse-got-it-btn"
            @click="gateStore.closeLockedModal()"
          >
            {{ t('parentBrowseGate.gotIt') }}
          </DreamButton>
        </div>
      </div>
    </DreamModal>

    <!-- Secondary Monitor WeChat QR Modal -->
    <DreamModal
      :visible="gateStore.qrModalOpen"
      :title="t('parentBrowseGate.contactMonitorAction')"
      :subtitle="gateStore.activeMonitorContact?.monitorDisplayName || undefined"
      data-testid="parent-browse-monitor-qr-modal"
      @update:visible="handleQrVisibleChange"
      @close="gateStore.closeQrModal()"
    >
      <div class="space-y-3">
        <div
          v-if="gateStore.qrLoading"
          data-testid="parent-browse-qr-loading"
          class="py-6 text-center text-[13px] font-medium text-slate-600"
        >
          {{ t('common.loading') }}
        </div>

        <div
          v-else-if="gateStore.qrError"
          data-testid="parent-browse-qr-error"
          role="alert"
          class="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-center text-[13px] font-medium text-rose-700"
        >
          <p>{{ gateStore.qrError }}</p>
          <DreamButton variant="secondary" @click="gateStore.loadMonitorQr()">
            {{ t('common.retry') }}
          </DreamButton>
        </div>

        <div v-else-if="gateStore.qrReadUrl" class="flex justify-center">
          <img
            :src="gateStore.qrReadUrl"
            :alt="t('parentBrowseGate.contactMonitorAction')"
            data-testid="parent-browse-qr-image"
            class="w-full max-w-[260px] rounded-xl border border-slate-200 bg-white object-contain"
          />
        </div>
      </div>
    </DreamModal>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';
import { useParentBrowseGateStore } from '../../stores/parentBrowseGate';
import { DreamButton, DreamModal } from '../ui';

const { t } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const gateStore = useParentBrowseGateStore();

const hasMonitorContact = computed(() =>
  Boolean(
    authStore.parentBrowseAccess?.monitorContact?.monitorWechatQrKey &&
      authStore.parentBrowseAccess?.monitorContact?.monitorProfileId
  )
);

function handleLockedVisibleChange(visible: boolean): void {
  if (!visible) {
    gateStore.closeLockedModal();
  }
}

function handleQrVisibleChange(visible: boolean): void {
  if (!visible) {
    gateStore.closeQrModal();
  }
}

function goTo(path: string): void {
  gateStore.closeLockedModal();
  void router.push(path);
}
</script>

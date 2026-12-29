/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Router } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import type { ParentBrowseMonitorContactDto } from '../api/auth';
import { getPrivateReadUrl } from '../api/file';
import { i18n } from '../i18n';
import { useAuthStore } from './auth';

function resolveNetworkRetryText(): string {
  if (i18n.global.te('errors.NETWORK_ERROR')) {
    return i18n.global.t('errors.NETWORK_ERROR');
  }
  return i18n.global.t('parentBrowseGate.networkRetry');
}

export const useParentBrowseGateStore = defineStore('parentBrowseGate', () => {
  const modalOpen = ref(false);
  const checking = ref(false);
  const qrModalOpen = ref(false);
  const activeMonitorContact = ref<ParentBrowseMonitorContactDto | null>(null);
  const qrReadUrl = ref('');
  const qrLoading = ref(false);
  const qrError = ref('');

  let qrRequestToken = 0;

  function openLockedModal(): void {
    modalOpen.value = true;
  }

  function closeLockedModal(): void {
    modalOpen.value = false;
  }

  async function loadMonitorQr(): Promise<void> {
    const contact = activeMonitorContact.value;
    if (!contact?.monitorWechatQrKey || !contact.monitorProfileId) {
      return;
    }
    const token = (qrRequestToken += 1);
    qrLoading.value = true;
    qrError.value = '';
    qrReadUrl.value = '';
    try {
      const res = await getPrivateReadUrl({
        key: contact.monitorWechatQrKey,
        resourceType: 'monitor_wechat_qr',
        resourceId: contact.monitorProfileId,
      });
      if (token !== qrRequestToken) return;
      qrReadUrl.value = res.readUrl;
    } catch {
      if (token !== qrRequestToken) return;
      qrError.value = i18n.global.t('common.loadFailed');
    } finally {
      if (token === qrRequestToken) {
        qrLoading.value = false;
      }
    }
  }

  async function openMonitorContactQr(): Promise<void> {
    const authStore = useAuthStore();
    const contact = authStore.parentBrowseAccess?.monitorContact ?? null;
    if (!contact?.monitorWechatQrKey || !contact.monitorProfileId) {
      return;
    }
    activeMonitorContact.value = contact;
    modalOpen.value = false;
    qrModalOpen.value = true;
    await loadMonitorQr();
  }

  function closeQrModal(): void {
    qrRequestToken += 1;
    qrModalOpen.value = false;
    qrLoading.value = false;
    qrReadUrl.value = '';
    qrError.value = '';
    activeMonitorContact.value = null;
  }

  async function requestBrowseAction(
    onAllowed: () => void | Promise<void>
  ): Promise<boolean> {
    const authStore = useAuthStore();
    if (authStore.canBrowseParentHall) {
      await onAllowed();
      return true;
    }
    if (checking.value) {
      return false;
    }
    checking.value = true;
    try {
      await authStore.fetchDreamContext();
      if (authStore.dreamContextStatus === 'error') {
        Toast({
          message: resolveNetworkRetryText(),
          theme: 'warning',
        });
        return false;
      }
      if (authStore.canBrowseParentHall) {
        await onAllowed();
        return true;
      }
      openLockedModal();
      return false;
    } finally {
      checking.value = false;
    }
  }

  async function requestBrowseNavigation(
    router: Router,
    targetPath: string
  ): Promise<boolean> {
    return requestBrowseAction(async () => {
      await router.push(targetPath);
    });
  }

  return {
    modalOpen,
    checking,
    qrModalOpen,
    activeMonitorContact,
    qrReadUrl,
    qrLoading,
    qrError,
    openLockedModal,
    closeLockedModal,
    openMonitorContactQr,
    loadMonitorQr,
    closeQrModal,
    requestBrowseAction,
    requestBrowseNavigation,
  };
});

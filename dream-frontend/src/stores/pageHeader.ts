/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { WorkspaceTabKey } from '../components/workspace/workspaceNav';

export interface PageHeaderRightAction {
  label: string;
  icon?: string;
  onClick: () => void;
}

export interface PageHeaderOverride {
  title?: string;
  subtitle?: string;
  backLabel?: string;
  showBack?: boolean;
  hideBottomTabs?: boolean;
  activeTab?: WorkspaceTabKey;
  rightBadge?: string;
  rightAction?: PageHeaderRightAction | null;
  helpKey?: string | null;
  onBack?: () => void;
}

export const usePageHeaderStore = defineStore('pageHeader', () => {
  const override = ref<PageHeaderOverride | null>(null);

  function setOverride(next: PageHeaderOverride) {
    override.value = next;
  }

  function reset() {
    override.value = null;
  }

  return {
    override,
    setOverride,
    reset,
  };
});

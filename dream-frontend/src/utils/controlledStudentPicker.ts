/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { computed, ref, type Ref } from 'vue';
import type { DreamSelectOption } from '../components/ui/uiTokens';
import {
  getStudentOrderVerificationSummary,
  type StudentOrderVerificationSummaryDto,
} from '../api/orders';
import { parseApiFormError } from './apiError';

export interface ControlledStudentPickerMessages {
  emptyDynamicGuide: string;
  minLengthHint: string;
  noMatchText: string;
}

export interface ControlledStudentPickerDeps {
  dynamicOptions: Ref<DreamSelectOption[]>;
  fetchCandidates: (q: string) => Promise<DreamSelectOption[]>;
  fetchVerification?: (studentId: string) => Promise<StudentOrderVerificationSummaryDto>;
  minLength?: number;
  debounceMs?: number;
  messages: ControlledStudentPickerMessages;
}

export interface SelectedStudentCache {
  value: string;
  label: string;
  status?: 'ACTIVE' | 'UNBOUND';
}

export function createControlledStudentPicker(deps: ControlledStudentPickerDeps) {
  const minLength = deps.minLength ?? 3;
  const debounceMs = deps.debounceMs ?? 300;
  const verifyFn = deps.fetchVerification ?? getStudentOrderVerificationSummary;

  const searchQuery = ref('');
  const remoteOptions = ref<DreamSelectOption[]>([]);
  const searchLoading = ref(false);
  const searchHint = ref('');
  const selectedOptionCache = ref<SelectedStudentCache | null>(null);
  const verificationSummary = ref<StudentOrderVerificationSummaryDto | null>(null);
  const verificationLoading = ref(false);
  const verificationError = ref('');

  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let requestSeq = 0;
  let verifySeq = 0;

  function clearDebounceTimer(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  const activeOptions = computed<DreamSelectOption[]>(() => {
    const trimmed = searchQuery.value.trim();
    if (trimmed.length === 0) {
      return deps.dynamicOptions.value;
    }
    if (trimmed.length < minLength) {
      return [];
    }
    return remoteOptions.value;
  });

  const selectedLabel = computed<string>(() => selectedOptionCache.value?.label || '');

  const emptyText = computed<string>(() => {
    const trimmed = searchQuery.value.trim();
    if (trimmed.length === 0) {
      return deps.messages.emptyDynamicGuide;
    }
    if (trimmed.length < minLength) {
      return deps.messages.minLengthHint;
    }
    return deps.messages.noMatchText;
  });

  function handleSearchChange(q: string): void {
    searchQuery.value = q;
    clearDebounceTimer();
    requestSeq += 1;
    const seq = requestSeq;
    const trimmed = q.trim();

    if (trimmed.length === 0) {
      remoteOptions.value = [];
      searchLoading.value = false;
      searchHint.value = '';
      return;
    }

    if (trimmed.length < minLength) {
      remoteOptions.value = [];
      searchLoading.value = false;
      searchHint.value = deps.messages.minLengthHint;
      return;
    }

    searchHint.value = '';
    searchLoading.value = true;
    debounceTimer = setTimeout(async () => {
      debounceTimer = null;
      try {
        const items = await deps.fetchCandidates(trimmed);
        if (seq !== requestSeq) return;
        remoteOptions.value = items.slice(0, 10);
      } catch {
        if (seq !== requestSeq) return;
        remoteOptions.value = [];
      } finally {
        if (seq === requestSeq) {
          searchLoading.value = false;
        }
      }
    }, debounceMs);
  }

  async function handleSelectStudent(
    studentId: string,
    optionMeta?: { label?: string; status?: 'ACTIVE' | 'UNBOUND' }
  ): Promise<void> {
    verifySeq += 1;
    const seq = verifySeq;

    if (!studentId) {
      selectedOptionCache.value = null;
      verificationSummary.value = null;
      verificationLoading.value = false;
      verificationError.value = '';
      return;
    }

    const fallbackLabel =
      optionMeta?.label ??
      remoteOptions.value.find((opt) => opt.value === studentId)?.label ??
      deps.dynamicOptions.value.find((opt) => opt.value === studentId)?.label ??
      (selectedOptionCache.value?.value === studentId ? selectedOptionCache.value.label : '');
    const initialStatus =
      optionMeta?.status ??
      (selectedOptionCache.value?.value === studentId ? selectedOptionCache.value.status : undefined);

    selectedOptionCache.value = {
      value: studentId,
      label: fallbackLabel,
      status: initialStatus,
    };
    verificationLoading.value = true;
    verificationError.value = '';
    verificationSummary.value = null;

    try {
      const summary = await verifyFn(studentId);
      if (seq !== verifySeq) return;
      verificationSummary.value = summary;
      selectedOptionCache.value = {
        value: studentId,
        label: summary.nickname || fallbackLabel,
        status: summary.status,
      };
    } catch (err: unknown) {
      if (seq !== verifySeq) return;
      verificationSummary.value = null;
      verificationError.value = parseApiFormError(err).summary;
    } finally {
      if (seq === verifySeq) {
        verificationLoading.value = false;
      }
    }
  }

  function reset(): void {
    clearDebounceTimer();
    requestSeq += 1;
    verifySeq += 1;
    searchQuery.value = '';
    remoteOptions.value = [];
    searchLoading.value = false;
    searchHint.value = '';
    selectedOptionCache.value = null;
    verificationSummary.value = null;
    verificationLoading.value = false;
    verificationError.value = '';
  }

  return {
    searchQuery,
    remoteOptions,
    searchLoading,
    searchHint,
    selectedOptionCache,
    selectedLabel,
    activeOptions,
    emptyText,
    verificationSummary,
    verificationLoading,
    verificationError,
    handleSearchChange,
    handleSelectStudent,
    reset,
  };
}

/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { ref } from 'vue';
import { createControlledStudentPicker } from '../src/utils/controlledStudentPicker';
import type { DreamSelectOption } from '../src/components/ui/uiTokens';
import type { StudentOrderVerificationSummaryDto } from '../src/api/orders';
import i18n, { setLocale } from '../src/i18n';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('M2A Controlled Student Search & Verification UI Contracts', () => {
  const ordersViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/orders/OrdersView.vue'),
    'utf8'
  );
  const calendarViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
    'utf8'
  );
  const verificationCardSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/components/orders/StudentVerificationCard.vue'),
    'utf8'
  );
  const drawerSelectSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/components/ui/DreamDrawerSelect.vue'),
    'utf8'
  );
  const ordersApiSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/api/orders.ts'),
    'utf8'
  );
  const schedulingApiSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/api/scheduling.ts'),
    'utf8'
  );

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('createControlledStudentPicker', () => {
    const defaultMessages = {
      emptyDynamicGuide: '暂无关联学员，请输入至少 3 个字符搜索',
      minLengthHint: '请至少输入 3 个英文字符搜索规范英文名',
      noMatchText: '未找到匹配的学员',
    };

    it('returns dynamicOptions without school-wide fallback when query is empty and provides empty guide', () => {
      const dynamicOptions = ref<DreamSelectOption[]>([]);
      const fetchCandidates = jest.fn(async () => []);
      const picker = createControlledStudentPicker({
        dynamicOptions,
        fetchCandidates,
        messages: defaultMessages,
      });

      expect(picker.activeOptions.value).toEqual([]);
      expect(picker.emptyText.value).toBe(defaultMessages.emptyDynamicGuide);
      expect(picker.searchHint.value).toBe('');
      expect(fetchCandidates).not.toHaveBeenCalled();

      dynamicOptions.value = [{ value: 'stu_00000001', label: 'AliceZ12' }];
      expect(picker.activeOptions.value).toEqual([{ value: 'stu_00000001', label: 'AliceZ12' }]);
    });

    it('does not trigger remote fetch for 1-2 char queries and shows minLength hint', () => {
      const dynamicOptions = ref<DreamSelectOption[]>([
        { value: 'stu_00000001', label: 'AliceZ12' },
      ]);
      const fetchCandidates = jest.fn(async () => [
        { value: 'stu_00000002', label: 'BobL10' },
      ]);
      const picker = createControlledStudentPicker({
        dynamicOptions,
        fetchCandidates,
        messages: defaultMessages,
      });

      picker.handleSearchChange('A');
      jest.advanceTimersByTime(350);
      expect(fetchCandidates).not.toHaveBeenCalled();
      expect(picker.activeOptions.value).toEqual([]);
      expect(picker.searchHint.value).toBe(defaultMessages.minLengthHint);
      expect(picker.searchLoading.value).toBe(false);

      picker.handleSearchChange('Al');
      jest.advanceTimersByTime(350);
      expect(fetchCandidates).not.toHaveBeenCalled();
      expect(picker.activeOptions.value).toEqual([]);
      expect(picker.searchHint.value).toBe(defaultMessages.minLengthHint);
    });

    it('debounces >=3 char queries by 300ms, truncates to 10 items, and discards out-of-order stale responses', async () => {
      const dynamicOptions = ref<DreamSelectOption[]>([]);
      const firstDeferred = createDeferred<DreamSelectOption[]>();
      const secondDeferred = createDeferred<DreamSelectOption[]>();
      const fetchCandidates = jest
        .fn<Promise<DreamSelectOption[]>, [string]>()
        .mockReturnValueOnce(firstDeferred.promise)
        .mockReturnValueOnce(secondDeferred.promise);

      const picker = createControlledStudentPicker({
        dynamicOptions,
        fetchCandidates,
        messages: defaultMessages,
      });

      picker.handleSearchChange('Ali');
      expect(picker.searchLoading.value).toBe(true);
      expect(fetchCandidates).not.toHaveBeenCalled();

      jest.advanceTimersByTime(300);
      expect(fetchCandidates).toHaveBeenCalledTimes(1);
      expect(fetchCandidates).toHaveBeenCalledWith('Ali');

      // Trigger a newer query before the first resolves
      picker.handleSearchChange('Alic');
      jest.advanceTimersByTime(300);
      expect(fetchCandidates).toHaveBeenCalledTimes(2);
      expect(fetchCandidates).toHaveBeenLastCalledWith('Alic');

      // Newer response resolves first with 12 items -> truncated to 10
      const twelveItems = Array.from({ length: 12 }, (_, idx) => ({
        value: `stu_new_${idx}`,
        label: `AliceN${idx}`,
      }));
      secondDeferred.resolve(twelveItems);
      await Promise.resolve();
      await Promise.resolve();

      expect(picker.searchLoading.value).toBe(false);
      expect(picker.activeOptions.value).toHaveLength(10);
      expect(picker.activeOptions.value[0]?.value).toBe('stu_new_0');

      // Stale response resolves late -> must be discarded
      firstDeferred.resolve([{ value: 'stu_stale_1', label: 'AliOld1' }]);
      await Promise.resolve();
      await Promise.resolve();

      expect(picker.activeOptions.value).toHaveLength(10);
      expect(picker.activeOptions.value[0]?.value).toBe('stu_new_0');
    });

    it('fetches verification summary on select, caches selectedLabel, and resets cleanly', async () => {
      const dynamicOptions = ref<DreamSelectOption[]>([]);
      const summary: StudentOrderVerificationSummaryDto = {
        studentProfileId: 'stu_00000099',
        nickname: 'MarkL10',
        status: 'UNBOUND',
        contactMask: '****5678',
        lastPaidHolderType: 'MONITOR',
        lastPaidHolderName: 'MonitorGrace',
        isCrossMonitor: true,
      };
      const fetchVerification = jest.fn(async () => summary);
      const picker = createControlledStudentPicker({
        dynamicOptions,
        fetchCandidates: async () => [{ value: 'stu_00000099', label: 'MarkL10' }],
        fetchVerification,
        messages: defaultMessages,
      });

      await picker.handleSelectStudent('stu_00000099', { label: 'MarkL10', status: 'UNBOUND' });

      expect(fetchVerification).toHaveBeenCalledWith('stu_00000099');
      expect(picker.selectedLabel.value).toBe('MarkL10');
      expect(picker.verificationSummary.value).toEqual(summary);
      expect(picker.verificationLoading.value).toBe(false);
      expect(picker.verificationError.value).toBe('');

      picker.reset();
      expect(picker.selectedLabel.value).toBe('');
      expect(picker.verificationSummary.value).toBeNull();
      expect(picker.searchQuery.value).toBe('');
    });
  });

  describe('Source hygiene, Vue gate & i18n contracts', () => {
    it.each([
      ['OrdersView.vue', ordersViewSrc, true],
      ['CalendarView.vue', calendarViewSrc, true],
      ['StudentVerificationCard.vue', verificationCardSrc, false],
      ['DreamDrawerSelect.vue', drawerSelectSrc, false],
    ])(
      '%s satisfies Topee copyright, zero <style>, zero <select>, zero text-slate-400, and view overlay gate',
      (_name, src, isView) => {
        expect(src.split('\n')[0]).toContain(
          '(c) 2024-2026 Topee (https://topee.top). All rights reserved.'
        );
        expect(src).not.toMatch(/<style[\s>]/i);
        expect(src).not.toMatch(/<select(?=[\s>])/i);
        expect(src).not.toContain('text-slate-400');
        expect(src).not.toContain('v-html');
        if (isView) {
          expect(src).not.toContain('fixed inset-0');
        }
      }
    );

    it('mounts StudentVerificationCard and remote-search DreamDrawerSelect in both OrderCreateView and CalendarView', () => {
      const orderCreateSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/views/orders/OrderCreateView.vue'),
        'utf8'
      );
      expect(orderCreateSrc).toContain('StudentVerificationCard');
      expect(orderCreateSrc).toContain('remote-search');
      expect(orderCreateSrc).toContain('selected-label-fallback');
      expect(orderCreateSrc).toContain('searchOrderStudentCandidates');

      expect(calendarViewSrc).toContain('StudentVerificationCard');
      expect(calendarViewSrc).toContain('remote-search');
      expect(calendarViewSrc).toContain('selected-label-fallback');
      expect(calendarViewSrc).toContain('searchSchedulingStudentCandidates');
    });

    it('keeps student candidates and verification summary NetworkOnly with zero l3Cache or localStorage writes', () => {
      expect(ordersApiSrc).toContain('/orders/student-candidates');
      expect(ordersApiSrc).toContain('/orders/students/');
      expect(ordersApiSrc).not.toContain('l3Cache');
      expect(ordersApiSrc).not.toContain('localStorage');

      expect(schedulingApiSrc).toContain('/scheduling/student-candidates');
      expect(schedulingApiSrc).not.toContain('l3Cache');
      expect(schedulingApiSrc).not.toContain('localStorage');
    });

    it('provides complete zh-CN and en-US i18n keys without banned glossary terms', () => {
      const requiredKeys = [
        'orders.studentEmptyGuide',
        'orders.studentSearchMinLength',
        'orders.studentSearchPlaceholder',
        'orders.studentSearchNoMatch',
        'orders.studentSearchLoading',
        'orders.contactLast4Label',
        'orders.lastPaidHolderLabel',
        'orders.lastPaidHolderNone',
        'orders.lastPaidHolderPlatform',
        'orders.crossMonitorReminder',
        'orders.verificationLoading',
        'orders.verificationLoadFailed',
        'calendar.quickBookAvailableLessons',
        'calendar.quickBookSlotConflict',
        'errors.STUDENT_NOT_FOUND',
      ];
      const bannedTerms = ['学生', '点数', '退费单', '课节', '课时'];

      for (const locale of ['zh-CN', 'en-US'] as const) {
        setLocale(locale);
        for (const key of requiredKeys) {
          const val = i18n.global.t(key, { count: 3, holder: 'MonitorA' });
          expect(val).toBeTruthy();
          expect(val).not.toBe(key);
          for (const banned of bannedTerms) {
            expect(val).not.toContain(banned);
          }
        }
      }
    });
  });
});

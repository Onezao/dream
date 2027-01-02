/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createPinia, setActivePinia } from 'pinia';
import i18n, { setLocale } from '../src/i18n';
import {
  countDraftSlots,
  draftSlotsToHoldSlots,
  formatRenewalRemaining,
  groupRenewalHoldsByWeek,
  type RenewalHold,
} from '../src/utils/renewalSchedule';
import { useRenewalDraftStore } from '../src/stores/renewalDraft';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

function hold(overrides: Partial<RenewalHold>): RenewalHold {
  return {
    lessonDate: '2026-12-07',
    slotStartAt: '18:00',
    slotEndAt: '18:30',
    weekIndex: 1,
    weekday: 1,
    startSlot: 36,
    isGroupHold: false,
    ...overrides,
  };
}

describe('M2A renewal edit drawer and parent actions', () => {
  const apiSource = readSource('src/api/orders.ts');
  const ordersViewSource = readSource('src/views/orders/OrdersView.vue');
  const detailViewSource = readSource('src/views/orders/OrderDetailView.vue');
  const drawerSource = readSource('src/components/orders/RenewalOrderEditSheet.vue');
  const storeSource = readSource('src/stores/renewalDraft.ts');

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('exposes the renewal update and parent action APIs with detail DTO fields', () => {
    expect(apiSource).toContain('export async function updateAutoRenewalOrder');
    expect(apiSource).toContain('export async function submitParentRenewalAction');
    expect(apiSource).toContain("method: 'PATCH'");
    expect(apiSource).toContain('/renewal-action');
    expect(apiSource).toMatch(/OrderDetailDto[\s\S]*renewalHolds:/);
    expect(apiSource).toMatch(/OrderDetailDto[\s\S]*permissions:/);
    expect(apiSource).toContain('canEditBilling');
    expect(apiSource).toContain('canEditSchedule');
    expect(apiSource).toContain('canChangeTeacher');
  });

  it('keeps an in-memory renewal draft that only clears for the matching order', () => {
    expect(storeSource).not.toContain('localStorage');
    expect(storeSource).not.toContain('sessionStorage');

    const store = useRenewalDraftStore();
    store.setDraft({
      orderId: 'ord_a',
      teacherProfileId: 'tea_a',
      slots: [{ weekIndex: 1, weekday: 2, startSlot: 36 }],
      selectedCount: 1,
      updatedAt: 123,
    });
    expect(store.draft).toMatchObject({
      orderId: 'ord_a',
      teacherProfileId: 'tea_a',
      selectedCount: 1,
      updatedAt: 123,
    });

    store.clearDraft('ord_b');
    expect(store.draft).not.toBeNull();
    store.clearDraft('ord_a');
    expect(store.draft).toBeNull();

    store.setDraft({
      orderId: 'ord_c',
      teacherProfileId: null,
      slots: [],
      selectedCount: 0,
      updatedAt: 456,
    });
    store.clearDraft();
    expect(store.draft).toBeNull();
  });

  it('groups HOLD rows by week, sorts them, and collapses adjacent group double slots', () => {
    const groups = groupRenewalHoldsByWeek([
      hold({ weekIndex: 3, weekday: 5, startSlot: 40 }),
      hold({ weekIndex: 1, weekday: 2, startSlot: 38 }),
      hold({ weekIndex: 1, weekday: 2, startSlot: 36 }),
      // 1v1 rows stay separate even when adjacent.
      hold({ weekIndex: 1, weekday: 1, startSlot: 36 }),
      hold({ weekIndex: 1, weekday: 1, startSlot: 37 }),
      // Group 60-minute double slot collapses into the earlier row.
      hold({ weekIndex: 2, weekday: 4, startSlot: 30, isGroupHold: true }),
      hold({ weekIndex: 2, weekday: 4, startSlot: 31, isGroupHold: true }),
    ]);

    expect(groups[1].map((item) => [item.weekday, item.startSlot])).toEqual([
      [1, 36],
      [1, 37],
      [2, 36],
      [2, 38],
    ]);
    expect(groups[2].map((item) => item.startSlot)).toEqual([30]);
    expect(groups[3].map((item) => item.startSlot)).toEqual([40]);
    expect(groups[4]).toEqual([]);
  });

  it('sorts draft slots, counts unique selections, and clamps remaining at zero', () => {
    const draft = {
      slots: [
        { weekIndex: 2, weekday: 3, startSlot: 40 },
        { weekIndex: 1, weekday: 1, startSlot: 36 },
        { weekIndex: 2, weekday: 3, startSlot: 40 },
      ],
    };

    expect(draftSlotsToHoldSlots(draft)).toEqual([
      { weekIndex: 1, weekday: 1, startSlot: 36 },
      { weekIndex: 2, weekday: 3, startSlot: 40 },
      { weekIndex: 2, weekday: 3, startSlot: 40 },
    ]);
    expect(countDraftSlots(draft.slots)).toBe(2);
    expect(formatRenewalRemaining(3, 8)).toBe(5);
    expect(formatRenewalRemaining(9, 8)).toBe(0);
    expect(formatRenewalRemaining(-1, 8)).toBe(9);
  });

  it('wires the list edit entry, query watch, and shared drawer', () => {
    expect(ordersViewSource).toContain('route.query.editOrderId');
    expect(ordersViewSource).toContain('router.replace(`/${rolePrefix.value}/orders/${nextId}/edit`)');
    expect(ordersViewSource).toContain('RenewalOrderEditSheet');
    expect(ordersViewSource).toContain('canEditRenewalOrder');
    expect(ordersViewSource).toContain('renewalEditActionLabel');
    expect(ordersViewSource).toContain("t('orders.renewalEditBtn')");
    expect(ordersViewSource).toContain("t('orders.renewalAdjustScheduleBtn')");
    expect(ordersViewSource).toContain("t('orders.renewalCollaboratorBadge')");
    expect(ordersViewSource).not.toContain('<style');
  });

  it('wires the detail edit entry and parent request, decline, and proof actions', () => {
    expect(detailViewSource).toContain('RenewalOrderEditSheet');
    expect(detailViewSource).toContain('submitParentRenewalAction');
    expect(detailViewSource).toContain("action: 'REQUEST_ADJUST'");
    expect(detailViewSource).toContain("action: 'DECLINE_RENEWAL'");
    expect(detailViewSource).toContain('addOrderProofs');
    expect(detailViewSource).toContain('getPresignedUploadUrl');
    expect(detailViewSource).toContain('uploadFileToPresignedUrl');
    expect(detailViewSource).toContain('canUseParentRenewalActions');
    expect(detailViewSource).toContain("'CHANGE_TIME'");
    expect(detailViewSource).toContain("'CHANGE_TEACHER'");
    expect(detailViewSource).toContain("'PAUSE_RENEWAL'");
    expect(detailViewSource).toContain("'CHANGE_LESSON_COUNT'");
    expect(detailViewSource).toContain("'OTHER'");
    expect(detailViewSource).not.toContain('<style');
  });

  it('keeps billing actions away from non-holder collaborator monitors', () => {
    function openingButtonTagFor(source: string, marker: string): string {
      const markerIndex = source.indexOf(marker);
      expect(markerIndex).toBeGreaterThan(-1);
      const start = source.lastIndexOf('<DreamButton', markerIndex);
      const end = source.indexOf('>', markerIndex);
      return source.slice(start, end + 1);
    }

    const voidTag = openingButtonTagFor(ordersViewSource, 'openQuickVoidModal(order)');
    const confirmTag = openingButtonTagFor(
      ordersViewSource,
      'openQuickConfirmModal(order)'
    );
    expect(voidTag).toContain('v-if="isAdmin || isOrderHolder(order)"');
    expect(confirmTag).toContain('v-if="isAdmin || isOrderHolder(order)"');
    expect(ordersViewSource).toContain('v-if="canEditRenewalOrder(order)"');

    expect(detailViewSource).toContain('const canManageOrderBilling = computed(');
    const stickyStart = detailViewSource.indexOf('<!-- Sticky Footer Actions -->');
    const stickySnippet = detailViewSource.slice(stickyStart, stickyStart + 800);
    expect(stickySnippet).toContain(
      "detail && isStaff && detail.order.status === 'PENDING_CONFIRM' && canManageOrderBilling"
    );
    expect(stickySnippet).toContain('openVoidModal');
    expect(stickySnippet).toContain('openConfirmModal');
    expect(detailViewSource).toContain('canManageOrderBilling &&');
    expect(detailViewSource).toContain('!canUseParentRenewalActions');
    expect(detailViewSource).not.toContain('(isParentOnly || canManageOrderBilling)');
    expect(detailViewSource).toContain('v-if="canEditRenewalOrder"');
  });

  it('keeps the drawer on the shared sheet primitive with isolated errors and the PATCH payload', () => {
    expect(drawerSource).toContain('<DreamBottomSheet');
    expect(drawerSource).toContain('parseApiFormError');
    expect(drawerSource).toContain('holdSlots');
    expect(drawerSource).toContain('expectedEditVersion');
    expect(drawerSource).toContain('renewalHolds');
    expect(drawerSource).toContain('renewalDraft');
    expect(drawerSource).toContain('draftSlotsToHoldSlots');
    expect(drawerSource).not.toContain('<style');
  });

  it('wires the renewal reschedule mode into the calendar, footer, board, and store', () => {
    const calendarViewSource = readSource('src/views/calendar/CalendarView.vue');
    const footerSource = readSource('src/components/scheduling/Step2DraftFooter.vue');
    const boardSource = readSource('src/views/scheduling/AvailabilityBoardView.vue');
    const calendarStoreSource = readSource('src/stores/calendar.ts');

    expect(calendarStoreSource).toContain('startRenewalDraft');
    expect(calendarStoreSource).toContain('preloadRenewalHolds');
    expect(calendarStoreSource).toContain('renewalContext');
    expect(calendarStoreSource).toContain('renewalContext.value = null');

    expect(calendarViewSource).toContain('route.query.renewalOrderId');
    expect(calendarViewSource).toContain('useRenewalDraftStore');
    expect(calendarViewSource).toContain('renewalDraftStore.setDraft');
    expect(calendarViewSource).toContain('isRenewalMode');
    // GROUP orders resolve the class lead teacher as the calendar target.
    expect(calendarViewSource).toContain('listClasses()');
    expect(calendarViewSource).toContain('targetTeacherId');

    // The renewal confirm path hands off a draft and must never call the batch API.
    const renewalSubmitStart = calendarViewSource.indexOf('function handleRenewalSubmit');
    const renewalBackStart = calendarViewSource.indexOf(
      'function handleRenewalBack',
      renewalSubmitStart
    );
    expect(renewalSubmitStart).toBeGreaterThan(-1);
    expect(renewalBackStart).toBeGreaterThan(renewalSubmitStart);
    const renewalSubmitBody = calendarViewSource.slice(renewalSubmitStart, renewalBackStart);
    expect(renewalSubmitBody).not.toContain('submitSchedulingBatch');
    expect(renewalSubmitBody).toContain('renewalDraftStore.setDraft');
    expect(renewalSubmitBody).toContain('calendarStore.clearDraft()');
    expect(renewalSubmitBody).toContain('path: `${renewalOrdersPath()}/${context.orderId}/edit`');

    expect(footerSource).toContain('renewalSelectedSummary');
    expect(footerSource).toContain('renewalConfirmBtn');
    expect(footerSource).toContain('renewalBackBtn');
    expect(footerSource).toContain('data-testid="step2-renewal-confirm-btn"');

    expect(boardSource).toContain('route.query.renewalOrderId');
    expect(boardSource).toContain('getOrderDetail');
    expect(boardSource).toContain("mode: 'FIXED'");
    expect(boardSource).toContain('renewalOrderId: renewalOrderId.value');
  });

  it('provides bilingual copy for renewal reschedule labels', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('calendar.step2.renewalConfirmBtn')).toBe('✓ 确认排期并返回');
    expect(i18n.global.t('calendar.step2.renewalBackBtn')).toBe('返回购课单(不保存)');
    expect(i18n.global.t('calendar.step2.renewalBadge')).toBe('续费预排调课');
    expect(
      i18n.global.t('calendar.step2.renewalSelectedSummary', {
        selected: 3,
        total: 8,
        remaining: 5,
      })
    ).toContain('已选 3 节 / 订单共 8 节');

    setLocale('en-US');
    expect(i18n.global.t('calendar.step2.renewalConfirmBtn')).toBe(
      '✓ Confirm schedule and return'
    );
    expect(i18n.global.t('calendar.step2.renewalBackBtn')).toBe('Back to order (no save)');
    expect(i18n.global.t('calendar.step2.renewalBadge')).toBe('Renewal reschedule');
    expect(
      i18n.global.t('calendar.step2.renewalSelectedSummary', {
        selected: 3,
        total: 8,
        remaining: 5,
      })
    ).toContain('Selected 3 / 8 lessons');
  });

  it('provides bilingual copy for the new labels', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('orders.renewalEditSheetTitle')).toBe('修改自动续费单');
    expect(i18n.global.t('orders.renewalDraftBadge')).toBe('待保存新排期');
    expect(i18n.global.t('orders.parentAdjustBtn')).toBe('申请调整');
    expect(i18n.global.t('orders.parentDeclineBtn')).toBe('暂不续费');

    setLocale('en-US');
    expect(i18n.global.t('orders.renewalEditSheetTitle')).toBe('Edit Auto-Renewal Order');
    expect(i18n.global.t('orders.renewalDraftBadge')).toBe('Unsaved new schedule');
    expect(i18n.global.t('orders.parentAdjustBtn')).toBe('Request adjustment');
    expect(i18n.global.t('orders.parentDeclineBtn')).toBe('Decline renewal');
  });
});

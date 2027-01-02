/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

function openingButtonTagFor(source: string, marker: string): string {
  const markerIndex = source.indexOf(marker);
  expect(markerIndex).toBeGreaterThan(-1);
  const start = source.lastIndexOf('<DreamButton', markerIndex);
  const end = source.indexOf('>', markerIndex);
  return source.slice(start, end + 1);
}

describe('M2A closure — OrderCreateView, OrderTransferView and RenewalOrderEditSheet', () => {
  const orderCreateSource = readSource('src/views/orders/OrderCreateView.vue');
  const orderTransferSource = readSource('src/views/orders/OrderTransferView.vue');
  const drawerSource = readSource('src/components/orders/RenewalOrderEditSheet.vue');
  const apiSource = readSource('src/api/orders.ts');

  it('renders one non-blocking weak warning when total lessons are not a multiple of 4', () => {
    expect(orderCreateSource).toContain('showNonMultipleOfFourWarning');
    expect(orderCreateSource).toContain(
      'totalCreateLessons.value > 0 && totalCreateLessons.value % 4 !== 0'
    );
    expect(orderCreateSource).toContain('data-testid="create-non-multiple-warning"');
    expect(orderCreateSource).toContain('border-amber-200 bg-amber-50/70');

    // The warning never gates submission.
    const submitTag = openingButtonTagFor(
      orderCreateSource,
      'data-testid="order-form-submit-btn"'
    );
    expect(submitTag).toContain(':disabled="isOffline"');
    expect(submitTag).not.toContain('showNonMultipleOfFourWarning');
    expect(submitTag).not.toContain('totalCreateLessons');
  });

  it('hides expected/diff/force blocks for GROUP and shows the read-only note', () => {
    expect(orderCreateSource).toContain('groupExpectedNote');
    expect(orderCreateSource).toContain(
      "v-if=\"createKind === 'GROUP'\"\n            class=\"rounded-xl border border-slate-200 bg-slate-50/70"
    );

    // Expected and diff rows are only rendered for 1v1.
    const summaryStart = orderCreateSource.indexOf('<!-- Live Summary Card -->');
    const summaryEnd = orderCreateSource.indexOf('<!-- EDIT MODE', summaryStart);
    const summary = orderCreateSource.slice(summaryStart, summaryEnd);
    expect(summary).toContain("v-if=\"createKind === 'ONE_ON_ONE'\"");
    expect(summary).toContain('expectedPointsPreview');
    expect(summary).toContain('pointsDiff');
    expect(summary).toContain('leaveQuotaPreview');

    // GROUP payload stays on classId/lessonCount/receivedPoints only.
    const submitStart = orderCreateSource.indexOf('async function submitCreate');
    const groupStart = orderCreateSource.indexOf(
      "createKind.value === 'GROUP'",
      submitStart
    );
    const oneOnOneStart = orderCreateSource.indexOf(': await createOneOnOneOrder', groupStart);
    const groupPayload = orderCreateSource.slice(groupStart, oneOnOneStart);
    expect(groupPayload).toContain('classId: createForm.value.classId');
    expect(groupPayload).toContain('lessonCount: Number(createForm.value.lessonCount)');
    expect(groupPayload).toContain('receivedPoints: Number(createForm.value.receivedPoints)');
    expect(groupPayload).toContain('proofKeys');
    expect(groupPayload).not.toContain('forceSubmit');
    expect(groupPayload).not.toContain('expectedPoints');
  });

  it('shows a gentle non-blocking hint for a group class without a teacher', () => {
    expect(orderCreateSource).toContain('groupUnassignedTeacherHint');
    expect(orderCreateSource).toContain('selectedGroupClass.teacherProfileId === null');
    expect(orderCreateSource).toContain('data-testid="group-unassigned-teacher-hint"');

    const submitTag = openingButtonTagFor(
      orderCreateSource,
      'data-testid="order-form-submit-btn"'
    );
    expect(submitTag).not.toContain('teacherProfileId');
  });

  it('auto-fills the first tier from the intended teacher without overwriting user edits', () => {
    expect(orderCreateSource).toContain('defaultFirstTierId');
    expect(orderCreateSource).toContain(
      '() => createForm.value.intendedTeacherProfileId'
    );
    expect(orderCreateSource).toContain('teacher?.currentPriceTierId');
    expect(orderCreateSource).toContain(
      '!firstRow.priceTierId || firstRow.priceTierId === defaultFirstTierId.value'
    );
    expect(orderCreateSource).toContain('firstRow.priceTierId = tierId');
    // Only the first row is touched by the auto-fill.
    expect(orderCreateSource).not.toContain('items[1].priceTierId = tierId');
  });

  it('floors leave quota to an integer at 12.5%', () => {
    expect(orderCreateSource).toContain(
      'String(Math.floor(totalCreateLessons.value * 0.125))'
    );
    expect(orderCreateSource).not.toContain('toFixed(1)');
  });

  it('renders removable proof chips and still enforces five receipts', () => {
    expect(orderCreateSource).toContain('removeProofKey');
    expect(orderCreateSource).toContain('createForm.value.proofKeys.splice(index, 1)');
    expect(orderCreateSource).toContain('data-testid="proof-chip"');
    expect(orderCreateSource).toContain('proofChipRemoveAria');
    expect(orderCreateSource).toContain('MAX_PROOF_FILES');
    expect(orderCreateSource).toContain("t('m5.proofMaxFiveError')");
  });

  it('exposes an extra prep fee control on the transfer page and submits it', () => {
    expect(orderTransferSource).toContain('transferExtraPrepValue');
    expect(orderTransferSource).toContain('transferExtraPrepOptions');
    expect(orderTransferSource).toContain('extraPrepFeePoints');
    expect(orderTransferSource).toContain("value === '10' ? 10 : 0");
    expect(orderTransferSource).toContain('transferExtraPrepAdd');

    const transferStart = orderTransferSource.indexOf('async function submitTransfer');
    const transferEnd = orderTransferSource.indexOf('async function initPage', transferStart);
    const transferSubmit = orderTransferSource.slice(transferStart, transferEnd);
    expect(transferSubmit).toContain(
      'extraPrepFeePoints: transferForm.value.extraPrepFeePoints'
    );
  });

  it('computes a dynamic expected amount for renewal edits and hides it for GROUP', () => {
    expect(drawerSource).toContain('if (isGroup.value) return null;');
    expect(drawerSource).toContain('matchingDraft.value?.teacherProfileId');
    expect(drawerSource).toContain(
      'teacherMap.value.get(draftTeacherId)?.priceTierPoints'
    );
    expect(drawerSource).toContain(
      'currentExpected / totalLessons.value'
    );
    expect(drawerSource).toContain('Math.round(unitPoints * lessonCount)');
    expect(drawerSource).toContain('() => !isGroup.value && (isMismatch.value || isTeacherChanged.value)');
    expect(drawerSource).toContain('if (isGroup.value || expectedPoints.value === null) return');
  });

  it('sends cancelFixedRenewal for the cancel-fixed action and gates it correctly', () => {
    expect(drawerSource).toContain('canCancelFixedRenewal');
    expect(drawerSource).toContain("order.value?.status === 'PENDING_CONFIRM'");
    expect(drawerSource).toContain('permissions.value.canEditBilling');
    expect(drawerSource).toContain('cancelFixedRenewal: true');
    expect(drawerSource).toContain('expectedEditVersion: current.editVersion');
    expect(drawerSource).toContain('cancelOrder(current.id, {');
    expect(drawerSource).toContain('parseApiFormError');
    expect(drawerSource).toContain("t('orders.renewalCancelFixedDefaultReason')");

    expect(apiSource).toContain('cancelFixedRenewal?: boolean;');
  });

  it('provides bilingual copy for all new closure labels', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('orders.nonMultipleOfFourWarning')).toContain('不是 4 的倍数');
    expect(i18n.global.t('orders.groupExpectedNote')).toContain('小班不设期望积分');
    expect(i18n.global.t('orders.groupUnassignedTeacherHint')).toContain(
      '该小班尚未委任授课老师'
    );
    expect(i18n.global.t('orders.transferExtraPrepAdd')).toBe('含额外备课费 +10积分');
    expect(i18n.global.t('orders.proofChipLabel', { index: 2 })).toBe('凭证 2');
    expect(i18n.global.t('orders.renewalCancelFixedBtn')).toBe('取消固定并作废');
    expect(i18n.global.t('orders.renewalCancelFixedDefaultReason')).toBe(
      '经办人取消固定并作废'
    );

    setLocale('en-US');
    expect(i18n.global.t('orders.nonMultipleOfFourWarning')).toContain(
      'not a multiple of 4'
    );
    expect(i18n.global.t('orders.groupExpectedNote')).toContain(
      'Group classes have no expected points'
    );
    expect(i18n.global.t('orders.groupUnassignedTeacherHint')).toContain(
      'no assigned teacher'
    );
    expect(i18n.global.t('orders.transferExtraPrepAdd')).toBe(
      'Includes extra prep fee +10 Pts'
    );
    expect(i18n.global.t('orders.proofChipLabel', { index: 2 })).toBe('Receipt 2');
    expect(i18n.global.t('orders.renewalCancelFixedBtn')).toBe(
      'Cancel fixed renewal & void'
    );
    expect(i18n.global.t('orders.renewalCancelFixedDefaultReason')).toBe(
      'Handler cancelled fixed renewal and voided'
    );
  });
});

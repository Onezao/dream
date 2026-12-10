/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type { TeachingHistoryBadgeState } from '../src/api/attendance';
import { resolveTeachingHistoryBadge } from '../src/utils/teachingHistory';

function card(
  state: TeachingHistoryBadgeState,
  isoWeekCode: string | null = null,
  salaryReportId: string | null = null
) {
  return { settlement: { state, isoWeekCode, salaryReportId } };
}

describe('resolveTeachingHistoryBadge', () => {
  it('maps PENDING_REPORT to the pending badge without a deep link', () => {
    expect(resolveTeachingHistoryBadge(card('PENDING_REPORT'))).toEqual({
      labelKey: 'm3b.teachingHistorySettlementPending',
      params: undefined,
      variant: 'slate',
      targetRoute: null,
    });
  });

  it('maps REPORT_DRAFT to an amber badge with the ISO week and report link', () => {
    expect(
      resolveTeachingHistoryBadge(card('REPORT_DRAFT', '2026-W48', 'rep_1'))
    ).toEqual({
      labelKey: 'm3b.teachingHistorySettlementDraft',
      params: { week: '2026-W48' },
      variant: 'amber',
      targetRoute: '/finance/salary-reports/rep_1',
    });
  });

  it('maps REPORT_READY to a sky badge with the ISO week and report link', () => {
    expect(
      resolveTeachingHistoryBadge(card('REPORT_READY', '2026-W48', 'rep_1'))
    ).toEqual({
      labelKey: 'm3b.teachingHistorySettlementReady',
      params: { week: '2026-W48' },
      variant: 'sky',
      targetRoute: '/finance/salary-reports/rep_1',
    });
  });

  it('maps PAID to an emerald badge with the ISO week and report link', () => {
    expect(resolveTeachingHistoryBadge(card('PAID', '2026-W48', 'rep_1'))).toEqual({
      labelKey: 'm3b.teachingHistorySettlementPaid',
      params: { week: '2026-W48' },
      variant: 'emerald',
      targetRoute: '/finance/salary-reports/rep_1',
    });
  });

  it('maps NOT_PAYABLE to the unpaid badge without week params or a link', () => {
    expect(
      resolveTeachingHistoryBadge(card('NOT_PAYABLE', '2026-W48', 'rep_1'))
    ).toEqual({
      labelKey: 'm3b.teachingHistorySettlementUnpaid',
      params: undefined,
      variant: 'slate',
      targetRoute: null,
    });
  });

  it('falls back to an empty week when a report state has no ISO week code', () => {
    const badge = resolveTeachingHistoryBadge(card('REPORT_DRAFT', null, 'rep_1'));
    expect(badge.params).toEqual({ week: '' });
    expect(badge.targetRoute).toBe('/finance/salary-reports/rep_1');
  });

  it('never links PENDING_REPORT or NOT_PAYABLE even if a report id is present', () => {
    expect(
      resolveTeachingHistoryBadge(card('PENDING_REPORT', null, 'rep_1')).targetRoute
    ).toBeNull();
    expect(
      resolveTeachingHistoryBadge(card('NOT_PAYABLE', null, 'rep_1')).targetRoute
    ).toBeNull();
  });

  it('returns no link for report states without a salary report id', () => {
    expect(
      resolveTeachingHistoryBadge(card('REPORT_READY', '2026-W48', null)).targetRoute
    ).toBeNull();
  });
});

describe('TeachingHistoryView template wiring', () => {
  const view = fs.readFileSync(
    path.resolve(__dirname, '../src/views/teacher/TeachingHistoryView.vue'),
    'utf8'
  );

  it('uses the shared badge resolver instead of a local pay-counted check', () => {
    expect(view).toContain('resolveTeachingHistoryBadge');
    expect(view).not.toContain('isCardCountedInPay');
  });

  it('renders the settlement badge as a deep link when a target route exists', () => {
    expect(view).toContain('settlementBadgeRoute(card)');
    expect(view).toContain('RouterLink');
  });

  it('hides the student-note row for GROUP cards while keeping the process note', () => {
    expect(view).toContain("card.slotKind === 'GROUP' ? t('m3b.teachingHistoryProcessNote')");
    expect(view).toContain("v-if=\"card.slotKind === 'ONE_ON_ONE'\"");
    expect(view).toContain("v-if=\"!editingCardIsGroup\"");
  });

  it('keeps the notes sheet read-only and hides save when the card is not editable', () => {
    expect(view).toContain(':readonly="!editingCard?.isEditable"');
    expect(view).toContain('v-if="editingCard?.isEditable"');
  });
});

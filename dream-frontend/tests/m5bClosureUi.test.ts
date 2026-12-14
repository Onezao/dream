/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import {
  buildRecentIsoWeekOptions,
  formatSettlementUtc8Date,
  getIsoWeekBoundsForDate,
  getPreviousIsoWeekBounds,
  getPreviousWeekStartDate,
} from '../src/utils/salaryWeek';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

describe('M5B closure — ISO salary week utilities (UTC+8)', () => {
  it('formats UTC+8 dates across the UTC day boundary', () => {
    expect(formatSettlementUtc8Date(new Date('2026-12-06T15:59:59Z'))).toBe('2026-12-06');
    expect(formatSettlementUtc8Date(new Date('2026-12-06T16:00:00Z'))).toBe('2026-12-07');
  });

  it('returns the previous ISO week bounds (Monday..Sunday)', () => {
    const bounds = getPreviousIsoWeekBounds(new Date('2026-12-02T00:00:00Z'));
    expect(bounds).toEqual({
      weekStartDate: '2026-11-23',
      weekEndDate: '2026-11-29',
      isoWeekCode: '2026-W48',
    });
  });

  it('treats Sunday 16:00 UTC as the next Monday in UTC+8', () => {
    const atBoundary = getPreviousIsoWeekBounds(new Date('2026-12-06T16:00:00Z'));
    expect(atBoundary).toEqual({
      weekStartDate: '2026-11-30',
      weekEndDate: '2026-12-06',
      isoWeekCode: '2026-W49',
    });

    const oneSecondBefore = getPreviousIsoWeekBounds(new Date('2026-12-06T15:59:59Z'));
    expect(oneSecondBefore).toEqual({
      weekStartDate: '2026-11-23',
      weekEndDate: '2026-11-29',
      isoWeekCode: '2026-W48',
    });
  });

  it('computes ISO week codes across the year boundary', () => {
    expect(getIsoWeekBoundsForDate('2026-01-01')).toEqual({
      weekStartDate: '2025-12-29',
      weekEndDate: '2026-01-04',
      isoWeekCode: '2026-W01',
    });
    expect(getPreviousWeekStartDate('2026-01-05')).toBe('2025-12-29');
  });

  it('builds 16 descending week options starting from last week', () => {
    const options = buildRecentIsoWeekOptions(new Date('2026-12-02T00:00:00Z'), 16);

    expect(options).toHaveLength(16);
    expect(options[0]).toMatchObject({
      value: '2026-11-23',
      label: '2026-W48',
      isoWeekCode: '2026-W48',
      weekStartDate: '2026-11-23',
      weekEndDate: '2026-11-29',
    });
    expect(options[1].value).toBe('2026-11-16');
    expect(options[15].value).toBe('2026-08-10');

    for (let index = 1; index < options.length; index += 1) {
      expect(options[index].weekStartDate < options[index - 1].weekStartDate).toBe(true);
      expect(options[index].value).toBe(options[index].weekStartDate);
      expect(options[index].label).toBe(options[index].isoWeekCode);
    }
  });
});

describe('M5B closure — salary list week selector and teacher compact bar', () => {
  const listSource = readSource('src/views/finance/SalaryReportsView.vue');

  it('defaults to the previous ISO week and re-fetches on selection change', () => {
    expect(listSource).toContain('getPreviousIsoWeekBounds(weekAnchor).weekStartDate');
    expect(listSource).toContain('buildRecentIsoWeekOptions(weekAnchor, 16)');
    expect(listSource).toContain('weekStart: selectedWeekStart.value || undefined');
    expect(listSource).toContain('watch([onlyIrregular, selectedWeekStart], fetchReports)');
  });

  it('fetches the selected week unfiltered and applies the status pill client-side', () => {
    expect(listSource).toContain("statusFilter.value === 'ALL'");
    expect(listSource).toContain('reports.value.filter((r) => r.status === statusFilter.value)');
    expect(listSource).not.toContain('statusFilter.value as TeacherSalaryReportStatus');
    expect(listSource).not.toContain(
      'watch([statusFilter, onlyIrregular, selectedWeekStart], fetchReports)'
    );
    // Compact summary must not depend on the narrowed status list.
    expect(listSource).toContain('() => reports.value[0] ?? null');
  });

  it('gates the teacher compact bar on loading so a week switch never shows stale numbers', () => {
    const compactBlock = listSource.slice(
      listSource.indexOf('data-testid="teacher-compact-summary"'),
      listSource.indexOf('<!-- Ordinary Admin Read-Only Notice -->')
    );
    expect(compactBlock).toContain('<p v-if="loading"');
    expect(compactBlock).toContain('t(\'common.loading\')');
    expect(compactBlock).toContain('v-else-if="teacherCompactReport"');
    expect(compactBlock.indexOf('v-if="loading"')).toBeLessThan(
      compactBlock.indexOf('v-else-if="teacherCompactReport"')
    );
  });

  it('renders the adjustment delta through the lesson-count unit', () => {
    expect(listSource).toContain(
      "t('m5.slotCountUnit', { count: teacherCompactReport.adjustmentNetCount })"
    );
  });

  it('shows the week selector to both admins and teachers', () => {
    expect(listSource).toContain('<DreamDrawerSelect');
    expect(listSource).toContain('v-model="selectedWeekStart"');
    expect(listSource).toContain('m5.weekSelectLabel');
  });

  it('discards stale report responses so the displayed week always wins', () => {
    expect(listSource).toContain('let fetchSeq = 0;');
    expect(listSource).toContain('const seq = ++fetchSeq;');
    expect(listSource).toContain('if (seq !== fetchSeq) return;');
    expect(listSource).toContain('if (seq === fetchSeq) {');
  });

  it('renders the teacher compact attendance bar without the admin 3-KPI block', () => {
    expect(listSource).toContain('data-testid="teacher-compact-summary"');
    expect(listSource).toContain('teacherCompactReport');
    expect(listSource).toContain('teacherCompactReport.adjustmentNetCount !== 0');
    expect(listSource).toContain('teacherCompactReport.actualAttendanceTotalCount');
    expect(listSource).toContain('teacherCompactReport.payoutSettlementTotalCount');
  });

  it('always shows the four category micro-badges, even without an adjustment', () => {
    const compactBlock = listSource.slice(
      listSource.indexOf('data-testid="teacher-compact-summary"'),
      listSource.indexOf('<!-- Ordinary Admin Read-Only Notice -->')
    );
    const adjustmentBranchEnd = compactBlock.indexOf('</template>');
    expect(adjustmentBranchEnd).toBeGreaterThan(-1);
    expect(compactBlock.indexOf('oneOnOneRegularCount')).toBeGreaterThan(adjustmentBranchEnd);
    expect(compactBlock.indexOf('subCoverCount')).toBeGreaterThan(adjustmentBranchEnd);
    expect(compactBlock.indexOf('extraPrepFeeCount')).toBeGreaterThan(adjustmentBranchEnd);
    expect(compactBlock.indexOf('groupRegularCount')).toBeGreaterThan(adjustmentBranchEnd);
    expect(compactBlock).toContain('m5.catSubShort');
    expect(compactBlock).toContain('m5.catPrepShort');
    expect(compactBlock).toContain('m5.catGroupShort');
  });
});

describe('M5B closure — salary detail substitute, transfer link, split rates, proof', () => {
  const detailSource = readSource('src/views/finance/SalaryReportDetailView.vue');
  const apiSource = readSource('src/api/finance.ts');

  it('uses the split lastRefRates DTO from the backend contract', () => {
    const refRatesBlock = apiSource.slice(
      apiSource.indexOf('export interface LastRefRatesDto'),
      apiSource.indexOf('export interface TeacherSalaryReportDto')
    );
    expect(refRatesBlock).toContain('oneOnOne: LastRefRateEntryDto | null;');
    expect(refRatesBlock).toContain('group: LastRefRateEntryDto | null;');
    expect(refRatesBlock).not.toContain('manual1v1RatePoints');
    expect(apiSource).toContain('originalTeacherName?: string | null;');
    expect(apiSource).toContain('transferOrderId?: string | null;');
  });

  it('renders substitute and prep-fee badges with i18n copy', () => {
    expect(detailSource).toContain('🟣');
    expect(detailSource).toContain('m5.substituteBadgeWithOriginal');
    expect(detailSource).toContain("item.originalTeacherName || t('m5.unknownTeacher')");
    expect(detailSource).toContain('m5.prepFeeBadge');
    expect(detailSource).toContain('item.hasExtraPrepFee');
    expect(detailSource).toContain('border-purple-300 bg-purple-50 text-purple-800');
  });

  it('deep-links transfer order numbers only when the id exists', () => {
    expect(detailSource).toContain('item.transferOrderId');
    expect(detailSource).toContain(':to="`/finance/transfer-orders/${item.transferOrderId}`"');
    expect(detailSource).toContain('v-if="item.transferOrderId"');
    expect(detailSource).toContain('v-else'); // plain-text fallback stays
  });

  it('splits substitute trial counts and shows independent reference rates', () => {
    expect(detailSource).toContain('m5.splitSub1v1');
    expect(detailSource).toContain('m5.splitSubGroup');
    expect(detailSource).toContain('detail.report.sub1v1Count');
    expect(detailSource).toContain('detail.report.subGroupCount');
    expect(detailSource).toContain('refRateText(detail.report.lastRefRates?.oneOnOne)');
    expect(detailSource).toContain('refRateText(detail.report.lastRefRates?.group)');
    expect(detailSource).toContain('m5.refRateLastWeek');
    expect(detailSource).toContain('m5.refRateNoLastWeek');
    expect(detailSource).toContain('m5.refRateNone');
  });

  it('loads the paid proof through the salary_report private resource contract', () => {
    expect(detailSource).toContain('getPrivateReadUrl');
    expect(detailSource).toContain("resourceType: 'salary_report'");
    expect(detailSource).toContain('resourceId: reportId.value');
    expect(detailSource).toContain("report.status !== 'PAID'");
    expect(detailSource).toContain('report.proofFileKey');
    expect(detailSource).toContain('showProofPreviewModal');
    expect(detailSource).toContain('m5.payoutProofUnavailable');
  });

  it('hides the adjustment split column when the net adjustment is zero', () => {
    expect(detailSource).toContain(
      "detail.report.adjustmentNetCount === 0 ? 'grid-cols-2' : 'grid-cols-3'"
    );
    expect(detailSource).toContain('v-if="detail.report.adjustmentNetCount !== 0"');
  });
});

describe('M5B closure — bilingual copy cleanup', () => {
  it('renames the payout proof label and keeps engineering terms out of it', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('m5.payoutProofLabel')).toBe('打款凭证（选填）');
    expect(i18n.global.t('m5.payoutProofLabel')).not.toContain('Key');

    setLocale('en-US');
    expect(i18n.global.t('m5.payoutProofLabel')).toBe('Payout Receipt (optional)');
    expect(i18n.global.t('m5.payoutProofLabel')).not.toContain('Key');
  });

  it('provides bilingual copy for all new labels', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('m5.weekSelectLabel')).toBe('账期周次');
    expect(i18n.global.t('m5.weekOptionLabel', { start: '2026-11-23', end: '2026-11-29' })).toBe(
      '日期范围：2026-11-23 ~ 2026-11-29'
    );
    expect(i18n.global.t('m5.teacherCompactSummaryTitle')).toBe('出勤汇总');
    expect(i18n.global.t('m5.substituteBadgeWithOriginal', { name: '王老师' })).toBe(
      '代课（替 王老师 代上）'
    );
    expect(i18n.global.t('m5.prepFeeBadge')).toBe('含备课费');
    expect(i18n.global.t('m5.refRateLastWeek', { rate: 100, week: '2026-W48' })).toContain(
      '上周参考'
    );
    expect(i18n.global.t('m5.refRateNoLastWeek', { rate: 100, week: '2026-W47' })).toContain(
      '上周未录入'
    );
    expect(i18n.global.t('m5.refRateNone')).toBe('暂无历史参考单价');
    expect(i18n.global.t('m5.payoutProofTitle')).toBe('打款凭证');

    setLocale('en-US');
    expect(i18n.global.t('m5.weekSelectLabel')).toBe('Pay Week');
    expect(i18n.global.t('m5.teacherCompactSummaryTitle')).toBe('Attendance Summary');
    expect(i18n.global.t('m5.substituteBadgeWithOriginal', { name: 'Ms. Wang' })).toBe(
      'Substitute (for Ms. Wang)'
    );
    expect(i18n.global.t('m5.refRateNoLastWeek', { rate: 100, week: '2026-W47' })).toContain(
      'Not entered last week'
    );
    expect(i18n.global.t('m5.refRateNone')).toBe('No historical reference rate');
    expect(i18n.global.t('m5.payoutProofTitle')).toBe('Payout Receipt');
  });

  it('keeps the e2e fixture aligned with the split reference-rate shape', () => {
    const spec = readSource('e2e/wave-b-m5-finance.spec.ts');
    expect(spec).toContain('oneOnOne: {');
    expect(spec).toContain('group: {');
    expect(spec).toContain("isoWeekCode: '2026-W48'");
    expect(spec).toContain('transferOrderId: ');
  });
});

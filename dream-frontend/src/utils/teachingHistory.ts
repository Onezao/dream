/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type {
  TeachingHistoryBadgeState,
  TeachingHistoryGroupedCard,
} from '../api/attendance';

export type TeachingHistoryBadgeVariant = 'emerald' | 'amber' | 'sky' | 'slate';

export interface TeachingHistoryBadgeView {
  labelKey: string;
  params: { week: string } | undefined;
  variant: TeachingHistoryBadgeVariant;
  targetRoute: string | null;
}

interface BadgeMeta {
  labelKey: string;
  variant: TeachingHistoryBadgeVariant;
  withWeek: boolean;
  linkable: boolean;
}

const BADGE_META: Record<TeachingHistoryBadgeState, BadgeMeta> = {
  PENDING_REPORT: {
    labelKey: 'm3b.teachingHistorySettlementPending',
    variant: 'slate',
    withWeek: false,
    linkable: false,
  },
  REPORT_DRAFT: {
    labelKey: 'm3b.teachingHistorySettlementDraft',
    variant: 'amber',
    withWeek: true,
    linkable: true,
  },
  REPORT_READY: {
    labelKey: 'm3b.teachingHistorySettlementReady',
    variant: 'sky',
    withWeek: true,
    linkable: true,
  },
  PAID: {
    labelKey: 'm3b.teachingHistorySettlementPaid',
    variant: 'emerald',
    withWeek: true,
    linkable: true,
  },
  NOT_PAYABLE: {
    labelKey: 'm3b.teachingHistorySettlementUnpaid',
    variant: 'slate',
    withWeek: false,
    linkable: false,
  },
};

/**
 * Resolve the settlement badge copy, color variant and deep link for a
 * teaching-history card. Pure function so the mapping is unit-testable.
 */
export function resolveTeachingHistoryBadge(
  card: Pick<TeachingHistoryGroupedCard, 'settlement'>
): TeachingHistoryBadgeView {
  const { state, isoWeekCode, salaryReportId } = card.settlement;
  const meta = BADGE_META[state];

  return {
    labelKey: meta.labelKey,
    params: meta.withWeek ? { week: isoWeekCode ?? '' } : undefined,
    variant: meta.variant,
    targetRoute:
      meta.linkable && salaryReportId
        ? `/finance/salary-reports/${salaryReportId}`
        : null,
  };
}

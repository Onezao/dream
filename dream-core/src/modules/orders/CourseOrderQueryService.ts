/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import { CourseOrderMapper, type CourseOrderListFilter } from '../../db/CourseOrderMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import type { ListOrdersPageResult, ListOrdersQueryInput } from './orders.types.js';

export interface CourseOrderQueryActor {
  role: 'ADMIN' | 'MONITOR' | 'PARENT';
  accountId: string;
}

export interface CourseOrderQueryServiceDeps {
  db?: DatabaseService;
  courseOrderMapper?: CourseOrderMapper;
  monitorProfileMapper?: MonitorProfileMapper;
}

export interface Utc8MonthRange {
  createdFrom: Date;
  createdTo: Date;
}

const MONTH_FORMAT_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * Converts a UTC+8 calendar month string (`YYYY-MM`) to a half-open UTC range
 * `[createdFrom, createdTo)` aligned to `00:00:00+08:00`.
 */
export function resolveUtc8MonthRange(month: string): Utc8MonthRange {
  const match = MONTH_FORMAT_RE.exec(month);
  if (!match) {
    throw new Error(`Invalid month format: ${month}`);
  }
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  return {
    createdFrom: new Date(Date.UTC(year, monthIdx, 1, -8, 0, 0, 0)),
    createdTo: new Date(Date.UTC(year, monthIdx + 1, 1, -8, 0, 0, 0)),
  };
}

/**
 * Read-only query service for `GET /api/dream/v1/orders`.
 * Enforces role isolation, UTC+8 month boundaries, and optional all-time pending counts.
 */
export class CourseOrderQueryService {
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;

  constructor(deps: CourseOrderQueryServiceDeps = {}) {
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
  }

  async listOrders(
    actor: CourseOrderQueryActor,
    query: ListOrdersQueryInput = {}
  ): Promise<ListOrdersPageResult> {
    const limit = Math.min(Math.max(1, Number(query.limit ?? 50)), 200);
    const offset = Math.max(0, Number(query.offset ?? 0));
    const monthRange = query.month ? resolveUtc8MonthRange(query.month) : undefined;
    const keyword = query.keyword?.trim() || undefined;

    const baseFilter: CourseOrderListFilter = {
      status: query.status,
      source: query.source,
      createdFrom: monthRange?.createdFrom,
      createdTo: monthRange?.createdTo,
      keyword,
      studentProfileId: query.studentProfileId,
      orderKind: query.orderKind,
      hasRefundableUnscheduled: query.hasRefundableUnscheduled,
      limit,
      offset,
    };

    if (actor.role === 'PARENT') {
      const { items, total } = await this.courseOrderMapper.listPageByFilter({
        ...baseFilter,
        orderKind: 'ONE_ON_ONE',
        parentAccountId: actor.accountId,
      });
      return {
        items,
        limit,
        offset,
        total,
        hasMore: offset + items.length < total,
      };
    }

    if (actor.role === 'MONITOR') {
      const monitorProfile = await this.monitorProfileMapper.findByAccountId(actor.accountId);
      const teacherMonitorProfileId = monitorProfile?.id ?? null;
      const monitorFilter: CourseOrderListFilter = {
        ...baseFilter,
        actorHolderAccountId: query.hasRefundableUnscheduled === true ? actor.accountId : undefined,
      };

      if (query.includePendingCount === true) {
        const [{ items, total }, pendingCount] = await Promise.all([
          this.courseOrderMapper.listPageByHolderOrTeacherMonitor(
            actor.accountId,
            teacherMonitorProfileId,
            monitorFilter
          ),
          this.courseOrderMapper.countPendingByHolderOrTeacherMonitor(
            actor.accountId,
            teacherMonitorProfileId
          ),
        ]);
        return {
          items,
          limit,
          offset,
          total,
          hasMore: offset + items.length < total,
          pendingCount,
        };
      }

      const { items, total } = await this.courseOrderMapper.listPageByHolderOrTeacherMonitor(
        actor.accountId,
        teacherMonitorProfileId,
        monitorFilter
      );
      return {
        items,
        limit,
        offset,
        total,
        hasMore: offset + items.length < total,
      };
    }

    const adminFilter: CourseOrderListFilter = {
      ...baseFilter,
      holderAccountId: query.holderAccountId,
    };

    if (query.includePendingCount === true) {
      const [{ items, total }, pendingCount] = await Promise.all([
        this.courseOrderMapper.listPageByFilter(adminFilter),
        this.courseOrderMapper.countPendingByFilter({
          holderAccountId: query.holderAccountId,
        }),
      ]);
      return {
        items,
        limit,
        offset,
        total,
        hasMore: offset + items.length < total,
        pendingCount,
      };
    }

    const { items, total } = await this.courseOrderMapper.listPageByFilter(adminFilter);
    return {
      items,
      limit,
      offset,
      total,
      hasMore: offset + items.length < total,
    };
  }
}

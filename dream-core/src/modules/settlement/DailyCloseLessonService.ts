/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, executeTx as defaultExecuteTx } from '@topeetop/shared-core';
import { EntityStateLogMapper } from '../../db/EntityStateLogMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { SubstitutionTicketMapper } from '../../db/SubstitutionTicketMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import { getPreviousUtc8Date } from './settlement.utils.js';

export interface DailyCloseLessonServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  studentProfileMapper?: StudentProfileMapper;
}

export interface DailyCloseLessonResult {
  targetDate: string;
  closedCount: number;
  closedTimeslotIds: string[];
}

/**
 * M5A Daily 02:00 (UTC+8) batch service: transitions previous day's
 * `SCHEDULED` (non-`PENDING_REASSIGN`) timeslots to `COMPLETED`.
 */
export class DailyCloseLessonService {
  private readonly db?: DatabaseService;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly substitutionTicketMapper: SubstitutionTicketMapper;
  private readonly entityStateLogMapper: EntityStateLogMapper;
  private readonly studentProfileMapper: StudentProfileMapper;

  constructor(deps: DailyCloseLessonServiceDeps = {}) {
    this.db = deps.db;
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.substitutionTicketMapper =
      deps.substitutionTicketMapper ?? new SubstitutionTicketMapper(deps.db);
    this.entityStateLogMapper =
      deps.entityStateLogMapper ?? new EntityStateLogMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  async closePreviousDayLessons(scheduledTimeUtc8?: Date): Promise<DailyCloseLessonResult> {
    const settledAt = scheduledTimeUtc8 ?? new Date();
    const targetDate = getPreviousUtc8Date(settledAt);
    const closedTimeslotIds = await this.runTx(async (client) => {
      const closedIds = await this.timeslotMapper.closeCompletedLessonsForDate(targetDate, client);
      if (closedIds.length > 0) {
        // Trial settlement marker shares the close transaction: only UNBOUND trial students
        // of the lessons just closed are stamped; official students are never touched.
        const trialStudentProfileIds =
          await this.timeslotMapper.findTrialStudentProfileIdsByTimeslotIds(closedIds, client);
        if (trialStudentProfileIds.length > 0) {
          await this.studentProfileMapper.touchLastTrialTsSettledAt(
            trialStudentProfileIds,
            settledAt,
            client
          );
        }

        const fulfilledTickets = await this.substitutionTicketMapper.markFulfilledByTimeslotIds(
          closedIds,
          client
        );
        for (const ticket of fulfilledTickets) {
          await this.entityStateLogMapper.append(
            {
              entityType: 'SUBSTITUTION_TICKET',
              entityId: ticket.id,
              fromStatus: 'ASSIGNED',
              toStatus: 'FULFILLED',
              actorAccountId: null,
              reason: 'DAILY_CLOSE_FULFILLED',
              contextJson: { timeslotId: ticket.timeslotId },
            },
            client
          );
        }
      }
      return closedIds;
    });

    return {
      targetDate,
      closedCount: closedTimeslotIds.length,
      closedTimeslotIds,
    };
  }
}

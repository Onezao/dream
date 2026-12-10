/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import { ClassMapper } from '../../db/ClassMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type { ClassSchedulePort } from './scheduling.types.js';

export interface ClassScheduleServiceDeps {
  db?: DatabaseService;
  timeslotMapper?: TimeslotMapper;
  classMapper?: ClassMapper;
}

/**
 * Core service syncing a group class's first_scheduled_at from its earliest
 * scheduled/completed timeslot within the caller's transaction. Zero SQL of its own:
 * it only reads/writes through the mappers.
 */
export class ClassScheduleService implements ClassSchedulePort {
  private readonly timeslotMapper: TimeslotMapper;
  private readonly classMapper: ClassMapper;

  constructor(deps: ClassScheduleServiceDeps = {}) {
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
  }

  async syncFirstScheduledAt(client: PoolClient, classId: string): Promise<Date | null> {
    const earliest = await this.timeslotMapper.findEarliestScheduledAtByClass(classId, client);
    if (!earliest) {
      return null;
    }

    const cls = await this.classMapper.findById(classId, client);
    if (!cls) {
      throw new ApiError('Class not found', 404, 'CLASS_NOT_FOUND');
    }

    if (cls.firstScheduledAt == null) {
      await this.classMapper.updateClass(classId, { firstScheduledAt: earliest }, client);
    }

    return earliest;
  }
}

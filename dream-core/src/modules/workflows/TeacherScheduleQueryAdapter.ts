/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import { PriceTierMapper } from '../../db/PriceTierMapper.js';
import { TeacherPriceScheduleMapper } from '../../db/TeacherPriceScheduleMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import {
  TeacherWeeklyTemplateMapper,
  createEmptySlotsByDay,
} from '../../db/TeacherWeeklyTemplateMapper.js';
import type {
  PendingPriceScheduleSummary,
  TeacherScheduleContext,
  TeacherScheduleQueryPort,
} from '../scheduling/scheduling.types.js';

export interface TeacherScheduleQueryAdapterDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  priceTierMapper?: PriceTierMapper;
  teacherPriceScheduleMapper?: TeacherPriceScheduleMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
}

/**
 * L5 adapter implementing TeacherScheduleQueryPort (M1B -> M3A/M3D)
 * to load a teacher's weekly availability template, pricing tiers, pending price schedule,
 * and resignation metadata.
 */
export class TeacherScheduleQueryAdapter implements TeacherScheduleQueryPort {
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly teacherPriceScheduleMapper: TeacherPriceScheduleMapper;
  private readonly teacherWeeklyTemplateMapper: TeacherWeeklyTemplateMapper;

  constructor(deps: TeacherScheduleQueryAdapterDeps = {}) {
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
    this.teacherPriceScheduleMapper =
      deps.teacherPriceScheduleMapper ?? new TeacherPriceScheduleMapper(deps.db);
    this.teacherWeeklyTemplateMapper =
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper(deps.db);
  }

  async getScheduleContext(
    teacherId: string,
    client?: PoolClient
  ): Promise<TeacherScheduleContext> {
    const teacher = await this.teacherProfileMapper.findById(teacherId, client);
    if (!teacher) {
      throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
    }

    const [currentTier, pendingSchedule, templateRecord] = await Promise.all([
      teacher.currentPriceTierId
        ? this.priceTierMapper.findById(teacher.currentPriceTierId, client)
        : Promise.resolve(null),
      this.teacherPriceScheduleMapper.findPendingByTeacherId(teacherId, client),
      this.teacherWeeklyTemplateMapper.findByTeacherId(teacherId, client),
    ]);

    let pendingPriceSchedule: PendingPriceScheduleSummary | null = null;
    if (pendingSchedule) {
      const targetTier = await this.priceTierMapper.findById(
        pendingSchedule.toPriceTierId,
        client
      );
      if (targetTier) {
        pendingPriceSchedule = {
          effectiveDate: pendingSchedule.effectiveDate,
          toPriceTierId: pendingSchedule.toPriceTierId,
          toPricePoints: targetTier.points,
        };
      }
    }

    return {
      teacherId: teacher.id,
      displayName: teacher.displayName,
      monitorProfileId: teacher.monitorProfileId,
      status: teacher.status,
      resignationDate: teacher.resignationDate,
      currentPriceTierId: teacher.currentPriceTierId,
      currentPricePoints: currentTier ? currentTier.points : null,
      pendingPriceSchedule,
      weeklyTemplate: templateRecord ? templateRecord.slotsByDay : createEmptySlotsByDay(),
    };
  }
}

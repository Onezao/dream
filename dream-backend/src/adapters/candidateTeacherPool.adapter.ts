/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  PriceTierMapper,
  TeacherProfileMapper,
  type ActivePriceTierItem,
  type CandidateTeacherPoolPort,
  type CandidateTeacherSummary,
} from '@topeetop/dream-core';

export interface CandidateTeacherPoolAdapterDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  priceTierMapper?: PriceTierMapper;
}

/**
 * Infrastructure adapter bridging M3 candidate-substitution queries to existing
 * dream-core mappers. Contains zero SQL; ordering remains the caller's concern.
 */
export class CandidateTeacherPoolAdapter implements CandidateTeacherPoolPort {
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly priceTierMapper: PriceTierMapper;

  constructor(deps: CandidateTeacherPoolAdapterDeps = {}) {
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
  }

  async listActiveTeachers(client?: PoolClient): Promise<CandidateTeacherSummary[]> {
    const teachers = await this.teacherProfileMapper.findAllWithDetails(client);
    return teachers
      .filter((teacher) => teacher.status === 'ACTIVE')
      .map((teacher) => ({
        teacherId: teacher.id,
        displayName: teacher.displayName,
        monitorProfileId: teacher.monitorProfileId,
        status: teacher.status,
        resignationDate: teacher.resignationDate,
        currentPriceTierId: teacher.currentPriceTierId,
        currentPricePoints: teacher.priceTierPoints,
      }));
  }

  async listActivePriceTiers(client?: PoolClient): Promise<ActivePriceTierItem[]> {
    const tiers = await this.priceTierMapper.listActive(client);
    return tiers.map((tier) => ({ id: tier.id, points: tier.points }));
  }
}

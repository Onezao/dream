/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import type { TeacherScheduleQueryPort } from '../../../src/index.js';

export interface SeededFixtures {
  adminAccountId: string;
  monitorAccountId: string;
  monitorProfileId: string;
  parentAccountId: string;
  priceTierId: string;
  priceTierPoints: number;
  teacherAccountId: string;
  teacherProfileId: string;
  subTeacherAccountId: string;
  subTeacherProfileId: string;
  studentProfileId: string;
  secondStudentProfileId: string;
}

/**
 * Seeds minimal coherent entities into the temporary PostgreSQL database for integration tests.
 */
export async function seedBaseEntities(db: DatabaseService): Promise<SeededFixtures> {
  const adminAccountId = generateShortUuid();
  const monitorAccountId = generateShortUuid();
  const monitorProfileId = generateShortUuid();
  const parentAccountId = generateShortUuid();
  const priceTierId = generateShortUuid();
  const priceTierPoints = 20;
  const teacherAccountId = generateShortUuid();
  const teacherProfileId = generateShortUuid();
  const subTeacherAccountId = generateShortUuid();
  const subTeacherProfileId = generateShortUuid();
  const studentProfileId = generateShortUuid();
  const secondStudentProfileId = generateShortUuid();

  await db.executeQuery(
    `INSERT INTO dream.admin_accounts (id, account_id, display_name, status, is_permanent_primary)
     VALUES ($1, $2, 'IntAdmin', 'ACTIVE', TRUE)`,
    [generateShortUuid(), adminAccountId],
  );

  await db.executeQuery(
    `INSERT INTO dream.monitor_profiles (id, account_id, status, display_name, appointed_by)
     VALUES ($1, $2, 'ACTIVE', 'IntMonitor', $3)`,
    [monitorProfileId, monitorAccountId, adminAccountId],
  );

  await db.executeQuery(
    `INSERT INTO dream.price_tiers (id, points, label_zh, label_en, status, created_by)
     VALUES ($1, $2, '标准20点', 'Standard 20', 'ACTIVE', $3)`,
    [priceTierId, priceTierPoints, adminAccountId],
  );

  await db.executeQuery(
    `INSERT INTO dream.teacher_profiles (
       id, account_id, status, display_name, monitor_profile_id,
       nationality_timezone, current_price_tier_id, intro_zh, intro_en
     ) VALUES
       ($1, $2, 'ACTIVE', 'IntTeacherA', $3, 'Asia/Manila', $4, 'A', 'A'),
       ($5, $6, 'ACTIVE', 'IntTeacherB', $3, 'Asia/Manila', $4, 'B', 'B')`,
    [
      teacherProfileId,
      teacherAccountId,
      monitorProfileId,
      priceTierId,
      subTeacherProfileId,
      subTeacherAccountId,
    ],
  );

  const allDaysSlots = JSON.stringify({
    '1': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '2': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '3': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '4': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '5': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '6': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '7': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
  });

  await db.executeQuery(
    `INSERT INTO dream.teacher_weekly_templates (id, teacher_profile_id, slots_by_day, version, updated_by)
     VALUES ($1, $2, $3::jsonb, 1, $4), ($5, $6, $3::jsonb, 1, $4)`,
    [generateShortUuid(), teacherProfileId, allDaysSlots, adminAccountId, generateShortUuid(), subTeacherProfileId],
  );

  const sufA = studentProfileId.slice(0, 2);
  const sufB = secondStudentProfileId.slice(0, 2);
  await db.executeQuery(
    `INSERT INTO dream.student_profiles (
       id, account_id, status, real_name, english_name, surname_initial, age, nickname, nickname_suffix, gender, contact_info
     ) VALUES
       ($1, $2, 'ACTIVE', '测试学员甲', 'Alpha', 'C', 8, $3, $4, 'male', 'wx_alpha'),
       ($5, $2, 'ACTIVE', '测试学员乙', 'Beta', 'C', 9, $6, $7, 'female', 'wx_beta')`,
    [
      studentProfileId,
      parentAccountId,
      `Alpha_${sufA}`,
      sufA,
      secondStudentProfileId,
      `Beta_${sufB}`,
      sufB,
    ],
  );

  return {
    adminAccountId,
    monitorAccountId,
    monitorProfileId,
    parentAccountId,
    priceTierId,
    priceTierPoints,
    teacherAccountId,
    teacherProfileId,
    subTeacherAccountId,
    subTeacherProfileId,
    studentProfileId,
    secondStudentProfileId,
  };
}

/**
 * Returns future YYYY-MM-DD (UTC+8) shifted by `daysAhead`.
 */
export function getFutureUtc8Date(daysAhead: number): string {
  const nowMs = Date.now() + 8 * 3600_000 + daysAhead * 86_400_000;
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Creates a TeacherScheduleQueryPort backed by seeded fixtures.
 */
export function createSeededTeacherSchedulePort(fx: SeededFixtures): TeacherScheduleQueryPort {
  const weeklyTemplate = {
    '1': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '2': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '3': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '4': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '5': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '6': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
    '7': ['09:00', '09:30', '10:00', '10:30', '14:00', '14:30'],
  };
  return {
    async getScheduleContext(teacherId: string) {
      const isMain = teacherId === fx.teacherProfileId;
      return {
        teacherId,
        displayName: isMain ? 'IntTeacherA' : 'IntTeacherB',
        monitorProfileId: fx.monitorProfileId,
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: fx.priceTierId,
        currentPricePoints: fx.priceTierPoints,
        pendingPriceSchedule: null,
        weeklyTemplate,
      };
    },
  };
}

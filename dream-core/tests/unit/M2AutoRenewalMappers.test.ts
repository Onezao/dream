/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  CourseOrderMapper,
  CourseOrderRow,
  mapRowToCourseOrderRecord,
  PriceTierMapper,
  PriceTierRecord,
  SystemConfigMapper,
  SystemConfigRecord,
  SystemConfigService,
  TeacherPriceScheduleMapper,
  TeacherPriceScheduleRecord,
  TeacherProfileMapper,
  TeacherProfileRecord,
  TeacherService,
  TeacherSlotOccupancyMapper,
  TeacherSlotOccupancyRow,
  TimeslotMapper,
  TimeslotRow,
} from '../../src/index.js';

function createMockDb(rows: unknown[] = []) {
  return {
    executeQuery: jest.fn().mockResolvedValue(rows),
    getOne: jest.fn().mockResolvedValue(rows[0] ?? null),
  } as unknown as DatabaseService & { executeQuery: jest.Mock; getOne: jest.Mock };
}

function makeOrderRow(overrides: Partial<CourseOrderRow> = {}): CourseOrderRow {
  const now = new Date('2026-12-01T00:00:00Z');
  return {
    id: 'ord000000001',
    order_kind: 'ONE_ON_ONE',
    source: 'AUTO_RENEWAL',
    status: 'PENDING_CONFIRM',
    student_profile_id: 'stu000000001',
    parent_account_id: null,
    class_id: null,
    holder_account_id: 'mon000000001',
    intended_teacher_profile_id: 'tch000000001',
    has_extra_prep_fee: false,
    total_lessons: 4,
    expected_points: 480,
    received_points: 480,
    force_submit_reason: null,
    cancel_reason: null,
    negotiation_status: null,
    negotiation_tags: null,
    negotiation_note: null,
    has_proof: false,
    renewal_cycle_start: '2026-12-01',
    renewal_target_key: '1v1:stu000000001:tch000000001',
    overdue_cancel_at: now,
    pre_schedule_kind: null,
    idempotency_key: null,
    hold_skip_reason: null,
    hold_skipped_weeks: null,
    linked_dissolved_class_id: null,
    business_remark: null,
    edit_version: 0,
    created_by: 'adm000000001',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeOccupancyRow(
  overrides: Partial<TeacherSlotOccupancyRow> = {}
): TeacherSlotOccupancyRow {
  const now = new Date('2026-12-08T01:00:00Z');
  return {
    id: 'occ000000001',
    teacher_id: 'tch000000001',
    lesson_date: '2026-12-08',
    slot_start_at: '09:30:00',
    slot_end_at: '10:00:00',
    lesson_start_at: now,
    lesson_end_at: now,
    occupancy_kind: 'RENEWAL_HOLD',
    timeslot_id: null,
    renewal_order_id: 'ord000000001',
    hold_student_profile_id: 'stu000000001',
    hold_class_id: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function makeTimeslotRow(overrides: Partial<TimeslotRow> = {}): TimeslotRow {
  const now = new Date('2026-12-01T00:00:00Z');
  return {
    id: 'ts0000000001',
    slot_kind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    order_id: 'ord000000001',
    student_profile_id: 'stu000000001',
    class_id: null,
    holder_account_id: 'mon000000001',
    price_tier_points: 120,
    extra_prep_fee_points: 0,
    total_points: 120,
    schedule_kind: 'FIXED',
    cancelled_reason: null,
    lesson_date: '2026-12-07',
    slot_start_at: '09:00',
    slot_end_at: '09:30',
    lesson_start_at: now,
    lesson_end_at: now,
    original_teacher_id: 'tch000000001',
    current_teacher_id: 'tch000000001',
    actual_student_profile_id: 'stu000000001',
    leave_state: 'NONE',
    schedule_batch_id: null,
    completed_at: null,
    transfer_note: null,
    handover_transfer_order_id: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe('M2A Auto-Renewal Data Layer (DI White-Box)', () => {
  describe('CourseOrderMapper.findAutoRenewalNonCancelled', () => {
    it('queries the latest non-cancelled auto-renewal order by target key and cycle start', async () => {
      const mockDb = createMockDb([makeOrderRow({ id: 'ord000000009' })]);
      const mapper = new CourseOrderMapper(mockDb);

      const record = await mapper.findAutoRenewalNonCancelled('1v1:s1:t1', '2026-12-01');

      expect(record?.id).toBe('ord000000009');
      expect(record?.status).toBe('PENDING_CONFIRM');
      const sql = mockDb.getOne.mock.calls[0][0] as string;
      expect(sql).toContain("source = 'AUTO_RENEWAL'");
      expect(sql).toContain('renewal_target_key = $1');
      expect(sql).toContain('renewal_cycle_start = $2::date');
      expect(sql).toContain("status <> 'CANCELLED'");
      expect(sql).toContain('ORDER BY created_at DESC');
      expect(mockDb.getOne.mock.calls[0][1]).toEqual(['1v1:s1:t1', '2026-12-01']);
    });

    it('returns null when no non-cancelled auto-renewal order exists', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);

      const record = await mapper.findAutoRenewalNonCancelled('1v1:s1:t1', '2026-12-01');

      expect(record).toBeNull();
    });
  });

  describe('CourseOrderMapper.listOverdueAutoRenewalPending', () => {
    it('scans overdue PENDING_CONFIRM auto-renewal orders ordered by overdue_cancel_at', async () => {
      const mockDb = createMockDb([makeOrderRow({ id: 'ord000000010' })]);
      const mapper = new CourseOrderMapper(mockDb);
      const nowUtc8 = new Date('2026-12-01T00:00:00Z');

      const records = await mapper.listOverdueAutoRenewalPending(nowUtc8);

      expect(records).toHaveLength(1);
      expect(records[0].id).toBe('ord000000010');
      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).toContain("source = 'AUTO_RENEWAL'");
      expect(sql).toContain("status = 'PENDING_CONFIRM'");
      expect(sql).toContain('overdue_cancel_at <= $1');
      expect(sql).toContain('ORDER BY overdue_cancel_at ASC, id ASC');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, 200, 0]);
    });

    it('applies the default limit of 200', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);
      const nowUtc8 = new Date('2026-12-01T00:00:00Z');

      await mapper.listOverdueAutoRenewalPending(nowUtc8, undefined);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, 200, 0]);
    });

    it('caps the limit at 500', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);
      const nowUtc8 = new Date('2026-12-01T00:00:00Z');

      await mapper.listOverdueAutoRenewalPending(nowUtc8, 9_999);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, 500, 0]);
    });

    it('honours an explicit in-range limit', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);
      const nowUtc8 = new Date('2026-12-01T00:00:00Z');

      await mapper.listOverdueAutoRenewalPending(nowUtc8, 10);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, 10, 0]);
    });

    it('applies an explicit offset for paged sweeps', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);
      const nowUtc8 = new Date('2026-12-01T00:00:00Z');

      await mapper.listOverdueAutoRenewalPending(nowUtc8, 200, 200);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, 200, 200]);
      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).toContain('LIMIT $2 OFFSET $3');
    });
  });

  describe('CourseOrderMapper.listPendingAutoRenewalBetween', () => {
    const nowUtc8 = new Date('2026-12-01T00:00:00Z');
    const untilUtc8 = new Date('2026-12-04T00:00:00Z');

    it('scans PENDING_CONFIRM auto-renewal orders inside the open reminder horizon', async () => {
      const mockDb = createMockDb([makeOrderRow({ id: 'ord000000020' })]);
      const mapper = new CourseOrderMapper(mockDb);

      const records = await mapper.listPendingAutoRenewalBetween(nowUtc8, untilUtc8);

      expect(records).toHaveLength(1);
      expect(records[0].id).toBe('ord000000020');
      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).toContain("source = 'AUTO_RENEWAL'");
      expect(sql).toContain("status = 'PENDING_CONFIRM'");
      expect(sql).toContain('overdue_cancel_at > $1');
      expect(sql).toContain('overdue_cancel_at <= $2');
      expect(sql).toContain('ORDER BY overdue_cancel_at ASC, id ASC');
      expect(sql).toContain('LIMIT $3');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, untilUtc8, 200]);
    });

    it('defaults the limit to 200', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);

      await mapper.listPendingAutoRenewalBetween(nowUtc8, untilUtc8, undefined);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, untilUtc8, 200]);
    });

    it('caps the limit at 1000', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);

      await mapper.listPendingAutoRenewalBetween(nowUtc8, untilUtc8, 9_999);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, untilUtc8, 1000]);
    });

    it('honours an explicit in-range limit', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);

      await mapper.listPendingAutoRenewalBetween(nowUtc8, untilUtc8, 25);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([nowUtc8, untilUtc8, 25]);
    });
  });

  describe('CourseOrderMapper.listAutoRenewalByTarget', () => {
    it('lists auto-renewal orders for a target key newest cycle first, capped by limit', async () => {
      const mockDb = createMockDb([makeOrderRow({ id: 'ord000000011' })]);
      const mapper = new CourseOrderMapper(mockDb);

      const records = await mapper.listAutoRenewalByTarget('1v1:s1:t1', 2);

      expect(records).toHaveLength(1);
      expect(records[0].id).toBe('ord000000011');
      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).toContain("source = 'AUTO_RENEWAL'");
      expect(sql).toContain('renewal_target_key = $1');
      expect(sql).toContain('ORDER BY renewal_cycle_start DESC, created_at DESC');
      expect(sql).toContain('LIMIT $2');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual(['1v1:s1:t1', 2]);
    });

    it('caps the limit at 500', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);

      await mapper.listAutoRenewalByTarget('grp:cls1', 9_999);

      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual(['grp:cls1', 500]);
    });
  });

  describe('TimeslotMapper.listFixedCycleLessonsForRenewal', () => {
    it('lists SCHEDULED/COMPLETED one-on-one and group lessons within the cycle range', async () => {
      const mockDb = createMockDb([makeTimeslotRow({ id: 'ts0000000002' })]);
      const mapper = new TimeslotMapper(mockDb);

      const records = await mapper.listFixedCycleLessonsForRenewal('2026-12-01', '2026-12-29');

      expect(records).toHaveLength(1);
      expect(records[0].id).toBe('ts0000000002');
      expect(records[0].scheduleKind).toBe('FIXED');
      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).toContain('lesson_date >= $1::date');
      expect(sql).toContain('lesson_date < $2::date');
      expect(sql).toContain("status IN ('SCHEDULED', 'COMPLETED')");
      expect(sql).toContain("slot_kind IN ('ONE_ON_ONE', 'GROUP')");
      expect(sql).not.toContain('schedule_kind');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual(['2026-12-01', '2026-12-29']);
    });

    it('returns the full timeslot record (student/class/teacher/order/holder/leave state)', async () => {
      const mockDb = createMockDb([
        makeTimeslotRow({
          id: 'ts0000000003',
          class_id: 'cls000000001',
          slot_kind: 'GROUP',
          leave_state: 'PENDING_REASSIGN',
        }),
      ]);
      const mapper = new TimeslotMapper(mockDb);

      const records = await mapper.listFixedCycleLessonsForRenewal('2026-12-01', '2026-12-29');

      expect(records[0].studentProfileId).toBe('stu000000001');
      expect(records[0].classId).toBe('cls000000001');
      expect(records[0].originalTeacherId).toBe('tch000000001');
      expect(records[0].orderId).toBe('ord000000001');
      expect(records[0].holderAccountId).toBe('mon000000001');
      expect(records[0].leaveState).toBe('PENDING_REASSIGN');
    });
  });

  describe('TimeslotMapper.hasFutureScheduledByClass', () => {
    it('returns true when a SCHEDULED class lesson exists on or after the date', async () => {
      const mockDb = createMockDb([{ '1': 1 }]);
      const mapper = new TimeslotMapper(mockDb);

      const result = await mapper.hasFutureScheduledByClass('cls000000001', '2026-02-03');

      expect(result).toBe(true);
      const sql = mockDb.getOne.mock.calls[0][0] as string;
      expect(sql).toContain('class_id = $1');
      expect(sql).toContain("status = 'SCHEDULED'");
      expect(sql).toContain('lesson_date >= $2::date');
      expect(sql).toContain('LIMIT 1');
      expect(mockDb.getOne.mock.calls[0][1]).toEqual(['cls000000001', '2026-02-03']);
    });

    it('returns false when no future scheduled lesson exists', async () => {
      const mockDb = createMockDb([]);
      const mapper = new TimeslotMapper(mockDb);

      const result = await mapper.hasFutureScheduledByClass('cls000000001', '2026-02-03');

      expect(result).toBe(false);
    });
  });

  describe('TeacherService.getEffectiveTierOnDate', () => {
    function makeTeacher(overrides: Partial<TeacherProfileRecord> = {}): TeacherProfileRecord {
      return {
        id: 'tch000000001',
        accountId: 'acc000000001',
        status: 'ACTIVE',
        displayName: 'Teacher A',
        monitorProfileId: 'monPlat00001',
        nationalityTimezone: 'Asia/Shanghai',
        currentPriceTierId: 'prt000000001',
        introZh: '',
        introEn: '',
        photoKey: null,
        avatarCropKey: null,
        avatarCropSourceKey: null,
        galleryPhotos: [],
        videoKey: null,
        classinQrKey: null,
        resignationDate: null,
        resignationSetBy: null,
        resignationSetAt: null,
        resignedAt: null,
        reactivatedAt: null,
        reactivateCount: 0,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        deletedAt: null,
        ...overrides,
      };
    }

    function buildService() {
      const teacherProfileMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      const teacherPriceScheduleMapper = {
        findPendingByTeacherId: jest.fn(),
      } as unknown as jest.Mocked<TeacherPriceScheduleMapper>;
      const priceTierMapper = {
        findById: jest.fn(),
      } as unknown as jest.Mocked<PriceTierMapper>;

      const service = new TeacherService({
        teacherProfileMapper,
        teacherPriceScheduleMapper,
        priceTierMapper,
      });

      return { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper };
    }

    it('uses the current tier when there is no pending price schedule', async () => {
      const { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper } =
        buildService();
      teacherProfileMapper.findById.mockResolvedValue(
        makeTeacher({ currentPriceTierId: 'prt000000001' })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValue(null);
      priceTierMapper.findById.mockResolvedValue({
        id: 'prt000000001',
        points: 120,
      } as PriceTierRecord);

      const result = await service.getEffectiveTierOnDate('tch000000001', '2026-02-02');

      expect(result).toEqual({ priceTierId: 'prt000000001', pricePoints: 120 });
      expect(priceTierMapper.findById).toHaveBeenCalledWith('prt000000001', undefined);
    });

    it('uses the pending tier once its effectiveDate has arrived', async () => {
      const { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper } =
        buildService();
      teacherProfileMapper.findById.mockResolvedValue(
        makeTeacher({ currentPriceTierId: 'prt000000001' })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValue({
        toPriceTierId: 'prt000000002',
        effectiveDate: '2026-02-02',
      } as TeacherPriceScheduleRecord);
      priceTierMapper.findById.mockResolvedValue({
        id: 'prt000000002',
        points: 150,
      } as PriceTierRecord);

      const result = await service.getEffectiveTierOnDate('tch000000001', '2026-02-02');

      expect(result).toEqual({ priceTierId: 'prt000000002', pricePoints: 150 });
    });

    it('applies the pending tier on the exact effectiveDate boundary', async () => {
      const { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper } =
        buildService();
      teacherProfileMapper.findById.mockResolvedValue(
        makeTeacher({ currentPriceTierId: 'prt000000001' })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValue({
        toPriceTierId: 'prt000000002',
        effectiveDate: '2026-02-02',
      } as TeacherPriceScheduleRecord);
      priceTierMapper.findById.mockResolvedValue({
        id: 'prt000000002',
        points: 150,
      } as PriceTierRecord);

      const result = await service.getEffectiveTierOnDate('tch000000001', '2026-02-02');

      expect(result.priceTierId).toBe('prt000000002');
    });

    it('keeps the current tier while the pending effectiveDate is still in the future', async () => {
      const { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper } =
        buildService();
      teacherProfileMapper.findById.mockResolvedValue(
        makeTeacher({ currentPriceTierId: 'prt000000001' })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValue({
        toPriceTierId: 'prt000000002',
        effectiveDate: '2026-03-02',
      } as TeacherPriceScheduleRecord);
      priceTierMapper.findById.mockResolvedValue({
        id: 'prt000000001',
        points: 120,
      } as PriceTierRecord);

      const result = await service.getEffectiveTierOnDate('tch000000001', '2026-02-02');

      expect(result).toEqual({ priceTierId: 'prt000000001', pricePoints: 120 });
    });

    it('returns null tier and points when the teacher has no tier and no pending schedule', async () => {
      const { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper } =
        buildService();
      teacherProfileMapper.findById.mockResolvedValue(makeTeacher({ currentPriceTierId: null }));
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValue(null);

      const result = await service.getEffectiveTierOnDate('tch000000001', '2026-02-02');

      expect(result).toEqual({ priceTierId: null, pricePoints: null });
      expect(priceTierMapper.findById).not.toHaveBeenCalled();
    });

    it('returns null tier and points when the teacher does not exist', async () => {
      const { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper } =
        buildService();
      teacherProfileMapper.findById.mockResolvedValue(null);

      const result = await service.getEffectiveTierOnDate('tch000000001', '2026-02-02');

      expect(result).toEqual({ priceTierId: null, pricePoints: null });
      expect(teacherPriceScheduleMapper.findPendingByTeacherId).not.toHaveBeenCalled();
      expect(priceTierMapper.findById).not.toHaveBeenCalled();
    });

    it('returns null points when the selected tier is missing', async () => {
      const { service, teacherProfileMapper, teacherPriceScheduleMapper, priceTierMapper } =
        buildService();
      teacherProfileMapper.findById.mockResolvedValue(
        makeTeacher({ currentPriceTierId: 'prt000000001' })
      );
      teacherPriceScheduleMapper.findPendingByTeacherId.mockResolvedValue(null);
      priceTierMapper.findById.mockResolvedValue(null);

      const result = await service.getEffectiveTierOnDate('tch000000001', '2026-02-02');

      expect(result).toEqual({ priceTierId: 'prt000000001', pricePoints: null });
    });
  });

  describe('SystemConfigService.getAutoRenewalUrgentRemindHours', () => {
    function makeService(valueJson: unknown): SystemConfigService {
      const record: SystemConfigRecord = {
        id: 'cfg_rnwl_001',
        configKey: 'auto_renewal_urgent_remind_hours',
        valueJson,
        description: 'Auto-renewal urgent reminder lead hours (24-72)',
        isEditable: true,
        isLockedImmutable: false,
        updatedBy: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        deletedAt: null,
      };
      const findAllActive = jest.fn().mockResolvedValue([record]);
      const mapper = { findAllActive } as unknown as SystemConfigMapper;
      return new SystemConfigService({ systemConfigMapper: mapper });
    }

    it('returns the configured integer value within range', async () => {
      await expect(makeService(48).getAutoRenewalUrgentRemindHours()).resolves.toBe(48);
    });

    it('accepts the range boundaries 24 and 72', async () => {
      await expect(makeService(24).getAutoRenewalUrgentRemindHours()).resolves.toBe(24);
      await expect(makeService(72).getAutoRenewalUrgentRemindHours()).resolves.toBe(72);
    });

    it('falls back to 48 when the value is below the range', async () => {
      await expect(makeService(23).getAutoRenewalUrgentRemindHours()).resolves.toBe(48);
    });

    it('falls back to 48 when the value is above the range', async () => {
      await expect(makeService(73).getAutoRenewalUrgentRemindHours()).resolves.toBe(48);
    });

    it('falls back to 48 when the value is a non-integer number', async () => {
      await expect(makeService(40.5).getAutoRenewalUrgentRemindHours()).resolves.toBe(48);
    });

    it('falls back to 48 when the value is non-numeric', async () => {
      await expect(makeService('not-a-number').getAutoRenewalUrgentRemindHours()).resolves.toBe(
        48
      );
    });

    it('falls back to 48 when the config key is missing', async () => {
      const findAllActive = jest.fn().mockResolvedValue([]);
      const mapper = { findAllActive } as unknown as SystemConfigMapper;
      const service = new SystemConfigService({ systemConfigMapper: mapper });
      await expect(service.getAutoRenewalUrgentRemindHours()).resolves.toBe(48);
    });

    it('propagates infrastructure errors other than CONFIG_NOT_FOUND', async () => {
      const findAllActive = jest.fn().mockRejectedValue(new Error('db unavailable'));
      const mapper = { findAllActive } as unknown as SystemConfigMapper;
      const service = new SystemConfigService({ systemConfigMapper: mapper });
      await expect(service.getAutoRenewalUrgentRemindHours()).rejects.toThrow('db unavailable');
    });

    it('propagates a non-CONFIG_NOT_FOUND ApiError', async () => {
      const findAllActive = jest
        .fn()
        .mockRejectedValue(new ApiError('Service unavailable', 503, 'DB_UNAVAILABLE'));
      const mapper = { findAllActive } as unknown as SystemConfigMapper;
      const service = new SystemConfigService({ systemConfigMapper: mapper });
      await expect(service.getAutoRenewalUrgentRemindHours()).rejects.toMatchObject({
        errorCode: 'DB_UNAVAILABLE',
      });
    });

    it('accepts a string-encoded integer within range', async () => {
      await expect(makeService('60').getAutoRenewalUrgentRemindHours()).resolves.toBe(60);
    });
  });

  describe('CourseOrderMapper.create (holdSkippedWeeks)', () => {
    it('serializes holdSkippedWeeks on insert and maps it on the returned record', async () => {
      const skippedWeeks = [
        { weekIndex: 1, lessonDate: '2026-02-02', reason: 'HOLD_CONFLICT' },
      ];
      const mockDb = createMockDb([
        makeOrderRow({
          hold_skip_reason: 'PARTIAL_CONFLICT_SKIPPED',
          hold_skipped_weeks: skippedWeeks,
        }),
      ]);
      const mapper = new CourseOrderMapper(mockDb);

      const record = await mapper.create({
        orderKind: 'ONE_ON_ONE',
        source: 'AUTO_RENEWAL',
        studentProfileId: 'stu000000001',
        holderAccountId: 'mon000000001',
        totalLessons: 4,
        receivedPoints: 480,
        holdSkipReason: 'PARTIAL_CONFLICT_SKIPPED',
        holdSkippedWeeks: skippedWeeks,
        createdBy: 'SYSTEM',
      });

      expect(record.holdSkippedWeeks).toEqual(skippedWeeks);
      const [sql, params] = mockDb.getOne.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('hold_skipped_weeks');
      expect(params).toContain(JSON.stringify(skippedWeeks));
    });
  });

  describe('CourseOrderMapper.createAutoRenewalOrderIdempotent', () => {
    function autoRenewalData() {
      return {
        orderKind: 'ONE_ON_ONE' as const,
        source: 'AUTO_RENEWAL' as const,
        status: 'PENDING_CONFIRM' as const,
        studentProfileId: 'stu1',
        holderAccountId: 'acc1',
        totalLessons: 4,
        expectedPoints: 480,
        receivedPoints: 480,
        renewalCycleStart: '2026-02-02',
        renewalTargetKey: '1v1:stu1:tch1',
        overdueCancelAt: new Date('2026-01-31T16:00:00Z'),
        createdBy: 'SYSTEM',
      };
    }

    it('uses ON CONFLICT DO NOTHING on the partial unique index and returns the inserted row', async () => {
      const query = jest.fn().mockResolvedValue({ rows: [makeOrderRow({ id: 'ordNew000001' })] });
      const client = { query } as unknown as PoolClient;
      const mapper = new CourseOrderMapper(undefined);

      const record = await mapper.createAutoRenewalOrderIdempotent(autoRenewalData(), client);

      expect(record?.id).toBe('ordNew000001');
      const sql = query.mock.calls[0][0] as string;
      expect(sql).toContain('ON CONFLICT (renewal_target_key, renewal_cycle_start)');
      expect(sql).toContain("WHERE source = 'AUTO_RENEWAL' AND status <> 'CANCELLED'");
      expect(sql).toContain('DO NOTHING');
      expect(sql).toContain('RETURNING *');
    });

    it('returns null when the insert conflicts (no row returned)', async () => {
      const query = jest.fn().mockResolvedValue({ rows: [] });
      const client = { query } as unknown as PoolClient;
      const mapper = new CourseOrderMapper(undefined);

      const record = await mapper.createAutoRenewalOrderIdempotent(autoRenewalData(), client);

      expect(record).toBeNull();
    });

    it('serializes non-null holdSkippedWeeks to JSON and passes null when omitted/null', async () => {
      const skippedWeeks = [
        { weekIndex: 3, lessonDate: '2026-02-16', reason: 'HOLD_CONFLICT' },
      ];
      const queryNonNull = jest.fn().mockResolvedValue({
        rows: [makeOrderRow({ id: 'ordNew000002', hold_skipped_weeks: skippedWeeks })],
      });
      const mapper = new CourseOrderMapper(undefined);

      const nonNullRecord = await mapper.createAutoRenewalOrderIdempotent(
        { ...autoRenewalData(), holdSkippedWeeks: skippedWeeks },
        { query: queryNonNull } as unknown as PoolClient
      );
      expect(nonNullRecord?.holdSkippedWeeks).toEqual(skippedWeeks);
      expect(queryNonNull.mock.calls[0][1]).toContain(JSON.stringify(skippedWeeks));

      const queryNull = jest.fn().mockResolvedValue({
        rows: [makeOrderRow({ id: 'ordNew000003', hold_skipped_weeks: null })],
      });
      const nullRecord = await mapper.createAutoRenewalOrderIdempotent(
        { ...autoRenewalData(), holdSkippedWeeks: null },
        { query: queryNull } as unknown as PoolClient
      );
      expect(nullRecord?.holdSkippedWeeks).toBeNull();
      const nullSql = queryNull.mock.calls[0][0] as string;
      expect(nullSql).toContain('hold_skipped_weeks');
      expect(queryNull.mock.calls[0][1]).not.toContain(JSON.stringify(skippedWeeks));
    });
  });

  describe('mapRowToCourseOrderRecord (parseHoldSkippedWeeks)', () => {
    it('parses a valid JSON string into HoldSkippedWeekInfo[]', () => {
      const skippedWeeks = [
        { weekIndex: 1, lessonDate: '2026-02-02', reason: '1V1_CONFLICT' },
      ];
      const record = mapRowToCourseOrderRecord(
        makeOrderRow({ hold_skipped_weeks: JSON.stringify(skippedWeeks) })
      );
      expect(record.holdSkippedWeeks).toEqual(skippedWeeks);
    });

    it('returns null for malformed JSON string', () => {
      const record = mapRowToCourseOrderRecord(
        makeOrderRow({ hold_skipped_weeks: '{not-valid-json' })
      );
      expect(record.holdSkippedWeeks).toBeNull();
    });

    it('returns null for non-array JSON string', () => {
      const record = mapRowToCourseOrderRecord(
        makeOrderRow({ hold_skipped_weeks: '{"weekIndex":1}' })
      );
      expect(record.holdSkippedWeeks).toBeNull();
    });
  });

  describe('CourseOrderMapper.updateAutoRenewalOrder (holdSkippedWeeks)', () => {
    it('includes hold_skipped_weeks in SET clause when holdSkippedWeeks is provided', async () => {
      const skippedWeeks = [
        { weekIndex: 2, lessonDate: '2026-02-09', reason: 'HOLD_CONFLICT' },
      ];
      const query = jest.fn().mockResolvedValue({
        rows: [makeOrderRow({ edit_version: 1, hold_skipped_weeks: skippedWeeks })],
      });
      const client = { query } as unknown as PoolClient;
      const mapper = new CourseOrderMapper(undefined);

      const record = await mapper.updateAutoRenewalOrder(
        'ord1',
        0,
        {
          totalLessons: 4,
          expectedPoints: 480,
          receivedPoints: 480,
          holdSkippedWeeks: skippedWeeks,
        },
        client
      );

      expect(record?.holdSkippedWeeks).toEqual(skippedWeeks);
      const [sql, params] = query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('hold_skipped_weeks = $7');
      expect(params[6]).toBe(JSON.stringify(skippedWeeks));

      const queryClear = jest.fn().mockResolvedValue({
        rows: [makeOrderRow({ edit_version: 2, hold_skipped_weeks: null })],
      });
      const cleared = await mapper.updateAutoRenewalOrder(
        'ord1',
        1,
        {
          totalLessons: 4,
          expectedPoints: 480,
          receivedPoints: 480,
          holdSkippedWeeks: null,
        },
        { query: queryClear } as unknown as PoolClient
      );
      expect(cleared?.holdSkippedWeeks).toBeNull();
      expect((queryClear.mock.calls[0][1] as unknown[])[6]).toBeNull();
    });
  });

  describe('CourseOrderMapper.updateAutoRenewalBoundary', () => {
    it('updates boundary fields only for AUTO_RENEWAL PENDING_CONFIRM orders', async () => {
      const boundary = new Date('2026-02-01T01:00:00Z');
      const query = jest.fn().mockResolvedValue({
        rows: [makeOrderRow({ overdue_cancel_at: boundary, hold_skip_reason: 'ZERO_FREE_WEEKS' })],
      });
      const client = { query } as unknown as PoolClient;
      const mapper = new CourseOrderMapper(undefined);

      const record = await mapper.updateAutoRenewalBoundary(
        'ord1',
        { overdueCancelAt: boundary, holdSkipReason: 'ZERO_FREE_WEEKS' },
        client
      );

      expect(record?.id).toBe('ord000000001');
      const sql = query.mock.calls[0][0] as string;
      expect(sql).toContain('SET overdue_cancel_at = $2');
      expect(sql).toContain('hold_skip_reason = $3');
      expect(sql).toContain('hold_skipped_weeks = $4');
      expect(sql).toContain('WHERE id = $1');
      expect(sql).toContain("source = 'AUTO_RENEWAL'");
      expect(sql).toContain("status = 'PENDING_CONFIRM'");
      expect(query.mock.calls[0][1]).toEqual(['ord1', boundary, 'ZERO_FREE_WEEKS', null]);
    });

    it('serializes non-null holdSkippedWeeks to JSON and maps holdSkippedWeeks on the returned record', async () => {
      const boundary = new Date('2026-02-01T01:00:00Z');
      const skippedWeeks = [
        { weekIndex: 2, lessonDate: '2026-02-09', reason: '1V1_CONFLICT' },
      ];
      const query = jest.fn().mockResolvedValue({
        rows: [
          makeOrderRow({
            overdue_cancel_at: boundary,
            hold_skip_reason: 'PARTIAL_CONFLICT_SKIPPED',
            hold_skipped_weeks: skippedWeeks,
          }),
        ],
      });
      const client = { query } as unknown as PoolClient;
      const mapper = new CourseOrderMapper(undefined);

      const record = await mapper.updateAutoRenewalBoundary(
        'ord1',
        {
          overdueCancelAt: boundary,
          holdSkipReason: 'PARTIAL_CONFLICT_SKIPPED',
          holdSkippedWeeks: skippedWeeks,
        },
        client
      );

      expect(record?.holdSkipReason).toBe('PARTIAL_CONFLICT_SKIPPED');
      expect(record?.holdSkippedWeeks).toEqual(skippedWeeks);
      expect(query.mock.calls[0][1]).toEqual([
        'ord1',
        boundary,
        'PARTIAL_CONFLICT_SKIPPED',
        JSON.stringify(skippedWeeks),
      ]);
    });
  });

  describe('CourseOrderMapper.listByHolderOrTeacherMonitor', () => {
    it('scopes collaborator branches to pending auto-renewal and 1v1 orders via EXISTS semi-joins', async () => {
      const mockDb = createMockDb([
        makeOrderRow({ id: 'ord000000001', source: 'MANUAL' }),
        makeOrderRow({ id: 'ord000000002', holder_account_id: 'mon000000002' }),
      ]);
      const mapper = new CourseOrderMapper(mockDb);

      const records = await mapper.listByHolderOrTeacherMonitor(
        'mon000000001',
        'mpr000000001',
        {
          status: 'PENDING_CONFIRM',
          studentProfileId: 'stu000000001',
          orderKind: 'ONE_ON_ONE',
          limit: 20,
          offset: 5,
        }
      );

      expect(records.map((record) => record.id)).toEqual([
        'ord000000001',
        'ord000000002',
      ]);
      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).not.toContain('SELECT DISTINCT');
      expect(sql).not.toContain('LEFT JOIN dream.teacher_profiles');
      expect(sql).toContain('o.holder_account_id = $1');
      expect(sql).toContain("o.source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED')");
      expect(sql).toContain("o.status = 'PENDING_CONFIRM'");
      expect(sql).toContain("o.order_kind = 'ONE_ON_ONE'");
      expect(sql).toContain('EXISTS (');
      expect(sql).toContain('FROM dream.teacher_profiles t');
      expect(sql).toContain('FROM dream.timeslots ts');
      expect(sql).toContain('COALESCE(ts.current_teacher_id, ts.original_teacher_id)');
      expect(sql).toContain('o.status = $3');
      expect(sql).toContain('o.order_kind = $4');
      expect(sql).toContain('o.student_profile_id = $5');
      expect(sql).toContain('ORDER BY o.created_at DESC, o.id DESC');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([
        'mon000000001',
        'mpr000000001',
        'PENDING_CONFIRM',
        'ONE_ON_ONE',
        'stu000000001',
        20,
        5,
      ]);
    });

    it('clamps paging and disables the collaborator branch when monitor id is null', async () => {
      const mockDb = createMockDb([]);
      const mapper = new CourseOrderMapper(mockDb);

      await mapper.listByHolderOrTeacherMonitor('mon000000001', null, {
        limit: 999,
        offset: -5,
      });

      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).toContain('$2::varchar IS NOT NULL');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual(['mon000000001', null, 200, 0]);
    });
  });

  describe('TeacherSlotOccupancyMapper.listActiveHoldsByOrderId', () => {
    it('lists RENEWAL_HOLD and PRE_SCHEDULE_HOLD rows for an order in schedule order', async () => {
      const mockDb = createMockDb([makeOccupancyRow()]);
      const mapper = new TeacherSlotOccupancyMapper(mockDb);

      const records = await mapper.listActiveHoldsByOrderId('ord000000001');

      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        lessonDate: '2026-12-08',
        slotStartAt: '09:30',
        slotEndAt: '10:00',
        occupancyKind: 'RENEWAL_HOLD',
        renewalOrderId: 'ord000000001',
      });
      const sql = mockDb.executeQuery.mock.calls[0][0] as string;
      expect(sql).toContain('FROM dream.teacher_slot_occupancies');
      expect(sql).toContain('renewal_order_id = $1');
      expect(sql).toContain("occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')");
      expect(sql).toContain('ORDER BY lesson_date ASC, slot_start_at ASC');
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual(['ord000000001']);
    });

    it('tryInsertHoldOccupancies binds occupancyKind parameter and defaults to RENEWAL_HOLD', async () => {
      const query = jest.fn().mockResolvedValue({
        rows: [
          makeOccupancyRow({ id: 'occ000000010', occupancy_kind: 'RENEWAL_HOLD' }),
          makeOccupancyRow({ id: 'occ000000011', occupancy_kind: 'PRE_SCHEDULE_HOLD' }),
        ],
      });
      const client = { query } as unknown as PoolClient;
      const mapper = new TeacherSlotOccupancyMapper(undefined);
      const start = new Date('2026-12-08T01:30:00Z');
      const end = new Date('2026-12-08T02:00:00Z');

      const inserted = await mapper.tryInsertHoldOccupancies(
        [
          {
            id: 'occ000000010',
            teacherId: 'tch000000001',
            lessonDate: '2026-12-08',
            slotStartAt: '09:30',
            slotEndAt: '10:00',
            lessonStartAt: start,
            lessonEndAt: end,
            renewalOrderId: 'ord000000001',
            holdStudentProfileId: 'stu000000001',
          },
          {
            id: 'occ000000011',
            teacherId: 'tch000000001',
            lessonDate: '2026-12-08',
            slotStartAt: '10:00',
            slotEndAt: '10:30',
            lessonStartAt: start,
            lessonEndAt: end,
            occupancyKind: 'PRE_SCHEDULE_HOLD',
            renewalOrderId: 'ord000000002',
            holdStudentProfileId: 'stu000000001',
          },
        ],
        client
      );

      expect(inserted.map((row) => row.occupancyKind)).toEqual([
        'RENEWAL_HOLD',
        'PRE_SCHEDULE_HOLD',
      ]);
      const [sql, params] = query.mock.calls[0] as [string, unknown[]];
      expect(sql).not.toContain("'RENEWAL_HOLD'");
      expect(params).toContain('RENEWAL_HOLD');
      expect(params).toContain('PRE_SCHEDULE_HOLD');
    });
  });

  describe('CourseOrderMapper Phase 1 PRE_SCHEDULED queries', () => {
    it('findByIdempotencyKey maps pre_schedule_kind and idempotency_key', async () => {
      const mockDb = createMockDb([
        makeOrderRow({
          id: 'ordpre000001',
          source: 'PRE_SCHEDULED',
          pre_schedule_kind: 'FIXED',
          idempotency_key: 'idem_pre_1',
        }),
      ]);
      const mapper = new CourseOrderMapper(mockDb);

      const record = await mapper.findByIdempotencyKey('idem_pre_1');

      expect(record?.preScheduleKind).toBe('FIXED');
      expect(record?.idempotencyKey).toBe('idem_pre_1');
      const [sql, params] = mockDb.getOne.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain('WHERE idempotency_key = $1');
      expect(params).toEqual(['idem_pre_1']);
    });

    it('findActivePreScheduledByStudentTeacher filters student, teacher, PRE_SCHEDULED, kind, and PENDING_CONFIRM', async () => {
      const mockDb = createMockDb([
        makeOrderRow({
          id: 'ordpre000002',
          source: 'PRE_SCHEDULED',
          pre_schedule_kind: 'TEMP',
        }),
      ]);
      const mapper = new CourseOrderMapper(mockDb);

      const records = await mapper.findActivePreScheduledByStudentTeacher(
        'stu000000001',
        'tch000000001',
        'TEMP'
      );

      expect(records).toHaveLength(1);
      expect(records[0].preScheduleKind).toBe('TEMP');
      const [sql, params] = mockDb.executeQuery.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain("source = 'PRE_SCHEDULED'");
      expect(sql).toContain('pre_schedule_kind = $3');
      expect(sql).toContain("status = 'PENDING_CONFIRM'");
      expect(params).toEqual(['stu000000001', 'tch000000001', 'TEMP']);
    });

    it('listOverdueHoldOrdersPending and listPendingHoldOrdersBetween include AUTO_RENEWAL and PRE_SCHEDULED', async () => {
      const mockDb = createMockDb([makeOrderRow({ source: 'PRE_SCHEDULED', pre_schedule_kind: 'FIXED' })]);
      const mapper = new CourseOrderMapper(mockDb);
      const now = new Date('2026-12-10T00:00:00Z');
      const until = new Date('2026-12-12T00:00:00Z');

      await mapper.listOverdueHoldOrdersPending(now, 50, 10);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain(
        "source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED')"
      );
      expect(mockDb.executeQuery.mock.calls[0][1]).toEqual([now, 50, 10]);

      await mapper.listPendingHoldOrdersBetween(now, until, 100);
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain(
        "source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED')"
      );
      expect(mockDb.executeQuery.mock.calls[1][1]).toEqual([now, until, 100]);
    });

    it('updatePreScheduledOrder updates fields with optimistic lock scoped to PRE_SCHEDULED', async () => {
      const boundary = new Date('2026-12-15T00:00:00Z');
      const query = jest.fn().mockResolvedValue({
        rows: [
          makeOrderRow({
            id: 'ordpre000003',
            source: 'PRE_SCHEDULED',
            pre_schedule_kind: 'FIXED',
            has_extra_prep_fee: true,
            total_lessons: 8,
            expected_points: 960,
            received_points: 960,
            edit_version: 2,
          }),
        ],
      });
      const client = { query } as unknown as PoolClient;
      const mapper = new CourseOrderMapper(undefined);

      const updated = await mapper.updatePreScheduledOrder(
        'ordpre000003',
        1,
        {
          totalLessons: 8,
          expectedPoints: 960,
          receivedPoints: 960,
          hasExtraPrepFee: true,
          intendedTeacherProfileId: 'tch000000002',
          overdueCancelAt: boundary,
          forceSubmitReason: 'Agreed discount',
        },
        client
      );

      expect(updated?.editVersion).toBe(2);
      const [sql, params] = query.mock.calls[0] as [string, unknown[]];
      expect(sql).toContain("source = 'PRE_SCHEDULED'");
      expect(sql).toContain("status = 'PENDING_CONFIRM'");
      expect(sql).toContain('has_extra_prep_fee = $7');
      expect(sql).toContain('intended_teacher_profile_id = $8');
      expect(sql).toContain('overdue_cancel_at = $9');
      expect(params).toEqual([
        'ordpre000003',
        1,
        8,
        960,
        960,
        'Agreed discount',
        true,
        'tch000000002',
        boundary,
      ]);
    });
  });

  describe('migration_v018 config seed', () => {
    it('inserts auto_renewal_urgent_remind_hours idempotently', () => {
      const migrationPath = path.resolve(
        __dirname,
        '../../../db-schema/migration_v018_system_config_auto_renewal.sql'
      );
      const content = fs.readFileSync(migrationPath, 'utf8');
      expect(content).toContain("'auto_renewal_urgent_remind_hours'");
      expect(content).toContain("'48'::jsonb");
      expect(content).toContain("'cfg_rnwl_001'");
      expect(content).toContain('WHERE NOT EXISTS');
    });
  });

  describe('migration_v022 config seed', () => {
    it('inserts trial_order_max_lessons idempotently', () => {
      const migrationPath = path.resolve(
        __dirname,
        '../../../db-schema/migration_v022_system_config_trial_order_max_lessons.sql'
      );
      const content = fs.readFileSync(migrationPath, 'utf8');
      expect(content).toContain("'trial_order_max_lessons'");
      expect(content).toContain("'50'::jsonb");
      expect(content).toContain("'cfg_tril_001'");
      expect(content).toContain('WHERE NOT EXISTS');
    });
  });
});

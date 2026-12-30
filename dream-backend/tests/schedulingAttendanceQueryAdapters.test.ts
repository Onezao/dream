/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { PoolClient } from 'pg';
import { ApiError } from '@topeetop/shared-core';
import type {
  ClassMapper,
  PriceTierMapper,
  StudentProfileMapper,
  TeacherProfileMapper,
  TeacherScheduleContext,
  TeacherScheduleQueryPort,
  TimeslotMapper,
} from '@topeetop/dream-core';
import { CandidateTeacherPoolAdapter } from '../src/adapters/candidateTeacherPool.adapter.js';
import { AttendanceOwnershipAdapter } from '../src/adapters/attendanceOwnership.adapter.js';
import { AttendanceTeacherPricingAdapter } from '../src/adapters/attendanceTeacherPricing.adapter.js';
import { ClassScheduleAdapter } from '../src/adapters/classSchedule.adapter.js';

const client = { query: jest.fn() } as unknown as PoolClient;

describe('M3 port query adapters', () => {
  describe('CandidateTeacherPoolAdapter', () => {
    it('keeps only ACTIVE teachers and maps priceTierPoints to currentPricePoints', async () => {
      const findAllWithDetails = jest.fn().mockResolvedValue([
        {
          id: 'tch_active',
          displayName: 'Active Teacher',
          monitorProfileId: 'mon_1',
          status: 'ACTIVE',
          resignationDate: null,
          currentPriceTierId: 'pt_1',
          priceTierPoints: 120,
        },
        {
          id: 'tch_resigning',
          displayName: 'Resigning Teacher',
          monitorProfileId: 'mon_2',
          status: 'RESIGNING',
          resignationDate: '2026-12-31',
          currentPriceTierId: 'pt_2',
          priceTierPoints: 90,
        },
        {
          id: 'tch_pending',
          displayName: 'Pending Teacher',
          monitorProfileId: null,
          status: 'PENDING_BIND',
          resignationDate: null,
          currentPriceTierId: null,
          priceTierPoints: null,
        },
      ]);
      const teacherProfileMapper = { findAllWithDetails } as unknown as TeacherProfileMapper;
      const adapter = new CandidateTeacherPoolAdapter({ teacherProfileMapper });

      const result = await adapter.listActiveTeachers(client);

      expect(findAllWithDetails).toHaveBeenCalledWith(client);
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual({
        teacherId: 'tch_active',
        displayName: 'Active Teacher',
        monitorProfileId: 'mon_1',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'pt_1',
        currentPricePoints: 120,
      });
    });

    it('maps active price tiers and forwards the transaction client', async () => {
      const listActive = jest.fn().mockResolvedValue([
        {
          id: 'pt_1',
          points: 100,
          labelZh: '一档',
          labelEn: 'Tier 1',
          status: 'ACTIVE',
          createdBy: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        },
        {
          id: 'pt_2',
          points: 150,
          labelZh: '二档',
          labelEn: 'Tier 2',
          status: 'ACTIVE',
          createdBy: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        },
      ]);
      const priceTierMapper = { listActive } as unknown as PriceTierMapper;
      const adapter = new CandidateTeacherPoolAdapter({ priceTierMapper });

      const result = await adapter.listActivePriceTiers(client);

      expect(listActive).toHaveBeenCalledWith(client);
      expect(result).toEqual([
        { id: 'pt_1', points: 100 },
        { id: 'pt_2', points: 150 },
      ]);
    });
  });

  describe('AttendanceOwnershipAdapter', () => {
    it('maps teacher, class and student ownership records', async () => {
      const teacherProfileMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'tch_1',
          monitorProfileId: 'mon_1',
          status: 'ACTIVE',
          resignationDate: '2027-01-01',
          displayName: 'Teacher One',
        }),
      } as unknown as TeacherProfileMapper;
      const classMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'cls_1',
          monitorProfileId: 'mon_1',
          name: 'Class One',
        }),
      } as unknown as ClassMapper;
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'stu_1',
          accountId: 'acc_1',
          trialOwnerMonitorId: 'mon_trial',
          englishName: 'Alice',
        }),
      } as unknown as StudentProfileMapper;

      const adapter = new AttendanceOwnershipAdapter({
        teacherProfileMapper,
        classMapper,
        studentProfileMapper,
      });

      await expect(adapter.getTeacherOwnership('tch_1', client)).resolves.toEqual({
        teacherId: 'tch_1',
        monitorProfileId: 'mon_1',
        monitorDisplayName: null,
        status: 'ACTIVE',
        resignationDate: '2027-01-01',
        displayName: 'Teacher One',
      });
      await expect(adapter.getClassOwnership('cls_1', client)).resolves.toEqual({
        classId: 'cls_1',
        monitorProfileId: 'mon_1',
        monitorDisplayName: null,
        name: 'Class One',
      });
      await expect(adapter.getStudentOwnership('stu_1', client)).resolves.toEqual({
        studentProfileId: 'stu_1',
        accountId: 'acc_1',
        monitorProfileId: 'mon_trial',
        displayName: 'Alice',
      });

      expect(teacherProfileMapper.findById).toHaveBeenCalledWith('tch_1', client);
      expect(classMapper.findById).toHaveBeenCalledWith('cls_1', client);
      expect(studentProfileMapper.findById).toHaveBeenCalledWith('stu_1', client);
    });

    it('returns an empty accountId when the student has no bound account', async () => {
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'stu_unbound',
          accountId: null,
          trialOwnerMonitorId: null,
          englishName: 'Bob',
        }),
      } as unknown as StudentProfileMapper;

      const adapter = new AttendanceOwnershipAdapter({ studentProfileMapper });

      const result = await adapter.getStudentOwnership('stu_unbound');

      expect(result).toEqual({
        studentProfileId: 'stu_unbound',
        accountId: '',
        monitorProfileId: null,
        displayName: 'Bob',
      });
    });

    it('throws 404 TEACHER_NOT_FOUND when the teacher is missing', async () => {
      const findById = jest.fn().mockResolvedValue(null);
      const adapter = new AttendanceOwnershipAdapter({
        teacherProfileMapper: { findById } as unknown as TeacherProfileMapper,
      });

      const error = await adapter.getTeacherOwnership('tch_missing').catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(404);
      expect((error as ApiError).errorCode).toBe('TEACHER_NOT_FOUND');
      expect(findById).toHaveBeenCalledWith('tch_missing', undefined);
    });

    it('throws 404 CLASS_NOT_FOUND when the class is missing', async () => {
      const findById = jest.fn().mockResolvedValue(null);
      const adapter = new AttendanceOwnershipAdapter({
        classMapper: { findById } as unknown as ClassMapper,
      });

      const error = await adapter.getClassOwnership('cls_missing').catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(404);
      expect((error as ApiError).errorCode).toBe('CLASS_NOT_FOUND');
      expect(findById).toHaveBeenCalledWith('cls_missing', undefined);
    });

    it('throws 404 STUDENT_NOT_FOUND when the student profile is missing', async () => {
      const findById = jest.fn().mockResolvedValue(null);
      const adapter = new AttendanceOwnershipAdapter({
        studentProfileMapper: { findById } as unknown as StudentProfileMapper,
      });

      const error = await adapter.getStudentOwnership('stu_missing').catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(404);
      expect((error as ApiError).errorCode).toBe('STUDENT_NOT_FOUND');
      expect(findById).toHaveBeenCalledWith('stu_missing', undefined);
    });
  });

  describe('AttendanceTeacherPricingAdapter', () => {
    function buildContext(overrides: Partial<TeacherScheduleContext> = {}): TeacherScheduleContext {
      return {
        teacherId: 'tch_1',
        monitorProfileId: 'mon_1',
        status: 'ACTIVE',
        resignationDate: null,
        currentPriceTierId: 'pt_current',
        currentPricePoints: 100,
        pendingPriceSchedule: null,
        weeklyTemplate: {} as TeacherScheduleContext['weeklyTemplate'],
        ...overrides,
      };
    }

    function buildAdapter(context: TeacherScheduleContext) {
      const getScheduleContext = jest.fn().mockResolvedValue(context);
      const teacherScheduleQueryPort = {
        getScheduleContext,
      } as unknown as TeacherScheduleQueryPort;
      return {
        adapter: new AttendanceTeacherPricingAdapter({ teacherScheduleQueryPort }),
        getScheduleContext,
      };
    }

    it('returns the current tier when there is no pending price schedule', async () => {
      const { adapter, getScheduleContext } = buildAdapter(buildContext());

      const result = await adapter.getEffectiveTierOnDate('tch_1', '2026-12-15', client);

      expect(getScheduleContext).toHaveBeenCalledWith('tch_1', client);
      expect(result).toEqual({ priceTierId: 'pt_current', pricePoints: 100 });
    });

    it('returns the pending tier when it takes effect on or before the lesson date', async () => {
      const { adapter } = buildAdapter(
        buildContext({
          pendingPriceSchedule: {
            effectiveDate: '2026-12-15',
            toPriceTierId: 'pt_pending',
            toPricePoints: 130,
          },
        })
      );

      const result = await adapter.getEffectiveTierOnDate('tch_1', '2026-12-15');

      expect(result).toEqual({ priceTierId: 'pt_pending', pricePoints: 130 });
    });

    it('keeps the current tier when the pending change takes effect after the lesson date', async () => {
      const { adapter } = buildAdapter(
        buildContext({
          pendingPriceSchedule: {
            effectiveDate: '2026-12-20',
            toPriceTierId: 'pt_pending',
            toPricePoints: 130,
          },
        })
      );

      const result = await adapter.getEffectiveTierOnDate('tch_1', '2026-12-15');

      expect(result).toEqual({ priceTierId: 'pt_current', pricePoints: 100 });
    });
  });

  describe('ClassScheduleAdapter', () => {
    it('returns null and does not update when the class has no scheduled lessons', async () => {
      const findEarliestScheduledAtByClass = jest.fn().mockResolvedValue(null);
      const findById = jest.fn();
      const updateClass = jest.fn();
      const adapter = new ClassScheduleAdapter({
        timeslotMapper: { findEarliestScheduledAtByClass } as unknown as TimeslotMapper,
        classMapper: { findById, updateClass } as unknown as ClassMapper,
      });

      const result = await adapter.syncFirstScheduledAt(client, 'cls_1');

      expect(result).toBeNull();
      expect(findEarliestScheduledAtByClass).toHaveBeenCalledWith('cls_1', client);
      expect(findById).not.toHaveBeenCalled();
      expect(updateClass).not.toHaveBeenCalled();
    });

    it('does not overwrite an existing firstScheduledAt', async () => {
      const existing = new Date('2026-11-01T00:00:00.000Z');
      const earliest = new Date('2026-11-10T00:00:00.000Z');
      const findEarliestScheduledAtByClass = jest.fn().mockResolvedValue(earliest);
      const findById = jest.fn().mockResolvedValue({ id: 'cls_1', firstScheduledAt: existing });
      const updateClass = jest.fn();
      const adapter = new ClassScheduleAdapter({
        timeslotMapper: { findEarliestScheduledAtByClass } as unknown as TimeslotMapper,
        classMapper: { findById, updateClass } as unknown as ClassMapper,
      });

      const result = await adapter.syncFirstScheduledAt(client, 'cls_1');

      expect(result).toEqual(earliest);
      expect(findById).toHaveBeenCalledWith('cls_1', client);
      expect(updateClass).not.toHaveBeenCalled();
    });

    it('persists the earliest scheduled time when firstScheduledAt is empty', async () => {
      const earliest = new Date('2026-11-10T00:00:00.000Z');
      const findEarliestScheduledAtByClass = jest.fn().mockResolvedValue(earliest);
      const findById = jest.fn().mockResolvedValue({ id: 'cls_1', firstScheduledAt: null });
      const updateClass = jest.fn().mockResolvedValue({ id: 'cls_1', firstScheduledAt: earliest });
      const adapter = new ClassScheduleAdapter({
        timeslotMapper: { findEarliestScheduledAtByClass } as unknown as TimeslotMapper,
        classMapper: { findById, updateClass } as unknown as ClassMapper,
      });

      const result = await adapter.syncFirstScheduledAt(client, 'cls_1');

      expect(result).toEqual(earliest);
      expect(updateClass).toHaveBeenCalledWith('cls_1', { firstScheduledAt: earliest }, client);
    });

    it('throws 404 CLASS_NOT_FOUND when the class does not exist', async () => {
      const findEarliestScheduledAtByClass = jest
        .fn()
        .mockResolvedValue(new Date('2026-11-10T00:00:00.000Z'));
      const adapter = new ClassScheduleAdapter({
        timeslotMapper: { findEarliestScheduledAtByClass } as unknown as TimeslotMapper,
        classMapper: {
          findById: jest.fn().mockResolvedValue(null),
          updateClass: jest.fn(),
        } as unknown as ClassMapper,
      });

      const error = await adapter.syncFirstScheduledAt(client, 'cls_missing').catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(404);
      expect((error as ApiError).errorCode).toBe('CLASS_NOT_FOUND');
    });
  });
});

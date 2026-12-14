/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  ClassMapper,
  ClassService,
  ClassStudentMapper,
  MonitorProfileMapper,
  TeacherProfileMapper,
} from '../../src/index.js';
import type { GroupClassRecord } from '../../src/types/classCourseware.types.js';
import type {
  MonitorProfileRecord,
  TeacherProfileRecord,
} from '../../src/types/teacherProfile.types.js';

function createMockDb(): { db: DatabaseService; client: PoolClient } {
  const client = {
    query: jest.fn(),
    release: jest.fn(),
  } as unknown as PoolClient;

  const db = {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    query: jest.fn(),
    querySingle: jest.fn(),
  } as unknown as DatabaseService;

  return { db, client };
}

function makeGroupClass(overrides: Partial<GroupClassRecord> = {}): GroupClassRecord {
  return {
    id: 'cls000000001',
    name: 'Phonics Group A',
    shortName: 'PhonicsA',
    monitorProfileId: 'mp0000000001',
    teacherProfileId: null,
    maxStudents: 3,
    feePointsPerLesson: 12,
    status: 'ACTIVE',
    hasEverOrdered: false,
    firstScheduledAt: null,
    autoRenewalPaused: false,
    dissolveReason: null,
    dissolveDisposition: null,
    dissolveRemark: null,
    dissolvedAt: null,
    archivedAt: null,
    createdBy: 'accMonitor01',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

const activeTeacher = {
  id: 'tp0000000001',
  status: 'ACTIVE',
  resignationDate: null,
} as unknown as TeacherProfileRecord;

const activeMonitor = {
  id: 'mp0000000001',
  status: 'ACTIVE',
} as unknown as MonitorProfileRecord;

interface Harness {
  service: ClassService;
  classMapper: {
    findByIdForUpdate: jest.Mock;
    existsShortNameCaseInsensitive: jest.Mock;
    updateClass: jest.Mock;
    create: jest.Mock;
  };
  classStudentMapper: { countActiveByClassId: jest.Mock };
  teacherProfileMapper: { findById: jest.Mock };
  monitorProfileMapper: { findById: jest.Mock };
  auditLogMapper: { append: jest.Mock };
}

function buildHarness(
  existing: GroupClassRecord,
  options: { activeMemberCount?: number } = {}
): Harness {
  const { db } = createMockDb();

  const classMapper = {
    findByIdForUpdate: jest.fn().mockResolvedValue(existing),
    existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(false),
    updateClass: jest
      .fn()
      .mockImplementation(async (_id: string, data: Record<string, unknown>) => ({
        ...existing,
        ...data,
      })),
    create: jest.fn().mockImplementation(async (data: GroupClassRecord) => ({
      ...makeGroupClass(data),
      id: 'cls000000002',
    })),
  };

  const classStudentMapper = {
    countActiveByClassId: jest.fn().mockResolvedValue(options.activeMemberCount ?? 0),
  };

  const teacherProfileMapper = {
    findById: jest.fn().mockResolvedValue(activeTeacher),
  };

  const monitorProfileMapper = {
    findById: jest.fn().mockResolvedValue(activeMonitor),
  };

  const auditLogMapper = {
    append: jest.fn().mockResolvedValue({}),
  };

  const service = new ClassService({
    db,
    classMapper: classMapper as unknown as ClassMapper,
    classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,
    teacherProfileMapper: teacherProfileMapper as unknown as TeacherProfileMapper,
    monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
    auditLogMapper: auditLogMapper as unknown as AuditLogMapper,
  });

  return {
    service,
    classMapper,
    classStudentMapper,
    teacherProfileMapper,
    monitorProfileMapper,
    auditLogMapper,
  };
}

describe('ClassService three-phase field locks', () => {
  describe('Phase 1 (no order, never scheduled)', () => {
    it('allows name, shortName, teacher, maxStudents, fee, and autoRenewalPaused changes', async () => {
      const harness = buildHarness(makeGroupClass());

      const result = await harness.service.updateClass('accMonitor01', 'cls000000001', {
        name: 'Renamed',
        shortName: 'Renamed1',
        teacherProfileId: 'tp0000000001',
        maxStudents: 5,
        feePointsPerLesson: 20,
        autoRenewalPaused: true,
      });

      expect(result.name).toBe('Renamed');
      expect(harness.classMapper.updateClass).toHaveBeenCalledTimes(1);
      const submitted = harness.classMapper.updateClass.mock.calls[0][1];
      expect(submitted).toMatchObject({
        name: 'Renamed',
        shortName: 'Renamed1',
        teacherProfileId: 'tp0000000001',
        maxStudents: 5,
        feePointsPerLesson: 20,
        autoRenewalPaused: true,
      });
    });
  });

  describe('Phase 2 (has ordered, never scheduled)', () => {
    const phase2 = makeGroupClass({ hasEverOrdered: true, firstScheduledAt: null });

    it('rejects maxStudents changes with 409 CLASS_FIELD_LOCKED_AFTER_ORDER', async () => {
      const harness = buildHarness(phase2);

      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', { maxStudents: 5 })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_FIELD_LOCKED_AFTER_ORDER',
      });
      expect(harness.classMapper.updateClass).not.toHaveBeenCalled();
    });

    it('rejects feePointsPerLesson changes with 409 CLASS_FIELD_LOCKED_AFTER_ORDER', async () => {
      const harness = buildHarness(phase2);

      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', {
          feePointsPerLesson: 30,
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_FIELD_LOCKED_AFTER_ORDER',
      });
      expect(harness.classMapper.updateClass).not.toHaveBeenCalled();
    });

    it('allows resubmitting identical maxStudents and fee values', async () => {
      const harness = buildHarness(phase2);

      await harness.service.updateClass('accMonitor01', 'cls000000001', {
        maxStudents: phase2.maxStudents,
        feePointsPerLesson: phase2.feePointsPerLesson,
        name: 'Renamed',
      });

      expect(harness.classMapper.updateClass).toHaveBeenCalledTimes(1);
      expect(harness.classStudentMapper.countActiveByClassId).not.toHaveBeenCalled();
    });

    it('still allows reassigning the teacher before the first schedule', async () => {
      const harness = buildHarness(phase2);

      const result = await harness.service.updateClass('accMonitor01', 'cls000000001', {
        teacherProfileId: 'tp0000000001',
      });

      expect(result.teacherProfileId).toBe('tp0000000001');
      expect(harness.teacherProfileMapper.findById).toHaveBeenCalledWith(
        'tp0000000001',
        expect.anything()
      );
    });
  });

  describe('Phase 3 (first lesson scheduled)', () => {
    const phase3 = makeGroupClass({
      hasEverOrdered: true,
      firstScheduledAt: new Date('2026-12-10T00:00:00Z'),
      teacherProfileId: 'tp0000000001',
    });

    it('rejects teacher changes with 409 CLASS_FIELD_LOCKED_AFTER_SCHEDULE', async () => {
      const harness = buildHarness(phase3);

      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', {
          teacherProfileId: 'tp0000000002',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_FIELD_LOCKED_AFTER_SCHEDULE',
      });
      expect(harness.classMapper.updateClass).not.toHaveBeenCalled();
    });

    it('keeps maxStudents and fee locked after schedule', async () => {
      const harness = buildHarness(phase3);

      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', { maxStudents: 8 })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_FIELD_LOCKED_AFTER_ORDER',
      });
      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', {
          feePointsPerLesson: 99,
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_FIELD_LOCKED_AFTER_ORDER',
      });
    });

    it('allows name, shortName, and autoRenewalPaused changes', async () => {
      const harness = buildHarness(phase3);

      const result = await harness.service.updateClass('accMonitor01', 'cls000000001', {
        name: 'Renamed Phase 3',
        shortName: 'Renamed3',
        autoRenewalPaused: true,
      });

      expect(result.name).toBe('Renamed Phase 3');
      expect(harness.classMapper.updateClass).toHaveBeenCalledTimes(1);
    });
  });

  describe('maxStudents active member guard', () => {
    it('rejects shrinking below the active member count', async () => {
      const harness = buildHarness(makeGroupClass({ maxStudents: 8 }), {
        activeMemberCount: 5,
      });

      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', { maxStudents: 4 })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_MAX_STUDENTS_BELOW_ACTIVE_COUNT',
      });
      expect(harness.classMapper.updateClass).not.toHaveBeenCalled();
    });

    it('allows shrinking to exactly the active member count', async () => {
      const harness = buildHarness(makeGroupClass({ maxStudents: 8 }), {
        activeMemberCount: 5,
      });

      const result = await harness.service.updateClass('accMonitor01', 'cls000000001', {
        maxStudents: 5,
      });

      expect(result.maxStudents).toBe(5);
    });
  });

  describe('teacher eligibility', () => {
    it('rejects missing, non-ACTIVE, or resigning teachers on create with 409 CLASS_TEACHER_NOT_ACTIVE', async () => {
      for (const teacher of [
        null,
        { id: 'tp1', status: 'RESIGNING', resignationDate: '2026-12-20' },
        { id: 'tp1', status: 'ACTIVE', resignationDate: '2026-12-20' },
        { id: 'tp1', status: 'ON_LEAVE', resignationDate: null },
      ]) {
        const harness = buildHarness(makeGroupClass());
        harness.teacherProfileMapper.findById.mockResolvedValue(teacher);

        await expect(
          harness.service.createClass('accMonitor01', {
            name: 'New Class',
            shortName: 'NewClass1',
            monitorProfileId: 'mp0000000001',
            teacherProfileId: 'tp1',
            maxStudents: 3,
            feePointsPerLesson: 10,
          })
        ).rejects.toMatchObject({
          statusCode: 409,
          errorCode: 'CLASS_TEACHER_NOT_ACTIVE',
        });
        expect(harness.classMapper.create).not.toHaveBeenCalled();
      }
    });

    it('rejects missing, non-ACTIVE, or resigning teachers on update with 409 CLASS_TEACHER_NOT_ACTIVE', async () => {
      const harness = buildHarness(makeGroupClass());
      harness.teacherProfileMapper.findById.mockResolvedValue({
        id: 'tp0000000002',
        status: 'ACTIVE',
        resignationDate: '2026-12-20',
      });

      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', {
          teacherProfileId: 'tp0000000002',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_TEACHER_NOT_ACTIVE',
      });
      expect(harness.classMapper.updateClass).not.toHaveBeenCalled();
    });

    it('rejects switching to a non-ACTIVE teacher with 409 CLASS_TEACHER_NOT_ACTIVE', async () => {
      const harness = buildHarness(
        makeGroupClass({ teacherProfileId: 'tp0000000001' })
      );
      harness.teacherProfileMapper.findById.mockResolvedValue({
        id: 'tp0000000002',
        status: 'ON_LEAVE',
        resignationDate: null,
      });

      await expect(
        harness.service.updateClass('accMonitor01', 'cls000000001', {
          teacherProfileId: 'tp0000000002',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_TEACHER_NOT_ACTIVE',
      });
      expect(harness.classMapper.updateClass).not.toHaveBeenCalled();
    });

    it('allows unrelated edits when the resubmitted teacher is unchanged but resigning', async () => {
      const harness = buildHarness(
        makeGroupClass({ teacherProfileId: 'tp0000000001' })
      );
      harness.teacherProfileMapper.findById.mockResolvedValue({
        id: 'tp0000000001',
        status: 'RESIGNING',
        resignationDate: '2026-12-20',
      });

      const result = await harness.service.updateClass('accMonitor01', 'cls000000001', {
        teacherProfileId: 'tp0000000001',
        name: 'Renamed During Resignation Window',
        autoRenewalPaused: true,
      });

      expect(result.name).toBe('Renamed During Resignation Window');
      expect(result.teacherProfileId).toBe('tp0000000001');
      expect(harness.teacherProfileMapper.findById).not.toHaveBeenCalled();
      expect(harness.classMapper.updateClass).toHaveBeenCalledTimes(1);
    });
  });

  describe('ownership immutability', () => {
    it('ignores a monitorProfileId injected through an untyped update payload', async () => {
      const harness = buildHarness(makeGroupClass());

      await harness.service.updateClass('accMonitor01', 'cls000000001', {
        name: 'Renamed',
        monitorProfileId: 'mpHijacked001',
      } as never);

      const submitted = harness.classMapper.updateClass.mock.calls[0][1];
      expect(submitted).not.toHaveProperty('monitorProfileId');
      expect(submitted).toEqual({ name: 'Renamed' });
    });

    it('validates the owning monitor is ACTIVE when creating a class', async () => {
      const harness = buildHarness(makeGroupClass());
      harness.monitorProfileMapper.findById.mockResolvedValue({
        id: 'mp0000000001',
        status: 'RESIGNED',
      });

      await expect(
        harness.service.createClass('accAdmin01', {
          name: 'New Class',
          shortName: 'NewClass1',
          monitorProfileId: 'mp0000000001',
          maxStudents: 3,
          feePointsPerLesson: 10,
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_MONITOR_NOT_ACTIVE',
      });
      expect(harness.classMapper.create).not.toHaveBeenCalled();
    });
  });
});

/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ClassMapper,
  ClassStudentMapper,
  MonitorProfileMapper,
  StudentProfileMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  type LearningProgressActor,
  type MonitorProfileRecord,
} from '@topeetop/dream-core';
import { LearningProgressAuthAdapter } from '../../src/adapters/learningProgressAuth.adapter.js';

const client = {} as PoolClient;

const parent: LearningProgressActor = { accountId: 'accParent001', role: 'parent' };
const monitor: LearningProgressActor = {
  accountId: 'accMonitor01',
  role: 'monitor',
  monitorProfileId: 'mp0000000001',
};
const teacher: LearningProgressActor = {
  accountId: 'accTeacher01',
  role: 'teacher',
  teacherProfileId: 'tp0000000001',
};
const admin: LearningProgressActor = { accountId: 'accAdmin0001', role: 'admin' };

function makeMappers() {
  const studentProfileMapper = {
    findById: jest.fn(),
    isOwnedByAccount: jest.fn(),
    hasMonitorDynamicAccess: jest.fn(),
  } as unknown as jest.Mocked<StudentProfileMapper>;

  const classMapper = {
    findById: jest.fn(),
  } as unknown as jest.Mocked<ClassMapper>;

  const classStudentMapper = {
    hasActiveMembershipUnderMonitor: jest.fn(),
    hasActiveMembershipUnderTeacher: jest.fn(),
    hasActiveMembershipInScheduledClassForTeacher: jest.fn(),
    hasActiveMemberForParentAccount: jest.fn(),
    hasReadableMemberForParentAccount: jest.fn(),
  } as unknown as jest.Mocked<ClassStudentMapper>;

  const timeslotMapper = {
    hasNonCancelledLessonUnderMonitor: jest.fn(),
    hasActiveStudentAccessForTeacher: jest.fn(),
    hasScheduledOneOnOneForTeacher: jest.fn(),
    hasRecentCompletedOneOnOneForTeacher: jest.fn(),
    countScheduledByClass: jest.fn(),
    hasScheduledClassForTeacher: jest.fn(),
    hasTeacherTaughtInClass: jest.fn(),
  } as unknown as jest.Mocked<TimeslotMapper>;

  for (const fn of [
    studentProfileMapper.isOwnedByAccount,
    studentProfileMapper.hasMonitorDynamicAccess,
    classStudentMapper.hasActiveMembershipUnderMonitor,
    classStudentMapper.hasActiveMembershipUnderTeacher,
    classStudentMapper.hasActiveMembershipInScheduledClassForTeacher,
    classStudentMapper.hasActiveMemberForParentAccount,
    classStudentMapper.hasReadableMemberForParentAccount,
    timeslotMapper.hasNonCancelledLessonUnderMonitor,
    timeslotMapper.hasActiveStudentAccessForTeacher,
    timeslotMapper.hasScheduledOneOnOneForTeacher,
    timeslotMapper.hasRecentCompletedOneOnOneForTeacher,
    timeslotMapper.hasScheduledClassForTeacher,
    timeslotMapper.hasTeacherTaughtInClass,
  ]) {
    fn.mockResolvedValue(false);
  }
  timeslotMapper.countScheduledByClass.mockResolvedValue(0);

  const monitorProfileMapper = {
    findById: jest.fn(),
    findByAccountId: jest.fn(),
  } as unknown as jest.Mocked<MonitorProfileMapper>;

  const teacherProfileMapper = {
    findByAccountId: jest.fn(),
  } as unknown as jest.Mocked<TeacherProfileMapper>;

  const adapter = new LearningProgressAuthAdapter({
    studentProfileMapper,
    classMapper,
    classStudentMapper,
    timeslotMapper,
    monitorProfileMapper,
    teacherProfileMapper,
  });

  return {
    adapter,
    studentProfileMapper,
    classMapper,
    classStudentMapper,
    timeslotMapper,
    monitorProfileMapper,
    teacherProfileMapper,
  };
}

function makeStudent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'stu000000001',
    accountId: 'accParent001',
    status: 'ACTIVE',
    trialOwnerMonitorId: null,
    ...overrides,
  } as never;
}

function makeClass(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cls000000001',
    status: 'ACTIVE',
    monitorProfileId: 'mp0000000001',
    teacherProfileId: 'tp0000000001',
    ...overrides,
  } as never;
}

function makeMonitor(overrides: Partial<MonitorProfileRecord> = {}): MonitorProfileRecord {
  return {
    id: 'mp0000000001',
    status: 'ACTIVE',
    ...overrides,
  } as MonitorProfileRecord;
}

describe('LearningProgressAuthAdapter', () => {
  let mocks: ReturnType<typeof makeMappers>;

  beforeEach(() => {
    mocks = makeMappers();
    mocks.monitorProfileMapper.findById.mockResolvedValue(makeMonitor());
    mocks.monitorProfileMapper.findByAccountId.mockResolvedValue(makeMonitor());
  });

  describe('STUDENT read', () => {
    it('allows the owning parent regardless of student status', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(
        makeStudent({ status: 'ARCHIVED' })
      );

      await expect(
        mocks.adapter.assertCanReadProgress(parent, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
    });

    it('denies an unrelated parent', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());

      await expect(
        mocks.adapter.assertCanReadProgress(
          { accountId: 'accOther001', role: 'parent' },
          'STUDENT',
          'stu000000001',
          client
        )
      ).resolves.toBe(false);
    });

    it('allows a monitor linked through an active class membership', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.timeslotMapper.hasNonCancelledLessonUnderMonitor.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipUnderMonitor.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanReadProgress(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
    });

    it('allows a monitor holding the trial student', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(
        makeStudent({ trialOwnerMonitorId: 'mp0000000001' })
      );

      await expect(
        mocks.adapter.assertCanReadProgress(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      expect(mocks.timeslotMapper.hasNonCancelledLessonUnderMonitor).not.toHaveBeenCalled();
    });

    it('allows a monitor with dynamic access to read', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanReadProgress(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      expect(mocks.studentProfileMapper.hasMonitorDynamicAccess).toHaveBeenCalledWith(
        'mp0000000001',
        'accMonitor01',
        'stu000000001',
        client
      );
      expect(mocks.timeslotMapper.hasNonCancelledLessonUnderMonitor).not.toHaveBeenCalled();
    });

    it('denies a RESIGNED monitor even when trial owner or dynamic access would match', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(
        makeStudent({ trialOwnerMonitorId: 'mp0000000001' })
      );
      mocks.monitorProfileMapper.findById.mockResolvedValueOnce(
        makeMonitor({ status: 'RESIGNED' })
      );
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValue(true);

      await expect(
        mocks.adapter.assertCanReadProgress(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      expect(mocks.studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();
    });

    it('allows a teacher with a matching non-cancelled lesson and denies other teachers', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValue(makeStudent());
      mocks.timeslotMapper.hasActiveStudentAccessForTeacher.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);

      mocks.timeslotMapper.hasActiveStudentAccessForTeacher.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValueOnce(false);
      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });
    it('allows a substitute teacher covering the student active class to read', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValueOnce(false);
      mocks.timeslotMapper.hasActiveStudentAccessForTeacher.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipInScheduledClassForTeacher.mockResolvedValueOnce(
        true
      );

      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      expect(
        mocks.classStudentMapper.hasActiveMembershipInScheduledClassForTeacher
      ).toHaveBeenCalledWith('stu000000001', 'tp0000000001', client);
    });
  });

  describe('STUDENT manage/update', () => {
    it('allows a parent to manage only an ACTIVE owned student', async () => {
      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValueOnce(true);
      await expect(
        mocks.adapter.assertCanManageBindings(parent, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);

      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValueOnce(false);
      await expect(
        mocks.adapter.assertCanManageBindings(parent, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });

    it('never lets a teacher manage bindings', async () => {
      await expect(
        mocks.adapter.assertCanManageBindings(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });

    it('allows a non-resigned monitor to manage bindings via dynamic access', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      expect(mocks.studentProfileMapper.hasMonitorDynamicAccess).toHaveBeenCalledWith(
        'mp0000000001',
        'accMonitor01',
        'stu000000001',
        client
      );
      expect(mocks.classStudentMapper.hasActiveMembershipUnderMonitor).not.toHaveBeenCalled();
    });

    it('allows a monitor to manage bindings via existing class membership', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.classStudentMapper.hasActiveMembershipUnderMonitor.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
    });

    it('denies a RESIGNED monitor manage bindings even with dynamic access', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.monitorProfileMapper.findById.mockResolvedValueOnce(
        makeMonitor({ status: 'RESIGNED' })
      );
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValue(true);

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      expect(mocks.studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();
    });

    it('denies monitor manage bindings for a non-ACTIVE student even with dynamic access', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(
        makeStudent({ status: 'ARCHIVED' })
      );
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValue(true);

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      expect(mocks.studentProfileMapper.hasMonitorDynamicAccess).not.toHaveBeenCalled();
    });

    it('allows a teacher with a SCHEDULED 1v1 lesson to update progress', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValueOnce(false);
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
    });

    it('allows a teacher with a completed 1v1 lesson within 7 days to update progress', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValueOnce(false);
      mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      expect(
        mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher
      ).toHaveBeenCalledWith('stu000000001', 'tp0000000001', 7, client);
    });

    it('denies teacher updates without any scheduled lesson or active class', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValueOnce(false);
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValueOnce(false);

      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });

    it('allows a substitute teacher covering the student active class to update', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipInScheduledClassForTeacher.mockResolvedValueOnce(
        true
      );

      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
    });

    it('denies update to the replaced original teacher but allows the current substitute', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValue(makeStudent());
      // Mirrors the mapper contract: only the current holder (current_teacher_id) matches.
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockImplementation(
        async (_studentId: string, teacherId: string) => teacherId === 'tpSubstitute01'
      );

      await expect(
        mocks.adapter.assertCanUpdateProgress(
          { accountId: 'accTeacherOriginal', role: 'teacher', teacherProfileId: 'tpOriginal001' },
          'STUDENT',
          'stu000000001',
          client
        )
      ).resolves.toBe(false);

      await expect(
        mocks.adapter.assertCanUpdateProgress(
          { accountId: 'accTeacherSub', role: 'teacher', teacherProfileId: 'tpSubstitute01' },
          'STUDENT',
          'stu000000001',
          client
        )
      ).resolves.toBe(true);
    });

    it('denies all non-admin writes for a non-ACTIVE student', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValue(
        makeStudent({ status: 'ARCHIVED' })
      );

      await expect(
        mocks.adapter.assertCanManageBindings(parent, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });
  });

  describe('CLASS read', () => {
    it('allows the owning monitor and denies another monitor', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(makeClass());
      await expect(
        mocks.adapter.assertCanReadProgress(monitor, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);

      mocks.classMapper.findById.mockResolvedValueOnce(
        makeClass({ monitorProfileId: 'mpOther00001' })
      );
      await expect(
        mocks.adapter.assertCanReadProgress(monitor, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
    });

    it('allows the primary teacher and denies another teacher', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(makeClass());
      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);

      mocks.classMapper.findById.mockResolvedValueOnce(
        makeClass({ teacherProfileId: 'tpOther00001' })
      );
      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
    });

    it('allows a substitute teacher with a SCHEDULED class lesson to read', async () => {
      mocks.classMapper.findById.mockResolvedValue(
        makeClass({ teacherProfileId: 'tpPrimary0001' })
      );
      mocks.timeslotMapper.countScheduledByClass.mockResolvedValueOnce(1);
      mocks.timeslotMapper.hasScheduledClassForTeacher.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);
    });

    it('allows the parent of an ACTIVE class member', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(makeClass());
      mocks.classStudentMapper.hasReadableMemberForParentAccount.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanReadProgress(parent, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);
      expect(
        mocks.classStudentMapper.hasReadableMemberForParentAccount
      ).toHaveBeenCalledWith('cls000000001', 'accParent001', client);
    });

    it('allows the parent of an archived class member (read-only history)', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(makeClass({ status: 'ARCHIVED' }));
      mocks.classStudentMapper.hasReadableMemberForParentAccount.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanReadProgress(parent, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);
      expect(mocks.classStudentMapper.hasActiveMemberForParentAccount).not.toHaveBeenCalled();
    });

    it('denies a parent without a readable class membership', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(makeClass());
      mocks.classStudentMapper.hasReadableMemberForParentAccount.mockResolvedValueOnce(false);

      await expect(
        mocks.adapter.assertCanReadProgress(
          { accountId: 'accOther001', role: 'parent' },
          'CLASS',
          'cls000000001',
          client
        )
      ).resolves.toBe(false);
    });

    it('allows a former substitute teacher who taught an archived class to read history', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(
        makeClass({ status: 'ARCHIVED', teacherProfileId: 'tpPrimary0001' })
      );
      mocks.timeslotMapper.countScheduledByClass.mockResolvedValueOnce(0);
      mocks.timeslotMapper.hasTeacherTaughtInClass.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);
      expect(mocks.timeslotMapper.hasTeacherTaughtInClass).toHaveBeenCalledWith(
        'cls000000001',
        'tp0000000001',
        client
      );
      expect(mocks.timeslotMapper.hasScheduledClassForTeacher).not.toHaveBeenCalled();
    });

    it('denies a teacher who neither teaches nor taught a dissolved class', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(
        makeClass({ status: 'DISSOLVED_EARLY', teacherProfileId: 'tpPrimary0001' })
      );
      mocks.timeslotMapper.countScheduledByClass.mockResolvedValueOnce(0);
      mocks.timeslotMapper.hasTeacherTaughtInClass.mockResolvedValueOnce(false);

      await expect(
        mocks.adapter.assertCanReadProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
    });
  });

  describe('CLASS manage/update', () => {
    it('allows an ACTIVE owning monitor to manage bindings', async () => {
      mocks.classMapper.findById.mockResolvedValueOnce(makeClass());
      mocks.monitorProfileMapper.findById.mockResolvedValueOnce(makeMonitor());

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);
    });

    it.each(['HANDOVER_FROZEN', 'RESIGNED'] as const)(
      'denies a %s owning monitor',
      async (status) => {
        mocks.classMapper.findById.mockResolvedValueOnce(makeClass());
        mocks.monitorProfileMapper.findById.mockResolvedValueOnce(
          makeMonitor({ status })
        );

        await expect(
          mocks.adapter.assertCanManageBindings(monitor, 'CLASS', 'cls000000001', client)
        ).resolves.toBe(false);
      }
    );

    it('never lets a teacher manage class bindings', async () => {
      await expect(
        mocks.adapter.assertCanManageBindings(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
    });

    it('allows the primary teacher to update when the class has a SCHEDULED lesson', async () => {
      mocks.classMapper.findById.mockResolvedValue(makeClass());
      mocks.monitorProfileMapper.findById.mockResolvedValue(makeMonitor());
      mocks.timeslotMapper.countScheduledByClass.mockResolvedValueOnce(1);

      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);
    });

    it('denies the primary teacher when the class has no SCHEDULED lesson', async () => {
      mocks.classMapper.findById.mockResolvedValue(makeClass());
      mocks.monitorProfileMapper.findById.mockResolvedValue(makeMonitor());
      mocks.timeslotMapper.countScheduledByClass.mockResolvedValueOnce(0);

      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
    });

    it('allows a substitute teacher with a SCHEDULED class lesson', async () => {
      mocks.classMapper.findById.mockResolvedValue(
        makeClass({ teacherProfileId: 'tpPrimary0001' })
      );
      mocks.monitorProfileMapper.findById.mockResolvedValue(makeMonitor());
      mocks.timeslotMapper.countScheduledByClass.mockResolvedValueOnce(2);
      mocks.timeslotMapper.hasScheduledClassForTeacher.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(true);
    });

    it('denies every non-admin write when the class is terminal', async () => {
      mocks.classMapper.findById.mockResolvedValue(
        makeClass({ status: 'DISSOLVED_EARLY' })
      );

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
    });
  });

  describe('bind courseware (assertCanBindCourseware)', () => {
    it('allows a teacher to bind courseware to an ACTIVE student with a scheduled 1v1 lesson', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanBindCourseware(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      expect(mocks.timeslotMapper.hasScheduledOneOnOneForTeacher).toHaveBeenCalledWith(
        'stu000000001',
        'tp0000000001',
        client
      );
      expect(
        mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher
      ).not.toHaveBeenCalled();
    });

    it('allows a teacher to bind courseware to an ACTIVE student with a completed 1v1 lesson within 7 days', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValueOnce(false);
      mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanBindCourseware(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      expect(
        mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher
      ).toHaveBeenCalledWith('stu000000001', 'tp0000000001', 7, client);
    });

    it('denies a teacher from binding courseware to an ARCHIVED student', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(
        makeStudent({ status: 'ARCHIVED' })
      );
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValue(true);
      mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher.mockResolvedValue(true);

      await expect(
        mocks.adapter.assertCanBindCourseware(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      expect(mocks.timeslotMapper.hasScheduledOneOnOneForTeacher).not.toHaveBeenCalled();
      expect(
        mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher
      ).not.toHaveBeenCalled();
    });

    it('denies a teacher with no scheduled or recent 1v1 even when teaching a group class containing the student', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValueOnce(false);
      mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValue(true);
      mocks.classStudentMapper.hasActiveMembershipInScheduledClassForTeacher.mockResolvedValue(
        true
      );

      await expect(
        mocks.adapter.assertCanBindCourseware(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      expect(mocks.classStudentMapper.hasActiveMembershipUnderTeacher).not.toHaveBeenCalled();
      expect(
        mocks.classStudentMapper.hasActiveMembershipInScheduledClassForTeacher
      ).not.toHaveBeenCalled();
    });

    it('denies a teacher from binding courseware to a CLASS', async () => {
      await expect(
        mocks.adapter.assertCanBindCourseware(teacher, 'CLASS', 'cls000000001', client)
      ).resolves.toBe(false);
    });

    it('delegates STUDENT bind checks to canManageStudentBindings for admin, parent, and monitor', async () => {
      await expect(
        mocks.adapter.assertCanBindCourseware(admin, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);

      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValueOnce(true);
      await expect(
        mocks.adapter.assertCanBindCourseware(parent, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValueOnce(false);
      await expect(
        mocks.adapter.assertCanBindCourseware(parent, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);

      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);
      await expect(
        mocks.adapter.assertCanBindCourseware(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      mocks.studentProfileMapper.findById.mockResolvedValueOnce(makeStudent());
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
      mocks.classStudentMapper.hasActiveMembershipUnderMonitor.mockResolvedValueOnce(false);
      await expect(
        mocks.adapter.assertCanBindCourseware(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });
  });

  describe('UNBOUND trial student parity', () => {
    it('allows a teacher with a 1v1 lesson to bind and update UNBOUND students, but never manage bindings', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValue(
        makeStudent({ status: 'UNBOUND', accountId: null, trialOwnerMonitorId: 'mpOwner00001' })
      );
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValue(true);

      await expect(
        mocks.adapter.assertCanBindCourseware(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      await expect(
        mocks.adapter.assertCanUpdateProgress(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
      await expect(
        mocks.adapter.assertCanManageBindings(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });

    it('denies teacher bind on UNBOUND via group class membership alone', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValue(
        makeStudent({ status: 'UNBOUND', accountId: null, trialOwnerMonitorId: 'mpOwner00001' })
      );
      mocks.timeslotMapper.hasScheduledOneOnOneForTeacher.mockResolvedValue(false);
      mocks.timeslotMapper.hasRecentCompletedOneOnOneForTeacher.mockResolvedValue(false);
      mocks.classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValue(true);

      await expect(
        mocks.adapter.assertCanBindCourseware(teacher, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      expect(mocks.classStudentMapper.hasActiveMembershipUnderTeacher).not.toHaveBeenCalled();
    });

    it('allows dynamic-association monitor to manage UNBOUND student bindings via dynamic access or non-cancelled 1v1 lesson', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValue(
        makeStudent({ status: 'UNBOUND', accountId: null, trialOwnerMonitorId: 'mpOther00001' })
      );
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);

      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValueOnce(false);
      mocks.timeslotMapper.hasNonCancelledLessonUnderMonitor.mockResolvedValueOnce(true);

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(true);
    });

    it('denies unrelated monitor and parent on UNBOUND students', async () => {
      mocks.studentProfileMapper.findById.mockResolvedValue(
        makeStudent({ status: 'UNBOUND', accountId: null, trialOwnerMonitorId: 'mpOther00001' })
      );
      mocks.studentProfileMapper.hasMonitorDynamicAccess.mockResolvedValue(false);
      mocks.timeslotMapper.hasNonCancelledLessonUnderMonitor.mockResolvedValue(false);
      mocks.classStudentMapper.hasActiveMembershipUnderMonitor.mockResolvedValue(false);
      mocks.studentProfileMapper.isOwnedByAccount.mockResolvedValue(false);

      await expect(
        mocks.adapter.assertCanManageBindings(monitor, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
      await expect(
        mocks.adapter.assertCanManageBindings(parent, 'STUDENT', 'stu000000001', client)
      ).resolves.toBe(false);
    });
  });

  it('lets admins bypass every ownership and terminal-state check', async () => {
    mocks.studentProfileMapper.findById.mockResolvedValue(
      makeStudent({ status: 'ARCHIVED' })
    );
    mocks.classMapper.findById.mockResolvedValue(makeClass({ status: 'ARCHIVED' }));

    await expect(
      mocks.adapter.assertCanReadProgress(admin, 'STUDENT', 'stu000000001', client)
    ).resolves.toBe(true);
    await expect(
      mocks.adapter.assertCanManageBindings(admin, 'CLASS', 'cls000000001', client)
    ).resolves.toBe(true);
    await expect(
      mocks.adapter.assertCanUpdateProgress(admin, 'CLASS', 'cls000000001', client)
    ).resolves.toBe(true);
  });
});

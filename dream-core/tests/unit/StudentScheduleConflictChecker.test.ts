/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  StudentScheduleConflictChecker,
  TimeSlotClock,
  type ExpandedSlot30m,
} from '../../src/modules/scheduling/index.js';

function makeClient(): PoolClient {
  return { query: jest.fn() } as unknown as PoolClient;
}

function expand30m(lessonDate: string, slotStartAt: string): ExpandedSlot30m {
  return TimeSlotClock.computeSlot30m(lessonDate, slotStartAt);
}

function makeChecker(overrides: {
  conflicts?: unknown[];
  holds?: unknown[];
  activeClassIds?: string[];
  groupLessons?: unknown[];
}) {
  const timeslotMapper = {
    findStudent1v1Conflicts: jest.fn().mockResolvedValue(overrides.conflicts ?? []),
    findGroupLessonsByClassIdsInRange: jest.fn().mockResolvedValue(overrides.groupLessons ?? []),
  };
  const occupancyMapper = {
    findStudentHoldConflicts: jest.fn().mockResolvedValue(overrides.holds ?? []),
  };
  const classStudentMapper = {
    listActiveClassIdsByStudent: jest.fn().mockResolvedValue(overrides.activeClassIds ?? []),
  };
  const checker = new StudentScheduleConflictChecker({
    timeslotMapper: timeslotMapper as never,
    occupancyMapper: occupancyMapper as never,
    classStudentMapper: classStudentMapper as never,
  });
  return { checker, timeslotMapper, occupancyMapper, classStudentMapper };
}

describe('StudentScheduleConflictChecker', () => {
  const client = makeClient();
  const slots = [expand30m('2026-12-08', '09:00')];

  it.each([
    {
      name: '1v1 overlap',
      setup: {
        conflicts: [
          { id: 'ts_1v1', originalTeacherId: 'tch_orig', currentTeacherId: 'tch_cur' },
        ],
      },
      expectedMessage: 'Student already has a scheduled 1v1 lesson in the requested slot',
    },
    {
      name: 'active renewal HOLD overlap',
      setup: { holds: [{ teacherId: 'tch_hold' }] },
      expectedMessage: 'Student has an active renewal hold in the requested slot',
    },
    {
      name: 'bound group lesson overlap',
      setup: {
        activeClassIds: ['cls_bound'],
        groupLessons: [{ lessonDate: '2026-12-08', slotStartAt: '09:00', classId: 'cls_bound' }],
      },
      expectedMessage: 'Student has an overlapping group class lesson in the requested slot',
    },
  ])('assertNoOverlap blocks $name with SLOT_CONFLICT_DETECTED', async ({ setup, expectedMessage }) => {
    const { checker } = makeChecker(setup);

    await expect(checker.assertNoOverlap(['stu_1'], slots, client)).rejects.toMatchObject({
      message: expectedMessage,
      statusCode: 409,
      errorCode: 'SLOT_CONFLICT_DETECTED',
    });
  });

  it('assertNoOverlap passes when no 1v1, HOLD, or group lesson overlaps', async () => {
    const { checker, timeslotMapper, occupancyMapper, classStudentMapper } = makeChecker({});

    await expect(checker.assertNoOverlap(['stu_1'], slots, client)).resolves.toBeUndefined();
    expect(timeslotMapper.findStudent1v1Conflicts).toHaveBeenCalledWith(
      'stu_1',
      [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }],
      client
    );
    expect(occupancyMapper.findStudentHoldConflicts).toHaveBeenCalledWith(
      'stu_1',
      [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }],
      client
    );
    expect(classStudentMapper.listActiveClassIdsByStudent).toHaveBeenCalledWith('stu_1', client);
  });

  it('findOverlap reports the blocking type and teacher, and works without a transaction client', async () => {
    const conflictOverlap = await makeChecker({
      conflicts: [{ id: 'ts_1v1', originalTeacherId: 'tch_orig', currentTeacherId: null }],
    }).checker.findOverlap('stu_1', [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }], '2026-12-08', '2026-12-08');
    expect(conflictOverlap).toEqual({
      type: '1V1',
      timeslotId: 'ts_1v1',
      teacherId: 'tch_orig',
    });

    const holdOverlap = await makeChecker({
      holds: [{ teacherId: 'tch_hold' }],
    }).checker.findOverlap('stu_1', [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }], '2026-12-08', '2026-12-08');
    expect(holdOverlap).toEqual({ type: 'HOLD', teacherId: 'tch_hold' });

    const groupOverlap = await makeChecker({
      activeClassIds: ['cls_bound'],
      groupLessons: [{ lessonDate: '2026-12-08', slotStartAt: '09:00', classId: 'cls_bound' }],
    }).checker.findOverlap('stu_1', [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }], '2026-12-08', '2026-12-08');
    expect(groupOverlap).toEqual({ type: 'GROUP', classId: 'cls_bound', teacherId: null });

    const { checker: noClientChecker, timeslotMapper } = makeChecker({});
    const noOverlap = await noClientChecker.findOverlap(
      'stu_1',
      [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }],
      '2026-12-08',
      '2026-12-08'
    );
    expect(noOverlap).toBeNull();
    expect(timeslotMapper.findStudent1v1Conflicts).toHaveBeenCalledWith(
      'stu_1',
      [{ lessonDate: '2026-12-08', slotStartAt: '09:00' }],
      undefined
    );
  });

  it('collectGroupWarnings returns 1V1 and HOLD warnings without throwing', async () => {
    const { checker } = makeChecker({
      conflicts: [{ id: 'ts_1v1', originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' }],
      holds: [{ teacherId: 'tch_2' }],
    });

    const warnings = await checker.collectGroupWarnings(['stu_1'], slots, client);

    expect(warnings).toEqual([
      { studentProfileId: 'stu_1', type: '1V1', teacherId: 'tch_1' },
      { studentProfileId: 'stu_1', type: 'HOLD', teacherId: 'tch_2' },
    ]);
  });

  it('collectGroupWarnings still blocks group-vs-group overlap', async () => {
    const { checker } = makeChecker({
      activeClassIds: ['cls_old'],
      groupLessons: [{ lessonDate: '2026-12-08', slotStartAt: '09:00', classId: 'cls_old' }],
    });

    await expect(checker.collectGroupWarnings(['stu_1'], slots, client)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'SLOT_CONFLICT_DETECTED',
    });
  });

  it('assertNoGroupOverlap allows 1v1/HOLD overlaps and blocks only group-vs-group', async () => {
    const allowed = makeChecker({
      conflicts: [{ id: 'ts_1v1', originalTeacherId: 'tch_1', currentTeacherId: 'tch_1' }],
      holds: [{ teacherId: 'tch_2' }],
    });
    await expect(
      allowed.checker.assertNoGroupOverlap(['stu_1'], slots, client)
    ).resolves.toBeUndefined();

    const blocked = makeChecker({
      activeClassIds: ['cls_old'],
      groupLessons: [{ lessonDate: '2026-12-08', slotStartAt: '09:00', classId: 'cls_old' }],
    });
    await expect(
      blocked.checker.assertNoGroupOverlap(['stu_1'], slots, client)
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'SLOT_CONFLICT_DETECTED' });
  });
});

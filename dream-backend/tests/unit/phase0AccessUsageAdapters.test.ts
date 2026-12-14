/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ClassStudentMapper,
  CourseOrderItemMapper,
  LearningProgressMapper,
  TeacherPriceScheduleMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  type RoleInvalidationNotifier,
} from '@topeetop/dream-core';
import { TeacherStudentAccessAdapter } from '../../src/adapters/teacherStudentAccess.adapter.js';
import { PriceTierUsageAdapter } from '../../src/adapters/priceTierUsage.adapter.js';
import { CoursewareUsageAdapter } from '../../src/adapters/coursewareUsage.adapter.js';
import { StaffRoleInvalidationAdapter } from '../../src/adapters/staffRoleInvalidation.adapter.js';

const client = {} as PoolClient;

function makeTeacherProfileMapper() {
  return { findByAccountId: jest.fn() } as unknown as jest.Mocked<TeacherProfileMapper>;
}

function makeTimeslotMapper() {
  return { hasActiveStudentAccessForTeacher: jest.fn() } as unknown as jest.Mocked<TimeslotMapper>;
}

function makeClassStudentMapper() {
  return { hasActiveMembershipUnderTeacher: jest.fn() } as unknown as jest.Mocked<ClassStudentMapper>;
}

describe('TeacherStudentAccessAdapter', () => {
  let teacherProfileMapper: jest.Mocked<TeacherProfileMapper>;
  let timeslotMapper: jest.Mocked<TimeslotMapper>;
  let classStudentMapper: jest.Mocked<ClassStudentMapper>;
  let adapter: TeacherStudentAccessAdapter;

  beforeEach(() => {
    teacherProfileMapper = makeTeacherProfileMapper();
    timeslotMapper = makeTimeslotMapper();
    classStudentMapper = makeClassStudentMapper();
    adapter = new TeacherStudentAccessAdapter({
      teacherProfileMapper,
      timeslotMapper,
      classStudentMapper,
    });
  });

  it('denies when the account has no teacher profile', async () => {
    teacherProfileMapper.findByAccountId.mockResolvedValueOnce(null);

    await expect(adapter.hasActiveStudentAccess('acc000000001', 'stuProf00001', client)).resolves.toBe(
      false
    );
    expect(timeslotMapper.hasActiveStudentAccessForTeacher).not.toHaveBeenCalled();
    expect(classStudentMapper.hasActiveMembershipUnderTeacher).not.toHaveBeenCalled();
  });

  it('denies a RESIGNED teacher profile', async () => {
    teacherProfileMapper.findByAccountId.mockResolvedValueOnce({
      id: 'tchProf00001',
      status: 'RESIGNED',
    } as never);

    await expect(adapter.hasActiveStudentAccess('acc000000001', 'stuProf00001', client)).resolves.toBe(
      false
    );
    expect(timeslotMapper.hasActiveStudentAccessForTeacher).not.toHaveBeenCalled();
  });

  it('allows an ACTIVE teacher with a matching non-cancelled 1v1 lesson', async () => {
    teacherProfileMapper.findByAccountId.mockResolvedValueOnce({
      id: 'tchProf00001',
      status: 'ACTIVE',
    } as never);
    timeslotMapper.hasActiveStudentAccessForTeacher.mockResolvedValueOnce(true);

    await expect(adapter.hasActiveStudentAccess('acc000000001', 'stuProf00001', client)).resolves.toBe(
      true
    );
    expect(timeslotMapper.hasActiveStudentAccessForTeacher).toHaveBeenCalledWith(
      'tchProf00001',
      'stuProf00001',
      client
    );
    expect(classStudentMapper.hasActiveMembershipUnderTeacher).not.toHaveBeenCalled();
  });

  it('allows an ACTIVE teacher whose group class contains the student as an ACTIVE member', async () => {
    teacherProfileMapper.findByAccountId.mockResolvedValueOnce({
      id: 'tchProf00001',
      status: 'ON_LEAVE',
    } as never);
    timeslotMapper.hasActiveStudentAccessForTeacher.mockResolvedValueOnce(false);
    classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValueOnce(true);

    await expect(adapter.hasActiveStudentAccess('acc000000001', 'stuProf00001', client)).resolves.toBe(
      true
    );
    expect(classStudentMapper.hasActiveMembershipUnderTeacher).toHaveBeenCalledWith(
      'stuProf00001',
      'tchProf00001',
      client
    );
  });

  it('denies when neither a lesson nor an active class membership matches', async () => {
    teacherProfileMapper.findByAccountId.mockResolvedValueOnce({
      id: 'tchProf00001',
      status: 'ACTIVE',
    } as never);
    timeslotMapper.hasActiveStudentAccessForTeacher.mockResolvedValueOnce(false);
    classStudentMapper.hasActiveMembershipUnderTeacher.mockResolvedValueOnce(false);

    await expect(adapter.hasActiveStudentAccess('acc000000001', 'stuProf00001', client)).resolves.toBe(
      false
    );
  });
});

describe('PriceTierUsageAdapter', () => {
  let teacherProfileMapper: jest.Mocked<TeacherProfileMapper>;
  let teacherPriceScheduleMapper: jest.Mocked<TeacherPriceScheduleMapper>;
  let courseOrderItemMapper: jest.Mocked<CourseOrderItemMapper>;
  let adapter: PriceTierUsageAdapter;

  beforeEach(() => {
    teacherProfileMapper = {
      existsByCurrentPriceTier: jest.fn(),
    } as unknown as jest.Mocked<TeacherProfileMapper>;
    teacherPriceScheduleMapper = {
      existsPendingByPriceTier: jest.fn(),
    } as unknown as jest.Mocked<TeacherPriceScheduleMapper>;
    courseOrderItemMapper = {
      existsByPriceTierInNonCancelledOrder: jest.fn(),
    } as unknown as jest.Mocked<CourseOrderItemMapper>;
    adapter = new PriceTierUsageAdapter({
      teacherProfileMapper,
      teacherPriceScheduleMapper,
      courseOrderItemMapper,
    });
  });

  it('is always ready once the real adapter is wired', () => {
    expect(adapter.isReady()).toBe(true);
  });

  it('reports usage when an active teacher currently uses the tier', async () => {
    teacherProfileMapper.existsByCurrentPriceTier.mockResolvedValueOnce(true);

    await expect(adapter.isPriceTierUsed('tier00000001', client)).resolves.toBe(true);
    expect(teacherPriceScheduleMapper.existsPendingByPriceTier).not.toHaveBeenCalled();
    expect(courseOrderItemMapper.existsByPriceTierInNonCancelledOrder).not.toHaveBeenCalled();
  });

  it('reports usage when a PENDING price schedule references the tier', async () => {
    teacherProfileMapper.existsByCurrentPriceTier.mockResolvedValueOnce(false);
    teacherPriceScheduleMapper.existsPendingByPriceTier.mockResolvedValueOnce(true);

    await expect(adapter.isPriceTierUsed('tier00000001', client)).resolves.toBe(true);
    expect(courseOrderItemMapper.existsByPriceTierInNonCancelledOrder).not.toHaveBeenCalled();
  });

  it('reports usage when a non-cancelled order item references the tier', async () => {
    teacherProfileMapper.existsByCurrentPriceTier.mockResolvedValueOnce(false);
    teacherPriceScheduleMapper.existsPendingByPriceTier.mockResolvedValueOnce(false);
    courseOrderItemMapper.existsByPriceTierInNonCancelledOrder.mockResolvedValueOnce(true);

    await expect(adapter.isPriceTierUsed('tier00000001', client)).resolves.toBe(true);
  });

  it('reports no usage when no teacher, schedule, or order references the tier', async () => {
    teacherProfileMapper.existsByCurrentPriceTier.mockResolvedValueOnce(false);
    teacherPriceScheduleMapper.existsPendingByPriceTier.mockResolvedValueOnce(false);
    courseOrderItemMapper.existsByPriceTierInNonCancelledOrder.mockResolvedValueOnce(false);

    await expect(adapter.isPriceTierUsed('tier00000001', client)).resolves.toBe(false);
  });
});

describe('CoursewareUsageAdapter', () => {
  let learningProgressMapper: jest.Mocked<LearningProgressMapper>;
  let adapter: CoursewareUsageAdapter;

  beforeEach(() => {
    learningProgressMapper = {
      existsAnyByCoursewareId: jest.fn(),
      existsAnyByLevelId: jest.fn(),
    } as unknown as jest.Mocked<LearningProgressMapper>;
    adapter = new CoursewareUsageAdapter({ learningProgressMapper });
  });

  it('is always ready once the real adapter is wired', () => {
    expect(adapter.isReady()).toBe(true);
  });

  it('checks the courseware across all learning-progress statuses when no level is given', async () => {
    learningProgressMapper.existsAnyByCoursewareId.mockResolvedValueOnce(true);

    await expect(
      adapter.isCoursewareOrLevelInUse('cw0000000001', undefined, client)
    ).resolves.toBe(true);
    expect(learningProgressMapper.existsAnyByCoursewareId).toHaveBeenCalledWith(
      'cw0000000001',
      client
    );
    expect(learningProgressMapper.existsAnyByLevelId).not.toHaveBeenCalled();
  });

  it('checks the exact level when a level ID is given', async () => {
    learningProgressMapper.existsAnyByLevelId.mockResolvedValueOnce(true);

    await expect(
      adapter.isCoursewareOrLevelInUse('cw0000000001', 'lvl0000000001', client)
    ).resolves.toBe(true);
    expect(learningProgressMapper.existsAnyByLevelId).toHaveBeenCalledWith(
      'lvl0000000001',
      client
    );
    expect(learningProgressMapper.existsAnyByCoursewareId).not.toHaveBeenCalled();
  });

  it('returns false when the level has no learning-progress reference', async () => {
    learningProgressMapper.existsAnyByLevelId.mockResolvedValueOnce(false);

    await expect(
      adapter.isCoursewareOrLevelInUse('cw0000000001', 'lvl0000000001', client)
    ).resolves.toBe(false);
  });
});

describe('StaffRoleInvalidationAdapter', () => {
  let notifier: jest.Mocked<RoleInvalidationNotifier>;
  let logger: { warn: jest.Mock };
  let adapter: StaffRoleInvalidationAdapter;

  beforeEach(() => {
    notifier = { notifyRoleContextInvalidated: jest.fn() } as unknown as jest.Mocked<
      RoleInvalidationNotifier
    >;
    logger = { warn: jest.fn() };
    adapter = new StaffRoleInvalidationAdapter({
      roleInvalidationNotifier: notifier,
      logger,
    });
  });

  it('does nothing for an empty account list', async () => {
    await adapter.invalidateAccounts([]);
    expect(notifier.notifyRoleContextInvalidated).not.toHaveBeenCalled();
  });

  it('pushes STAFF_ROLE_CHANGED for every account', async () => {
    await adapter.invalidateAccounts(['acc000000001', 'acc000000002']);

    expect(notifier.notifyRoleContextInvalidated).toHaveBeenCalledTimes(2);
    expect(notifier.notifyRoleContextInvalidated).toHaveBeenNthCalledWith(
      1,
      'acc000000001',
      { reason: 'STAFF_ROLE_CHANGED', adminId: 'system' }
    );
    expect(notifier.notifyRoleContextInvalidated).toHaveBeenNthCalledWith(
      2,
      'acc000000002',
      { reason: 'STAFF_ROLE_CHANGED', adminId: 'system' }
    );
  });

  it('continues invalidating remaining accounts and logs a structured warning on failure', async () => {
    notifier.notifyRoleContextInvalidated
      .mockRejectedValueOnce(new Error('SSE queue unavailable'))
      .mockResolvedValueOnce(undefined);

    await adapter.invalidateAccounts(['acc000000001', 'acc000000002']);

    expect(notifier.notifyRoleContextInvalidated).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith({
      event: 'STAFF_ROLE_INVALIDATION_FAILED',
      accountId: 'acc000000001',
      reason: 'STAFF_ROLE_CHANGED',
      error: 'SSE queue unavailable',
    });
  });
});

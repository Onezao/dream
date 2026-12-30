/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import {
  ClassStudentMapper,
  CourseOrderMapper,
  EntityStateLogMapper,
  MonitorProfileMapper,
  StudentProfileMapper,
  TimeslotMapper,
  UserPreferenceMapper,
} from '../../src/db/index.js';
import { ParentBrowseGateService } from '../../src/modules/identity/ParentBrowseGateService.js';
import type { MonitorProfileRecord } from '../../src/types/teacherProfile.types.js';

function createMonitorRecord(
  overrides: Partial<MonitorProfileRecord> = {}
): MonitorProfileRecord {
  return {
    id: 'mon000000001',
    accountId: 'accMon000001',
    status: 'ACTIVE',
    displayName: 'Lisa',
    phone: null,
    wechatQrKey: 'private/monitors/mon000000001/wechat.webp',
    appointedBy: null,
    appointedAt: new Date('2026-01-01T00:00:00Z'),
    handoverFrozenAt: null,
    handoverExpiresAt: null,
    resignedAt: null,
    resignedBy: null,
    isPlatformDirect: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

describe('ParentBrowseGateService', () => {
  let userPreferenceMapper: jest.Mocked<
    Pick<UserPreferenceMapper, 'findByAccountId' | 'markParentBrowseUnlocked'>
  >;
  let courseOrderMapper: jest.Mocked<
    Pick<
      CourseOrderMapper,
      'hasPaidOneOnOneOrderByParentAccount' | 'findLatestPendingHolderAccountIdByStudentIds'
    >
  >;
  let studentProfileMapper: jest.Mocked<
    Pick<
      StudentProfileMapper,
      'findAllNonDeletedIdsByAccountId' | 'findLatestTrialOwnerMonitorIdByAccountId'
    >
  >;
  let classStudentMapper: jest.Mocked<Pick<ClassStudentMapper, 'hasAnyBindingByStudentIds'>>;
  let timeslotMapper: jest.Mocked<
    Pick<TimeslotMapper, 'hasScheduledOrCompletedByStudentIds' | 'findIdsByStudentIds'>
  >;
  let entityStateLogMapper: jest.Mocked<Pick<EntityStateLogMapper, 'hasAnyTransitionToStatus'>>;
  let monitorProfileMapper: jest.Mocked<
    Pick<MonitorProfileMapper, 'findByAccountId' | 'findById'>
  >;
  let service: ParentBrowseGateService;

  beforeEach(() => {
    jest.clearAllMocks();

    userPreferenceMapper = {
      findByAccountId: jest.fn().mockResolvedValue(null),
      markParentBrowseUnlocked: jest.fn().mockResolvedValue(undefined),
    };
    courseOrderMapper = {
      hasPaidOneOnOneOrderByParentAccount: jest.fn().mockResolvedValue(false),
      findLatestPendingHolderAccountIdByStudentIds: jest.fn().mockResolvedValue(null),
    };
    studentProfileMapper = {
      findAllNonDeletedIdsByAccountId: jest.fn().mockResolvedValue([]),
      findLatestTrialOwnerMonitorIdByAccountId: jest.fn().mockResolvedValue(null),
    };
    classStudentMapper = {
      hasAnyBindingByStudentIds: jest.fn().mockResolvedValue(false),
    };
    timeslotMapper = {
      hasScheduledOrCompletedByStudentIds: jest.fn().mockResolvedValue(false),
      findIdsByStudentIds: jest.fn().mockResolvedValue([]),
    };
    entityStateLogMapper = {
      hasAnyTransitionToStatus: jest.fn().mockResolvedValue(false),
    };
    monitorProfileMapper = {
      findByAccountId: jest.fn().mockResolvedValue(null),
      findById: jest.fn().mockResolvedValue(null),
    };

    service = new ParentBrowseGateService({
      userPreferenceMapper: userPreferenceMapper as unknown as UserPreferenceMapper,
      courseOrderMapper: courseOrderMapper as unknown as CourseOrderMapper,
      studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
      classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,
      timeslotMapper: timeslotMapper as unknown as TimeslotMapper,
      entityStateLogMapper: entityStateLogMapper as unknown as EntityStateLogMapper,
      monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
    });
  });

  // Case 0: Persisted unlock fast-path (V1.2)
  describe('persisted unlock fast-path and lazy backfill (V1.2)', () => {
    it('returns PERSISTED_UNLOCK with zero SQL queries when prefetchedUnlockedAt is non-null', async () => {
      const result = await service.resolveBrowseAccess({
        accountId: 'accPersist01',
        effectiveRoles: ['parent'],
        includeMonitorContact: true,
        prefetchedUnlockedAt: new Date('2026-12-01T00:00:00Z'),
      });

      expect(result).toEqual({
        canBrowse: true,
        unlockSource: 'PERSISTED_UNLOCK',
        monitorContact: null,
      });
      expect(userPreferenceMapper.findByAccountId).not.toHaveBeenCalled();
      expect(userPreferenceMapper.markParentBrowseUnlocked).not.toHaveBeenCalled();
      expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).not.toHaveBeenCalled();
      expect(studentProfileMapper.findAllNonDeletedIdsByAccountId).not.toHaveBeenCalled();
      expect(classStudentMapper.hasAnyBindingByStudentIds).not.toHaveBeenCalled();
      expect(timeslotMapper.hasScheduledOrCompletedByStudentIds).not.toHaveBeenCalled();
      expect(entityStateLogMapper.hasAnyTransitionToStatus).not.toHaveBeenCalled();
      expect(monitorProfileMapper.findByAccountId).not.toHaveBeenCalled();
    });

    it('returns PERSISTED_UNLOCK via userPreferenceMapper lookup with zero downstream probes', async () => {
      userPreferenceMapper.findByAccountId.mockResolvedValueOnce({
        id: 'upf000000001',
        accountId: 'accPersist02',
        locale: 'zh-CN',
        timezone: 'Asia/Shanghai',
        parentBrowseUnlockedAt: new Date('2026-12-10T00:00:00Z'),
      });

      const result = await service.resolveBrowseAccess({
        accountId: 'accPersist02',
        effectiveRoles: ['parent'],
      });

      expect(result).toEqual({
        canBrowse: true,
        unlockSource: 'PERSISTED_UNLOCK',
        monitorContact: null,
      });
      expect(userPreferenceMapper.findByAccountId).toHaveBeenCalledWith('accPersist02');
      expect(userPreferenceMapper.markParentBrowseUnlocked).not.toHaveBeenCalled();
      expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).not.toHaveBeenCalled();
      expect(studentProfileMapper.findAllNonDeletedIdsByAccountId).not.toHaveBeenCalled();
      expect(classStudentMapper.hasAnyBindingByStudentIds).not.toHaveBeenCalled();
      expect(timeslotMapper.hasScheduledOrCompletedByStudentIds).not.toHaveBeenCalled();
      expect(entityStateLogMapper.hasAnyTransitionToStatus).not.toHaveBeenCalled();
    });

    it('skips duplicate userPreferenceMapper lookup when prefetchedUnlockedAt is explicitly null', async () => {
      const result = await service.resolveBrowseAccess({
        accountId: 'accPrefetchN',
        effectiveRoles: ['parent'],
        prefetchedUnlockedAt: null,
      });

      expect(result).toEqual({
        canBrowse: false,
        unlockSource: 'LOCKED',
        monitorContact: null,
      });
      expect(userPreferenceMapper.findByAccountId).not.toHaveBeenCalled();
      expect(userPreferenceMapper.markParentBrowseUnlocked).not.toHaveBeenCalled();
      expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).toHaveBeenCalledWith(
        'accPrefetchN'
      );
    });

    it('lazy-backfills en-US default locale when a teacher unlocks via parent conditions', async () => {
      courseOrderMapper.hasPaidOneOnOneOrderByParentAccount.mockResolvedValueOnce(true);

      const result = await service.resolveBrowseAccess({
        accountId: 'accTeacher02',
        effectiveRoles: ['teacher', 'parent'],
      });

      expect(result).toEqual({
        canBrowse: true,
        unlockSource: 'PAID_ONE_ON_ONE_ORDER',
        monitorContact: null,
      });
      expect(userPreferenceMapper.markParentBrowseUnlocked).toHaveBeenCalledWith(
        'accTeacher02',
        'en-US'
      );
    });

    it('still returns canBrowse: true when best-effort markParentBrowseUnlocked throws', async () => {
      courseOrderMapper.hasPaidOneOnOneOrderByParentAccount.mockResolvedValueOnce(true);
      userPreferenceMapper.markParentBrowseUnlocked.mockRejectedValueOnce(
        new Error('transient db write failure')
      );

      const result = await service.resolveBrowseAccess({
        accountId: 'accResilient',
        effectiveRoles: ['parent'],
      });

      expect(result).toEqual({
        canBrowse: true,
        unlockSource: 'PAID_ONE_ON_ONE_ORDER',
        monitorContact: null,
      });
      expect(userPreferenceMapper.markParentBrowseUnlocked).toHaveBeenCalledWith(
        'accResilient',
        'zh-CN'
      );
    });
  });

  // Case 1: New registered account with 0 profiles or empty profile -> LOCKED (AC-01)
  it('returns LOCKED with zero downstream probes when account has no student profiles', async () => {
    const result = await service.resolveBrowseAccess({
      accountId: 'accParent001',
      effectiveRoles: ['parent'],
      includeMonitorContact: true,
    });

    expect(result).toEqual({
      canBrowse: false,
      unlockSource: 'LOCKED',
      monitorContact: null,
    });
    expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).toHaveBeenCalledWith(
      'accParent001'
    );
    expect(studentProfileMapper.findAllNonDeletedIdsByAccountId).toHaveBeenCalledWith(
      'accParent001'
    );
    expect(classStudentMapper.hasAnyBindingByStudentIds).not.toHaveBeenCalled();
    expect(timeslotMapper.hasScheduledOrCompletedByStudentIds).not.toHaveBeenCalled();
    expect(entityStateLogMapper.hasAnyTransitionToStatus).not.toHaveBeenCalled();
    expect(userPreferenceMapper.markParentBrowseUnlocked).not.toHaveBeenCalled();
  });

  // Case 2: Only empty profile / PENDING_CONFIRM or CANCELLED order -> LOCKED (AC-02)
  it('returns LOCKED when student profile exists but only unpaid/cancelled orders exist', async () => {
    studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000001']);

    const result = await service.resolveBrowseAccess({
      accountId: 'accParent002',
      effectiveRoles: ['parent'],
      includeMonitorContact: false,
    });

    expect(result).toEqual({
      canBrowse: false,
      unlockSource: 'LOCKED',
      monitorContact: null,
    });
    expect(courseOrderMapper.findLatestPendingHolderAccountIdByStudentIds).not.toHaveBeenCalled();
    expect(studentProfileMapper.findLatestTrialOwnerMonitorIdByAccountId).not.toHaveBeenCalled();
    expect(userPreferenceMapper.markParentBrowseUnlocked).not.toHaveBeenCalled();
  });

  // Case 3: PAID 1v1 order (including archived student) -> PAID_ONE_ON_ONE_ORDER (AC-03/AC-06)
  it('short-circuits to PAID_ONE_ON_ONE_ORDER when paid 1v1 order exists', async () => {
    courseOrderMapper.hasPaidOneOnOneOrderByParentAccount.mockResolvedValueOnce(true);

    const result = await service.resolveBrowseAccess({
      accountId: 'accParent003',
      effectiveRoles: ['parent'],
      includeMonitorContact: true,
    });

    expect(result).toEqual({
      canBrowse: true,
      unlockSource: 'PAID_ONE_ON_ONE_ORDER',
      monitorContact: null,
    });
    expect(studentProfileMapper.findAllNonDeletedIdsByAccountId).not.toHaveBeenCalled();
    expect(userPreferenceMapper.markParentBrowseUnlocked).toHaveBeenCalledWith(
      'accParent003',
      'zh-CN'
    );
  });

  // Case 4: SCHEDULED/COMPLETED timeslot (including actual_student_profile_id transfer) -> SCHEDULED_OR_COMPLETED_TIMESLOT (AC-04)
  it('returns SCHEDULED_OR_COMPLETED_TIMESLOT when student has an active or completed timeslot', async () => {
    studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000004']);
    timeslotMapper.hasScheduledOrCompletedByStudentIds.mockResolvedValueOnce(true);

    const result = await service.resolveBrowseAccess({
      accountId: 'accParent004',
      effectiveRoles: ['parent'],
    });

    expect(result).toEqual({
      canBrowse: true,
      unlockSource: 'SCHEDULED_OR_COMPLETED_TIMESLOT',
      monitorContact: null,
    });
    expect(timeslotMapper.findIdsByStudentIds).not.toHaveBeenCalled();
    expect(userPreferenceMapper.markParentBrowseUnlocked).toHaveBeenCalledWith(
      'accParent004',
      'zh-CN'
    );
  });

  // Case 5: Trial returned to UNSCHEDULED with historical SCHEDULED log -> HISTORICAL_SCHEDULE_LOG (AC-04/AC-06)
  it('returns HISTORICAL_SCHEDULE_LOG when timeslot has a historical transition to SCHEDULED', async () => {
    studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000005']);
    timeslotMapper.findIdsByStudentIds.mockResolvedValueOnce(['ts0000000001', 'ts0000000002']);
    entityStateLogMapper.hasAnyTransitionToStatus.mockResolvedValueOnce(true);

    const result = await service.resolveBrowseAccess({
      accountId: 'accParent005',
      effectiveRoles: ['parent'],
    });

    expect(result).toEqual({
      canBrowse: true,
      unlockSource: 'HISTORICAL_SCHEDULE_LOG',
      monitorContact: null,
    });
    expect(timeslotMapper.findIdsByStudentIds).toHaveBeenCalledWith(['stu000000005'], 500);
    expect(entityStateLogMapper.hasAnyTransitionToStatus).toHaveBeenCalledWith(
      'TIMESLOT',
      ['ts0000000001', 'ts0000000002'],
      'SCHEDULED'
    );
    expect(userPreferenceMapper.markParentBrowseUnlocked).toHaveBeenCalledWith(
      'accParent005',
      'zh-CN'
    );
  });

  // Case 6: Group class binding (ACTIVE / CLASS_ARCHIVED_READONLY / REMOVED) without 1v1 order -> GROUP_CLASS_BINDING (AC-04a)
  it('returns GROUP_CLASS_BINDING when student has any class binding without a 1v1 order', async () => {
    studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000006']);
    classStudentMapper.hasAnyBindingByStudentIds.mockResolvedValueOnce(true);

    const result = await service.resolveBrowseAccess({
      accountId: 'accParent006',
      effectiveRoles: ['parent'],
    });

    expect(result).toEqual({
      canBrowse: true,
      unlockSource: 'GROUP_CLASS_BINDING',
      monitorContact: null,
    });
    expect(timeslotMapper.findIdsByStudentIds).not.toHaveBeenCalled();
    expect(userPreferenceMapper.markParentBrowseUnlocked).toHaveBeenCalledWith(
      'accParent006',
      'zh-CN'
    );
  });

  // Case 7: Only UNSCHEDULED timeslot without SCHEDULED log -> LOCKED (AC-05)
  it('returns LOCKED when student only has UNSCHEDULED timeslots with no historical SCHEDULED log', async () => {
    studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000007']);
    timeslotMapper.findIdsByStudentIds.mockResolvedValueOnce(['ts0000000007']);
    entityStateLogMapper.hasAnyTransitionToStatus.mockResolvedValueOnce(false);

    const result = await service.resolveBrowseAccess({
      accountId: 'accParent007',
      effectiveRoles: ['parent'],
    });

    expect(result).toEqual({
      canBrowse: false,
      unlockSource: 'LOCKED',
      monitorContact: null,
    });
    expect(userPreferenceMapper.markParentBrowseUnlocked).not.toHaveBeenCalled();
  });

  // Case 8: Active admin / active monitor zero-SQL short-circuit -> STAFF_EXEMPT (AC-15)
  it.each([
    { roles: ['admin'] },
    { roles: ['monitor'] },
    { roles: ['admin', 'parent'] },
    { roles: ['monitor', 'teacher', 'parent'] },
  ])('exempts staff roles $roles with zero SQL queries', async ({ roles }) => {
    const result = await service.resolveBrowseAccess({
      accountId: 'accStaff0001',
      effectiveRoles: roles,
      includeMonitorContact: true,
    });

    expect(result).toEqual({
      canBrowse: true,
      unlockSource: 'STAFF_EXEMPT',
      monitorContact: null,
    });
    expect(userPreferenceMapper.findByAccountId).not.toHaveBeenCalled();
    expect(userPreferenceMapper.markParentBrowseUnlocked).not.toHaveBeenCalled();
    expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).not.toHaveBeenCalled();
    expect(studentProfileMapper.findAllNonDeletedIdsByAccountId).not.toHaveBeenCalled();
    expect(classStudentMapper.hasAnyBindingByStudentIds).not.toHaveBeenCalled();
    expect(timeslotMapper.hasScheduledOrCompletedByStudentIds).not.toHaveBeenCalled();
    expect(entityStateLogMapper.hasAnyTransitionToStatus).not.toHaveBeenCalled();
  });

  // Case 9: Teacher is NOT exempt and follows parent rules (AC-16)
  it('does not exempt pure teacher role and throws 403 PARENT_BROWSE_LOCKED via assertCanBrowse', async () => {
    studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce([]);

    await expect(
      service.assertCanBrowse({
        accountId: 'accTeacher01',
        effectiveRoles: ['teacher', 'parent'],
      })
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'PARENT_BROWSE_LOCKED',
      message:
        'Parent browse access requires a completed first purchase, historical lesson schedule, or group class enrollment',
    });

    expect(courseOrderMapper.hasPaidOneOnOneOrderByParentAccount).toHaveBeenCalledWith(
      'accTeacher01'
    );
  });

  // Case 10: monitorContact resolution priority, fallback, resigned/empty QR filtering
  describe('monitorContact resolution on LOCKED state', () => {
    it('prefers pending order holder monitor when active with non-empty wechatQrKey', async () => {
      studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000010']);
      courseOrderMapper.findLatestPendingHolderAccountIdByStudentIds.mockResolvedValueOnce(
        'accMon000001'
      );
      monitorProfileMapper.findByAccountId.mockResolvedValueOnce(createMonitorRecord());

      const result = await service.resolveBrowseAccess({
        accountId: 'accParent010',
        effectiveRoles: ['parent'],
        includeMonitorContact: true,
      });

      expect(result).toEqual({
        canBrowse: false,
        unlockSource: 'LOCKED',
        monitorContact: {
          monitorProfileId: 'mon000000001',
          monitorDisplayName: 'Lisa',
          monitorWechatQrKey: 'private/monitors/mon000000001/wechat.webp',
        },
      });
      expect(studentProfileMapper.findLatestTrialOwnerMonitorIdByAccountId).not.toHaveBeenCalled();
    });

    it('falls back to trial owner monitor when pending order holder is platform admin (not in monitor_profiles)', async () => {
      studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000011']);
      courseOrderMapper.findLatestPendingHolderAccountIdByStudentIds.mockResolvedValueOnce(
        'accAdmin0001'
      );
      monitorProfileMapper.findByAccountId.mockResolvedValueOnce(null);
      studentProfileMapper.findLatestTrialOwnerMonitorIdByAccountId.mockResolvedValueOnce(
        'mon000000002'
      );
      monitorProfileMapper.findById.mockResolvedValueOnce(
        createMonitorRecord({
          id: 'mon000000002',
          displayName: 'Grace',
          wechatQrKey: 'private/monitors/mon000000002/wechat.webp',
        })
      );

      const result = await service.resolveBrowseAccess({
        accountId: 'accParent011',
        effectiveRoles: ['parent'],
        includeMonitorContact: true,
      });

      expect(result.monitorContact).toEqual({
        monitorProfileId: 'mon000000002',
        monitorDisplayName: 'Grace',
        monitorWechatQrKey: 'private/monitors/mon000000002/wechat.webp',
      });
    });

    it('filters out RESIGNED monitors and monitors without wechatQrKey', async () => {
      studentProfileMapper.findAllNonDeletedIdsByAccountId.mockResolvedValueOnce(['stu000000012']);
      courseOrderMapper.findLatestPendingHolderAccountIdByStudentIds.mockResolvedValueOnce(
        'accMonResign'
      );
      monitorProfileMapper.findByAccountId.mockResolvedValueOnce(
        createMonitorRecord({ status: 'RESIGNED' })
      );
      studentProfileMapper.findLatestTrialOwnerMonitorIdByAccountId.mockResolvedValueOnce(
        'monNoQr00001'
      );
      monitorProfileMapper.findById.mockResolvedValueOnce(
        createMonitorRecord({ id: 'monNoQr00001', wechatQrKey: '   ' })
      );

      const result = await service.resolveBrowseAccess({
        accountId: 'accParent012',
        effectiveRoles: ['parent'],
        includeMonitorContact: true,
      });

      expect(result).toEqual({
        canBrowse: false,
        unlockSource: 'LOCKED',
        monitorContact: null,
      });
    });
  });
});

describe('ParentBrowseGate single-table Mapper probes (DI mockDb)', () => {
  function createMockDb(rows: unknown[] = []) {
    const executeQuery = jest.fn().mockResolvedValue(rows);
    const getOne = jest.fn().mockResolvedValue(rows[0] ?? null);
    return {
      db: { executeQuery, getOne } as unknown as DatabaseService,
      executeQuery,
      getOne,
    };
  }

  it('CourseOrderMapper.findLatestPendingHolderAccountIdByStudentIds queries dream.course_orders', async () => {
    const { db, getOne } = createMockDb([{ holder_account_id: 'accMon000001' }]);
    const mapper = new CourseOrderMapper(db);

    expect(await mapper.findLatestPendingHolderAccountIdByStudentIds([])).toBeNull();
    expect(getOne).not.toHaveBeenCalled();

    const holder = await mapper.findLatestPendingHolderAccountIdByStudentIds(['stu000000001']);
    expect(holder).toBe('accMon000001');
    expect(getOne).toHaveBeenCalledWith(
      expect.stringContaining('dream.course_orders'),
      [['stu000000001']]
    );
  });

  it('StudentProfileMapper probes query dream.student_profiles', async () => {
    const { db, executeQuery, getOne } = createMockDb([
      { id: 'stu000000001' },
      { id: 'stu000000002' },
    ]);
    const mapper = new StudentProfileMapper(db);

    const ids = await mapper.findAllNonDeletedIdsByAccountId('acc000000001');
    expect(ids).toEqual(['stu000000001', 'stu000000002']);
    expect(executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('dream.student_profiles'),
      ['acc000000001']
    );

    getOne.mockResolvedValueOnce({ trial_owner_monitor_id: 'mon000000001' });
    const monitorId = await mapper.findLatestTrialOwnerMonitorIdByAccountId('acc000000001');
    expect(monitorId).toBe('mon000000001');
  });

  it('ClassStudentMapper.hasAnyBindingByStudentIds queries dream.class_students without status filter', async () => {
    const { db, getOne } = createMockDb([{ '?column?': 1 }]);
    const mapper = new ClassStudentMapper(db);

    expect(await mapper.hasAnyBindingByStudentIds([])).toBe(false);
    expect(await mapper.hasAnyBindingByStudentIds(['stu000000001'])).toBe(true);
    const sql = getOne.mock.calls[0][0] as string;
    expect(sql).toContain('dream.class_students');
    expect(sql).not.toContain('status');
  });

  it('TimeslotMapper probes query dream.timeslots using assigned or actual student ID', async () => {
    const { db, executeQuery, getOne } = createMockDb([{ '?column?': 1 }]);
    const mapper = new TimeslotMapper(db);

    expect(await mapper.hasScheduledOrCompletedByStudentIds([])).toBe(false);
    expect(await mapper.hasScheduledOrCompletedByStudentIds(['stu000000001'])).toBe(true);
    expect(getOne.mock.calls[0][0] as string).toContain('actual_student_profile_id');

    executeQuery.mockResolvedValueOnce([{ id: 'ts0000000001' }]);
    expect(await mapper.findIdsByStudentIds(['stu000000001'], 500)).toEqual(['ts0000000001']);
    expect(executeQuery.mock.calls[0][1]).toEqual([['stu000000001'], 500]);
  });

  it('EntityStateLogMapper.hasAnyTransitionToStatus queries dream.entity_state_logs', async () => {
    const { db, getOne } = createMockDb([{ '?column?': 1 }]);
    const mapper = new EntityStateLogMapper(db);

    expect(await mapper.hasAnyTransitionToStatus('TIMESLOT', [], 'SCHEDULED')).toBe(false);
    expect(
      await mapper.hasAnyTransitionToStatus('TIMESLOT', ['ts0000000001'], 'SCHEDULED')
    ).toBe(true);
    expect(getOne).toHaveBeenCalledWith(
      expect.stringContaining('dream.entity_state_logs'),
      ['TIMESLOT', ['ts0000000001'], 'SCHEDULED']
    );
  });

  it('UserPreferenceMapper reads parent_browse_unlocked_at, persists idempotently, and preserves it on upsertPreference', async () => {
    const unlockedAt = new Date('2026-12-20T08:00:00Z');
    const { db, executeQuery, getOne } = createMockDb([
      {
        id: 'upf000000001',
        account_id: 'acc000000001',
        locale: 'zh-CN',
        timezone: 'Asia/Shanghai',
        parent_browse_unlocked_at: unlockedAt,
        created_at: unlockedAt,
        updated_at: unlockedAt,
      },
    ]);
    const mapper = new UserPreferenceMapper(db);

    const found = await mapper.findByAccountId('acc000000001');
    expect(found).toEqual({
      id: 'upf000000001',
      accountId: 'acc000000001',
      locale: 'zh-CN',
      timezone: 'Asia/Shanghai',
      parentBrowseUnlockedAt: unlockedAt,
    });
    expect(getOne.mock.calls[0][0] as string).toContain('parent_browse_unlocked_at');
    expect(getOne.mock.calls[0][0] as string).toContain('dream.user_preferences');

    await mapper.markParentBrowseUnlocked('acc000000001', 'en-US');
    const [markSql, markParams] = executeQuery.mock.calls[0] as [string, unknown[]];
    expect(markSql).toContain('INSERT INTO dream.user_preferences');
    expect(markSql).toContain(
      'parent_browse_unlocked_at = COALESCE(dream.user_preferences.parent_browse_unlocked_at, NOW())'
    );
    expect(typeof markParams[0]).toBe('string');
    expect((markParams[0] as string).length).toBe(12);
    expect(markParams[1]).toBe('acc000000001');
    expect(markParams[2]).toBe('en-US');

    getOne.mockResolvedValueOnce({
      id: 'upf000000001',
      account_id: 'acc000000001',
      locale: 'en-US',
      timezone: 'America/New_York',
      parent_browse_unlocked_at: unlockedAt,
      created_at: unlockedAt,
      updated_at: unlockedAt,
    });
    const upserted = await mapper.upsertPreference('acc000000001', {
      locale: 'en-US',
      timezone: 'America/New_York',
    });
    expect(upserted.parentBrowseUnlockedAt).toEqual(unlockedAt);
    const upsertSql = getOne.mock.calls[1][0] as string;
    expect(upsertSql).not.toContain('parent_browse_unlocked_at');
  });
});

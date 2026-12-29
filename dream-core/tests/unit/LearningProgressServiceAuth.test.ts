/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import type { DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  ClassMapper,
  ClassStudentMapper,
  CoursewareLevelMapper,
  CoursewareMapper,
  LearningProgressMapper,
  LearningProgressService,
  StudentProfileMapper,
} from '../../src/index.js';
import type {
  CoursewareRecord,
  GroupClassRecord,
  LearningProgressRecord,
} from '../../src/types/classCourseware.types.js';
import type { StudentProfileRecord } from '../../src/types/studentProfile.types.js';

const client = {} as PoolClient;

function createMockDb(): DatabaseService {
  return {
    executeTx: jest.fn(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client)),
    query: jest.fn(),
    querySingle: jest.fn(),
  } as unknown as DatabaseService;
}

function makeProgress(overrides: Partial<LearningProgressRecord> = {}): LearningProgressRecord {
  return {
    id: 'lp0000000001',
    targetType: 'STUDENT',
    targetId: 'stu000000001',
    coursewareId: 'cw0000000001',
    currentLevelId: 'cwl000000001',
    processNote: 'Old note',
    status: 'ACTIVE',
    sortOrder: 0,
    version: 1,
    lastUpdatedByAccountId: null,
    lastUpdatedByRole: null,
    lastUpdatedAt: null,
    lastTeacherUpdatedAt: null,
    primaryTeacherProfileId: null,
    teacherUpdateStats: {},
    boundAt: new Date('2026-11-01T00:00:00Z'),
    removedAt: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    ...overrides,
  };
}

function makeStudent(overrides: Partial<StudentProfileRecord> = {}): StudentProfileRecord {
  return {
    id: 'stu000000001',
    accountId: 'accParent001',
    status: 'ACTIVE',
    ...overrides,
  } as StudentProfileRecord;
}

function makeClass(overrides: Partial<GroupClassRecord> = {}): GroupClassRecord {
  return {
    id: 'cls000000001',
    status: 'ACTIVE',
    monitorProfileId: 'mp0000000001',
    teacherProfileId: 'tp0000000001',
    ...overrides,
  } as GroupClassRecord;
}

function makeCourseware(): CoursewareRecord {
  return { id: 'cw0000000001', status: 'ACTIVE' } as CoursewareRecord;
}

function makeAuthPort(overrides: {
  read?: boolean;
  manage?: boolean;
  bind?: boolean;
  update?: boolean;
} = {}): {
  assertCanReadProgress: jest.Mock;
  assertCanManageBindings: jest.Mock;
  assertCanBindCourseware?: jest.Mock;
  assertCanUpdateProgress: jest.Mock;
} {
  const port = {
    assertCanReadProgress: jest.fn().mockResolvedValue(overrides.read ?? false),
    assertCanManageBindings: jest.fn().mockResolvedValue(overrides.manage ?? false),
    assertCanUpdateProgress: jest.fn().mockResolvedValue(overrides.update ?? false),
  };
  if (overrides.bind !== undefined) {
    return {
      ...port,
      assertCanBindCourseware: jest.fn().mockResolvedValue(overrides.bind),
    };
  }
  return port;
}

function makeService(deps: {
  progress?: Partial<LearningProgressMapper>;
  student?: Partial<StudentProfileMapper>;
  groupClass?: Partial<ClassMapper>;
  classStudent?: Partial<ClassStudentMapper>;
  authPort?: ReturnType<typeof makeAuthPort>;
  audit?: Partial<AuditLogMapper>;
} = {}) {
  const learningProgressMapper = {
    findByIdForUpdate: jest.fn().mockResolvedValue(makeProgress()),
    listActiveByTarget: jest.fn().mockResolvedValue([]),
    bindCourseware: jest.fn().mockResolvedValue(makeProgress({ id: 'lpBound00001' })),
    updateProgressOptimistic: jest
      .fn()
      .mockResolvedValue(makeProgress({ version: 2, processNote: 'Updated' })),
    removeBinding: jest.fn().mockResolvedValue(makeProgress({ status: 'REMOVED' })),
    ...deps.progress,
  } as unknown as LearningProgressMapper;

  const studentProfileMapper = {
    findById: jest.fn().mockResolvedValue(makeStudent()),
    isOwnedByAccount: jest.fn().mockResolvedValue(true),
    ...deps.student,
  } as unknown as StudentProfileMapper;

  const classMapper = {
    findById: jest.fn().mockResolvedValue(makeClass()),
    ...deps.groupClass,
  } as unknown as ClassMapper;

  const coursewareMapper = {
    findById: jest.fn().mockResolvedValue(makeCourseware()),
  } as unknown as CoursewareMapper;

  const coursewareLevelMapper = {
    findById: jest.fn().mockResolvedValue({
      id: 'cwl000000001',
      coursewareId: 'cw0000000001',
      nameEn: 'Level 1',
      status: 'ACTIVE',
    }),
  } as unknown as CoursewareLevelMapper;

  const auditLogMapper = {
    append: jest.fn().mockResolvedValue({}),
    ...deps.audit,
  } as unknown as AuditLogMapper;

  const db = createMockDb();

  const service = new LearningProgressService({
    db,
    learningProgressMapper,
    studentProfileMapper,
    classMapper,
    coursewareMapper,
    coursewareLevelMapper,
    classStudentMapper: (deps.classStudent ?? {}) as ClassStudentMapper,
    auditLogMapper,
    learningProgressAuthPort: deps.authPort,
    now: () => Date.parse('2026-12-14T10:00:00Z'),
  });

  return {
    service,
    db,
    learningProgressMapper,
    studentProfileMapper,
    classMapper,
    auditLogMapper,
  };
}

describe('LearningProgressService ownership and read-only lock', () => {
  it('denies GET when the auth port rejects the actor and skips the query', async () => {
    const authPort = makeAuthPort({ read: false });
    const { service, learningProgressMapper } = makeService({ authPort });

    await expect(
      service.listTargetProgress(
        { accountId: 'accOther001', role: 'parent' },
        'STUDENT',
        'stu000000001'
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });

    expect(learningProgressMapper.listActiveByTarget).not.toHaveBeenCalled();
  });

  it('allows GET when the auth port permits the actor', async () => {
    const authPort = makeAuthPort({ read: true });
    const { service, learningProgressMapper } = makeService({ authPort });

    await expect(
      service.listTargetProgress(
        { accountId: 'accParent001', role: 'parent' },
        'STUDENT',
        'stu000000001'
      )
    ).resolves.toEqual([]);
    expect(learningProgressMapper.listActiveByTarget).toHaveBeenCalledWith(
      'STUDENT',
      'stu000000001'
    );
  });

  it('allows admin reads without an auth port', async () => {
    const { service } = makeService();
    await expect(
      service.listTargetProgress({ accountId: 'accAdmin0001', role: 'admin' }, 'CLASS', 'cls000000001')
    ).resolves.toEqual([]);
  });

  it('fails closed for non-admin reads without an auth port unless trustedInternal is set', async () => {
    const { service, learningProgressMapper } = makeService();

    await expect(
      service.listTargetProgress(
        { accountId: 'accParent001', role: 'parent' },
        'STUDENT',
        'stu000000001'
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(learningProgressMapper.listActiveByTarget).not.toHaveBeenCalled();

    await expect(
      service.listTargetProgress(
        { accountId: 'accParent001', role: 'parent' },
        'STUDENT',
        'stu000000001',
        undefined,
        { trustedInternal: true }
      )
    ).resolves.toEqual([]);
    expect(learningProgressMapper.listActiveByTarget).toHaveBeenCalledWith(
      'STUDENT',
      'stu000000001'
    );
  });

  it('fails closed for non-admin binds when the auth port is absent', async () => {
    const { service, learningProgressMapper } = makeService();

    await expect(
      service.bindCourseware(
        { accountId: 'accParent001', role: 'parent' },
        'STUDENT',
        'stu000000001',
        { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
  });

  it('binds a STUDENT progress for the owning parent and audits the write', async () => {
    const authPort = makeAuthPort({ manage: true });
    const { service, learningProgressMapper, auditLogMapper } = makeService({ authPort });

    const bound = await service.bindCourseware(
      { accountId: 'accParent001', role: 'parent' },
      'STUDENT',
      'stu000000001',
      { coursewareId: 'cw0000000001', currentLevelId: 'cwl000000001', processNote: '', sortOrder: 0 }
    );

    expect(bound.id).toBe('lpBound00001');
    expect(authPort.assertCanManageBindings).toHaveBeenCalledWith(
      { accountId: 'accParent001', role: 'parent' },
      'STUDENT',
      'stu000000001',
      client
    );
    expect(auditLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BIND_LEARNING_PROGRESS' }),
      client
    );
  });

  it('denies a STUDENT bind when the port rejects the actor', async () => {
    const authPort = makeAuthPort({ manage: false });
    const { service, learningProgressMapper } = makeService({ authPort });

    await expect(
      service.bindCourseware(
        { accountId: 'accParent999', role: 'parent' },
        'STUDENT',
        'stu000000001',
        { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
  });

  it('uses assertCanBindCourseware when provided for bindCourseware', async () => {
    const authPort = makeAuthPort({ manage: false, bind: true });
    const { service, learningProgressMapper } = makeService({ authPort });

    const bound = await service.bindCourseware(
      { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp0000000001' },
      'STUDENT',
      'stu000000001',
      { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
    );

    expect(bound.id).toBe('lpBound00001');
    expect(authPort.assertCanBindCourseware).toHaveBeenCalledWith(
      { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp0000000001' },
      'STUDENT',
      'stu000000001',
      client
    );
    expect(authPort.assertCanManageBindings).not.toHaveBeenCalled();
    expect(learningProgressMapper.bindCourseware).toHaveBeenCalled();
  });

  it('rejects bindCourseware when assertCanBindCourseware returns false even if manage is true', async () => {
    const authPort = makeAuthPort({ manage: true, bind: false });
    const { service, learningProgressMapper } = makeService({ authPort });

    await expect(
      service.bindCourseware(
        { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp0000000001' },
        'STUDENT',
        'stu000000001',
        { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(authPort.assertCanBindCourseware).toHaveBeenCalled();
    expect(authPort.assertCanManageBindings).not.toHaveBeenCalled();
    expect(learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
  });

  it('keeps removeProgress on assertCanManageBindings even when assertCanBindCourseware returns true', async () => {
    const authPort = makeAuthPort({ manage: false, bind: true });
    const { service, learningProgressMapper } = makeService({ authPort });

    await expect(
      service.removeProgress(
        { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp0000000001' },
        'lp0000000001'
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(authPort.assertCanManageBindings).toHaveBeenCalledWith(
      { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp0000000001' },
      'STUDENT',
      'stu000000001',
      client
    );
    expect(authPort.assertCanBindCourseware).not.toHaveBeenCalled();
    expect(learningProgressMapper.removeBinding).not.toHaveBeenCalled();
  });

  it('allows teacher bindCourseware on UNBOUND student when authPort allows bind', async () => {
    const authPort = makeAuthPort({ manage: false, bind: true });
    const { service, learningProgressMapper } = makeService({
      authPort,
      student: { findById: jest.fn().mockResolvedValue(makeStudent({ status: 'UNBOUND' })) },
    });

    const bound = await service.bindCourseware(
      { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp0000000001' },
      'STUDENT',
      'stu000000001',
      { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
    );

    expect(bound.targetId).toBe('stu000000001');
    expect(authPort.assertCanBindCourseware).toHaveBeenCalled();
    expect(learningProgressMapper.bindCourseware).toHaveBeenCalledTimes(1);
  });

  it('scans UNBOUND class member name in ProcessNotePrivacyScanner when writing class process note', async () => {
    const authPort = makeAuthPort({ manage: true, bind: true });
    const unboundMemberProfile = makeStudent({
      id: 'stuUnbound01',
      status: 'UNBOUND',
      realName: '小宝',
      englishName: 'Sunny',
      nickname: 'SunnyT08',
    });
    const { service, learningProgressMapper } = makeService({
      authPort,
      student: { findById: jest.fn().mockResolvedValue(unboundMemberProfile) },
      classStudent: {
        listByClassId: jest.fn().mockResolvedValue([
          {
            id: 'cs0000000001',
            classId: 'cls000000001',
            studentProfileId: 'stuUnbound01',
            status: 'ACTIVE',
            boundBy: 'accMonitor01',
            boundAt: new Date('2026-11-01T00:00:00Z'),
            unboundBy: null,
            unboundAt: null,
            createdAt: new Date('2026-11-01T00:00:00Z'),
            updatedAt: new Date('2026-11-01T00:00:00Z'),
          },
        ]),
      },
    });

    await expect(
      service.bindCourseware(
        { accountId: 'accMonitor01', role: 'monitor' },
        'CLASS',
        'cls000000001',
        { coursewareId: 'cw0000000001', processNote: 'Great job Sunny today!', sortOrder: 0 }
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
      details: { matchedWords: ['Sunny'] },
    });
    expect(learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
  });

  it('rejects non-admin writes to a non-ACTIVE STUDENT with LEARNING_PROGRESS_READ_ONLY', async () => {
    const authPort = makeAuthPort({ manage: true });
    const { service, learningProgressMapper } = makeService({
      authPort,
      student: { findById: jest.fn().mockResolvedValue(makeStudent({ status: 'ARCHIVED' })) },
    });

    await expect(
      service.bindCourseware(
        { accountId: 'accParent001', role: 'parent' },
        'STUDENT',
        'stu000000001',
        { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'LEARNING_PROGRESS_READ_ONLY',
    });
    expect(learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
  });

  it('rejects non-admin updates to an archived CLASS with LEARNING_PROGRESS_READ_ONLY', async () => {
    const authPort = makeAuthPort({ update: true });
    const { service, learningProgressMapper } = makeService({
      authPort,
      progress: {
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValue(makeProgress({ targetType: 'CLASS', targetId: 'cls000000001' })),
      },
      groupClass: { findById: jest.fn().mockResolvedValue(makeClass({ status: 'ARCHIVED' })) },
    });

    await expect(
      service.updateProgress(
        { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp0000000001' },
        'lp0000000001',
        { processNote: 'Updated', version: 1 }
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'LEARNING_PROGRESS_READ_ONLY',
    });
    expect(learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();
  });

  it('lets an admin bypass the terminal read-only lock', async () => {
    const { service, learningProgressMapper } = makeService({
      student: { findById: jest.fn().mockResolvedValue(makeStudent({ status: 'ARCHIVED' })) },
    });

    await expect(
      service.bindCourseware(
        { accountId: 'accAdmin0001', role: 'admin' },
        'STUDENT',
        'stu000000001',
        { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
      )
    ).resolves.toMatchObject({ id: 'lpBound00001' });
    expect(learningProgressMapper.bindCourseware).toHaveBeenCalled();
  });

  it('denies updates when the port rejects the actor', async () => {
    const authPort = makeAuthPort({ update: false });
    const { service, learningProgressMapper } = makeService({ authPort });

    await expect(
      service.updateProgress(
        { accountId: 'accTeacher99', role: 'teacher', teacherProfileId: 'tpOther00001' },
        'lp0000000001',
        { processNote: 'Updated', version: 1 }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();
  });

  it('soft-removes a binding through manage permission and writes the REMOVE audit log', async () => {
    const authPort = makeAuthPort({ manage: true });
    const { service, learningProgressMapper, auditLogMapper } = makeService({ authPort });

    const removed = await service.removeProgress(
      { accountId: 'accParent001', role: 'parent' },
      'lp0000000001',
      'trace-1'
    );

    expect(removed.status).toBe('REMOVED');
    expect(learningProgressMapper.removeBinding).toHaveBeenCalledWith('lp0000000001', client);
    expect(auditLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'M1E_COURSEWARE',
        action: 'REMOVE_LEARNING_PROGRESS',
        targetId: 'lp0000000001',
        afterState: { status: 'REMOVED' },
        traceId: 'trace-1',
      }),
      client
    );
  });

  it('denies DELETE when the port rejects the actor and never removes the binding', async () => {
    const authPort = makeAuthPort({ manage: false });
    const { service, learningProgressMapper } = makeService({ authPort });

    await expect(
      service.removeProgress(
        { accountId: 'accOther001', role: 'parent' },
        'lp0000000001'
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(learningProgressMapper.removeBinding).not.toHaveBeenCalled();
  });

  it('denies DELETE for a terminal ARCHIVED STUDENT target', async () => {
    const authPort = makeAuthPort({ manage: true });
    const { service } = makeService({
      authPort,
      student: { findById: jest.fn().mockResolvedValue(makeStudent({ status: 'ARCHIVED' })) },
    });

    await expect(
      service.removeProgress(
        { accountId: 'accParent001', role: 'parent' },
        'lp0000000001'
      )
    ).rejects.toMatchObject({
      statusCode: 403,
      errorCode: 'LEARNING_PROGRESS_READ_ONLY',
    });
  });

  it('allows DELETE for an UNBOUND STUDENT target when authPort allows manage', async () => {
    const authPort = makeAuthPort({ manage: true });
    const { service, learningProgressMapper } = makeService({
      authPort,
      student: { findById: jest.fn().mockResolvedValue(makeStudent({ status: 'UNBOUND' })) },
    });

    const removed = await service.removeProgress(
      { accountId: 'accMonitor01', role: 'monitor' },
      'lp0000000001'
    );
    expect(removed.status).toBe('REMOVED');
    expect(learningProgressMapper.removeBinding).toHaveBeenCalledTimes(1);
  });
  describe('updateProgress internal options', () => {
    it('reuses a provided client without opening a new transaction', async () => {
      const authPort = makeAuthPort({ update: true });
      const { service, db, learningProgressMapper } = makeService({ authPort });
      const externalClient = { query: jest.fn() } as unknown as PoolClient;

      await service.updateProgress(
        { accountId: 'accParent001', role: 'parent' },
        'lp0000000001',
        { processNote: 'Updated', version: 1 },
        undefined,
        { client: externalClient }
      );

      expect(db.executeTx).not.toHaveBeenCalled();
      expect(learningProgressMapper.findByIdForUpdate).toHaveBeenCalledWith(
        'lp0000000001',
        externalClient
      );
      expect(learningProgressMapper.updateProgressOptimistic).toHaveBeenCalledWith(
        'lp0000000001',
        'cwl000000001',
        'Updated',
        1,
        expect.anything(),
        externalClient
      );
    });

    it('skips the auth port when trustedInternal is true for an ACTIVE student', async () => {
      const authPort = makeAuthPort({ update: false });
      const { service, learningProgressMapper } = makeService({ authPort });

      await expect(
        service.updateProgress(
          { accountId: 'accSystem0001', role: 'parent' },
          'lp0000000001',
          { processNote: 'Updated', version: 1 },
          undefined,
          { trustedInternal: true }
        )
      ).resolves.toMatchObject({ id: 'lp0000000001' });
      expect(authPort.assertCanUpdateProgress).not.toHaveBeenCalled();
      expect(learningProgressMapper.updateProgressOptimistic).toHaveBeenCalled();
    });

    it('still enforces assertWritableTarget when trustedInternal is true', async () => {
      const authPort = makeAuthPort({ update: true });
      const { service, learningProgressMapper } = makeService({
        authPort,
        student: { findById: jest.fn().mockResolvedValue(makeStudent({ status: 'ARCHIVED' })) },
      });

      await expect(
        service.updateProgress(
          { accountId: 'accSystem0001', role: 'parent' },
          'lp0000000001',
          { processNote: 'Updated', version: 1 },
          undefined,
          { trustedInternal: true }
        )
      ).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'LEARNING_PROGRESS_READ_ONLY',
      });
      expect(authPort.assertCanUpdateProgress).not.toHaveBeenCalled();
      expect(learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();
    });
  });
});

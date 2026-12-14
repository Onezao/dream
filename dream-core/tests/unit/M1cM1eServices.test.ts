/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { ApiError, DatabaseService } from '@topeetop/shared-core';
import {
  AuditLogMapper,
  ClassDissolveWorkflow,
  ClassLifecycleGuardPort,
  ClassMapper,
  ClassService,
  ClassStudentMapper,
  ClassStudentService,
  CourseOrderMapper,
  CoursewareLevelMapper,
  CoursewareMapper,
  CoursewareService,
  CoursewareUsagePort,
  CreditDeductionService,
  EntityStateLogMapper,
  LearningProgressMapper,
  LearningProgressService,
  MonitorProfileMapper,
  ProcessNotePrivacyScanner,
  ScheduleHoldPort,
  StudentProfileMapper,
  SystemConfigService,
  TimeslotMapper,
} from '../../src/index.js';
import type {
  ClassStudentRecord,
  CoursewareLevelRecord,
  CoursewareRecord,
  GroupClassRecord,
  LearningProgressRecord,
} from '../../src/types/classCourseware.types.js';
import type { StudentProfileRecord } from '../../src/types/studentProfile.types.js';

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

function makeCourseware(overrides: Partial<CoursewareRecord> = {}): CoursewareRecord {
  return {
    id: 'cw0000000001',
    nameZh: 'Oxford Phonics',
    nameEn: 'Oxford Phonics World',
    introZh: 'Phonics intro',
    introEn: 'Phonics intro',
    coverKey: null,
    status: 'DISABLED',
    createdBy: 'accAdmin0001',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeLevel(overrides: Partial<CoursewareLevelRecord> = {}): CoursewareLevelRecord {
  return {
    id: 'cwl000000001',
    coursewareId: 'cw0000000001',
    nameEn: 'Level 1',
    sortOrder: 1,
    sampleImageKeys: [],
    status: 'ACTIVE',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeLearningProgress(
  overrides: Partial<LearningProgressRecord> = {}
): LearningProgressRecord {
  return {
    id: 'lp0000000001',
    targetType: 'CLASS',
    targetId: 'cls000000001',
    coursewareId: 'cw0000000001',
    currentLevelId: 'cwl000000001',
    processNote: '',
    status: 'ACTIVE',
    sortOrder: 0,
    version: 1,
    lastUpdatedByAccountId: 'accTeacher01',
    lastUpdatedByRole: 'teacher',
    lastUpdatedAt: new Date('2026-12-01T00:00:00Z'),
    lastTeacherUpdatedAt: new Date('2026-12-01T00:00:00Z'),
    primaryTeacherProfileId: 'tp0000000001',
    teacherUpdateStats: {},
    boundAt: new Date('2026-12-01T00:00:00Z'),
    removedAt: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

function makeStudentProfile(
  overrides: Partial<StudentProfileRecord> = {}
): StudentProfileRecord {
  return {
    id: 'stu000000001',
    accountId: 'accParent001',
    realName: '\u5f20\u5c0f\u660e',
    englishName: 'Leo',
    surnameInitial: 'Z',
    nicknameSuffix: '01',
    age: 8,
    nickname: 'Leo01',
    gender: 'male',
    birthDate: '2018-05-01',
    avatarKey: null,
    preferredCourseTypeIds: [],
    preferredScheduleSlots: [],
    studentNote: '',
    status: 'ACTIVE',
    archiveReasonType: null,
    trialOwnerMonitorId: null,
    trialContact: null,
    contactInfo: '13800138000',
    classinQrKey: null,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    lastTrialTsSettledAt: null,
    noteVersion: 1,
    schedulePrefVersion: 1,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

describe('M1C & M1E L2 Services, Privacy Scanner & ClassDissolveWorkflow', () => {
  describe('ClassService', () => {
    it('throws 409 CLASS_SHORT_NAME_TAKEN when shortName already exists case-insensitively', async () => {
      const { db } = createMockDb();
      const classMapper = {
        existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(true),
      } as unknown as ClassMapper;

      const service = new ClassService({ db, classMapper });

      await expect(
        service.createClass('accMonitor01', {
          name: 'Phonics Group',
          shortName: 'phonicsa',
          monitorProfileId: 'mp0000000001',
          maxStudents: 3,
          feePointsPerLesson: 10,
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_SHORT_NAME_TAKEN',
      });
    });

    it('throws 400 INVALID_COURSEWARE_LEVEL_MISMATCH when carry-over level belongs to another courseware', async () => {
      const { db } = createMockDb();
      const classMapper = {
        existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn().mockResolvedValue(makeGroupClass({ id: 'cls000000002' })),
        findById: jest.fn().mockResolvedValue(makeGroupClass({ id: 'cls000000001' })),
      } as unknown as ClassMapper;
      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([
          makeLearningProgress({
            coursewareId: 'cw0000000001',
            currentLevelId: 'cwl999999999',
          }),
        ]),
        bindCourseware: jest.fn(),
      } as unknown as LearningProgressMapper;
      const coursewareLevelMapper = {
        findById: jest.fn().mockResolvedValue(
          makeLevel({
            id: 'cwl999999999',
            coursewareId: 'cw_OTHER_001',
          })
        ),
      } as unknown as CoursewareLevelMapper;

      const service = new ClassService({
        db,
        classMapper,
        learningProgressMapper,
        coursewareLevelMapper,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue({ id: 'mp0000000001', status: 'ACTIVE' }),
        } as unknown as MonitorProfileMapper,
      });

      await expect(
        service.createClass('accMonitor01', {
          name: 'Phonics Group 2',
          shortName: 'PhonicsB',
          monitorProfileId: 'mp0000000001',
          maxStudents: 3,
          feePointsPerLesson: 12,
          carryOverLearningProgress: { sourceClassId: 'cls000000001' },
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_COURSEWARE_LEVEL_MISMATCH',
      });
    });

    it('carries over active learning progress preserving lastTeacherUpdatedAt', async () => {
      const { db } = createMockDb();
      const preservedDate = new Date('2026-06-15T10:00:00Z');
      const classMapper = {
        existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn().mockResolvedValue(makeGroupClass({ id: 'cls000000002' })),
        findById: jest.fn().mockResolvedValue(makeGroupClass({ id: 'cls000000001' })),
      } as unknown as ClassMapper;
      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([
          makeLearningProgress({
            coursewareId: 'cw0000000001',
            currentLevelId: 'cwl000000001',
            lastTeacherUpdatedAt: preservedDate,
            processNote: 'Unit 3 done',
          }),
        ]),
        bindCourseware: jest.fn().mockResolvedValue(makeLearningProgress()),
      } as unknown as LearningProgressMapper;
      const coursewareLevelMapper = {
        findById: jest.fn().mockResolvedValue(makeLevel()),
      } as unknown as CoursewareLevelMapper;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;

      const service = new ClassService({
        db,
        classMapper,
        learningProgressMapper,
        coursewareLevelMapper,
        auditLogMapper,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue({ id: 'mp0000000001', status: 'ACTIVE' }),
        } as unknown as MonitorProfileMapper,
      });

      const created = await service.createClass('accMonitor01', {
        name: 'Phonics Group 2',
        shortName: 'PhonicsB',
        monitorProfileId: 'mp0000000001',
        maxStudents: 4,
        feePointsPerLesson: 12,
        carryOverLearningProgress: { sourceClassId: 'cls000000001' },
      });

      expect(created.id).toBe('cls000000002');
      expect(learningProgressMapper.bindCourseware).toHaveBeenCalledWith(
        expect.objectContaining({
          targetType: 'CLASS',
          targetId: 'cls000000002',
          lastTeacherUpdatedAt: preservedDate,
          processNote: 'Unit 3 done',
        }),
        expect.anything()
      );
    });

    it('throws 503 GUARD_NOT_READY when archiving with fail-closed stub', async () => {
      const { db } = createMockDb();
      const service = new ClassService({ db });

      await expect(service.archiveClass('accAdmin01', 'cls000000001')).rejects.toMatchObject({
        statusCode: 503,
        errorCode: 'GUARD_NOT_READY',
      });
    });

    it('archives class, transitions active members to readonly, pauses auto renewal, and audits counts', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass({ status: 'ACTIVE' })),
        markArchived: jest.fn().mockResolvedValue(
          makeGroupClass({
            status: 'ARCHIVED',
            autoRenewalPaused: true,
            archivedAt: new Date('2026-12-10T00:00:00Z'),
          })
        ),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        archiveActiveMembersByClass: jest.fn().mockResolvedValue([
          { id: 'cst000000001', status: 'CLASS_ARCHIVED_READONLY' },
          { id: 'cst000000002', status: 'CLASS_ARCHIVED_READONLY' },
        ]),
      } as unknown as ClassStudentMapper;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;
      const classLifecycleGuardPort: ClassLifecycleGuardPort = {
        isReady: () => true,
        assertCanArchive: jest.fn().mockResolvedValue(undefined),
        assertCanArchiveOrDissolve: jest.fn().mockResolvedValue(undefined),
        hasActiveScheduledLessons: jest.fn().mockResolvedValue(false),
      };

      const service = new ClassService({
        db,
        classMapper,
        classStudentMapper,
        auditLogMapper,
        classLifecycleGuardPort,
      });

      const archived = await service.archiveClass('accAdmin01', 'cls000000001', 'trace-archive-1');

      expect(archived.status).toBe('ARCHIVED');
      expect(classLifecycleGuardPort.assertCanArchive).toHaveBeenCalledWith(
        'cls000000001',
        expect.anything()
      );
      expect(classStudentMapper.archiveActiveMembersByClass).toHaveBeenCalledWith(
        'cls000000001',
        'accAdmin01',
        expect.anything()
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'ARCHIVE_CLASS',
          targetId: 'cls000000001',
          afterState: expect.objectContaining({
            status: 'ARCHIVED',
            autoRenewalPaused: true,
            archivedMemberCount: 2,
          }),
          traceId: 'trace-archive-1',
        }),
        expect.anything()
      );
    });

    it('does not archive when assertCanArchive rejects', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass({ status: 'ACTIVE' })),
        markArchived: jest.fn(),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        archiveActiveMembersByClass: jest.fn(),
      } as unknown as ClassStudentMapper;
      const classLifecycleGuardPort: ClassLifecycleGuardPort = {
        isReady: () => true,
        assertCanArchive: jest.fn().mockRejectedValue(
          new ApiError('Blocked', 409, 'CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS', {
            scheduledLessonCount: 1,
          })
        ),
        assertCanArchiveOrDissolve: jest.fn(),
        hasActiveScheduledLessons: jest.fn(),
      };

      const service = new ClassService({
        db,
        classMapper,
        classStudentMapper,
        classLifecycleGuardPort,
      });

      await expect(
        service.archiveClass('accAdmin01', 'cls000000001')
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_ARCHIVE_HAS_SCHEDULED_LESSONS',
      });
      expect(classMapper.markArchived).not.toHaveBeenCalled();
      expect(classStudentMapper.archiveActiveMembersByClass).not.toHaveBeenCalled();
    });
  });

  describe('ClassStudentService', () => {
    it('throws 409 CLASS_CAPACITY_EXCEEDED when active count reaches maxStudents', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass({ maxStudents: 2 })),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([]),
        countActiveByClassId: jest.fn().mockResolvedValue(2),
      } as unknown as ClassStudentMapper;

      const service = new ClassStudentService({ db, classMapper, classStudentMapper });

      await expect(
        service.bindStudent('accMonitor01', 'cls000000001', {
          studentProfileId: 'stu000000003',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_CAPACITY_EXCEEDED',
      });
    });
  });

  describe('CoursewareService', () => {
    it('always creates courseware in DISABLED status and checks duplicate names', async () => {
      const { db } = createMockDb();
      const coursewareMapper = {
        existsNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn().mockResolvedValue(makeCourseware({ status: 'DISABLED' })),
      } as unknown as CoursewareMapper;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;

      const service = new CoursewareService({ db, coursewareMapper, auditLogMapper });

      const result = await service.createCourseware('accAdmin01', {
        nameZh: 'Oxford Phonics',
        nameEn: 'Oxford Phonics World',
        introZh: 'Intro ZH',
        introEn: 'Intro EN',
      });

      expect(result.status).toBe('DISABLED');
      expect(coursewareMapper.create).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'DISABLED' }),
        expect.anything()
      );
    });

    it('throws 503 GUARD_NOT_READY on deleteCourseware when usage guard is not ready', async () => {
      const { db } = createMockDb();
      const service = new CoursewareService({ db });

      await expect(
        service.deleteCourseware('accAdmin01', 'cw0000000001')
      ).rejects.toMatchObject({
        statusCode: 503,
        errorCode: 'GUARD_NOT_READY',
      });
    });

    it('throws 409 COURSEWARE_IN_USE on deleteCourseware when referenced by learning_progress', async () => {
      const { db } = createMockDb();
      const coursewareMapper = {
        findById: jest.fn().mockResolvedValue(makeCourseware()),
      } as unknown as CoursewareMapper;
      const learningProgressMapper = {
        existsAnyByCoursewareId: jest.fn().mockResolvedValue(true),
      } as unknown as LearningProgressMapper;
      const coursewareUsagePort: CoursewareUsagePort = {
        isReady: () => true,
        isCoursewareOrLevelInUse: jest.fn().mockResolvedValue(false),
      };

      const service = new CoursewareService({
        db,
        coursewareMapper,
        learningProgressMapper,
        coursewareUsagePort,
      });

      await expect(
        service.deleteCourseware('accAdmin01', 'cw0000000001')
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_IN_USE',
      });
    });
  });

  describe('ProcessNotePrivacyScanner', () => {
    const scanner = new ProcessNotePrivacyScanner();
    const students = [
      makeStudentProfile({
        realName: '\u5f20\u5c0f\u660e',
        englishName: 'Leo',
        nickname: 'Leo01',
      }),
    ];

    it('hard-blocks CN phone, email, >=7 consecutive digits, and WeChat IDs with 400 PROCESS_NOTE_CONTACT_BLOCKED', () => {
      expect(() => scanner.scan('Call me at 13812345678', students)).toThrow(ApiError);
      try {
        scanner.scan('Call me at 13812345678', students);
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          errorCode: 'PROCESS_NOTE_CONTACT_BLOCKED',
        });
      }

      try {
        scanner.scan('Send to parent@example.com', students);
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          errorCode: 'PROCESS_NOTE_CONTACT_BLOCKED',
        });
      }

      try {
        scanner.scan('QQ 1234567', students);
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          errorCode: 'PROCESS_NOTE_CONTACT_BLOCKED',
        });
      }

      try {
        scanner.scan('Add wx: mywechat99', students);
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 400,
          errorCode: 'PROCESS_NOTE_CONTACT_BLOCKED',
        });
      }
    });

    it('throws 409 PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED with matchedWords and passes when confirmed', () => {
      try {
        scanner.scan('Great job today leo and \u5f20\u5c0f\u660e!', students);
        throw new Error('Expected privacy error');
      } catch (err) {
        expect(err).toMatchObject({
          statusCode: 409,
          errorCode: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
          details: {
            matchedWords: expect.arrayContaining(['\u5f20\u5c0f\u660e', 'Leo']),
          },
        });
      }

      const override = scanner.scan(
        'Great job today leo and \u5f20\u5c0f\u660e!',
        students,
        ['\u5f20\u5c0f\u660e', 'Leo']
      );
      expect(override.privacyConfirmOverride).toBe(true);
      expect(override.matchedWords).toEqual(expect.arrayContaining(['\u5f20\u5c0f\u660e', 'Leo']));
    });
  });

  describe('LearningProgressService', () => {
    it('tracks teacherUpdateStats, resolves primaryTeacherProfileId tie-break by latest lastAt, and logs privacy override', async () => {
      const { db } = createMockDb();
      const nowMs = Date.parse('2026-12-10T10:00:00Z');
      const existing = makeLearningProgress({
        targetType: 'CLASS',
        targetId: 'cls000000001',
        currentLevelId: 'cwl000000001',
        processNote: 'Old note',
        version: 2,
        teacherUpdateStats: {
          tpOther00001: { count: 2, lastAt: '2026-12-09T10:00:00.000Z' },
          tpTeacher001: { count: 1, lastAt: '2026-12-08T10:00:00.000Z' },
        },
      });

      const learningProgressMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(existing),
        updateProgressOptimistic: jest.fn().mockImplementation(
          async (_id, levelId, note, _ver, auditMeta) =>
            makeLearningProgress({
              ...existing,
              currentLevelId: levelId,
              processNote: note,
              version: 3,
              primaryTeacherProfileId: auditMeta.primaryTeacherProfileId,
              teacherUpdateStats: auditMeta.teacherUpdateStats,
              lastTeacherUpdatedAt: auditMeta.lastTeacherUpdatedAt,
            })
        ),
      } as unknown as LearningProgressMapper;

      const coursewareLevelMapper = {
        findById: jest.fn().mockResolvedValue(makeLevel({ id: 'cwl000000002' })),
      } as unknown as CoursewareLevelMapper;

      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([
          {
            id: 'cst1',
            classId: 'cls000000001',
            studentProfileId: 'stu000000001',
            status: 'ACTIVE',
          } as ClassStudentRecord,
        ]),
      } as unknown as ClassStudentMapper;

      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue(makeStudentProfile()),
      } as unknown as StudentProfileMapper;

      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;

      const classMapper = {
        findById: jest.fn().mockResolvedValue(makeGroupClass()),
      } as unknown as ClassMapper;

      const learningProgressAuthPort = {
        assertCanReadProgress: jest.fn().mockResolvedValue(true),
        assertCanManageBindings: jest.fn().mockResolvedValue(true),
        assertCanUpdateProgress: jest.fn().mockResolvedValue(true),
      };

      const service = new LearningProgressService({
        db,
        learningProgressMapper,
        coursewareLevelMapper,
        classMapper,
        classStudentMapper,
        studentProfileMapper,
        auditLogMapper,
        learningProgressAuthPort,
        now: () => nowMs,
      });

      const updated = await service.updateProgress(
        {
          accountId: 'accTeacher01',
          role: 'teacher',
          teacherProfileId: 'tpTeacher001',
        },
        'lp0000000001',
        {
          currentLevelId: 'cwl000000002',
          processNote: 'Leo completed unit 2',
          version: 2,
          confirmMatchedWords: ['Leo'],
        }
      );

      expect(updated.primaryTeacherProfileId).toBe('tpTeacher001');
      expect(updated.teacherUpdateStats.tpTeacher001).toEqual({
        count: 2,
        lastAt: '2026-12-10T10:00:00.000Z',
      });
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          afterState: expect.objectContaining({
            privacyConfirmOverride: true,
            matchedWords: ['Leo'],
          }),
        }),
        expect.anything()
      );
    });

    it('throws 409 STALE_DATA_CONFLICT on version mismatch', async () => {
      const { db } = createMockDb();
      const learningProgressMapper = {
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValue(makeLearningProgress({ version: 5 })),
      } as unknown as LearningProgressMapper;

      const classMapper = {
        findById: jest.fn().mockResolvedValue(makeGroupClass()),
      } as unknown as ClassMapper;

      const learningProgressAuthPort = {
        assertCanReadProgress: jest.fn().mockResolvedValue(true),
        assertCanManageBindings: jest.fn().mockResolvedValue(true),
        assertCanUpdateProgress: jest.fn().mockResolvedValue(true),
      };

      const service = new LearningProgressService({
        db,
        learningProgressMapper,
        classMapper,
        learningProgressAuthPort,
      });

      await expect(
        service.updateProgress(
          { accountId: 'accTeacher01', role: 'teacher', teacherProfileId: 'tp1' },
          'lp0000000001',
          { processNote: 'Updated', version: 4 }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'STALE_DATA_CONFLICT',
      });
    });

    it('computes isStale180d using courseware_stale_warning_days (default 180)', async () => {
      const nowMs = Date.parse('2026-12-30T00:00:00Z');
      const staleRecord = makeLearningProgress({
        id: 'lpStale00001',
        lastTeacherUpdatedAt: new Date('2026-06-01T00:00:00Z'), // > 180 days ago
      });
      const freshRecord = makeLearningProgress({
        id: 'lpFresh00001',
        lastTeacherUpdatedAt: new Date('2026-12-01T00:00:00Z'), // 29 days ago
      });

      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([staleRecord, freshRecord]),
      } as unknown as LearningProgressMapper;

      const systemConfigService = {
        getConfigValue: jest
          .fn()
          .mockRejectedValue(new ApiError('Not found', 404, 'CONFIG_NOT_FOUND')),
      } as unknown as SystemConfigService;

      const service = new LearningProgressService({
        learningProgressMapper,
        now: () => nowMs,
      });

      const result = await service.listTargetProgress(
        { accountId: 'accParent001', role: 'parent' },
        'CLASS',
        'cls000000001',
        systemConfigService,
        { trustedInternal: true }
      );

      expect(result).toHaveLength(2);
      expect(result[0].isStale180d).toBe(true);
      expect(result[1].isStale180d).toBe(false);
    });
  });

  describe('ClassDissolveWorkflow', () => {
    it('throws 503 GUARD_NOT_READY when lifecycle guard is fail-closed', async () => {
      const { db } = createMockDb();
      const workflow = new ClassDissolveWorkflow({ db });

      await expect(
        workflow.dissolveEarly('accAdmin01', 'cls000000001', {
          dissolveReason: 'SCHEDULE_CONFLICT',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Schedule could not align',
        })
      ).rejects.toMatchObject({
        statusCode: 503,
        errorCode: 'GUARD_NOT_READY',
      });
    });

    it('dissolves ACTIVE class, archives active members, and writes audit log inside transaction', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass({ status: 'ACTIVE' })),
        markDissolvedEarly: jest.fn().mockResolvedValue(
          makeGroupClass({
            status: 'DISSOLVED_EARLY',
            dissolveReason: 'SCHEDULE_CONFLICT',
            dissolveDisposition: 'TRANSFER_NEW_CLASS',
            dissolveRemark: 'Moved to Saturday class',
            dissolvedAt: new Date('2026-12-05T00:00:00Z'),
          })
        ),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        archiveActiveMembersByClass: jest.fn().mockResolvedValue([
          {
            id: 'cst000000001',
            classId: 'cls000000001',
            studentProfileId: 'stu000000001',
            status: 'CLASS_ARCHIVED_READONLY',
          } as ClassStudentRecord,
        ]),
      } as unknown as ClassStudentMapper;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;
      const entityStateLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as EntityStateLogMapper;
      const timeslotMapper = {
        countStartedUnsettledByClass: jest.fn().mockResolvedValue(0),
        listStartedScheduledIdsByClass: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper;
      const classLifecycleGuardPort: ClassLifecycleGuardPort = {
        isReady: () => true,
        assertCanArchive: jest.fn().mockResolvedValue(undefined),
        assertCanArchiveOrDissolve: jest.fn().mockResolvedValue(undefined),
        hasActiveScheduledLessons: jest.fn().mockResolvedValue(false),
      };

      const courseOrderMapper = {
        cancelPendingGroupByClass: jest.fn().mockResolvedValue([]),
      } as unknown as CourseOrderMapper;
      const scheduleHoldPort = {
        isReady: () => true,
        releaseHolds: jest.fn().mockResolvedValue(0),
      } as unknown as ScheduleHoldPort;
      const creditDeductionService = {
        deductForGroupDissolve: jest.fn().mockResolvedValue(null),
      } as unknown as CreditDeductionService;

      const workflow = new ClassDissolveWorkflow({
        db,
        classMapper,
        classStudentMapper,
        courseOrderMapper,
        timeslotMapper,
        auditLogMapper,
        entityStateLogMapper,
        classLifecycleGuardPort,
        scheduleHoldPort,
        creditDeductionService,
      });

      const result = await workflow.dissolveEarly('accAdmin01', 'cls000000001', {
        dissolveReason: 'SCHEDULE_CONFLICT',
        dissolveDisposition: 'TRANSFER_NEW_CLASS',
        dissolveRemark: 'Moved to Saturday class',
      });

      expect(result.groupClass.status).toBe('DISSOLVED_EARLY');
      expect(result.archivedMembers).toHaveLength(1);
      expect(result.archivedMembers[0].status).toBe('CLASS_ARCHIVED_READONLY');
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          module: 'M1C_CLASS',
          action: 'DISSOLVE_CLASS_EARLY',
          targetId: 'cls000000001',
        }),
        expect.anything()
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'CLASS',
          entityId: 'cls000000001',
          fromStatus: 'ACTIVE',
          toStatus: 'DISSOLVED_EARLY',
          reason: 'CLASS_DISSOLVE_EARLY',
          contextJson: { triggerSource: 'CLASS_DISSOLVE_EARLY' },
        }),
        expect.anything()
      );
    });

    it('blocks dissolution with 409 when started lessons exist and performs zero writes', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass({ status: 'ACTIVE' })),
        markDissolvedEarly: jest.fn(),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        archiveActiveMembersByClass: jest.fn(),
      } as unknown as ClassStudentMapper;
      const courseOrderMapper = {
        cancelPendingGroupByClass: jest.fn(),
      } as unknown as CourseOrderMapper;
      const scheduleHoldPort = {
        isReady: () => true,
        releaseHolds: jest.fn(),
      } as unknown as ScheduleHoldPort;
      const creditDeductionService = {
        deductForGroupDissolve: jest.fn(),
      } as unknown as CreditDeductionService;
      const auditLogMapper = {
        append: jest.fn(),
      } as unknown as AuditLogMapper;
      const entityStateLogMapper = {
        append: jest.fn(),
      } as unknown as EntityStateLogMapper;
      const timeslotMapper = {
        countStartedUnsettledByClass: jest.fn().mockResolvedValue(2),
        listStartedScheduledIdsByClass: jest.fn().mockResolvedValue(['ts1', 'ts2']),
      } as unknown as TimeslotMapper;
      const classLifecycleGuardPort: ClassLifecycleGuardPort = {
        isReady: () => true,
        assertCanArchive: jest.fn(),
        assertCanArchiveOrDissolve: jest.fn(),
        hasActiveScheduledLessons: jest.fn(),
      };

      const workflow = new ClassDissolveWorkflow({
        db,
        classMapper,
        classStudentMapper,
        courseOrderMapper,
        timeslotMapper,
        auditLogMapper,
        entityStateLogMapper,
        classLifecycleGuardPort,
        scheduleHoldPort,
        creditDeductionService,
      });

      await expect(
        workflow.dissolveEarly('accAdmin01', 'cls000000001', {
          dissolveReason: 'SCHEDULE_CONFLICT',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Started lessons exist',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_DISSOLVE_HAS_STARTED_LESSONS',
        details: { startedLessonCount: 2, timeslotIds: ['ts1', 'ts2'] },
      });

      expect(classMapper.markDissolvedEarly).not.toHaveBeenCalled();
      expect(classStudentMapper.archiveActiveMembersByClass).not.toHaveBeenCalled();
      expect(courseOrderMapper.cancelPendingGroupByClass).not.toHaveBeenCalled();
      expect(scheduleHoldPort.releaseHolds).not.toHaveBeenCalled();
      expect(creditDeductionService.deductForGroupDissolve).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
      expect(entityStateLogMapper.append).not.toHaveBeenCalled();
    });

    it('cancels PENDING_CONFIRM orders, releases G-HOLDs, and invokes deductForGroupDissolve inside the same tx while keeping PAID orders intact', async () => {
      const { db, client } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass({ status: 'ACTIVE' })),
        markDissolvedEarly: jest.fn().mockResolvedValue(
          makeGroupClass({
            status: 'DISSOLVED_EARLY',
            dissolveReason: 'TEACHER_UNASSIGNED_CANCEL',
            dissolveDisposition: 'REFUND_CLOSE',
            dissolveRemark: 'Teacher resigned mid-term',
            dissolvedAt: new Date('2026-12-06T00:00:00Z'),
          })
        ),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        archiveActiveMembersByClass: jest.fn().mockResolvedValue([]),
      } as unknown as ClassStudentMapper;
      const courseOrderMapper = {
        cancelPendingGroupByClass: jest
          .fn()
          .mockResolvedValue([{ id: 'ordPend00001', status: 'CANCELLED' }]),
        markCancelled: jest.fn(),
      } as unknown as CourseOrderMapper;
      const scheduleHoldPort = {
        isReady: () => true,
        releaseHolds: jest.fn().mockResolvedValue(4),
      } as unknown as ScheduleHoldPort;
      const creditDeductionService = {
        deductForGroupDissolve: jest.fn().mockResolvedValue({
          id: 'dedGrp000001',
          deductionKind: 'GROUP_CLASS_DISSOLVE',
          futureScheduledCount: 2,
          unscheduledCount: 2,
        }),
      } as unknown as CreditDeductionService;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;
      const entityStateLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as EntityStateLogMapper;
      const timeslotMapper = {
        countStartedUnsettledByClass: jest.fn().mockResolvedValue(0),
        listStartedScheduledIdsByClass: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper;
      const classLifecycleGuardPort: ClassLifecycleGuardPort = {
        isReady: () => true,
        assertCanArchive: jest.fn().mockResolvedValue(undefined),
        assertCanArchiveOrDissolve: jest.fn().mockResolvedValue(undefined),
        hasActiveScheduledLessons: jest.fn().mockResolvedValue(false),
      };

      const workflow = new ClassDissolveWorkflow({
        db,
        classMapper,
        classStudentMapper,
        courseOrderMapper,
        timeslotMapper,
        auditLogMapper,
        entityStateLogMapper,
        classLifecycleGuardPort,
        scheduleHoldPort,
        creditDeductionService,
      });

      const result = await workflow.dissolveEarly(
        'accAdmin01',
        'cls000000001',
        {
          dissolveReason: 'TEACHER_UNASSIGNED_CANCEL',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Teacher resigned mid-term',
        },
        'trace-dissolve-1'
      );

      expect(result.cancelledPendingOrderIds).toEqual(['ordPend00001']);
      expect(result.releasedHoldCount).toBe(4);
      expect(result.deductionId).toBe('dedGrp000001');
      expect(result.futureScheduledCount).toBe(2);
      expect(result.unscheduledCount).toBe(2);
      expect(courseOrderMapper.cancelPendingGroupByClass).toHaveBeenCalledWith(
        'cls000000001',
        'CLASS_DISSOLVE',
        client
      );
      expect(courseOrderMapper.markCancelled).not.toHaveBeenCalled();
      expect(scheduleHoldPort.releaseHolds).toHaveBeenCalledWith(
        client,
        'ordPend00001',
        'CLASS_DISSOLVE'
      );
      expect(creditDeductionService.deductForGroupDissolve).toHaveBeenCalledWith(client, {
        classId: 'cls000000001',
        sourceTag: 'DISSOLVE_REFUND',
        financeRemark: 'Teacher resigned mid-term',
        operatorAccountId: 'accAdmin01',
        traceId: 'trace-dissolve-1',
      });
    });
  });
});

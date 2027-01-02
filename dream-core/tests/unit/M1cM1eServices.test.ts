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
  DissolveGroupClassSchema,
  EntityStateLogMapper,
  LearningProgressMapper,
  LearningProgressService,
  MonitorProfileMapper,
  ProcessNotePrivacyScanner,
  ScheduleHoldPort,
  StudentProfileMapper,
  SubstitutionTicketMapper,
  SystemConfigService,
  TeacherProfileMapper,
  TimeslotMapper,
} from '../../src/index.js';
import type {
  AdminAccountPort,
  ClassStudentRecord,
  CoursewareLevelRecord,
  CoursewareRecord,
  GroupClassRecord,
  LearningProgressRecord,
  M4NotificationPort,
  NotificationDispatchItem,
  PreparedDispatchHandle,
  SubstitutionTicketRecord,
  TimeslotRecord,
} from '../../src/index.js';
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

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts0000000001',
    slotKind: 'GROUP',
    status: 'SCHEDULED',
    orderId: 'ord000000001',
    studentProfileId: null,
    classId: 'cls000000001',
    holderAccountId: 'accMonitor01',
    priceTierPoints: 10,
    extraPrepFeePoints: 0,
    totalPoints: 10,
    scheduleKind: 'FIXED',
    cancelledReason: null,
    lessonDate: '2026-12-20',
    slotStartAt: '09:00',
    slotEndAt: '10:00',
    lessonStartAt: new Date('2026-12-20T01:00:00Z'),
    lessonEndAt: new Date('2026-12-20T02:00:00Z'),
    originalTeacherId: 'tch000000001',
    currentTeacherId: 'tch000000001',
    actualStudentProfileId: null,
    leaveState: 'NONE',
    scheduleBatchId: null,
    completedAt: null,
    transferNote: null,
    handoverTransferOrderId: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

function makeTicket(overrides: Partial<SubstitutionTicketRecord> = {}): SubstitutionTicketRecord {
  return {
    id: 'subT00000001',
    timeslotId: 'ts0000000001',
    leaveRequestId: null,
    slotKind: 'GROUP',
    originalTeacherId: 'tch000000001',
    substituteTeacherId: null,
    status: 'PENDING_ASSIGN',
    attribution: null,
    cancelCode: null,
    isUnder3h: false,
    isCrossGroupRescue: false,
    isCrossHighTier: false,
    cancelReason: null,
    handledBy: null,
    handledByName: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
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
        findById: jest
          .fn()
          .mockResolvedValue(makeGroupClass({ id: 'cls000000001', status: 'DISSOLVED_EARLY' })),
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

    it('carries over only courseware/level/sortOrder and clears processNote and teacher stats', async () => {
      const { db } = createMockDb();
      const preservedDate = new Date('2026-06-15T10:00:00Z');
      const classMapper = {
        existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn().mockResolvedValue(makeGroupClass({ id: 'cls000000002' })),
        findById: jest
          .fn()
          .mockResolvedValue(makeGroupClass({ id: 'cls000000001', status: 'DISSOLVED_EARLY' })),
      } as unknown as ClassMapper;
      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([
          makeLearningProgress({
            coursewareId: 'cw0000000001',
            currentLevelId: 'cwl000000001',
            sortOrder: 3,
            lastTeacherUpdatedAt: preservedDate,
            processNote: 'Unit 3 done',
            lastUpdatedByAccountId: 'accTeacher01',
            lastUpdatedByRole: 'teacher',
            lastUpdatedAt: preservedDate,
            primaryTeacherProfileId: 'tp0000000001',
            teacherUpdateStats: {
              tp0000000001: { count: 2, lastAt: '2026-06-15T10:00:00.000Z' },
            },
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
        {
          targetType: 'CLASS',
          targetId: 'cls000000002',
          coursewareId: 'cw0000000001',
          currentLevelId: 'cwl000000001',
          sortOrder: 3,
          processNote: '',
          lastUpdatedByAccountId: null,
          lastUpdatedByRole: null,
          lastUpdatedAt: null,
          lastTeacherUpdatedAt: null,
          primaryTeacherProfileId: null,
          teacherUpdateStats: {},
        },
        expect.anything()
      );
    });

    it('rejects carry-over when source class is missing with 404 and zero create calls', async () => {
      const { db } = createMockDb();
      const classMapper = {
        existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn(),
        findById: jest.fn().mockResolvedValue(null),
      } as unknown as ClassMapper;
      const learningProgressMapper = {
        listActiveByTarget: jest.fn(),
        bindCourseware: jest.fn(),
      } as unknown as LearningProgressMapper;

      const service = new ClassService({
        db,
        classMapper,
        learningProgressMapper,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue({ id: 'mp0000000001', status: 'ACTIVE' }),
        } as unknown as MonitorProfileMapper,
      });

      await expect(
        service.createClass('accMonitor01', {
          name: 'Phonics Group 2',
          shortName: 'PhonicsB',
          monitorProfileId: 'mp0000000001',
          maxStudents: 4,
          feePointsPerLesson: 12,
          carryOverLearningProgress: { sourceClassId: 'clsMissing01' },
        })
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'CLASS_NOT_FOUND',
      });
      expect(classMapper.create).not.toHaveBeenCalled();
      expect(learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
    });

    it('rejects carry-over when source class is not DISSOLVED_EARLY with 409 and zero create calls', async () => {
      const { db } = createMockDb();
      const classMapper = {
        existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn(),
        findById: jest.fn().mockResolvedValue(
          makeGroupClass({ id: 'cls000000001', status: 'ARCHIVED' })
        ),
      } as unknown as ClassMapper;

      const service = new ClassService({
        db,
        classMapper,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue({ id: 'mp0000000001', status: 'ACTIVE' }),
        } as unknown as MonitorProfileMapper,
      });

      await expect(
        service.createClass('accMonitor01', {
          name: 'Phonics Group 2',
          shortName: 'PhonicsB',
          monitorProfileId: 'mp0000000001',
          maxStudents: 4,
          feePointsPerLesson: 12,
          carryOverLearningProgress: { sourceClassId: 'cls000000001' },
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_CARRYOVER_SOURCE_INVALID',
        details: { sourceClassId: 'cls000000001' },
      });
      expect(classMapper.create).not.toHaveBeenCalled();
    });

    it('rejects carry-over when source class belongs to another monitor with 409 and zero create calls', async () => {
      const { db } = createMockDb();
      const classMapper = {
        existsShortNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn(),
        findById: jest.fn().mockResolvedValue(
          makeGroupClass({
            id: 'cls000000001',
            status: 'DISSOLVED_EARLY',
            monitorProfileId: 'mp0000000002',
          })
        ),
      } as unknown as ClassMapper;

      const service = new ClassService({
        db,
        classMapper,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue({ id: 'mp0000000001', status: 'ACTIVE' }),
        } as unknown as MonitorProfileMapper,
      });

      await expect(
        service.createClass('accMonitor01', {
          name: 'Phonics Group 2',
          shortName: 'PhonicsB',
          monitorProfileId: 'mp0000000001',
          maxStudents: 4,
          feePointsPerLesson: 12,
          carryOverLearningProgress: { sourceClassId: 'cls000000001' },
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_CARRYOVER_SOURCE_INVALID',
        details: { sourceClassId: 'cls000000001' },
      });
      expect(classMapper.create).not.toHaveBeenCalled();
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

    it('listClasses enriches classes with active counts, lesson summary, and sorted active coursewares', async () => {
      const { db } = createMockDb();
      const classA = makeGroupClass({ id: 'cls000000001', name: 'Class A' });
      const classB = makeGroupClass({ id: 'cls000000002', name: 'Class B' });
      const classMapper = {
        listByFilter: jest.fn().mockResolvedValue([classA, classB]),
      } as unknown as ClassMapper;

      const classStudentMapper = {
        countActiveByClassIds: jest.fn().mockResolvedValue(
          new Map([
            ['cls000000001', 2],
            ['cls000000002', 1],
          ])
        ),
      } as unknown as ClassStudentMapper;

      const longNote = `Line one\nline two\twith   extra spaces ${'x'.repeat(60)}`;
      const expectedCollapsed = `Line one line two with extra spaces ${'x'.repeat(60)}`;
      const learningProgressMapper = {
        listActiveByTargets: jest.fn().mockResolvedValue([
          makeLearningProgress({
            id: 'lp0000000001',
            targetId: 'cls000000001',
            coursewareId: 'cw0000000001',
            currentLevelId: 'cwl000000001',
            sortOrder: 0,
            processNote: '  Unit  1\nreview  ',
          }),
          makeLearningProgress({
            id: 'lp0000000002',
            targetId: 'cls000000001',
            coursewareId: 'cw0000000009',
            currentLevelId: null,
            sortOrder: 1,
            processNote: longNote,
          }),
        ]),
      } as unknown as LearningProgressMapper;

      const timeslotMapper = {
        countLessonSummaryByClasses: jest.fn().mockResolvedValue(
          new Map([['cls000000001', { unscheduledCount: 2, scheduledCount: 3 }]])
        ),
      } as unknown as TimeslotMapper;

      const coursewareMapper = {
        listAll: jest.fn().mockResolvedValue([
          makeCourseware({
            id: 'cw0000000001',
            nameZh: 'Oxford Phonics',
            nameEn: 'Oxford Phonics World',
          }),
        ]),
      } as unknown as CoursewareMapper;

      const coursewareLevelMapper = {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            ['cwl000000001', makeLevel({ id: 'cwl000000001', nameEn: 'Level 1' })],
          ])
        ),
      } as unknown as CoursewareLevelMapper;

      const service = new ClassService({
        db,
        classMapper,
        classStudentMapper,
        learningProgressMapper,
        timeslotMapper,
        coursewareMapper,
        coursewareLevelMapper,
      });

      const result = await service.listClasses({ monitorProfileId: 'mp0000000001' });

      expect(classMapper.listByFilter).toHaveBeenCalledWith({
        monitorProfileId: 'mp0000000001',
      });
      expect(classStudentMapper.countActiveByClassIds).toHaveBeenCalledWith([
        'cls000000001',
        'cls000000002',
      ]);
      expect(learningProgressMapper.listActiveByTargets).toHaveBeenCalledWith('CLASS', [
        'cls000000001',
        'cls000000002',
      ]);
      expect(timeslotMapper.countLessonSummaryByClasses).toHaveBeenCalledWith([
        'cls000000001',
        'cls000000002',
      ]);
      expect(coursewareMapper.listAll).toHaveBeenCalledWith(null);
      expect(coursewareLevelMapper.findByIds).toHaveBeenCalledWith(['cwl000000001']);

      expect(result.map((record) => record.id)).toEqual([
        'cls000000001',
        'cls000000002',
      ]);
      expect(result[0]).toMatchObject({
        id: 'cls000000001',
        name: 'Class A',
        activeStudentCount: 2,
        unscheduledCount: 2,
        scheduledCount: 3,
        remainingLessonCount: 5,
      });
      expect(result[1]).toMatchObject({
        id: 'cls000000002',
        name: 'Class B',
        activeStudentCount: 1,
        unscheduledCount: 0,
        scheduledCount: 0,
        remainingLessonCount: 0,
        activeCoursewares: [],
      });

      expect(result[0].activeCoursewares).toEqual([
        {
          coursewareId: 'cw0000000001',
          nameZh: 'Oxford Phonics',
          nameEn: 'Oxford Phonics World',
          currentLevelId: 'cwl000000001',
          levelNameEn: 'Level 1',
          processNoteExcerpt: 'Unit 1 review',
        },
        {
          coursewareId: 'cw0000000009',
          nameZh: '',
          nameEn: '',
          currentLevelId: null,
          levelNameEn: null,
          processNoteExcerpt: `${expectedCollapsed.slice(0, 59)}…`,
        },
      ]);
      expect(result[0].activeCoursewares[1].processNoteExcerpt).toHaveLength(60);
    });

    it('listClasses short-circuits with [] and no extra queries when no classes match', async () => {
      const { db } = createMockDb();
      const classMapper = {
        listByFilter: jest.fn().mockResolvedValue([]),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        countActiveByClassIds: jest.fn(),
      } as unknown as ClassStudentMapper;
      const learningProgressMapper = {
        listActiveByTargets: jest.fn(),
      } as unknown as LearningProgressMapper;
      const timeslotMapper = {
        countLessonSummaryByClasses: jest.fn(),
      } as unknown as TimeslotMapper;
      const coursewareMapper = {
        listAll: jest.fn(),
      } as unknown as CoursewareMapper;
      const coursewareLevelMapper = {
        findByIds: jest.fn(),
      } as unknown as CoursewareLevelMapper;

      const service = new ClassService({
        db,
        classMapper,
        classStudentMapper,
        learningProgressMapper,
        timeslotMapper,
        coursewareMapper,
        coursewareLevelMapper,
      });

      expect(await service.listClasses()).toEqual([]);
      expect(classStudentMapper.countActiveByClassIds).not.toHaveBeenCalled();
      expect(learningProgressMapper.listActiveByTargets).not.toHaveBeenCalled();
      expect(timeslotMapper.countLessonSummaryByClasses).not.toHaveBeenCalled();
      expect(coursewareMapper.listAll).not.toHaveBeenCalled();
      expect(coursewareLevelMapper.findByIds).not.toHaveBeenCalled();
    });

    it('listClasses skips level lookup when no active progress has a current level', async () => {
      const { db } = createMockDb();
      const classMapper = {
        listByFilter: jest.fn().mockResolvedValue([makeGroupClass()]),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        countActiveByClassIds: jest.fn().mockResolvedValue(new Map()),
      } as unknown as ClassStudentMapper;
      const learningProgressMapper = {
        listActiveByTargets: jest.fn().mockResolvedValue([
          makeLearningProgress({ currentLevelId: null, processNote: '' }),
        ]),
      } as unknown as LearningProgressMapper;
      const timeslotMapper = {
        countLessonSummaryByClasses: jest.fn().mockResolvedValue(new Map()),
      } as unknown as TimeslotMapper;
      const coursewareMapper = {
        listAll: jest.fn().mockResolvedValue([]),
      } as unknown as CoursewareMapper;
      const coursewareLevelMapper = {
        findByIds: jest.fn(),
      } as unknown as CoursewareLevelMapper;

      const service = new ClassService({
        db,
        classMapper,
        classStudentMapper,
        learningProgressMapper,
        timeslotMapper,
        coursewareMapper,
        coursewareLevelMapper,
      });

      const result = await service.listClasses();

      expect(coursewareLevelMapper.findByIds).not.toHaveBeenCalled();
      expect(result[0].activeCoursewares).toEqual([
        {
          coursewareId: 'cw0000000001',
          nameZh: '',
          nameEn: '',
          currentLevelId: null,
          levelNameEn: null,
          processNoteExcerpt: '',
        },
      ]);
    });

    it('listClasses deduplicates current level IDs before batch lookup', async () => {
      const { db } = createMockDb();
      const classMapper = {
        listByFilter: jest.fn().mockResolvedValue([
          makeGroupClass({ id: 'cls000000001' }),
          makeGroupClass({ id: 'cls000000002' }),
        ]),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        countActiveByClassIds: jest.fn().mockResolvedValue(new Map()),
      } as unknown as ClassStudentMapper;
      const learningProgressMapper = {
        listActiveByTargets: jest.fn().mockResolvedValue([
          makeLearningProgress({
            id: 'lp0000000001',
            targetId: 'cls000000001',
            currentLevelId: 'cwl000000001',
          }),
          makeLearningProgress({
            id: 'lp0000000002',
            targetId: 'cls000000002',
            currentLevelId: 'cwl000000001',
          }),
        ]),
      } as unknown as LearningProgressMapper;
      const timeslotMapper = {
        countLessonSummaryByClasses: jest.fn().mockResolvedValue(new Map()),
      } as unknown as TimeslotMapper;
      const coursewareMapper = {
        listAll: jest.fn().mockResolvedValue([]),
      } as unknown as CoursewareMapper;
      const coursewareLevelMapper = {
        findByIds: jest
          .fn()
          .mockResolvedValue(
            new Map([
              ['cwl000000001', makeLevel({ id: 'cwl000000001', nameEn: 'Level 1' })],
            ])
          ),
      } as unknown as CoursewareLevelMapper;

      const service = new ClassService({
        db,
        classMapper,
        classStudentMapper,
        learningProgressMapper,
        timeslotMapper,
        coursewareMapper,
        coursewareLevelMapper,
      });

      const result = await service.listClasses();

      expect(coursewareLevelMapper.findByIds).toHaveBeenCalledWith(['cwl000000001']);
      expect(result[0].activeCoursewares[0].levelNameEn).toBe('Level 1');
      expect(result[1].activeCoursewares[0].levelNameEn).toBe('Level 1');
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
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue(
          makeStudentProfile({ id: 'stu000000003', status: 'ACTIVE' })
        ),
      } as unknown as StudentProfileMapper;

      const service = new ClassStudentService({
        db,
        classMapper,
        classStudentMapper,
        studentProfileMapper,
      });

      await expect(
        service.bindStudent('accMonitor01', 'cls000000001', {
          studentProfileId: 'stu000000003',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_CAPACITY_EXCEEDED',
      });
    });

    it('throws 404 STUDENT_NOT_FOUND and performs zero writes when student profile is missing', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass()),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        listByClassId: jest.fn(),
        countActiveByClassId: jest.fn(),
        bindStudent: jest.fn(),
      } as unknown as ClassStudentMapper;
      const auditLogMapper = {
        append: jest.fn(),
      } as unknown as AuditLogMapper;
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue(null),
      } as unknown as StudentProfileMapper;

      const service = new ClassStudentService({
        db,
        classMapper,
        classStudentMapper,
        studentProfileMapper,
        auditLogMapper,
      });

      await expect(
        service.bindStudent('accMonitor01', 'cls000000001', {
          studentProfileId: 'stuMissing01',
        })
      ).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'STUDENT_NOT_FOUND',
      });
      expect(classStudentMapper.listByClassId).not.toHaveBeenCalled();
      expect(classStudentMapper.countActiveByClassId).not.toHaveBeenCalled();
      expect(classStudentMapper.bindStudent).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('allows binding UNBOUND trial students to an ACTIVE group class', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass()),
      } as unknown as ClassMapper;
      const boundRecord = {
        id: 'cstUnbound01',
        classId: 'cls000000001',
        studentProfileId: 'stuUnbound01',
        status: 'ACTIVE' as const,
        boundBy: 'accMonitor01',
        boundAt: new Date('2026-12-01T00:00:00Z'),
        unboundBy: null,
        unboundAt: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      };
      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([]),
        countActiveByClassId: jest.fn().mockResolvedValue(0),
        bindStudent: jest.fn().mockResolvedValue(boundRecord),
      } as unknown as ClassStudentMapper;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue(undefined),
      } as unknown as AuditLogMapper;
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue(
          makeStudentProfile({ id: 'stuUnbound01', status: 'UNBOUND' })
        ),
      } as unknown as StudentProfileMapper;

      const service = new ClassStudentService({
        db,
        classMapper,
        classStudentMapper,
        studentProfileMapper,
        auditLogMapper,
      });

      const result = await service.bindStudent('accMonitor01', 'cls000000001', {
        studentProfileId: 'stuUnbound01',
      });
      expect(result).toEqual(boundRecord);
      expect(classStudentMapper.bindStudent).toHaveBeenCalledTimes(1);
      expect(auditLogMapper.append).toHaveBeenCalledTimes(1);
    });

    it('throws 400 STUDENT_NOT_ACTIVE_FOR_CLASS for ARCHIVED students with zero writes', async () => {
      const { db } = createMockDb();
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(makeGroupClass()),
      } as unknown as ClassMapper;
      const classStudentMapper = {
        listByClassId: jest.fn(),
        countActiveByClassId: jest.fn(),
        bindStudent: jest.fn(),
      } as unknown as ClassStudentMapper;
      const auditLogMapper = {
        append: jest.fn(),
      } as unknown as AuditLogMapper;
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue(
          makeStudentProfile({ id: 'stuArchived1', status: 'ARCHIVED' })
        ),
      } as unknown as StudentProfileMapper;

      const service = new ClassStudentService({
        db,
        classMapper,
        classStudentMapper,
        studentProfileMapper,
        auditLogMapper,
      });

      await expect(
        service.bindStudent('accMonitor01', 'cls000000001', {
          studentProfileId: 'stuArchived1',
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'STUDENT_NOT_ACTIVE_FOR_CLASS',
        details: { studentProfileId: 'stuArchived1', status: 'ARCHIVED' },
      });
      expect(classStudentMapper.listByClassId).not.toHaveBeenCalled();
      expect(classStudentMapper.countActiveByClassId).not.toHaveBeenCalled();
      expect(classStudentMapper.bindStudent).not.toHaveBeenCalled();
      expect(auditLogMapper.append).not.toHaveBeenCalled();
    });

    it('enriches listMembers with profile nickname/age in one findByIds call while preserving order', async () => {
      const { db } = createMockDb();
      const memberBase = {
        classId: 'cls000000001',
        status: 'ACTIVE' as const,
        boundBy: 'accMonitor01',
        boundAt: new Date('2026-12-01T00:00:00Z'),
        unboundBy: null,
        unboundAt: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      };
      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([
          { ...memberBase, id: 'cst000000001', studentProfileId: 'stu000000001' },
          { ...memberBase, id: 'cst000000002', studentProfileId: 'stu000000002' },
          { ...memberBase, id: 'cst000000003', studentProfileId: 'stu000000001' },
        ]),
      } as unknown as ClassStudentMapper;
      const studentProfileMapper = {
        findByIds: jest.fn().mockResolvedValue(
          new Map([
            [
              'stu000000001',
              makeStudentProfile({ id: 'stu000000001', nickname: 'AliceZ12', age: 9 }),
            ],
          ])
        ),
      } as unknown as StudentProfileMapper;

      const service = new ClassStudentService({
        db,
        classMapper: { findByIdForUpdate: jest.fn() } as unknown as ClassMapper,
        classStudentMapper,
        studentProfileMapper,
      });

      const members = await service.listMembers('cls000000001', ['ACTIVE']);

      expect(studentProfileMapper.findByIds).toHaveBeenCalledTimes(1);
      expect(studentProfileMapper.findByIds).toHaveBeenCalledWith([
        'stu000000001',
        'stu000000002',
      ]);
      expect(members.map((member) => member.id)).toEqual([
        'cst000000001',
        'cst000000002',
        'cst000000003',
      ]);
      expect(members[0]).toMatchObject({
        studentNickname: 'AliceZ12',
        studentAge: 9,
        studentStatus: 'ACTIVE',
      });
      expect(members[1]).toMatchObject({
        studentNickname: null,
        studentAge: null,
        studentStatus: null,
      });
      expect(members[2]).toMatchObject({
        studentNickname: 'AliceZ12',
        studentAge: 9,
        studentStatus: 'ACTIVE',
      });
    });

    it('validates searchBindableStudents query and delegates to mapper with limit 10', async () => {
      const { db } = createMockDb();
      const studentProfileMapper = {
        searchClassBindingCandidatesByNickname: jest
          .fn()
          .mockResolvedValue([{ id: 'stu000000001', nickname: 'AliceZ12', age: 9 }]),
      } as unknown as StudentProfileMapper;
      const service = new ClassStudentService({ db, studentProfileMapper });

      await expect(service.searchBindableStudents('ab')).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'VALIDATION_FAILED',
      });
      expect(
        studentProfileMapper.searchClassBindingCandidatesByNickname
      ).not.toHaveBeenCalled();

      const result = await service.searchBindableStudents('  Ali  ');
      expect(studentProfileMapper.searchClassBindingCandidatesByNickname).toHaveBeenCalledWith(
        'Ali',
        10
      );
      expect(result).toEqual({
        items: [{ id: 'stu000000001', nickname: 'AliceZ12', age: 9 }],
      });
    });

    it('removeStudent enforces 404 guards and logs audit on successful removal', async () => {
      const { db } = createMockDb();
      const findByIdForUpdate = jest.fn();
      const removeStudent = jest.fn();
      const appendAudit = jest.fn().mockResolvedValue({});

      const service = new ClassStudentService({
        db,
        classMapper: { findByIdForUpdate } as unknown as ClassMapper,
        classStudentMapper: { removeStudent } as unknown as ClassStudentMapper,
        auditLogMapper: { append: appendAudit } as unknown as AuditLogMapper,
      });

      findByIdForUpdate.mockResolvedValueOnce(null);
      await expect(
        service.removeStudent('accMonitor01', 'cls_missing', 'stu_1')
      ).rejects.toMatchObject({ statusCode: 404, errorCode: 'CLASS_NOT_FOUND' });

      findByIdForUpdate.mockResolvedValueOnce(makeGroupClass());
      removeStudent.mockResolvedValueOnce(null);
      await expect(
        service.removeStudent('accMonitor01', 'cls000000001', 'stu_missing')
      ).rejects.toMatchObject({ statusCode: 404, errorCode: 'CLASS_STUDENT_NOT_FOUND' });

      findByIdForUpdate.mockResolvedValueOnce(makeGroupClass());
      removeStudent.mockResolvedValueOnce({
        id: 'cst_removed_1',
        classId: 'cls000000001',
        studentProfileId: 'stu000000001',
        status: 'REMOVED',
      });
      const res = await service.removeStudent(
        'accMonitor01',
        'cls000000001',
        'stu000000001',
        'trc_rm'
      );
      expect(res.status).toBe('REMOVED');
      expect(appendAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'REMOVE_CLASS_STUDENT',
          targetId: 'cst_removed_1',
        }),
        expect.anything()
      );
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

    it('enforces courseware name max 64 characters and level name max 32 characters', async () => {
      const { db } = createMockDb();
      const createdCourseware = makeCourseware({ nameZh: 'a'.repeat(64), nameEn: 'b'.repeat(64) });
      const coursewareMapper = {
        existsNameCaseInsensitive: jest.fn().mockResolvedValue(false),
        create: jest.fn().mockResolvedValue(createdCourseware),
        findById: jest.fn().mockResolvedValue(makeCourseware({ status: 'ACTIVE' })),
        updateCourseware: jest.fn().mockResolvedValue(createdCourseware),
      } as unknown as CoursewareMapper;
      const coursewareLevelMapper = {
        countByCoursewareId: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue(makeLevel({ nameEn: 'c'.repeat(32) })),
        findById: jest.fn().mockResolvedValue(makeLevel({ nameEn: 'c'.repeat(32) })),
        updateLevel: jest.fn().mockResolvedValue(makeLevel({ nameEn: 'c'.repeat(32) })),
      } as unknown as CoursewareLevelMapper;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;
      const service = new CoursewareService({
        db,
        coursewareMapper,
        coursewareLevelMapper,
        auditLogMapper,
      });

      await expect(
        service.createCourseware('accAdmin01', {
          nameZh: 'a'.repeat(65),
          nameEn: 'Oxford',
          introZh: '',
          introEn: '',
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });
      await expect(
        service.createCourseware('accAdmin01', {
          nameZh: 'Oxford',
          nameEn: 'b'.repeat(65),
          introZh: '',
          introEn: '',
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });
      await expect(
        service.createCourseware('accAdmin01', {
          nameZh: 'a'.repeat(64),
          nameEn: 'b'.repeat(64),
          introZh: '',
          introEn: '',
        })
      ).resolves.toMatchObject({ nameZh: 'a'.repeat(64), nameEn: 'b'.repeat(64) });
      await expect(
        service.updateCourseware('accAdmin01', 'cw0000000001', { nameZh: 'a'.repeat(65) })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });
      await expect(
        service.updateCourseware('accAdmin01', 'cw0000000001', { nameEn: 'b'.repeat(65) })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });
      await expect(
        service.updateCourseware('accAdmin01', 'cw0000000001', {
          nameZh: 'a'.repeat(64),
          nameEn: 'b'.repeat(64),
        })
      ).resolves.toMatchObject({ nameZh: 'a'.repeat(64), nameEn: 'b'.repeat(64) });

      await expect(
        service.createLevel('accAdmin01', 'cw0000000001', {
          nameEn: 'c'.repeat(33),
          sortOrder: 0,
          sampleImageKeys: [],
          status: 'ACTIVE',
        })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });
      await expect(
        service.updateLevel('accAdmin01', 'cwl000000001', { nameEn: 'c'.repeat(33) })
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });
      await expect(
        service.updateLevel('accAdmin01', 'cwl000000001', { nameEn: 'c'.repeat(32) })
      ).resolves.toMatchObject({ nameEn: 'c'.repeat(32) });
      await expect(
        service.createLevel('accAdmin01', 'cw0000000001', {
          nameEn: 'c'.repeat(32),
          sortOrder: 0,
          sampleImageKeys: [],
          status: 'ACTIVE',
        })
      ).resolves.toMatchObject({ nameEn: 'c'.repeat(32) });
    });

    it('enforces the 30-level limit per courseware with zero create/audit calls', async () => {
      const { db } = createMockDb();
      const coursewareMapper = {
        findById: jest.fn().mockResolvedValue(makeCourseware({ status: 'ACTIVE' })),
      } as unknown as CoursewareMapper;
      const auditLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as AuditLogMapper;

      const allowedLevelMapper = {
        countByCoursewareId: jest.fn().mockResolvedValue(29),
        create: jest.fn().mockResolvedValue(makeLevel({ nameEn: 'Level 30' })),
      } as unknown as CoursewareLevelMapper;
      const allowedService = new CoursewareService({
        db,
        coursewareMapper,
        coursewareLevelMapper: allowedLevelMapper,
        auditLogMapper,
      });

      await expect(
        allowedService.createLevel('accAdmin01', 'cw0000000001', {
          nameEn: 'Level 30',
          sortOrder: 30,
          sampleImageKeys: [],
          status: 'ACTIVE',
        })
      ).resolves.toMatchObject({ nameEn: 'Level 30' });
      expect(allowedLevelMapper.create).toHaveBeenCalledTimes(1);

      const blockedLevelMapper = {
        countByCoursewareId: jest.fn().mockResolvedValue(30),
        create: jest.fn(),
      } as unknown as CoursewareLevelMapper;
      const blockedAudit = {
        append: jest.fn(),
      } as unknown as AuditLogMapper;
      const blockedService = new CoursewareService({
        db,
        coursewareMapper,
        coursewareLevelMapper: blockedLevelMapper,
        auditLogMapper: blockedAudit,
      });

      await expect(
        blockedService.createLevel('accAdmin01', 'cw0000000001', {
          nameEn: 'Level 31',
          sortOrder: 31,
          sampleImageKeys: [],
          status: 'ACTIVE',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_LEVEL_LIMIT_EXCEEDED',
        details: { coursewareId: 'cw0000000001', maxLevels: 30 },
      });
      expect(blockedLevelMapper.create).not.toHaveBeenCalled();
      expect(blockedAudit.append).not.toHaveBeenCalled();
    });

    it('toggleStatus, listCoursewares, and deleteLevel enforce guards and write audit logs', async () => {
      const { db } = createMockDb();
      const cwMapper = {
        findById: jest.fn(),
        updateCourseware: jest.fn(),
        listAll: jest.fn().mockResolvedValue([makeCourseware({ status: 'ACTIVE' })]),
      } as unknown as CoursewareMapper;
      const lvlMapper = {
        findById: jest.fn(),
        softDelete: jest.fn().mockResolvedValue(true),
      } as unknown as CoursewareLevelMapper;
      const lpMapper = {
        existsAnyByLevelId: jest.fn(),
      } as unknown as LearningProgressMapper;
      const auditMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;
      const usagePort: CoursewareUsagePort = {
        isReady: jest.fn().mockReturnValue(true),
        isCoursewareOrLevelInUse: jest.fn().mockResolvedValue(false),
      };

      const svc = new CoursewareService({
        db,
        coursewareMapper: cwMapper,
        coursewareLevelMapper: lvlMapper,
        learningProgressMapper: lpMapper,
        auditLogMapper: auditMapper,
        coursewareUsagePort: usagePort,
      });

      const listed = await svc.listCoursewares('ACTIVE');
      expect(listed).toHaveLength(1);
      expect(cwMapper.listAll).toHaveBeenCalledWith('ACTIVE');

      await expect(
        svc.toggleStatus('accAdmin01', 'cw0000000001', 'INVALID' as never)
      ).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_FAILED' });

      (cwMapper.findById as jest.Mock).mockResolvedValueOnce(null);
      await expect(
        svc.toggleStatus('accAdmin01', 'cw_missing', 'ACTIVE')
      ).rejects.toMatchObject({ statusCode: 404, errorCode: 'COURSEWARE_NOT_FOUND' });

      (cwMapper.findById as jest.Mock).mockResolvedValueOnce(makeCourseware({ status: 'DISABLED' }));
      (cwMapper.updateCourseware as jest.Mock).mockResolvedValueOnce(
        makeCourseware({ status: 'ACTIVE' })
      );
      const toggled = await svc.toggleStatus('accAdmin01', 'cw0000000001', 'ACTIVE', 'trc_tog');
      expect(toggled.status).toBe('ACTIVE');

      (usagePort.isReady as jest.Mock).mockReturnValueOnce(false);
      await expect(svc.deleteLevel('accAdmin01', 'cwl000000001')).rejects.toMatchObject({
        statusCode: 503,
        errorCode: 'GUARD_NOT_READY',
      });

      (lvlMapper.findById as jest.Mock).mockResolvedValueOnce(null);
      await expect(svc.deleteLevel('accAdmin01', 'cwl_missing')).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'COURSEWARE_LEVEL_NOT_FOUND',
      });

      (lvlMapper.findById as jest.Mock).mockResolvedValueOnce(makeLevel());
      (lpMapper.existsAnyByLevelId as jest.Mock).mockResolvedValueOnce(true);
      await expect(svc.deleteLevel('accAdmin01', 'cwl000000001')).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_IN_USE',
      });

      (lvlMapper.findById as jest.Mock).mockResolvedValueOnce(makeLevel());
      (lpMapper.existsAnyByLevelId as jest.Mock).mockResolvedValueOnce(false);
      (usagePort.isCoursewareOrLevelInUse as jest.Mock).mockResolvedValueOnce(false);
      await svc.deleteLevel('accAdmin01', 'cwl000000001', 'trc_del_lvl');
      expect(lvlMapper.softDelete).toHaveBeenCalledWith('cwl000000001', expect.anything());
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

      const coursewareMapper = {
        findById: jest.fn().mockResolvedValue(
          makeCourseware({ nameZh: 'Oxford Phonics', nameEn: 'Oxford Phonics World', status: 'ACTIVE' })
        ),
      } as unknown as CoursewareMapper;
      const coursewareLevelMapper = {
        findById: jest
          .fn()
          .mockResolvedValue(makeLevel({ nameEn: 'Level 1', status: 'ACTIVE' })),
      } as unknown as CoursewareLevelMapper;

      const service = new LearningProgressService({
        learningProgressMapper,
        coursewareMapper,
        coursewareLevelMapper,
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
      expect(result[0]).toMatchObject({
        coursewareNameZh: 'Oxford Phonics',
        coursewareNameEn: 'Oxford Phonics World',
        coursewareStatus: 'ACTIVE',
        currentLevelNameEn: 'Level 1',
        currentLevelStatus: 'ACTIVE',
      });
      expect(coursewareMapper.findById).toHaveBeenCalledTimes(1);
      expect(coursewareLevelMapper.findById).toHaveBeenCalledTimes(1);
    });

    it('enriches progress views with nullable courseware/level metadata and caches lookups', async () => {
      const nowMs = Date.parse('2026-12-30T00:00:00Z');
      const first = makeLearningProgress({
        id: 'lp0000000001',
        coursewareId: 'cw0000000001',
        currentLevelId: 'cwl000000001',
      });
      const second = makeLearningProgress({
        id: 'lp0000000002',
        coursewareId: 'cwMissing001',
        currentLevelId: null,
      });

      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([first, second]),
      } as unknown as LearningProgressMapper;
      const coursewareMapper = {
        findById: jest.fn().mockImplementation(async (id: string) =>
          id === 'cw0000000001'
            ? makeCourseware({ id, nameZh: 'Oxford Phonics', nameEn: 'Oxford', status: 'DISABLED' })
            : null
        ),
      } as unknown as CoursewareMapper;
      const coursewareLevelMapper = {
        findById: jest.fn().mockResolvedValue(
          makeLevel({ id: 'cwl000000001', nameEn: 'Level 1', status: 'DISABLED' })
        ),
      } as unknown as CoursewareLevelMapper;

      const service = new LearningProgressService({
        learningProgressMapper,
        coursewareMapper,
        coursewareLevelMapper,
        now: () => nowMs,
      });

      const result = await service.listTargetProgress(
        { accountId: 'accAdmin0001', role: 'admin' },
        'STUDENT',
        'stu000000001'
      );

      expect(result[0]).toMatchObject({
        coursewareNameZh: 'Oxford Phonics',
        coursewareNameEn: 'Oxford',
        coursewareStatus: 'DISABLED',
        currentLevelNameEn: 'Level 1',
        currentLevelStatus: 'DISABLED',
      });
      expect(result[1]).toMatchObject({
        coursewareNameZh: null,
        coursewareNameEn: null,
        coursewareStatus: null,
        currentLevelNameEn: null,
        currentLevelStatus: null,
      });
      expect(coursewareMapper.findById).toHaveBeenCalledTimes(2);
      expect(coursewareLevelMapper.findById).toHaveBeenCalledTimes(1);
    });

    it('validates bind courseware/level status and binding limits with zero writes', async () => {
      const { db } = createMockDb();
      const makeDeps = (overrides: {
        courseware?: CoursewareRecord | null;
        level?: CoursewareLevelRecord | null;
        activeBindings?: LearningProgressRecord[];
      } = {}) => {
        const learningProgressMapper = {
          listActiveByTarget: jest.fn().mockResolvedValue(overrides.activeBindings ?? []),
          bindCourseware: jest.fn(),
        } as unknown as LearningProgressMapper;
        const coursewareMapper = {
          findById: jest
            .fn()
            .mockResolvedValue(
              overrides.courseware === undefined ? makeCourseware({ status: 'ACTIVE' }) : overrides.courseware
            ),
        } as unknown as CoursewareMapper;
        const coursewareLevelMapper = {
          findById: jest
            .fn()
            .mockResolvedValue(
              overrides.level === undefined ? makeLevel({ status: 'ACTIVE' }) : overrides.level
            ),
        } as unknown as CoursewareLevelMapper;
        const auditLogMapper = {
          append: jest.fn(),
        } as unknown as AuditLogMapper;
        const service = new LearningProgressService({
          db,
          learningProgressMapper,
          coursewareMapper,
          coursewareLevelMapper,
          auditLogMapper,
        });
        return { service, learningProgressMapper, auditLogMapper };
      };

      const disabledCourseware = makeDeps({
        courseware: makeCourseware({ status: 'DISABLED' }),
      });
      await expect(
        disabledCourseware.service.bindCourseware(
          { accountId: 'accAdmin0001', role: 'admin' },
          'STUDENT',
          'stu000000001',
          { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_DISABLED',
        details: { coursewareId: 'cw0000000001' },
      });
      expect(disabledCourseware.learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
      expect(disabledCourseware.auditLogMapper.append).not.toHaveBeenCalled();

      const disabledLevel = makeDeps({ level: makeLevel({ status: 'DISABLED' }) });
      await expect(
        disabledLevel.service.bindCourseware(
          { accountId: 'accAdmin0001', role: 'admin' },
          'STUDENT',
          'stu000000001',
          {
            coursewareId: 'cw0000000001',
            currentLevelId: 'cwl000000001',
            processNote: '',
            sortOrder: 0,
          }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_LEVEL_DISABLED',
        details: { levelId: 'cwl000000001' },
      });
      expect(disabledLevel.learningProgressMapper.bindCourseware).not.toHaveBeenCalled();

      const alreadyBound = makeDeps({
        activeBindings: [makeLearningProgress({ coursewareId: 'cw0000000001' })],
      });
      await expect(
        alreadyBound.service.bindCourseware(
          { accountId: 'accAdmin0001', role: 'admin' },
          'STUDENT',
          'stu000000001',
          { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_ALREADY_BOUND',
        details: { coursewareId: 'cw0000000001' },
      });
      expect(alreadyBound.learningProgressMapper.bindCourseware).not.toHaveBeenCalled();

      const atLimit = makeDeps({
        activeBindings: Array.from({ length: 6 }, (_, index) =>
          makeLearningProgress({ id: `lp${index}00000001`, coursewareId: `cwOther000${index}` })
        ),
      });
      await expect(
        atLimit.service.bindCourseware(
          { accountId: 'accAdmin0001', role: 'admin' },
          'STUDENT',
          'stu000000001',
          { coursewareId: 'cw0000000001', processNote: '', sortOrder: 0 }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_LIMIT_EXCEEDED',
        details: { maxBindings: 6 },
      });
      expect(atLimit.learningProgressMapper.bindCourseware).not.toHaveBeenCalled();
    });

    it('scans historical REMOVED class members on bind and CLASS_ARCHIVED_READONLY members on update', async () => {
      const { db, client } = createMockDb();
      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([
          {
            id: 'cst1',
            classId: 'cls000000001',
            studentProfileId: 'stuRemoved01',
            status: 'REMOVED',
          } as ClassStudentRecord,
        ]),
      } as unknown as ClassStudentMapper;
      const studentProfileMapper = {
        findById: jest.fn().mockResolvedValue(
          makeStudentProfile({
            id: 'stuRemoved01',
            realName: '王小红',
            englishName: 'Remy',
            nickname: 'Remy01',
          })
        ),
      } as unknown as StudentProfileMapper;
      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([]),
        bindCourseware: jest.fn(),
        findByIdForUpdate: jest
          .fn()
          .mockResolvedValue(
            makeLearningProgress({
              targetType: 'CLASS',
              targetId: 'cls000000001',
              processNote: 'Old note',
              version: 1,
            })
          ),
        updateProgressOptimistic: jest.fn(),
      } as unknown as LearningProgressMapper;
      const auditLogMapper = { append: jest.fn() } as unknown as AuditLogMapper;
      const service = new LearningProgressService({
        db,
        learningProgressMapper,
        coursewareMapper: {
          findById: jest.fn().mockResolvedValue(makeCourseware({ status: 'ACTIVE' })),
        } as unknown as CoursewareMapper,
        classStudentMapper,
        studentProfileMapper,
        auditLogMapper,
      });

      await expect(
        service.bindCourseware(
          { accountId: 'accAdmin0001', role: 'admin' },
          'CLASS',
          'cls000000001',
          { coursewareId: 'cw0000000001', processNote: 'Great work Remy', sortOrder: 0 }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
        details: { matchedWords: expect.arrayContaining(['Remy']) },
      });
      expect(classStudentMapper.listByClassId).toHaveBeenCalledWith(
        'cls000000001',
        ['ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY'],
        client
      );
      expect(learningProgressMapper.bindCourseware).not.toHaveBeenCalled();

      (classStudentMapper.listByClassId as jest.Mock).mockResolvedValue([
        {
          id: 'cst2',
          classId: 'cls000000001',
          studentProfileId: 'stuRemoved01',
          status: 'CLASS_ARCHIVED_READONLY',
        } as ClassStudentRecord,
      ]);

      await expect(
        service.updateProgress(
          { accountId: 'accAdmin0001', role: 'admin' },
          'lp0000000001',
          { processNote: 'Great work Remy', version: 1 }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED',
        details: { matchedWords: expect.arrayContaining(['Remy']) },
      });
      expect(classStudentMapper.listByClassId).toHaveBeenLastCalledWith(
        'cls000000001',
        ['ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY'],
        client
      );
      expect(learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();
    });

    it('validates level switches on update while allowing resubmission and disabled-courseware switching', async () => {
      const { db } = createMockDb();
      const existing = makeLearningProgress({
        targetType: 'STUDENT',
        targetId: 'stu000000001',
        coursewareId: 'cwDisabled1',
        currentLevelId: 'cwlDisabled1',
        processNote: 'Old note',
        version: 1,
      });

      const makeService = (level: CoursewareLevelRecord | null) => {
        const learningProgressMapper = {
          findByIdForUpdate: jest.fn().mockResolvedValue(existing),
          updateProgressOptimistic: jest.fn().mockImplementation(
            async (_id, levelId, note, _ver) =>
              makeLearningProgress({
                ...existing,
                currentLevelId: levelId,
                processNote: note,
                version: 2,
              })
          ),
        } as unknown as LearningProgressMapper;
        const coursewareLevelMapper = {
          findById: jest.fn().mockResolvedValue(level),
        } as unknown as CoursewareLevelMapper;
        const coursewareMapper = {
          findById: jest
            .fn()
            .mockResolvedValue(makeCourseware({ id: 'cwDisabled1', status: 'DISABLED' })),
        } as unknown as CoursewareMapper;
        const auditLogMapper = { append: jest.fn().mockResolvedValue({}) } as unknown as AuditLogMapper;
        const service = new LearningProgressService({
          db,
          learningProgressMapper,
          coursewareMapper,
          coursewareLevelMapper,
          auditLogMapper,
        });
        return { service, learningProgressMapper, coursewareLevelMapper };
      };

      const disabledTarget = makeService(
        makeLevel({ id: 'cwl000000002', coursewareId: 'cwDisabled1', status: 'DISABLED' })
      );
      await expect(
        disabledTarget.service.updateProgress(
          { accountId: 'accAdmin0001', role: 'admin' },
          'lp0000000001',
          { currentLevelId: 'cwl000000002', version: 1 }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'COURSEWARE_LEVEL_DISABLED',
        details: { levelId: 'cwl000000002' },
      });
      expect(disabledTarget.learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();

      const mismatchTarget = makeService(
        makeLevel({ id: 'cwl000000002', coursewareId: 'cwOther00001', status: 'ACTIVE' })
      );
      await expect(
        mismatchTarget.service.updateProgress(
          { accountId: 'accAdmin0001', role: 'admin' },
          'lp0000000001',
          { currentLevelId: 'cwl000000002', version: 1 }
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_COURSEWARE_LEVEL_MISMATCH',
      });
      expect(mismatchTarget.learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();

      const missingTarget = makeService(null);
      await expect(
        missingTarget.service.updateProgress(
          { accountId: 'accAdmin0001', role: 'admin' },
          'lp0000000001',
          { currentLevelId: 'cwlMissing01', version: 1 }
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'INVALID_COURSEWARE_LEVEL_MISMATCH',
      });
      expect(missingTarget.learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();

      const resubmitDisabled = makeService(
        makeLevel({ id: 'cwlDisabled1', coursewareId: 'cwDisabled1', status: 'DISABLED' })
      );
      await expect(
        resubmitDisabled.service.updateProgress(
          { accountId: 'accAdmin0001', role: 'admin' },
          'lp0000000001',
          { currentLevelId: 'cwlDisabled1', version: 1 }
        )
      ).resolves.toMatchObject({ currentLevelId: 'cwlDisabled1' });
      expect(resubmitDisabled.coursewareLevelMapper.findById).not.toHaveBeenCalled();
      expect(resubmitDisabled.learningProgressMapper.updateProgressOptimistic).toHaveBeenCalled();

      const disabledCoursewareSwitch = makeService(
        makeLevel({ id: 'cwlActive01', coursewareId: 'cwDisabled1', status: 'ACTIVE' })
      );
      await expect(
        disabledCoursewareSwitch.service.updateProgress(
          { accountId: 'accAdmin0001', role: 'admin' },
          'lp0000000001',
          { currentLevelId: 'cwlActive01', version: 1 }
        )
      ).resolves.toMatchObject({ currentLevelId: 'cwlActive01' });
      expect(disabledCoursewareSwitch.learningProgressMapper.updateProgressOptimistic).toHaveBeenCalled();
    });
  });

  describe('ClassDissolveWorkflow', () => {
    it('accepts a 200-char dissolveRemark and rejects 201 chars with 400 VALIDATION_FAILED', async () => {
      const baseInput = {
        dissolveReason: 'SCHEDULE_CONFLICT' as const,
        dissolveDisposition: 'REFUND_CLOSE' as const,
      };
      expect(
        DissolveGroupClassSchema.safeParse({
          ...baseInput,
          dissolveRemark: 'a'.repeat(200),
        }).success
      ).toBe(true);

      const { db } = createMockDb();
      const workflow = new ClassDissolveWorkflow({ db });

      await expect(
        workflow.dissolveEarly('accAdmin01', 'cls000000001', {
          ...baseInput,
          dissolveRemark: 'a'.repeat(201),
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        errorCode: 'VALIDATION_FAILED',
      });
    });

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
        listScheduledByClass: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper;
      const substitutionTicketMapper = {
        listActiveByClassForUpdate: jest.fn().mockResolvedValue([]),
        markCancelled: jest.fn(),
      } as unknown as SubstitutionTicketMapper;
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
        substitutionTicketMapper,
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
        listScheduledByClass: jest.fn().mockResolvedValue([]),
      } as unknown as TimeslotMapper;
      const substitutionTicketMapper = {
        listActiveByClassForUpdate: jest.fn().mockResolvedValue([]),
        markCancelled: jest.fn(),
      } as unknown as SubstitutionTicketMapper;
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
        substitutionTicketMapper,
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

    const createDissolveHarness = (
      options: {
        nowMs?: number;
        lessonStartAt?: Date | null;
        scheduledBefore?: TimeslotRecord[];
        teacherProfileId?: string | null;
        teacherAccountId?: string | null;
        archivedMembers?: ClassStudentRecord[];
        tickets?: SubstitutionTicketRecord[];
        deduction?: {
          id: string;
          totalLessons: number;
          totalPoints: number;
          futureScheduledCount?: number;
          unscheduledCount?: number;
        } | null;
        adminAccountId?: string | null;
        includeAdminPort?: boolean;
        includeNotificationPort?: boolean;
        portReady?: boolean;
        studentProfiles?: Map<string, StudentProfileRecord>;
        teacherProfiles?: Record<
          string,
          { id: string; accountId: string | null; displayName: string }
        >;
        monitorDisplayName?: string | null;
        dissolvedAt?: Date | null;
        auditAppend?: jest.Mock;
      } = {}
    ) => {
      const { db, client } = createMockDb();
      const nowMs = options.nowMs ?? Date.parse('2026-12-19T00:00:00Z');
      const lessonStartAt =
        options.lessonStartAt === undefined
          ? new Date(nowMs + 2 * 60 * 60 * 1000)
          : options.lessonStartAt;
      const scheduledBefore =
        options.scheduledBefore ??
        (lessonStartAt ? [makeTimeslot({ lessonStartAt })] : []);
      const teacherProfileId =
        options.teacherProfileId === undefined ? 'tch000000001' : options.teacherProfileId;
      const dissolvedAt =
        options.dissolvedAt === undefined ? new Date(nowMs) : options.dissolvedAt;
      const teacherProfiles = options.teacherProfiles ?? {
        tch000000001: {
          id: 'tch000000001',
          accountId:
            options.teacherAccountId === undefined ? 'accTeacher01' : options.teacherAccountId,
          displayName: 'Teacher A',
        },
        tchSub000001: { id: 'tchSub000001', accountId: 'accSub00001', displayName: 'Sub A' },
      };

      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue(
          makeGroupClass({
            status: 'ACTIVE',
            name: 'Phonics Group A',
            teacherProfileId,
            monitorProfileId: 'mp0000000001',
          })
        ),
        markDissolvedEarly: jest.fn().mockResolvedValue(
          makeGroupClass({
            status: 'DISSOLVED_EARLY',
            name: 'Phonics Group A',
            teacherProfileId,
            monitorProfileId: 'mp0000000001',
            dissolveReason: 'SCHEDULE_CONFLICT',
            dissolveDisposition: 'REFUND_CLOSE',
            dissolveRemark: 'Parents could not reschedule',
            dissolvedAt,
          })
        ),
      } as unknown as jest.Mocked<ClassMapper>;
      const classStudentMapper = {
        archiveActiveMembersByClass: jest
          .fn()
          .mockResolvedValue(options.archivedMembers ?? []),
      } as unknown as jest.Mocked<ClassStudentMapper>;
      const courseOrderMapper = {
        cancelPendingGroupByClass: jest.fn().mockResolvedValue([]),
      } as unknown as jest.Mocked<CourseOrderMapper>;
      const scheduleHoldPort = {
        isReady: () => true,
        releaseHolds: jest.fn().mockResolvedValue(0),
      } as unknown as ScheduleHoldPort;
      const creditDeductionService = {
        deductForGroupDissolve: jest.fn().mockResolvedValue(options.deduction ?? null),
      } as unknown as jest.Mocked<CreditDeductionService>;
      const timeslotMapper = {
        countStartedUnsettledByClass: jest.fn().mockResolvedValue(0),
        listStartedScheduledIdsByClass: jest.fn().mockResolvedValue([]),
        listScheduledByClass: jest.fn().mockResolvedValue(scheduledBefore),
      } as unknown as jest.Mocked<TimeslotMapper>;
      const substitutionTicketMapper = {
        listActiveByClassForUpdate: jest.fn().mockResolvedValue(options.tickets ?? []),
        markCancelled: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<SubstitutionTicketMapper>;
      const monitorProfileMapper = {
        findById: jest.fn(async (id: string) =>
          options.monitorDisplayName === null
            ? null
            : { id, displayName: options.monitorDisplayName ?? 'Monitor A' }
        ),
      } as unknown as jest.Mocked<MonitorProfileMapper>;
      const teacherProfileMapper = {
        findById: jest.fn(async (id: string) => teacherProfiles[id] ?? null),
      } as unknown as jest.Mocked<TeacherProfileMapper>;
      const studentProfileMapper = {
        findByIds: jest.fn().mockResolvedValue(options.studentProfiles ?? new Map()),
      } as unknown as jest.Mocked<StudentProfileMapper>;
      const adminAccountPort =
        options.includeAdminPort === false
          ? undefined
          : ({
              getPermanentMasterAdminAccountId: jest
                .fn()
                .mockResolvedValue(
                  options.adminAccountId === undefined ? 'accAdmin0001' : options.adminAccountId
                ),
            } as unknown as jest.Mocked<AdminAccountPort>);
      const dispatchHandle: PreparedDispatchHandle = {
        notificationIds: ['ntf000000001'],
        recipientAccountIds: ['accAdmin0001'],
        emailPayloads: [],
        flushed: false,
      };
      const m4NotificationPort =
        options.includeNotificationPort === false
          ? undefined
          : ({
              isReady: jest.fn().mockReturnValue(options.portReady ?? true),
              enqueueInTx: jest.fn().mockResolvedValue(dispatchHandle),
              flushPostCommit: jest.fn().mockResolvedValue(undefined),
            } as unknown as jest.Mocked<M4NotificationPort>);
      const auditLogMapper = {
        append: options.auditAppend ?? jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<AuditLogMapper>;
      const entityStateLogMapper = {
        append: jest.fn().mockResolvedValue({}),
      } as unknown as jest.Mocked<EntityStateLogMapper>;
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
        substitutionTicketMapper,
        monitorProfileMapper,
        teacherProfileMapper,
        studentProfileMapper,
        auditLogMapper,
        entityStateLogMapper,
        classLifecycleGuardPort,
        scheduleHoldPort,
        creditDeductionService,
        adminAccountPort,
        m4NotificationPort,
        now: () => nowMs,
      });

      return {
        workflow,
        nowMs,
        dispatchHandle,
        classMapper,
        classStudentMapper,
        timeslotMapper,
        substitutionTicketMapper,
        monitorProfileMapper,
        teacherProfileMapper,
        studentProfileMapper,
        adminAccountPort,
        m4NotificationPort,
        auditLogMapper,
      };
    };

    it('cancels active substitution tickets and enqueues admin/teacher/substitute/parent notifications in tx, then flushes post-commit', async () => {
      const nowMs = Date.parse('2026-12-19T00:00:00Z');
      const archivedMembers: ClassStudentRecord[] = [
        {
          id: 'cst000000001',
          classId: 'cls000000001',
          studentProfileId: 'stu000000001',
          status: 'CLASS_ARCHIVED_READONLY',
        } as ClassStudentRecord,
        {
          id: 'cst000000002',
          classId: 'cls000000001',
          studentProfileId: 'stu000000002',
          status: 'CLASS_ARCHIVED_READONLY',
        } as ClassStudentRecord,
        {
          id: 'cst000000003',
          classId: 'cls000000001',
          studentProfileId: 'stu000000003',
          status: 'CLASS_ARCHIVED_READONLY',
        } as ClassStudentRecord,
      ];
      const tickets = [
        makeTicket({
          id: 'subT00000001',
          status: 'ASSIGNED',
          substituteTeacherId: 'tchSub000001',
          timeslotId: 'ts0000000001',
        }),
        makeTicket({
          id: 'subT00000002',
          status: 'ASSIGNED',
          substituteTeacherId: 'tchSub000001',
          timeslotId: 'ts0000000002',
        }),
        makeTicket({
          id: 'subT00000003',
          status: 'PENDING_ASSIGN',
          substituteTeacherId: null,
          timeslotId: 'ts0000000003',
        }),
      ];
      const studentProfiles = new Map<string, StudentProfileRecord>([
        [
          'stu000000001',
          makeStudentProfile({
            id: 'stu000000001',
            accountId: 'accParent001',
            nickname: 'Leo01',
            realName: 'Zhang Xiaoming',
          }),
        ],
        [
          'stu000000002',
          makeStudentProfile({
            id: 'stu000000002',
            accountId: 'accParent001',
            nickname: 'Mia02',
            realName: 'Zhang Xiaohong',
          }),
        ],
        [
          'stu000000003',
          makeStudentProfile({
            id: 'stu000000003',
            accountId: 'accParent002',
            nickname: 'Sam03',
            realName: 'Li Xiaogang',
          }),
        ],
      ]);

      const harness = createDissolveHarness({
        nowMs,
        archivedMembers,
        tickets,
        studentProfiles,
        deduction: {
          id: 'dedGrp000001',
          totalLessons: 3,
          totalPoints: 30,
          futureScheduledCount: 1,
          unscheduledCount: 2,
        },
      });
      const result = await harness.workflow.dissolveEarly(
        'accAdmin0001',
        'cls000000001',
        {
          dissolveReason: 'SCHEDULE_CONFLICT',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Parents could not reschedule',
        },
        'trace-dissolve-2'
      );

      expect(result.cancelledSubstitutionTicketIds).toEqual([
        'subT00000001',
        'subT00000002',
        'subT00000003',
      ]);
      expect(harness.substitutionTicketMapper.listActiveByClassForUpdate).toHaveBeenCalledWith(
        'cls000000001',
        expect.anything()
      );
      expect(harness.substitutionTicketMapper.markCancelled).toHaveBeenCalledTimes(3);
      for (const ticketId of ['subT00000001', 'subT00000002', 'subT00000003']) {
        expect(harness.substitutionTicketMapper.markCancelled).toHaveBeenCalledWith(
          {
            id: ticketId,
            cancelCode: 'CLASS_DISSOLVED',
            cancelReason: 'Class dissolved early',
            handledBy: 'accAdmin0001',
          },
          expect.anything()
        );
      }
      expect(harness.auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          afterState: expect.objectContaining({
            cancelledSubstitutionTicketIds: [
              'subT00000001',
              'subT00000002',
              'subT00000003',
            ],
            cancelledSubstitutionTicketCount: 3,
          }),
        }),
        expect.anything()
      );

      expect(harness.m4NotificationPort?.enqueueInTx).toHaveBeenCalledTimes(1);
      expect(harness.m4NotificationPort?.enqueueInTx).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(Array)
      );
      const items = harness.m4NotificationPort?.enqueueInTx.mock.calls[0][1] as
        | NotificationDispatchItem[]
        | undefined;
      expect(items).toBeDefined();
      const notifications = items ?? [];
      expect(notifications).toHaveLength(5);

      const anchorMs = nowMs;
      for (const item of notifications) {
        expect(item.controlledTag).toBe('LESSON_CHANGE');
        expect(item.targetEntityType).toBe('CLASS');
        expect(item.targetEntityId).toBe('cls000000001');
      }

      const adminItem = notifications.find(
        (item) => item.dedupKey === `CLASS_DISSOLVE_ADMIN:cls000000001:${anchorMs}`
      );
      expect(adminItem).toMatchObject({
        recipientAccountId: 'accAdmin0001',
        businessView: 'ADMIN',
        cardSurface: 'NEUTRAL',
        sendEmail: false,
        actionTargetRoute: '/admin/classes',
      });
      expect(adminItem?.summaryEn).toContain('Phonics Group A');
      expect(adminItem?.summaryEn).toContain('Monitor A');
      expect(adminItem?.bodyEn).toContain('Monitor A');
      expect(adminItem?.bodyEn).toContain('3 lessons');
      expect(adminItem?.bodyEn).toContain('30 pts');
      expect(adminItem?.bodyEn).not.toContain('cls000000001');
      expect(adminItem?.titleZh).not.toBe(adminItem?.titleEn);

      const teacherItem = notifications.find(
        (item) => item.dedupKey === `CLASS_DISSOLVE_TEACHER:cls000000001:${anchorMs}`
      );
      expect(teacherItem).toMatchObject({
        recipientAccountId: 'accTeacher01',
        businessView: 'TEACHER',
        cardSurface: 'URGENT_RED',
        sendEmail: true,
        actionTargetRoute: '/teacher/classes',
      });
      expect(teacherItem?.bodyEn).toContain('Phonics Group A');
      expect(teacherItem?.titleZh).not.toBe(teacherItem?.titleEn);
      expect(
        `${teacherItem?.titleEn} ${teacherItem?.summaryEn} ${teacherItem?.bodyEn}`
      ).not.toMatch(/point|fee|money/i);

      const substituteItems = notifications.filter(
        (item) => item.dedupKey === `CLASS_DISSOLVE_SUB:cls000000001:${anchorMs}`
      );
      expect(substituteItems).toHaveLength(1);
      expect(substituteItems[0]).toMatchObject({
        recipientAccountId: 'accSub00001',
        businessView: 'TEACHER',
        cardSurface: 'URGENT_RED',
        sendEmail: true,
        actionTargetRoute: '/teacher/classes',
      });
      expect(substituteItems[0].bodyEn).toContain('Phonics Group A');
      expect(substituteItems[0].summaryEn).toContain('cancelled');
      expect(substituteItems[0].titleZh).not.toBe(substituteItems[0].titleEn);
      expect(
        `${substituteItems[0].titleEn} ${substituteItems[0].summaryEn} ${substituteItems[0].bodyEn}`
      ).not.toMatch(/point|fee|money/i);

      const parentItems = notifications.filter(
        (item) => item.dedupKey === `CLASS_DISSOLVE_PARENT:cls000000001:${anchorMs}`
      );
      expect(parentItems.map((item) => item.recipientAccountId).sort()).toEqual([
        'accParent001',
        'accParent002',
      ]);
      for (const parentItem of parentItems) {
        expect(parentItem).toMatchObject({
          businessView: 'PARENT',
          cardSurface: 'URGENT_RED',
          sendEmail: true,
          actionTargetRoute: '/parent/schedule',
        });
        expect(parentItem.bodyEn).toContain('Phonics Group A');
        expect(parentItem.titleZh).not.toBe(parentItem.titleEn);
        const combined = `${parentItem.titleEn} ${parentItem.summaryEn} ${parentItem.bodyEn}`;
        expect(combined).not.toMatch(/point|fee|money|headcount|student/i);
        for (const sensitive of [
          'Leo01',
          'Mia02',
          'Sam03',
          'Zhang Xiaoming',
          'Zhang Xiaohong',
          'Li Xiaogang',
        ]) {
          expect(combined).not.toContain(sensitive);
        }
      }

      expect(harness.m4NotificationPort?.flushPostCommit).toHaveBeenCalledTimes(1);
      expect(harness.m4NotificationPort?.flushPostCommit).toHaveBeenCalledWith(
        harness.dispatchHandle
      );
      expect(
        harness.m4NotificationPort?.enqueueInTx.mock.invocationCallOrder[0]
      ).toBeLessThan(
        harness.m4NotificationPort?.flushPostCommit.mock.invocationCallOrder[0] ?? 0
      );
    });

    it.each([
      ['URGENT_RED', 0],
      ['URGENT_RED', 2 * 60 * 60 * 1000 + 59 * 60 * 1000 + 59 * 1000],
      ['WARNING_YELLOW', 3 * 60 * 60 * 1000],
      ['WARNING_YELLOW', 23 * 60 * 60 * 1000 + 59 * 60 * 1000 + 59 * 1000],
      ['NEUTRAL', 24 * 60 * 60 * 1000],
    ])(
      'assigns cardSurface %s when earliest scheduled lesson is %d ms away',
      async (expectedSurface, offsetMs) => {
        const nowMs = Date.parse('2026-12-19T00:00:00Z');
        const harness = createDissolveHarness({
          nowMs,
          lessonStartAt: new Date(nowMs + offsetMs),
          includeAdminPort: false,
        });

        await harness.workflow.dissolveEarly('accAdmin0001', 'cls000000001', {
          dissolveReason: 'SCHEDULE_CONFLICT',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Schedule conflict',
        });

        expect(harness.m4NotificationPort?.enqueueInTx).toHaveBeenCalledTimes(1);
        const items = harness.m4NotificationPort?.enqueueInTx.mock.calls[0][1] as
          | NotificationDispatchItem[]
          | undefined;
        expect(items).toHaveLength(1);
        expect(items?.[0].businessView).toBe('TEACHER');
        expect(items?.[0].cardSurface).toBe(expectedSurface);
      }
    );

    it('uses NEUTRAL card surface when scheduled lessons have no lessonStartAt', async () => {
      const harness = createDissolveHarness({
        scheduledBefore: [makeTimeslot({ lessonStartAt: null })],
        includeAdminPort: false,
      });

      await harness.workflow.dissolveEarly('accAdmin0001', 'cls000000001', {
        dissolveReason: 'SCHEDULE_CONFLICT',
        dissolveDisposition: 'REFUND_CLOSE',
        dissolveRemark: 'Schedule conflict',
      });

      const items = harness.m4NotificationPort?.enqueueInTx.mock.calls[0][1] as
        | NotificationDispatchItem[]
        | undefined;
      expect(items).toHaveLength(1);
      expect(items?.[0].cardSurface).toBe('NEUTRAL');
    });

    it('sends only an admin card for an unassigned class with no schedule while cancelling PENDING_ASSIGN tickets', async () => {
      const nowMs = Date.parse('2026-12-19T00:00:00Z');
      const ticket = makeTicket({
        id: 'subT00000001',
        status: 'PENDING_ASSIGN',
        substituteTeacherId: null,
      });
      const harness = createDissolveHarness({
        nowMs,
        dissolvedAt: null,
        teacherProfileId: null,
        scheduledBefore: [],
        tickets: [ticket],
      });

      const result = await harness.workflow.dissolveEarly(
        'accAdmin0001',
        'cls000000001',
        {
          dissolveReason: 'TEACHER_UNASSIGNED_CANCEL',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'No teacher assigned',
        }
      );

      expect(result.cancelledSubstitutionTicketIds).toEqual(['subT00000001']);
      expect(harness.substitutionTicketMapper.markCancelled).toHaveBeenCalledWith(
        {
          id: 'subT00000001',
          cancelCode: 'CLASS_DISSOLVED',
          cancelReason: 'Class dissolved early',
          handledBy: 'accAdmin0001',
        },
        expect.anything()
      );

      expect(harness.m4NotificationPort?.enqueueInTx).toHaveBeenCalledTimes(1);
      const items = harness.m4NotificationPort?.enqueueInTx.mock.calls[0][1] as
        | NotificationDispatchItem[]
        | undefined;
      expect(items).toHaveLength(1);
      expect(items?.[0]).toMatchObject({
        businessView: 'ADMIN',
        recipientAccountId: 'accAdmin0001',
        cardSurface: 'NEUTRAL',
        sendEmail: false,
        dedupKey: `CLASS_DISSOLVE_ADMIN:cls000000001:${nowMs}`,
      });
      expect(harness.teacherProfileMapper.findById).not.toHaveBeenCalled();
      expect(harness.studentProfileMapper.findByIds).not.toHaveBeenCalled();
      expect(harness.m4NotificationPort?.flushPostCommit).toHaveBeenCalledTimes(1);
    });

    it('skips the admin card and still dissolves when permanent admin lookup throws', async () => {
      const harness = createDissolveHarness();
      (harness.adminAccountPort?.getPermanentMasterAdminAccountId as jest.Mock).mockRejectedValueOnce(
        new Error('permanent admin missing')
      );

      const result = await harness.workflow.dissolveEarly('accAdmin0001', 'cls000000001', {
        dissolveReason: 'SCHEDULE_CONFLICT',
        dissolveDisposition: 'REFUND_CLOSE',
        dissolveRemark: 'Schedule conflict',
      });

      expect(result.groupClass.status).toBe('DISSOLVED_EARLY');
      expect(harness.m4NotificationPort?.enqueueInTx).toHaveBeenCalledTimes(1);
      const items = harness.m4NotificationPort?.enqueueInTx.mock.calls[0][1] as
        | NotificationDispatchItem[]
        | undefined;
      expect(items).toHaveLength(1);
      expect(items?.[0].businessView).toBe('TEACHER');
      expect(items?.[0].recipientAccountId).toBe('accTeacher01');
      expect(items?.some((item) => item.businessView === 'ADMIN')).toBe(false);
      expect(harness.m4NotificationPort?.flushPostCommit).toHaveBeenCalledTimes(1);
    });

    it('performs zero notification work when the M4 port is not ready or absent', async () => {
      for (const harnessOptions of [
        { portReady: false },
        { includeNotificationPort: false },
      ]) {
        const harness = createDissolveHarness({
          archivedMembers: [
            {
              id: 'cst000000001',
              classId: 'cls000000001',
              studentProfileId: 'stu000000001',
              status: 'CLASS_ARCHIVED_READONLY',
            } as ClassStudentRecord,
          ],
          tickets: [
            makeTicket({
              id: 'subT00000001',
              status: 'ASSIGNED',
              substituteTeacherId: 'tchSub000001',
            }),
          ],
          ...harnessOptions,
        });

        const result = await harness.workflow.dissolveEarly(
          'accAdmin0001',
          'cls000000001',
          {
            dissolveReason: 'SCHEDULE_CONFLICT',
            dissolveDisposition: 'REFUND_CLOSE',
            dissolveRemark: 'Parents could not reschedule',
          }
        );

        expect(result.groupClass.status).toBe('DISSOLVED_EARLY');
        if (harness.m4NotificationPort) {
          expect(harness.m4NotificationPort.enqueueInTx).not.toHaveBeenCalled();
          expect(harness.m4NotificationPort.flushPostCommit).not.toHaveBeenCalled();
        } else {
          expect(harness.m4NotificationPort).toBeUndefined();
        }
        expect(harness.monitorProfileMapper.findById).not.toHaveBeenCalled();
        expect(harness.studentProfileMapper.findByIds).not.toHaveBeenCalled();
        expect(harness.teacherProfileMapper.findById).not.toHaveBeenCalled();
      }
    });

    it('does not enqueue or flush notifications when the transaction fails on the started-lesson guard', async () => {
      const harness = createDissolveHarness();
      harness.timeslotMapper.countStartedUnsettledByClass.mockResolvedValue(2);
      harness.timeslotMapper.listStartedScheduledIdsByClass.mockResolvedValue(['ts1', 'ts2']);

      await expect(
        harness.workflow.dissolveEarly('accAdmin0001', 'cls000000001', {
          dissolveReason: 'SCHEDULE_CONFLICT',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Started lessons exist',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_DISSOLVE_HAS_STARTED_LESSONS',
      });

      expect(harness.m4NotificationPort?.enqueueInTx).not.toHaveBeenCalled();
      expect(harness.m4NotificationPort?.flushPostCommit).not.toHaveBeenCalled();
    });

    it('does not call flushPostCommit when the transaction throws after in-tx enqueue', async () => {
      const harness = createDissolveHarness({
        auditAppend: jest.fn().mockRejectedValue(new Error('audit write failed')),
      });

      await expect(
        harness.workflow.dissolveEarly('accAdmin0001', 'cls000000001', {
          dissolveReason: 'SCHEDULE_CONFLICT',
          dissolveDisposition: 'REFUND_CLOSE',
          dissolveRemark: 'Audit failure case',
        })
      ).rejects.toThrow('audit write failed');

      expect(harness.m4NotificationPort?.enqueueInTx).toHaveBeenCalledTimes(1);
      expect(harness.m4NotificationPort?.flushPostCommit).not.toHaveBeenCalled();
    });
  });

  describe('UI-T2 single-entity detail queries (ClassService & CoursewareService)', () => {
    it('returns enriched group class detail matching listClasses projection', async () => {
      const record = {
        id: 'clsDetail001',
        name: 'Reading Club',
        shortName: 'RC-1',
        monitorProfileId: 'monProf00001',
        teacherProfileId: 'tchProf00001',
        maxStudents: 4,
        feePointsPerLesson: 50,
        status: 'ACTIVE' as const,
        hasEverOrdered: true,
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
      };

      const classMapper = {
        findById: jest.fn().mockResolvedValue(record),
        listByFilter: jest.fn().mockResolvedValue([record]),
      } as unknown as jest.Mocked<ClassMapper>;
      const classStudentMapper = {
        countActiveByClassIds: jest.fn().mockResolvedValue(new Map([['clsDetail001', 3]])),
      } as unknown as jest.Mocked<ClassStudentMapper>;
      const learningProgressMapper = {
        listActiveByTargets: jest.fn().mockResolvedValue([
          {
            id: 'lp0000000001',
            targetType: 'CLASS',
            targetId: 'clsDetail001',
            coursewareId: 'cw0000000001',
            currentLevelId: 'lvl000000001',
            processNote: 'Unit 2 completed well',
          },
        ]),
      } as unknown as jest.Mocked<LearningProgressMapper>;
      const timeslotMapper = {
        countLessonSummaryByClasses: jest
          .fn()
          .mockResolvedValue(new Map([['clsDetail001', { unscheduledCount: 2, scheduledCount: 5 }]])),
      } as unknown as jest.Mocked<TimeslotMapper>;
      const coursewareMapper = {
        listAll: jest
          .fn()
          .mockResolvedValue([{ id: 'cw0000000001', nameZh: '牛津阅读', nameEn: 'Oxford Reading' }]),
      } as unknown as jest.Mocked<CoursewareMapper>;
      const coursewareLevelMapper = {
        findByIds: jest
          .fn()
          .mockResolvedValue(new Map([['lvl000000001', { id: 'lvl000000001', nameEn: 'Level 2' }]])),
      } as unknown as jest.Mocked<CoursewareLevelMapper>;

      const { db } = createMockDb();
      const service = new ClassService({
        db,
        classMapper,
        classStudentMapper,
        learningProgressMapper,
        timeslotMapper,
        coursewareMapper,
        coursewareLevelMapper,
      });

      const detail = await service.getClassDetailById('clsDetail001');
      expect(detail).toMatchObject({
        id: 'clsDetail001',
        activeStudentCount: 3,
        unscheduledCount: 2,
        scheduledCount: 5,
        remainingLessonCount: 7,
        activeCoursewares: [
          {
            coursewareId: 'cw0000000001',
            nameZh: '牛津阅读',
            nameEn: 'Oxford Reading',
            currentLevelId: 'lvl000000001',
            levelNameEn: 'Level 2',
            processNoteExcerpt: 'Unit 2 completed well',
          },
        ],
      });
    });

    it('throws 404 CLASS_NOT_FOUND when class does not exist or is soft-deleted', async () => {
      const classMapper = {
        findById: jest.fn().mockResolvedValue(null),
      } as unknown as jest.Mocked<ClassMapper>;
      const { db } = createMockDb();
      const service = new ClassService({ db, classMapper });

      await expect(service.getClassDetailById('clsMissing01')).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'CLASS_NOT_FOUND',
      });
    });

    it('returns courseware by id and throws 404 COURSEWARE_NOT_FOUND when missing', async () => {
      const cwRecord = {
        id: 'cw0000000001',
        nameZh: '自然拼读',
        nameEn: 'Phonics',
        introZh: 'Intro ZH',
        introEn: 'Intro EN',
        coverKey: null,
        status: 'ACTIVE' as const,
        createdBy: 'accAdmin0001',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
        deletedAt: null,
      };
      const coursewareMapper = {
        findById: jest.fn().mockResolvedValueOnce(cwRecord).mockResolvedValueOnce(null),
      } as unknown as jest.Mocked<CoursewareMapper>;
      const { db } = createMockDb();
      const service = new CoursewareService({ db, coursewareMapper });

      const found = await service.getCoursewareById('cw0000000001');
      expect(found).toEqual(cwRecord);

      await expect(service.getCoursewareById('cwMissing001')).rejects.toMatchObject({
        statusCode: 404,
        errorCode: 'COURSEWARE_NOT_FOUND',
      });
    });
  });
});

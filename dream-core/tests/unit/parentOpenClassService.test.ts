/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { describe, expect, it, jest } from '@jest/globals';
import { ParentOpenClassService } from '../../src/modules/classes/ParentOpenClassService.js';
import type { StudentProfileMapper, StudentProfileMinimal } from '../../src/db/StudentProfileMapper.js';
import type { ClassMapper } from '../../src/db/ClassMapper.js';
import type { ClassStudentMapper } from '../../src/db/ClassStudentMapper.js';
import type {
  FutureScheduledGroupSlotRowRecord,
  TimeslotMapper,
} from '../../src/db/TimeslotMapper.js';
import type { TeacherProfileMapper } from '../../src/db/TeacherProfileMapper.js';
import type { MonitorProfileMapper } from '../../src/db/MonitorProfileMapper.js';
import type { LearningProgressMapper } from '../../src/db/LearningProgressMapper.js';
import type { CoursewareMapper } from '../../src/db/CoursewareMapper.js';
import type { CoursewareLevelMapper } from '../../src/db/CoursewareLevelMapper.js';
import type {
  CoursewareLevelRecord,
  CoursewareRecord,
  GroupClassRecord,
  LearningProgressRecord,
} from '../../src/types/classCourseware.types.js';
import type {
  MonitorProfileRecord,
  TeacherProfileRecord,
} from '../../src/types/teacherProfile.types.js';

function makeGroupClass(overrides: Partial<GroupClassRecord> = {}): GroupClassRecord {
  const now = new Date('2026-12-20T00:00:00.000Z');
  return {
    id: 'cls_001',
    name: 'KET Sprint A',
    shortName: 'KET-A',
    monitorProfileId: 'mon_001',
    teacherProfileId: 'tch_001',
    maxStudents: 4,
    feePointsPerLesson: 120,
    status: 'ACTIVE',
    hasEverOrdered: false,
    firstScheduledAt: null,
    autoRenewalPaused: false,
    dissolveReason: null,
    dissolveDisposition: null,
    dissolveRemark: null,
    archivedAt: null,
    dissolvedAt: null,
    createdBy: 'mon_001',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeTeacher(overrides: Partial<TeacherProfileRecord> = {}): TeacherProfileRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'tch_001',
    accountId: 'acc_t1',
    status: 'ACTIVE',
    displayName: 'David Miller',
    monitorProfileId: 'mon_001',
    nationalityTimezone: 'Asia/Shanghai',
    currentPriceTierId: 'tier_1',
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
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeMonitor(overrides: Partial<MonitorProfileRecord> = {}): MonitorProfileRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'mon_001',
    accountId: 'acc_m1',
    status: 'ACTIVE',
    displayName: 'Leo',
    phone: null,
    wechatQrKey: 'private/dream/monitors/qr/mon_001.png',
    appointedBy: 'acc_admin',
    appointedAt: now,
    handoverFrozenAt: null,
    handoverExpiresAt: null,
    resignedAt: null,
    resignedBy: null,
    isPlatformDirect: false,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeProgress(overrides: Partial<LearningProgressRecord> = {}): LearningProgressRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'lp_001',
    targetType: 'CLASS',
    targetId: 'cls_001',
    coursewareId: 'cw_001',
    currentLevelId: 'lvl_001',
    processNote: 'SECRET INTERNAL NOTE DO NOT LEAK',
    status: 'ACTIVE',
    sortOrder: 0,
    version: 1,
    lastUpdatedByAccountId: null,
    lastUpdatedByRole: null,
    lastUpdatedAt: null,
    lastTeacherUpdatedAt: null,
    primaryTeacherProfileId: null,
    teacherUpdateStats: {},
    boundAt: now,
    removedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCourseware(overrides: Partial<CoursewareRecord> = {}): CoursewareRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'cw_001',
    nameZh: 'KET 冲刺',
    nameEn: 'KET Sprint',
    introZh: '',
    introEn: '',
    coverKey: null,
    status: 'ACTIVE',
    createdBy: 'acc_admin',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeLevel(overrides: Partial<CoursewareLevelRecord> = {}): CoursewareLevelRecord {
  const now = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: 'lvl_001',
    coursewareId: 'cw_001',
    nameEn: 'Level B1',
    sortOrder: 0,
    sampleImageKeys: [],
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

interface MockDeps {
  findActiveByAccountId: jest.Mock<() => Promise<StudentProfileMinimal[]>>;
  listByFilter: jest.Mock<() => Promise<GroupClassRecord[]>>;
  findClassById: jest.Mock<() => Promise<GroupClassRecord | null>>;
  countActiveByClassIds: jest.Mock<() => Promise<Map<string, number>>>;
  countActiveByClassId: jest.Mock<() => Promise<number>>;
  listActiveStudentIdsByClassesAndStudents: jest.Mock<
    () => Promise<{ classId: string; studentProfileId: string }[]>
  >;
  listFutureScheduledGroupSlotsByClassIds: jest.Mock<
    () => Promise<FutureScheduledGroupSlotRowRecord[]>
  >;
  findTeachersByIds: jest.Mock<() => Promise<Map<string, TeacherProfileRecord>>>;
  findMonitorsByIds: jest.Mock<() => Promise<Map<string, MonitorProfileRecord>>>;
  findMonitorById: jest.Mock<() => Promise<MonitorProfileRecord | null>>;
  listActiveByTargets: jest.Mock<() => Promise<LearningProgressRecord[]>>;
  findCoursewaresByIds: jest.Mock<() => Promise<Map<string, CoursewareRecord>>>;
  findLevelsByIds: jest.Mock<() => Promise<Map<string, CoursewareLevelRecord>>>;
}

function buildService() {
  const mocks: MockDeps = {
    findActiveByAccountId: jest.fn(async () => [
      { id: 'stu_001', nickname: 'AliceZ12', avatarKey: null },
      { id: 'stu_002', nickname: 'BobL09', avatarKey: null },
    ]),
    listByFilter: jest.fn(async () => []),
    findClassById: jest.fn(async () => null),
    countActiveByClassIds: jest.fn(async () => new Map()),
    countActiveByClassId: jest.fn(async () => 0),
    listActiveStudentIdsByClassesAndStudents: jest.fn(async () => []),
    listFutureScheduledGroupSlotsByClassIds: jest.fn(async () => []),
    findTeachersByIds: jest.fn(async () => new Map()),
    findMonitorsByIds: jest.fn(async () => new Map()),
    findMonitorById: jest.fn(async () => null),
    listActiveByTargets: jest.fn(async () => []),
    findCoursewaresByIds: jest.fn(async () => new Map()),
    findLevelsByIds: jest.fn(async () => new Map()),
  };

  const service = new ParentOpenClassService({
    studentProfileMapper: {
      findActiveByAccountId: mocks.findActiveByAccountId,
    } as unknown as StudentProfileMapper,
    classMapper: {
      listByFilter: mocks.listByFilter,
      findById: mocks.findClassById,
    } as unknown as ClassMapper,
    classStudentMapper: {
      countActiveByClassIds: mocks.countActiveByClassIds,
      countActiveByClassId: mocks.countActiveByClassId,
      listActiveStudentIdsByClassesAndStudents: mocks.listActiveStudentIdsByClassesAndStudents,
    } as unknown as ClassStudentMapper,
    timeslotMapper: {
      listFutureScheduledGroupSlotsByClassIds: mocks.listFutureScheduledGroupSlotsByClassIds,
    } as unknown as TimeslotMapper,
    teacherProfileMapper: {
      findByIds: mocks.findTeachersByIds,
    } as unknown as TeacherProfileMapper,
    monitorProfileMapper: {
      findByIds: mocks.findMonitorsByIds,
      findById: mocks.findMonitorById,
    } as unknown as MonitorProfileMapper,
    learningProgressMapper: {
      listActiveByTargets: mocks.listActiveByTargets,
    } as unknown as LearningProgressMapper,
    coursewareMapper: {
      findByIds: mocks.findCoursewaresByIds,
    } as unknown as CoursewareMapper,
    coursewareLevelMapper: {
      findByIds: mocks.findLevelsByIds,
    } as unknown as CoursewareLevelMapper,
  });

  return { service, mocks };
}

describe('ParentOpenClassService', () => {
  describe('access gate (FORMAL_STUDENT_REQUIRED)', () => {
    it('throws 403 FORMAL_STUDENT_REQUIRED when account has no ACTIVE formal children', async () => {
      const { service, mocks } = buildService();
      mocks.findActiveByAccountId.mockResolvedValueOnce([]);

      await expect(service.listOpenClassesForParent('acc_parent')).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'FORMAL_STUDENT_REQUIRED',
      });
      expect(mocks.listByFilter).not.toHaveBeenCalled();
    });

    it('throws 403 FORMAL_STUDENT_REQUIRED on getOpenClassContactForParent without ACTIVE child', async () => {
      const { service, mocks } = buildService();
      mocks.findActiveByAccountId.mockResolvedValueOnce([]);

      await expect(service.getOpenClassContactForParent('acc_parent', 'cls_001')).rejects.toMatchObject({
        statusCode: 403,
        errorCode: 'FORMAL_STUDENT_REQUIRED',
      });
      expect(mocks.findClassById).not.toHaveBeenCalled();
    });
  });

  describe('listOpenClassesForParent', () => {
    it('filters out full classes and enforces 3-tier sort with remainingSeats ASC tie-break', async () => {
      const { service, mocks } = buildService();

      const cFull = makeGroupClass({ id: 'cls_full', name: 'Full Class', maxStudents: 3 });
      const cTier2 = makeGroupClass({
        id: 'cls_t2',
        name: 'No Teacher',
        teacherProfileId: null,
        maxStudents: 4,
      });
      const cTier1 = makeGroupClass({
        id: 'cls_t1',
        name: 'Teacher No Schedule',
        teacherProfileId: 'tch_001',
        maxStudents: 4,
      });
      const cTier0Seats2 = makeGroupClass({
        id: 'cls_t0_2',
        name: 'Alpha Class',
        teacherProfileId: 'tch_001',
        maxStudents: 4,
      });
      const cTier0Seats1 = makeGroupClass({
        id: 'cls_t0_1',
        name: 'Zeta Class',
        teacherProfileId: 'tch_001',
        maxStudents: 3,
      });

      mocks.listByFilter.mockResolvedValueOnce([cFull, cTier2, cTier1, cTier0Seats2, cTier0Seats1]);
      mocks.countActiveByClassIds.mockResolvedValueOnce(
        new Map([
          ['cls_full', 3],
          ['cls_t2', 0],
          ['cls_t1', 1],
          ['cls_t0_2', 2],
          ['cls_t0_1', 2],
        ])
      );
      mocks.findTeachersByIds.mockResolvedValueOnce(new Map([['tch_001', makeTeacher()]]));
      mocks.findMonitorsByIds.mockResolvedValueOnce(new Map([['mon_001', makeMonitor()]]));
      mocks.listFutureScheduledGroupSlotsByClassIds.mockResolvedValueOnce([
        {
          classId: 'cls_t0_2',
          lessonDate: '2026-12-26',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: new Date('2026-12-26T02:00:00.000Z'),
        },
        {
          classId: 'cls_t0_1',
          lessonDate: '2026-12-27',
          slotStartAt: '14:00',
          slotEndAt: '14:30',
          lessonStartAt: new Date('2026-12-27T06:00:00.000Z'),
        },
      ]);

      const result = await service.listOpenClassesForParent('acc_parent');
      expect(mocks.listByFilter).toHaveBeenCalledWith({ status: 'ACTIVE' });
      expect(result.items.map((item) => item.id)).toEqual([
        'cls_t0_1',
        'cls_t0_2',
        'cls_t1',
        'cls_t2',
      ]);
      expect(result.items[0].remainingSeats).toBe(1);
      expect(result.items[1].remainingSeats).toBe(2);
    });

    it('merges consecutive 30-min slots, deduplicates by weekday/time, and caps at 4 summaries', async () => {
      const { service, mocks } = buildService();

      mocks.listByFilter.mockResolvedValueOnce([makeGroupClass({ id: 'cls_sched' })]);
      mocks.countActiveByClassIds.mockResolvedValueOnce(new Map([['cls_sched', 1]]));
      mocks.findTeachersByIds.mockResolvedValueOnce(new Map([['tch_001', makeTeacher()]]));
      mocks.findMonitorsByIds.mockResolvedValueOnce(new Map([['mon_001', makeMonitor()]]));

      // 2026-12-26 is Saturday (weekday 6), 2026-12-27 is Sunday (weekday 7),
      // 2026-12-21 is Monday (weekday 1), 2026-12-22 is Tuesday (weekday 2),
      // 2026-12-23 is Wednesday (weekday 3)
      mocks.listFutureScheduledGroupSlotsByClassIds.mockResolvedValueOnce([
        // Saturday consecutive pair + duplicate next Saturday
        {
          classId: 'cls_sched',
          lessonDate: '2026-12-26',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: new Date('2026-12-26T02:00:00.000Z'),
        },
        {
          classId: 'cls_sched',
          lessonDate: '2026-12-26',
          slotStartAt: '10:30',
          slotEndAt: '11:00',
          lessonStartAt: new Date('2026-12-26T02:30:00.000Z'),
        },
        {
          classId: 'cls_sched',
          lessonDate: '2027-01-02',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          lessonStartAt: new Date('2027-01-02T02:00:00.000Z'),
        },
        {
          classId: 'cls_sched',
          lessonDate: '2027-01-02',
          slotStartAt: '10:30',
          slotEndAt: '11:00',
          lessonStartAt: new Date('2027-01-02T02:30:00.000Z'),
        },
        // 4 more distinct weekdays so total unique = 5 -> capped at 4
        {
          classId: 'cls_sched',
          lessonDate: '2026-12-21',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-21T01:00:00.000Z'),
        },
        {
          classId: 'cls_sched',
          lessonDate: '2026-12-22',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-22T01:00:00.000Z'),
        },
        {
          classId: 'cls_sched',
          lessonDate: '2026-12-23',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-23T01:00:00.000Z'),
        },
        {
          classId: 'cls_sched',
          lessonDate: '2026-12-27',
          slotStartAt: '15:00',
          slotEndAt: '15:30',
          lessonStartAt: new Date('2026-12-27T07:00:00.000Z'),
        },
      ]);

      const result = await service.listOpenClassesForParent('acc_parent');
      expect(result.items[0].scheduleSummaries).toEqual([
        { weekday: 1, startTime: '09:00', endTime: '09:30' },
        { weekday: 2, startTime: '09:00', endTime: '09:30' },
        { weekday: 3, startTime: '09:00', endTime: '09:30' },
        { weekday: 6, startTime: '10:00', endTime: '11:00' },
      ]);
    });

    it('strictly whitelists DTO fields and excludes sensitive data and progressNote', async () => {
      const { service, mocks } = buildService();

      mocks.listByFilter.mockResolvedValueOnce([
        makeGroupClass({
          id: 'cls_safe',
          teacherProfileId: 'tch_resigned',
          feePointsPerLesson: 999,
          hasEverOrdered: true,
          autoRenewalPaused: true,
        }),
      ]);
      mocks.countActiveByClassIds.mockResolvedValueOnce(new Map([['cls_safe', 1]]));
      mocks.listActiveStudentIdsByClassesAndStudents.mockResolvedValueOnce([
        { classId: 'cls_safe', studentProfileId: 'stu_001' },
      ]);
      mocks.findTeachersByIds.mockResolvedValueOnce(
        new Map([['tch_resigned', makeTeacher({ id: 'tch_resigned', status: 'RESIGNED' })]])
      );
      mocks.findMonitorsByIds.mockResolvedValueOnce(
        new Map([['mon_001', makeMonitor({ wechatQrKey: 'private/dream/monitors/qr/m.png' })]])
      );
      mocks.listActiveByTargets.mockResolvedValueOnce([
        makeProgress({
          targetId: 'cls_safe',
          processNote: 'CONFIDENTIAL NOTE',
        }),
      ]);
      mocks.findCoursewaresByIds.mockResolvedValueOnce(new Map([['cw_001', makeCourseware()]]));
      mocks.findLevelsByIds.mockResolvedValueOnce(new Map([['lvl_001', makeLevel()]]));

      const result = await service.listOpenClassesForParent('acc_parent');
      expect(result.children).toEqual([
        { id: 'stu_001', nickname: 'AliceZ12' },
        { id: 'stu_002', nickname: 'BobL09' },
      ]);
      expect(result.items).toHaveLength(1);

      const item = result.items[0];
      expect(Object.keys(item).sort()).toEqual([
        'coursewares',
        'enrolledChildIds',
        'hasMonitorWechatQr',
        'id',
        'maxStudents',
        'monitorDisplayName',
        'name',
        'remainingSeats',
        'scheduleSummaries',
        'shortName',
        'teacherDisplayName',
      ]);
      expect(item.teacherDisplayName).toBeNull();
      expect(item.hasMonitorWechatQr).toBe(true);
      expect(item.enrolledChildIds).toEqual(['stu_001']);
      expect(item.coursewares).toEqual([{ coursewareName: 'KET Sprint', levelName: 'Level B1' }].map((c) => ({ ...c, coursewareName: 'KET 冲刺' })));
      expect(Object.keys(item.coursewares[0]).sort()).toEqual(['coursewareName', 'levelName']);

      const raw = JSON.stringify(result);
      expect(raw).not.toContain('feePointsPerLesson');
      expect(raw).not.toContain('monitorWechatQrKey');
      expect(raw).not.toContain('private/dream/monitors/qr/m.png');
      expect(raw).not.toContain('hasEverOrdered');
      expect(raw).not.toContain('autoRenewalPaused');
      expect(raw).not.toContain('processNote');
      expect(raw).not.toContain('CONFIDENTIAL NOTE');
    });
  });

  describe('getOpenClassContactForParent', () => {
    it.each([
      ['missing class', null],
      ['archived class', makeGroupClass({ status: 'ARCHIVED' })],
      ['dissolved class', makeGroupClass({ status: 'DISSOLVED_EARLY' })],
    ])('throws 409 CLASS_NO_LONGER_OPEN for %s', async (_label, record) => {
      const { service, mocks } = buildService();
      mocks.findClassById.mockResolvedValueOnce(record);

      await expect(service.getOpenClassContactForParent('acc_parent', 'cls_001')).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_NO_LONGER_OPEN',
      });
    });

    it('throws 409 CLASS_NO_LONGER_OPEN when class just became full', async () => {
      const { service, mocks } = buildService();
      mocks.findClassById.mockResolvedValueOnce(makeGroupClass({ maxStudents: 3 }));
      mocks.countActiveByClassId.mockResolvedValueOnce(3);

      await expect(service.getOpenClassContactForParent('acc_parent', 'cls_001')).rejects.toMatchObject({
        statusCode: 409,
        errorCode: 'CLASS_NO_LONGER_OPEN',
      });
    });

    it('returns hasMonitorWechatQr: false when monitor is missing, resigned, or has blank QR key', async () => {
      const { service, mocks } = buildService();
      mocks.findClassById.mockResolvedValue(makeGroupClass({ maxStudents: 4 }));
      mocks.countActiveByClassId.mockResolvedValue(1);

      mocks.findMonitorById.mockResolvedValueOnce(null);
      expect(await service.getOpenClassContactForParent('acc_parent', 'cls_001')).toMatchObject({
        hasMonitorWechatQr: false,
        monitorWechatQrKey: null,
      });

      mocks.findMonitorById.mockResolvedValueOnce(makeMonitor({ status: 'RESIGNED' }));
      expect(await service.getOpenClassContactForParent('acc_parent', 'cls_001')).toMatchObject({
        hasMonitorWechatQr: false,
        monitorWechatQrKey: null,
      });

      mocks.findMonitorById.mockResolvedValueOnce(makeMonitor({ wechatQrKey: '   ' }));
      expect(await service.getOpenClassContactForParent('acc_parent', 'cls_001')).toMatchObject({
        hasMonitorWechatQr: false,
        monitorWechatQrKey: null,
      });
    });

    it('returns contact DTO with trimmed QR key when class is open and monitor has valid QR', async () => {
      const { service, mocks } = buildService();
      mocks.findClassById.mockResolvedValueOnce(makeGroupClass({ maxStudents: 4 }));
      mocks.countActiveByClassId.mockResolvedValueOnce(2);
      mocks.findMonitorById.mockResolvedValueOnce(
        makeMonitor({ wechatQrKey: '  private/dream/monitors/qr/mon_001.png  ' })
      );

      const contact = await service.getOpenClassContactForParent('acc_parent', 'cls_001');
      expect(contact).toEqual({
        classId: 'cls_001',
        className: 'KET Sprint A',
        shortName: 'KET-A',
        monitorProfileId: 'mon_001',
        monitorDisplayName: 'Leo',
        hasMonitorWechatQr: true,
        monitorWechatQrKey: 'private/dream/monitors/qr/mon_001.png',
      });
    });

    it('counts active UNBOUND trial members toward remaining seats and full-class exclusion', async () => {
      const { service, mocks } = buildService();
      mocks.listByFilter.mockResolvedValueOnce([
        makeGroupClass({ id: 'cls_mixed', maxStudents: 3 }),
        makeGroupClass({ id: 'cls_full', maxStudents: 2 }),
      ]);
      // Active counts include both formal ACTIVE and UNBOUND trial members (status = 'ACTIVE' in class_students)
      mocks.countActiveByClassIds.mockResolvedValueOnce(
        new Map([
          ['cls_mixed', 2], // 1 formal + 1 UNBOUND trial
          ['cls_full', 2], // 1 formal + 1 UNBOUND trial -> full, excluded
        ])
      );
      mocks.findTeachersByIds.mockResolvedValueOnce(new Map([['tch_001', makeTeacher()]]));
      mocks.findMonitorsByIds.mockResolvedValueOnce(new Map([['mon_001', makeMonitor()]]));

      const response = await service.listOpenClassesForParent('acc_parent');
      expect(response.items).toHaveLength(1);
      expect(response.items[0]).toMatchObject({
        id: 'cls_mixed',
        maxStudents: 3,
        remainingSeats: 1,
      });
    });
  });
});

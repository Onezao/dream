/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { EntityDisplayCacheService } from '../../src/modules/shared/index.js';
import type { StudentProfileRecord } from '../../src/types/studentProfile.types.js';
import type { TeacherProfileRecord } from '../../src/types/teacherProfile.types.js';
import type {
  CoursewareLevelRecord,
  CoursewareRecord,
  GroupClassRecord,
} from '../../src/types/classCourseware.types.js';
import type { MonitorProfileRecord } from '../../src/types/teacherProfile.types.js';

function makeStudent(overrides: Partial<StudentProfileRecord>): StudentProfileRecord {
  return {
    id: 'stu001',
    accountId: 'acc001',
    status: 'ACTIVE',
    realName: 'Lele',
    englishName: 'Alice',
    surnameInitial: 'Z',
    age: 12,
    nickname: 'AliceZ12',
    nicknameSuffix: '',
    gender: 'female',
    birthDate: null,
    avatarKey: null,
    preferredCourseTypeIds: [],
    archiveReasonType: null,
    preferredScheduleSlots: [],
    studentNote: '',
    noteVersion: 1,
    schedulePrefVersion: 1,
    trialOwnerMonitorId: null,
    trialContact: null,
    contactInfo: '',
    classinQrKey: null,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    lastTrialTsSettledAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    ...overrides,
  };
}

describe('EntityDisplayCacheService (Unit Tests)', () => {
  it('resolves teacher, student (trial & official), class, and monitor display names with 30s caching', async () => {
    let nowMs = 30_000 * 20;
    const teacherFindByIds = jest.fn(async (ids: string[]) => {
      const map = new Map<string, TeacherProfileRecord>();
      for (const id of ids) {
        map.set(id, {
          id,
          accountId: `acc-${id}`,
          monitorProfileId: 'mon1',
          status: 'ACTIVE',
          displayName: 'Teacher Emma',
        } as TeacherProfileRecord);
      }
      return map;
    });

    const studentFindByIds = jest.fn(async () => {
      return new Map<string, StudentProfileRecord>([
        ['stu1', makeStudent({ id: 'stu1', nickname: 'AliceZ12', realName: 'Lele', status: 'ACTIVE' })],
        [
          'stu2',
          makeStudent({
            id: 'stu2',
            accountId: null,
            nickname: 'TrialBobL8',
            realName: 'Xiaobao',
            status: 'UNBOUND',
          }),
        ],
      ]);
    });

    const classFindByIds = jest.fn(async () => {
      return new Map<string, GroupClassRecord>([
        ['cls1', { id: 'cls1', name: 'Phonics G2', shortName: 'PG2' } as GroupClassRecord],
      ]);
    });

    const monitorFindByIds = jest.fn(async () => {
      return new Map<string, MonitorProfileRecord>([
        ['mon1', { id: 'mon1', displayName: 'Monitor Lin' } as MonitorProfileRecord],
      ]);
    });

    const service = new EntityDisplayCacheService({
      teacherProfileMapper: { findByIds: teacherFindByIds },
      studentProfileMapper: { findByIds: studentFindByIds },
      classMapper: { findByIds: classFindByIds },
      monitorProfileMapper: { findByIds: monitorFindByIds },
      now: () => nowMs,
    });

    // 1. Masked student view physically omits petName
    const maskedStudents = await service.getStudentDisplayByIds(['stu1', 'stu2']);
    expect(maskedStudents.get('stu1')).toEqual({
      id: 'stu1',
      canonicalEnglishName: 'AliceZ12',
      isTrial: false,
    });
    expect('petName' in maskedStudents.get('stu1')!).toBe(false);
    expect(maskedStudents.get('stu2')).toEqual({
      id: 'stu2',
      canonicalEnglishName: 'TrialBobL8',
      isTrial: true,
    });

    // 2. Parent view reuses the same cached 30s bucket without hitting mapper again
    const parentStudents = await service.getStudentParentDisplayByIds(['stu1']);
    expect(parentStudents.get('stu1')).toEqual({
      id: 'stu1',
      canonicalEnglishName: 'AliceZ12',
      petName: 'Lele',
      isTrial: false,
    });
    expect(studentFindByIds).toHaveBeenCalledTimes(1);

    // 3. Teachers, classes, and monitors are cached within 30s bucket
    expect((await service.getTeacherDisplayByIds(['t1'])).get('t1')).toEqual({
      id: 't1',
      displayName: 'Teacher Emma',
      accountId: 'acc-t1',
      monitorProfileId: 'mon1',
    });
    expect((await service.getTeacherDisplayByIds(['t1'])).get('t1')?.displayName).toBe(
      'Teacher Emma'
    );
    expect(teacherFindByIds).toHaveBeenCalledTimes(1);

    expect((await service.getClassDisplayByIds(['cls1'])).get('cls1')).toEqual({
      id: 'cls1',
      className: 'Phonics G2',
      shortName: 'PG2',
    });
    expect((await service.getMonitorDisplayByIds(['mon1'])).get('mon1')?.displayName).toBe(
      'Monitor Lin'
    );

    // 4. Explicit invalidate forces reload in same bucket
    service.invalidate('teacher', ['t1']);
    await service.getTeacherDisplayByIds(['t1']);
    expect(teacherFindByIds).toHaveBeenCalledTimes(2);

    // 5. Clock advances past 30s -> student reloads
    nowMs += 30_000;
    await service.getStudentDisplayByIds(['stu1']);
    expect(studentFindByIds).toHaveBeenCalledTimes(2);
  });

  it('resolves courseware and coursewareLevel display projections with 30s bucket caching, missing-ID batching, and invalidation', async () => {
    let nowMs = 30_000 * 40;
    const coursewareFindByIds = jest.fn(async (ids: string[]) => {
      const map = new Map<string, CoursewareRecord>();
      for (const id of ids) {
        map.set(id, {
          id,
          nameZh: `CoursewareZH-${id}`,
          nameEn: `CoursewareEN-${id}`,
          introZh: 'Secret Intro ZH',
          introEn: 'Secret Intro EN',
          coverKey: `covers/${id}.webp`,
          status: 'ACTIVE',
          createdBy: 'accAdmin',
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        });
      }
      return map;
    });

    const coursewareLevelFindByIds = jest.fn(async (ids: string[]) => {
      const map = new Map<string, CoursewareLevelRecord>();
      for (const id of ids) {
        map.set(id, {
          id,
          coursewareId: 'cw1',
          nameEn: `Level-${id}`,
          sortOrder: 1,
          sampleImageKeys: [`samples/${id}/1.webp`],
          status: 'ACTIVE',
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        });
      }
      return map;
    });

    const service = new EntityDisplayCacheService({
      coursewareMapper: { findByIds: coursewareFindByIds },
      coursewareLevelMapper: { findByIds: coursewareLevelFindByIds },
      now: () => nowMs,
    });

    // 1. Initial load & projection boundary check
    const cwMap1 = await service.getCoursewareDisplayByIds(['cw1', 'cw1', ' ']);
    const cw1 = cwMap1.get('cw1');
    expect(cw1).toEqual({
      id: 'cw1',
      nameZh: 'CoursewareZH-cw1',
      nameEn: 'CoursewareEN-cw1',
      coverKey: 'covers/cw1.webp',
    });
    expect('status' in cw1!).toBe(false);
    expect('introZh' in cw1!).toBe(false);
    expect('introEn' in cw1!).toBe(false);
    expect(coursewareFindByIds).toHaveBeenCalledTimes(1);
    expect(coursewareFindByIds).toHaveBeenCalledWith(['cw1']);

    const lvlMap1 = await service.getCoursewareLevelDisplayByIds(['lvl1']);
    const lvl1 = lvlMap1.get('lvl1');
    expect(lvl1).toEqual({
      id: 'lvl1',
      coursewareId: 'cw1',
      nameEn: 'Level-lvl1',
      sampleImageKeys: ['samples/lvl1/1.webp'],
    });
    expect('status' in lvl1!).toBe(false);
    expect(coursewareLevelFindByIds).toHaveBeenCalledTimes(1);

    // 2. Same bucket: cw1 hits cache, only missing cw2 is queried
    const cwMap2 = await service.getCoursewareDisplayByIds(['cw1', 'cw2']);
    expect(cwMap2.size).toBe(2);
    expect(coursewareFindByIds).toHaveBeenCalledTimes(2);
    expect(coursewareFindByIds).toHaveBeenLastCalledWith(['cw2']);

    // 3. Explicit invalidate forces reload in same bucket
    service.invalidate('courseware', ['cw1']);
    await service.getCoursewareDisplayByIds(['cw1']);
    expect(coursewareFindByIds).toHaveBeenCalledTimes(3);
    expect(coursewareFindByIds).toHaveBeenLastCalledWith(['cw1']);

    service.invalidate('coursewareLevel');
    await service.getCoursewareLevelDisplayByIds(['lvl1']);
    expect(coursewareLevelFindByIds).toHaveBeenCalledTimes(2);

    // 4. Cross-bucket refresh
    nowMs += 30_000;
    await service.getCoursewareDisplayByIds(['cw1']);
    await service.getCoursewareLevelDisplayByIds(['lvl1']);
    expect(coursewareFindByIds).toHaveBeenCalledTimes(4);
    expect(coursewareLevelFindByIds).toHaveBeenCalledTimes(3);
  });
});

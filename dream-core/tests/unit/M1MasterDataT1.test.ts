/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  CANONICAL_NICKNAME_REGEX,
  CreateOfficialStudentSchema,
  CreateTrialStudentSchema,
  UpdateOfficialStudentSchema,
  UpdateStaffStudentProfileSchema,
  generateCanonicalNickname,
  parseCanonicalNickname,
} from '../../src/modules/student/index.js';
import {
  CreateCoursewareSchema,
  UpdateCoursewareSchema,
} from '../../src/modules/courseware/index.js';
import { TeacherService } from '../../src/modules/teacher/index.js';
import type { TeacherProfileMapper } from '../../src/db/TeacherProfileMapper.js';
import type {
  TeacherWeeklyTemplateMapper,
  TeacherWeeklyTemplateRecord,
} from '../../src/db/TeacherWeeklyTemplateMapper.js';
import type { TeacherProfileRecord } from '../../src/types/teacherProfile.types.js';

describe('M1 Master-Data Foundation (T1)', () => {
  describe('CANONICAL_NICKNAME_REGEX & parseCanonicalNickname', () => {
    it('accepts age 0 without leading zeros', () => {
      expect(CANONICAL_NICKNAME_REGEX.test('AliceZ0')).toBe(true);
      expect(CANONICAL_NICKNAME_REGEX.test('AliceZa0')).toBe(true);

      expect(parseCanonicalNickname('AliceZ0')).toEqual({
        englishName: 'Alice',
        surnameInitial: 'Z',
        nicknameSuffix: '',
        age: 0,
      });
      expect(parseCanonicalNickname('AliceZa0')).toEqual({
        englishName: 'Alice',
        surnameInitial: 'Z',
        nicknameSuffix: 'a',
        age: 0,
      });
      expect(generateCanonicalNickname('Alice', 'z', 'a', 0)).toBe('AliceZa0');
    });

    it('rejects leading zeros such as 05 and 00', () => {
      expect(CANONICAL_NICKNAME_REGEX.test('AliceZ05')).toBe(false);
      expect(CANONICAL_NICKNAME_REGEX.test('AliceZ00')).toBe(false);

      expect(() => parseCanonicalNickname('AliceZ05')).toThrow();
      expect(() => parseCanonicalNickname('AliceZ00')).toThrow();
    });
  });

  describe('Student age schemas (optional default 0, range 0..99)', () => {
    const baseOfficial = {
      englishName: 'Alice',
      surnameInitial: 'Z',
      contactInfo: '13800138000',
    };

    it('defaults omitted age to 0 on create and trial full schemas', () => {
      const official = CreateOfficialStudentSchema.parse(baseOfficial);
      expect(official.age).toBe(0);

      const trial = CreateTrialStudentSchema.parse(baseOfficial);
      expect('age' in trial ? trial.age : undefined).toBe(0);
    });

    it('accepts age 0 and 99, rejects -1 and 100 across schemas', () => {
      expect(CreateOfficialStudentSchema.safeParse({ ...baseOfficial, age: 0 }).success).toBe(true);
      expect(CreateOfficialStudentSchema.safeParse({ ...baseOfficial, age: 99 }).success).toBe(true);
      expect(CreateOfficialStudentSchema.safeParse({ ...baseOfficial, age: -1 }).success).toBe(false);
      expect(CreateOfficialStudentSchema.safeParse({ ...baseOfficial, age: 100 }).success).toBe(false);

      expect(UpdateOfficialStudentSchema.safeParse({ age: 0 }).success).toBe(true);
      expect(UpdateOfficialStudentSchema.safeParse({ age: -1 }).success).toBe(false);
      expect(UpdateOfficialStudentSchema.safeParse({ age: 100 }).success).toBe(false);

      expect(UpdateStaffStudentProfileSchema.safeParse({ age: 0 }).success).toBe(true);
      expect(UpdateStaffStudentProfileSchema.safeParse({ age: -1 }).success).toBe(false);
      expect(UpdateStaffStudentProfileSchema.safeParse({ age: 100 }).success).toBe(false);
    });
  });

  describe('Courseware introZh/introEn max 3000 chars', () => {
    const s3000 = 'a'.repeat(3000);
    const s3001 = 'a'.repeat(3001);

    it('accepts 3000 chars and rejects 3001 chars on create schema', () => {
      expect(
        CreateCoursewareSchema.safeParse({
          nameZh: 'Phonics',
          nameEn: 'Phonics',
          introZh: s3000,
          introEn: s3000,
        }).success
      ).toBe(true);

      expect(
        CreateCoursewareSchema.safeParse({
          nameZh: 'Phonics',
          nameEn: 'Phonics',
          introZh: s3001,
        }).success
      ).toBe(false);

      expect(
        CreateCoursewareSchema.safeParse({
          nameZh: 'Phonics',
          nameEn: 'Phonics',
          introEn: s3001,
        }).success
      ).toBe(false);
    });

    it('accepts 3000 chars and rejects 3001 chars on update schema', () => {
      expect(UpdateCoursewareSchema.safeParse({ introZh: s3000, introEn: s3000 }).success).toBe(true);
      expect(UpdateCoursewareSchema.safeParse({ introZh: s3001 }).success).toBe(false);
      expect(UpdateCoursewareSchema.safeParse({ introEn: s3001 }).success).toBe(false);
    });
  });

  describe('TeacherService.getWeeklyTemplateRecord metadata enrichment', () => {
    const makeTeacher = (overrides: Partial<TeacherProfileRecord> = {}): TeacherProfileRecord => ({
      id: 'tch_00000001',
      accountId: 'acc_00000001',
      monitorProfileId: 'mon_00000001',
      status: 'RESIGNED',
      displayName: 'Teacher Clara',
      nationalityTimezone: 'Asia/Manila',
      currentPriceTierId: 'tier_0000001',
      introZh: '',
      introEn: '',
      photoKey: null,
      avatarCropKey: null,
      avatarCropSourceKey: null,
      galleryPhotos: [],
      videoKey: null,
      classinQrKey: null,
      resignationDate: '2026-12-15',
      resignationSetBy: null,
      resignationSetAt: null,
      resignedAt: null,
      reactivatedAt: null,
      reactivateCount: 0,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-12-15T00:00:00Z'),
      deletedAt: null,
      ...overrides,
    });

    it('returns teacherDisplayName, teacherStatus, resignationDate for existing template', async () => {
      const existing: TeacherWeeklyTemplateRecord = {
        id: 'tpl_00000001',
        teacherProfileId: 'tch_00000001',
        slotsByDay: { '1': ['09:00'], '2': [], '3': [], '4': [], '5': [], '6': [], '7': [] },
        version: 3,
        updatedBy: 'acc_admin_01',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-12-01T00:00:00Z'),
      };

      const service = new TeacherService({
        teacherWeeklyTemplateMapper: {
          findByTeacherId: jest.fn().mockResolvedValue(existing),
        } as unknown as TeacherWeeklyTemplateMapper,
        teacherProfileMapper: {
          findById: jest.fn().mockResolvedValue(makeTeacher()),
        } as unknown as TeacherProfileMapper,
      });

      const result = await service.getWeeklyTemplateRecord('tch_00000001');
      expect(result).toEqual({
        ...existing,
        teacherDisplayName: 'Teacher Clara',
        teacherStatus: 'RESIGNED',
        resignationDate: '2026-12-15',
      });
    });

    it('returns empty version-0 default with teacher metadata when template does not exist', async () => {
      const service = new TeacherService({
        teacherWeeklyTemplateMapper: {
          findByTeacherId: jest.fn().mockResolvedValue(null),
        } as unknown as TeacherWeeklyTemplateMapper,
        teacherProfileMapper: {
          findById: jest
            .fn()
            .mockResolvedValue(makeTeacher({ status: 'ACTIVE', resignationDate: null })),
        } as unknown as TeacherProfileMapper,
      });

      const result = await service.getWeeklyTemplateRecord('tch_00000001');
      expect(result.version).toBe(0);
      expect(result.teacherDisplayName).toBe('Teacher Clara');
      expect(result.teacherStatus).toBe('ACTIVE');
      expect(result.resignationDate).toBeNull();
    });
  });
});

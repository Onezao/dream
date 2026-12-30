/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ClassMapper } from '../../db/ClassMapper.js';
import { CoursewareLevelMapper } from '../../db/CoursewareLevelMapper.js';
import { CoursewareMapper } from '../../db/CoursewareMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import { KeyedClockBucketCache } from './KeyedClockBucketCache.js';

export type EntityDisplayCacheKind =
  | 'teacher'
  | 'student'
  | 'class'
  | 'monitor'
  | 'courseware'
  | 'coursewareLevel';

export interface TeacherDisplayProjection {
  id: string;
  displayName: string;
  accountId: string | null;
  monitorProfileId: string | null;
}

export interface StudentDisplayProjection {
  id: string;
  canonicalEnglishName: string;
  isTrial: boolean;
}

export interface StudentParentDisplayProjection extends StudentDisplayProjection {
  petName: string | null;
}

export interface ClassDisplayProjection {
  id: string;
  className: string;
  shortName: string;
}

export interface MonitorDisplayProjection {
  id: string;
  displayName: string;
}

export interface CoursewareDisplayProjection {
  id: string;
  nameZh: string;
  nameEn: string;
  coverKey: string | null;
}

export interface CoursewareLevelDisplayProjection {
  id: string;
  coursewareId: string;
  nameEn: string;
  sampleImageKeys: string[];
}

interface InternalStudentCacheEntry {
  id: string;
  canonicalEnglishName: string;
  petName: string | null;
  isTrial: boolean;
}

export interface EntityDisplayCacheServiceDeps {
  teacherProfileMapper?: Pick<TeacherProfileMapper, 'findByIds'>;
  studentProfileMapper?: Pick<StudentProfileMapper, 'findByIds'>;
  classMapper?: Pick<ClassMapper, 'findByIds'>;
  monitorProfileMapper?: Pick<MonitorProfileMapper, 'findByIds'>;
  coursewareMapper?: Pick<CoursewareMapper, 'findByIds'>;
  coursewareLevelMapper?: Pick<CoursewareLevelMapper, 'findByIds'>;
  /** Clock bucket duration in milliseconds (default: 30_000ms). */
  bucketMs?: number;
  /** Maximum cached entries per entity bucket (default: 2_000). */
  maxEntries?: number;
  /** Clock provider for deterministic testing. */
  now?: () => number;
}

function normalizeIds(ids: readonly string[]): string[] {
  return Array.from(new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)));
}

/**
 * Shared read-only display-name cache across teachers, students (including trial),
 * group classes, and monitors using serverless-safe 30s clock buckets.
 *
 * Security boundary:
 * - Never stores authorization, status, balance, or ownership fields.
 * - `getStudentDisplayByIds` physically omits `petName` for cross-role safety;
 *   `getStudentParentDisplayByIds` is strictly for authorized 1v1 parent views.
 */
export class EntityDisplayCacheService {
  private readonly teacherCache: KeyedClockBucketCache<string, TeacherDisplayProjection>;
  private readonly studentCache: KeyedClockBucketCache<string, InternalStudentCacheEntry>;
  private readonly classCache: KeyedClockBucketCache<string, ClassDisplayProjection>;
  private readonly monitorCache: KeyedClockBucketCache<string, MonitorDisplayProjection>;
  private readonly coursewareCache: KeyedClockBucketCache<string, CoursewareDisplayProjection>;
  private readonly coursewareLevelCache: KeyedClockBucketCache<
    string,
    CoursewareLevelDisplayProjection
  >;

  constructor(deps: EntityDisplayCacheServiceDeps = {}) {
    const teacherMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper();
    const studentMapper = deps.studentProfileMapper ?? new StudentProfileMapper();
    const classMapper = deps.classMapper ?? new ClassMapper();
    const monitorMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper();
    const coursewareMapper = deps.coursewareMapper ?? new CoursewareMapper();
    const coursewareLevelMapper = deps.coursewareLevelMapper ?? new CoursewareLevelMapper();

    const cacheOptions = {
      bucketMs: deps.bucketMs ?? 30_000,
      maxEntries: deps.maxEntries ?? 2_000,
      now: deps.now,
    };

    this.teacherCache = new KeyedClockBucketCache<string, TeacherDisplayProjection>(
      async (missingIds) => {
        const records = await teacherMapper.findByIds(missingIds);
        const mapped = new Map<string, TeacherDisplayProjection>();
        for (const [id, record] of records.entries()) {
          mapped.set(id, {
            id: record.id,
            displayName: record.displayName,
            accountId: record.accountId,
            monitorProfileId: record.monitorProfileId ?? null,
          });
        }
        return mapped;
      },
      cacheOptions
    );

    this.studentCache = new KeyedClockBucketCache<string, InternalStudentCacheEntry>(
      async (missingIds) => {
        const records = await studentMapper.findByIds(missingIds);
        const mapped = new Map<string, InternalStudentCacheEntry>();
        for (const [id, record] of records.entries()) {
          const trimmedPetName = record.realName?.trim();
          mapped.set(id, {
            id: record.id,
            canonicalEnglishName: record.nickname,
            petName: trimmedPetName && trimmedPetName.length > 0 ? trimmedPetName : null,
            isTrial:
              record.status === 'UNBOUND' ||
              (record.status === 'ARCHIVED' && record.archiveReasonType === 'TRIAL_EXPIRED'),
          });
        }
        return mapped;
      },
      cacheOptions
    );

    this.classCache = new KeyedClockBucketCache<string, ClassDisplayProjection>(
      async (missingIds) => {
        const records = await classMapper.findByIds(missingIds);
        const mapped = new Map<string, ClassDisplayProjection>();
        for (const [id, record] of records.entries()) {
          mapped.set(id, {
            id: record.id,
            className: record.name,
            shortName: record.shortName,
          });
        }
        return mapped;
      },
      cacheOptions
    );

    this.monitorCache = new KeyedClockBucketCache<string, MonitorDisplayProjection>(
      async (missingIds) => {
        const records = await monitorMapper.findByIds(missingIds);
        const mapped = new Map<string, MonitorDisplayProjection>();
        for (const [id, record] of records.entries()) {
          mapped.set(id, {
            id: record.id,
            displayName: record.displayName,
          });
        }
        return mapped;
      },
      cacheOptions
    );

    this.coursewareCache = new KeyedClockBucketCache<string, CoursewareDisplayProjection>(
      async (missingIds) => {
        const records = await coursewareMapper.findByIds(missingIds);
        const mapped = new Map<string, CoursewareDisplayProjection>();
        for (const [id, record] of records.entries()) {
          mapped.set(id, {
            id: record.id,
            nameZh: record.nameZh,
            nameEn: record.nameEn,
            coverKey: record.coverKey ?? null,
          });
        }
        return mapped;
      },
      cacheOptions
    );

    this.coursewareLevelCache = new KeyedClockBucketCache<
      string,
      CoursewareLevelDisplayProjection
    >(
      async (missingIds) => {
        const records = await coursewareLevelMapper.findByIds(missingIds);
        const mapped = new Map<string, CoursewareLevelDisplayProjection>();
        for (const [id, record] of records.entries()) {
          mapped.set(id, {
            id: record.id,
            coursewareId: record.coursewareId,
            nameEn: record.nameEn,
            sampleImageKeys: Array.isArray(record.sampleImageKeys)
              ? [...record.sampleImageKeys]
              : [],
          });
        }
        return mapped;
      },
      cacheOptions
    );
  }

  async getTeacherDisplayByIds(
    ids: readonly string[]
  ): Promise<Map<string, TeacherDisplayProjection>> {
    return this.teacherCache.getMany(normalizeIds(ids));
  }

  /**
   * Returns masked student display names (`canonicalEnglishName` + `isTrial` ONLY).
   * Physically omits `petName` so callers cannot accidentally leak Chinese pet names.
   */
  async getStudentDisplayByIds(
    ids: readonly string[]
  ): Promise<Map<string, StudentDisplayProjection>> {
    const raw = await this.studentCache.getMany(normalizeIds(ids));
    const masked = new Map<string, StudentDisplayProjection>();
    for (const [id, entry] of raw.entries()) {
      masked.set(id, {
        id: entry.id,
        canonicalEnglishName: entry.canonicalEnglishName,
        isTrial: entry.isTrial,
      });
    }
    return masked;
  }

  /**
   * Returns student display names including private `petName`.
   * Strictly reserved for authorized 1v1 parent-view contexts.
   */
  async getStudentParentDisplayByIds(
    ids: readonly string[]
  ): Promise<Map<string, StudentParentDisplayProjection>> {
    const raw = await this.studentCache.getMany(normalizeIds(ids));
    const result = new Map<string, StudentParentDisplayProjection>();
    for (const [id, entry] of raw.entries()) {
      result.set(id, {
        id: entry.id,
        canonicalEnglishName: entry.canonicalEnglishName,
        petName: entry.petName,
        isTrial: entry.isTrial,
      });
    }
    return result;
  }

  async getClassDisplayByIds(ids: readonly string[]): Promise<Map<string, ClassDisplayProjection>> {
    return this.classCache.getMany(normalizeIds(ids));
  }

  async getMonitorDisplayByIds(
    ids: readonly string[]
  ): Promise<Map<string, MonitorDisplayProjection>> {
    return this.monitorCache.getMany(normalizeIds(ids));
  }

  async getCoursewareDisplayByIds(
    ids: readonly string[]
  ): Promise<Map<string, CoursewareDisplayProjection>> {
    return this.coursewareCache.getMany(normalizeIds(ids));
  }

  async getCoursewareLevelDisplayByIds(
    ids: readonly string[]
  ): Promise<Map<string, CoursewareLevelDisplayProjection>> {
    return this.coursewareLevelCache.getMany(normalizeIds(ids));
  }

  /**
   * Invalidates specific IDs or the entire bucket for an entity type.
   */
  invalidate(entityType: EntityDisplayCacheKind, ids?: readonly string[]): void {
    const normalized = ids ? normalizeIds(ids) : undefined;
    switch (entityType) {
      case 'teacher':
        this.teacherCache.invalidate(normalized);
        break;
      case 'student':
        this.studentCache.invalidate(normalized);
        break;
      case 'class':
        this.classCache.invalidate(normalized);
        break;
      case 'monitor':
        this.monitorCache.invalidate(normalized);
        break;
      case 'courseware':
        this.coursewareCache.invalidate(normalized);
        break;
      case 'coursewareLevel':
        this.coursewareLevelCache.invalidate(normalized);
        break;
    }
  }
}

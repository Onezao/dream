/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { StudentProfileStatusLogMapper } from '../../db/StudentProfileStatusLogMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  PreferredScheduleSlot,
  StudentMonitorAssociationRecord,
  StudentProfileRecord,
  UpdateStudentProfileDbInput,
} from '../../types/studentProfile.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import {
  AdminStudentDto,
  CANONICAL_NICKNAME_REGEX,
  CreateOfficialStudentSchema,
  MonitorStudentDto,
  ParentStudentDto,
  RoleScopedStudentDto,
  StudentActor,
  StudentDrawerDto,
  StudentMonitorAssociationDto,
  TeacherStudentAccessPort,
  TeacherStudentDto,
  UpdateOfficialStudentSchema,
  UpdateSchedulePrefsSchema,
  UpdateStaffStudentProfileSchema,
  UpdateStudentNicknameSchema,
  UpdateStudentNoteSchema,
  mapRecordToAdminDto,
  mapRecordToMonitorDto,
  mapRecordToParentDto,
  mapRecordToTeacherDto,
  mapScheduleSlotPreferencesToDb,
  mapStatusLogToDto,
} from './student.types.js';

export const MAX_OFFICIAL_PROFILES_PER_ACCOUNT = 10;
const GLOBAL_CYCLE_ANCHOR_CONFIG_KEY = 'global_4week_anchor_monday';

function extractAnchorMonday(rawConfig: unknown): string {
  let anchorMonday: string | undefined;
  if (typeof rawConfig === 'string') {
    anchorMonday = rawConfig;
  } else if (rawConfig && typeof rawConfig === 'object') {
    const record = rawConfig as Record<string, unknown>;
    if (typeof record.anchorMonday === 'string') {
      anchorMonday = record.anchorMonday;
    } else if (typeof record.date === 'string') {
      anchorMonday = record.date;
    }
  }

  if (!anchorMonday) {
    throw new ApiError(
      'Invalid global_4week_anchor_monday system config value',
      500,
      'INVALID_SYSTEM_CONFIG'
    );
  }

  return anchorMonday;
}

export interface ParsedCanonicalNickname {
  englishName: string;
  surnameInitial: string;
  nicknameSuffix: string;
  age: number;
}

export interface NicknameAvailabilityResult {
  nickname: string;
  available: boolean;
  suggestions: string[];
}

export interface ListStudentsByRoleOptions {
  includeArchivedPaused?: boolean;
  trialOnly?: boolean;
}

export interface StudentProfileServiceDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  studentProfileStatusLogMapper?: StudentProfileStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  timeslotMapper?: TimeslotMapper;
  systemConfigService?: SystemConfigService;
  teacherStudentAccessPort?: TeacherStudentAccessPort;
  entityDisplayCacheService?: EntityDisplayCacheService;
  now?: () => number;
}

/**
 * Generates a canonical nickname from structured identity components.
 */
export function generateCanonicalNickname(
  englishName: string,
  surnameInitial: string,
  nicknameSuffix: string,
  age: number
): string {
  const cleanName = englishName.trim();
  const cleanInitial = surnameInitial.trim().toUpperCase();
  const cleanSuffix = nicknameSuffix.trim().toLowerCase();
  const nickname = `${cleanName}${cleanInitial}${cleanSuffix}${age}`;
  if (!CANONICAL_NICKNAME_REGEX.test(nickname)) {
    throw new ApiError('Invalid canonical nickname format', 400, 'INVALID_CANONICAL_NICKNAME');
  }
  return nickname;
}

/**
 * Unambiguously parses a canonical nickname from right to left.
 */
export function parseCanonicalNickname(nickname: string): ParsedCanonicalNickname {
  const trimmed = nickname.trim();
  const match = /^([A-Za-z]{1,24})([A-Z])([a-z]{0,2})(0|[1-9]\d?)$/.exec(trimmed);
  if (!match) {
    throw new ApiError('Invalid canonical nickname format', 400, 'INVALID_CANONICAL_NICKNAME');
  }
  const age = Number(match[4]);
  if (!Number.isInteger(age) || age < 0 || age > 99) {
    throw new ApiError('Invalid age in canonical nickname', 400, 'INVALID_CANONICAL_NICKNAME');
  }
  return {
    englishName: match[1],
    surnameInitial: match[2],
    nicknameSuffix: match[3],
    age,
  };
}

const CANDIDATE_SUFFIXES = [
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'j', 'k',
  'm', 'n', 'p', 'q', 'r', 's', 't', 'v', 'w', 'x', 'y', 'z',
  'aa', 'ab', 'ac', 'ad', 'ae',
];

export class StudentProfileService {
  private readonly db?: DatabaseService;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly studentProfileStatusLogMapper: StudentProfileStatusLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly systemConfigService: SystemConfigService;
  private readonly teacherStudentAccessPort?: TeacherStudentAccessPort;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly now: () => number;

  constructor(deps: StudentProfileServiceDeps = {}) {
    this.db = deps.db;
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.studentProfileStatusLogMapper =
      deps.studentProfileStatusLogMapper ?? new StudentProfileStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.systemConfigService =
      deps.systemConfigService ?? new SystemConfigService({ db: deps.db });
    this.teacherStudentAccessPort = deps.teacherStudentAccessPort;
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Resolves the current global 4-week cycle `[start, nextStart)` in UTC+8.
   * Missing or invalid `global_4week_anchor_monday` fails closed with 500 INVALID_SYSTEM_CONFIG
   * instead of silently returning 0/0 cycle statistics.
   */
  private async resolveCurrentCycleRange(): Promise<{
    startDate: string;
    endDateExclusive: string;
  }> {
    let rawAnchorConfig: unknown;
    try {
      rawAnchorConfig = await this.systemConfigService.getConfigValue(
        GLOBAL_CYCLE_ANCHOR_CONFIG_KEY
      );
    } catch (error) {
      if (ApiError.isApiError(error) && error.errorCode === 'CONFIG_NOT_FOUND') {
        throw new ApiError(
          'Invalid global_4week_anchor_monday system config value',
          500,
          'INVALID_SYSTEM_CONFIG'
        );
      }
      throw error;
    }

    const anchorMonday = extractAnchorMonday(rawAnchorConfig);
    try {
      const cycle = CycleAnchorCalculator.calculateCycle(anchorMonday, this.now());
      return {
        startDate: cycle.cycleStartDate,
        endDateExclusive: cycle.nextCycleStartDate,
      };
    } catch {
      throw new ApiError(
        'Invalid global_4week_anchor_monday system config value',
        500,
        'INVALID_SYSTEM_CONFIG'
      );
    }
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  private projectByRole(
    role: StudentActor['role'],
    record: StudentProfileRecord
  ): RoleScopedStudentDto {
    switch (role) {
      case 'parent':
        return mapRecordToParentDto(record);
      case 'monitor':
        return mapRecordToMonitorDto(record);
      case 'teacher':
        return mapRecordToTeacherDto(record);
      case 'admin':
        return mapRecordToAdminDto(record);
    }
  }

  /**
   * Groups flat monitor association records by student profile id, projecting each row into
   * the admin DTO shape (dropping the internal studentProfileId key).
   */
  private groupMonitorAssociations(
    records: StudentMonitorAssociationRecord[]
  ): Map<string, StudentMonitorAssociationDto[]> {
    const grouped = new Map<string, StudentMonitorAssociationDto[]>();
    for (const record of records) {
      const list = grouped.get(record.studentProfileId) ?? [];
      list.push({
        monitorProfileId: record.monitorProfileId,
        displayName: record.displayName,
        relation: record.relation,
      });
      grouped.set(record.studentProfileId, list);
    }
    return grouped;
  }

  private async hasMonitorStudentAccess(
    monitorProfileId: string,
    studentProfileId: string,
    client?: PoolClient
  ): Promise<boolean> {
    const monitorProfile = await this.monitorProfileMapper.findById(monitorProfileId, client);
    if (!monitorProfile || monitorProfile.status === 'RESIGNED') {
      return false;
    }
    return this.studentProfileMapper.hasMonitorDynamicAccess(
      monitorProfileId,
      monitorProfile.accountId,
      studentProfileId,
      client
    );
  }

  private async assertActorReadAccess(
    actor: StudentActor,
    profile: StudentProfileRecord,
    client?: PoolClient
  ): Promise<void> {
    if (actor.role === 'parent') {
      if (profile.accountId !== actor.accountId) {
        throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
      return;
    }

    if (actor.role === 'teacher') {
      if (!this.teacherStudentAccessPort) {
        throw new ApiError(
          'Teacher student access guard is not configured',
          403,
          'FORBIDDEN'
        );
      }
      const hasAccess = await this.teacherStudentAccessPort.hasActiveStudentAccess(
        actor.accountId,
        profile.id,
        client
      );
      if (!hasAccess) {
        throw new ApiError(
          'Teacher does not have active scheduled access to this student',
          403,
          'TEACHER_NOTE_ACCESS_REVOKED'
        );
      }
      return;
    }

    if (actor.role === 'monitor') {
      if (profile.status === 'ARCHIVED' && profile.archiveReasonType === 'TRIAL_EXPIRED') {
        if (!actor.monitorProfileId || profile.trialOwnerMonitorId !== actor.monitorProfileId) {
          throw new ApiError('Access denied to trial student profile', 403, 'PROFILE_ACCESS_DENIED');
        }
        return;
      }

      if (!actor.monitorProfileId) {
        throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
      }

      if (
        profile.status === 'UNBOUND' &&
        profile.trialOwnerMonitorId === actor.monitorProfileId
      ) {
        return;
      }

      const hasAccess = await this.hasMonitorStudentAccess(
        actor.monitorProfileId,
        profile.id,
        client
      );
      if (!hasAccess) {
        throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
    }
  }

  /**
   * Verifies that an actor has read access to the specified student profile.
   */
  async assertCanAccessProfile(
    actor: StudentActor,
    profileId: string,
    client?: PoolClient
  ): Promise<StudentProfileRecord> {
    const profile = await this.studentProfileMapper.findById(profileId, client);
    if (!profile) {
      throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
    }
    await this.assertActorReadAccess(actor, profile, client);
    return profile;
  }

  /**
   * Checks whether a canonical nickname is available (case-insensitive) and returns up to 3 suggestions if taken.
   */
  async checkNicknameAvailability(
    englishName: string,
    surnameInitial: string,
    age: number,
    nicknameSuffix: string = '',
    excludeProfileId?: string
  ): Promise<NicknameAvailabilityResult> {
    const nickname = generateCanonicalNickname(englishName, surnameInitial, nicknameSuffix, age);
    const exists = await this.studentProfileMapper.existsByNicknameCaseInsensitive(
      nickname,
      excludeProfileId
    );
    if (!exists) {
      return { nickname, available: true, suggestions: [] };
    }

    const suggestions: string[] = [];
    for (const candidateSuffix of CANDIDATE_SUFFIXES) {
      if (candidateSuffix === nicknameSuffix.toLowerCase()) {
        continue;
      }
      const candidate = generateCanonicalNickname(englishName, surnameInitial, candidateSuffix, age);
      const taken = await this.studentProfileMapper.existsByNicknameCaseInsensitive(
        candidate,
        excludeProfileId
      );
      if (!taken) {
        suggestions.push(candidate);
        if (suggestions.length >= 3) {
          break;
        }
      }
    }

    return { nickname, available: false, suggestions };
  }

  /**
   * Creates an official ACTIVE student profile under a parent account, enforcing the 10-profile limit
   * and case-insensitive canonical nickname uniqueness inside an account-scoped transaction.
   */
  async createOfficialProfile(
    parentAccountId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<ParentStudentDto> {
    const parsed = CreateOfficialStudentSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;
    const nickname = generateCanonicalNickname(
      data.englishName,
      data.surnameInitial,
      data.nicknameSuffix,
      data.age
    );

    const created = await this.runTx(async (client) => {
      await this.studentProfileMapper.lockAccountScope(parentAccountId, client);

      const activeCount = await this.studentProfileMapper.countOfficialActiveByAccount(
        parentAccountId,
        client
      );
      if (activeCount >= MAX_OFFICIAL_PROFILES_PER_ACCOUNT) {
        throw new ApiError(
          'Maximum active official student profiles limit reached',
          409,
          'PROFILE_LIMIT_EXCEEDED'
        );
      }

      const nicknameExists = await this.studentProfileMapper.existsByNicknameCaseInsensitive(
        nickname,
        undefined,
        client
      );
      if (nicknameExists) {
        throw new ApiError('Canonical nickname already exists', 409, 'NICKNAME_ALREADY_EXISTS');
      }

      const profile = await this.studentProfileMapper.create(
        {
          accountId: parentAccountId,
          status: 'ACTIVE',
          realName: data.realName,
          englishName: data.englishName,
          surnameInitial: data.surnameInitial,
          nicknameSuffix: data.nicknameSuffix,
          age: data.age,
          nickname,
          gender: data.gender,
          birthDate: data.birthDate ?? null,
          avatarKey: data.avatarKey ?? null,
          contactInfo: data.contactInfo,
          classinQrKey: data.classinQrKey ?? null,
          preferredCourseTypeIds: data.preferredCourseTypeIds,
          preferredScheduleSlots: mapScheduleSlotPreferencesToDb(data.preferredScheduleSlots),
        },
        client
      );

      await this.studentProfileStatusLogMapper.append(
        {
          studentProfileId: profile.id,
          fromStatus: null,
          toStatus: 'ACTIVE',
          triggerSource: 'SELF_CREATE',
          actorAccountId: parentAccountId,
          metadata: { nickname: profile.nickname },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: parentAccountId,
          module: 'M1A',
          action: 'STUDENT_PROFILE_CREATED',
          targetType: 'student_profile',
          targetId: profile.id,
          beforeState: null,
          afterState: {
            nickname: profile.nickname,
            status: profile.status,
            age: profile.age,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return profile;
    });

    return mapRecordToParentDto(created);
  }

  /**
   * Updates mutable official student profile fields for the owning parent.
   * Canonical nickname is immutable and never recomputed on age updates.
   */
  async updateOfficialProfile(
    parentAccountId: string,
    profileId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<ParentStudentDto> {
    const parsed = UpdateOfficialStudentSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const updated = await this.runTx(async (client) => {
      const existing = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!existing) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }
      if (existing.accountId !== parentAccountId) {
        throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
      if (existing.status !== 'ACTIVE') {
        throw new ApiError('Only active student profiles can be edited', 409, 'PROFILE_NOT_ACTIVE');
      }

      const updateInput: UpdateStudentProfileDbInput = {};
      if (parsed.data.realName !== undefined) {
        updateInput.realName = parsed.data.realName;
      }
      if (parsed.data.age !== undefined) {
        updateInput.age = parsed.data.age;
      }
      if (parsed.data.gender !== undefined) {
        updateInput.gender = parsed.data.gender;
      }
      if (parsed.data.birthDate !== undefined) {
        updateInput.birthDate = parsed.data.birthDate;
      }
      if (parsed.data.avatarKey !== undefined) {
        updateInput.avatarKey = parsed.data.avatarKey;
      }
      if (parsed.data.contactInfo !== undefined) {
        updateInput.contactInfo = parsed.data.contactInfo;
      }
      if (parsed.data.classinQrKey !== undefined) {
        updateInput.classinQrKey = parsed.data.classinQrKey;
      }
      if (parsed.data.preferredCourseTypeIds !== undefined) {
        updateInput.preferredCourseTypeIds = parsed.data.preferredCourseTypeIds;
      }

      const nextRecord = await this.studentProfileMapper.update(
        profileId,
        parentAccountId,
        updateInput,
        client
      );
      if (!nextRecord) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      const diff = AuditHelper.computeFieldDiff(
        {
          realName: existing.realName,
          age: existing.age,
          gender: existing.gender,
          birthDate: existing.birthDate,
          avatarKey: existing.avatarKey,
          contactInfo: existing.contactInfo,
          classinQrKey: existing.classinQrKey,
          preferredCourseTypeIds: existing.preferredCourseTypeIds,
        },
        {
          realName: nextRecord.realName,
          age: nextRecord.age,
          gender: nextRecord.gender,
          birthDate: nextRecord.birthDate,
          avatarKey: nextRecord.avatarKey,
          contactInfo: nextRecord.contactInfo,
          classinQrKey: nextRecord.classinQrKey,
          preferredCourseTypeIds: nextRecord.preferredCourseTypeIds,
        }
      );

      if (Object.keys(diff.afterState).length > 0) {
        await this.auditLogMapper.append(
          {
            actorAccountId: parentAccountId,
            module: 'M1A',
            action: 'STUDENT_PROFILE_UPDATED',
            targetType: 'student_profile',
            targetId: profileId,
            beforeState: diff.beforeState,
            afterState: diff.afterState,
            traceId: traceId ?? null,
          },
          client
        );
      }

      return nextRecord;
    });

    return mapRecordToParentDto(updated);
  }

  /**
   * Updates mutable student profile fields for role-verified staff (monitor or admin).
   * - ARCHIVED profiles are rejected with 409 PROFILE_ARCHIVED.
   * - Monitors on UNBOUND trials must own the trial and may edit trial identity/contact/schedule fields.
   * - Monitors on ACTIVE profiles must pass dynamic monitor access verification and may only edit contactInfo, classinQrKey, and preferredScheduleSlots.
   * - Admins may edit all mutable fields in UpdateStaffStudentProfileSchema on ACTIVE or UNBOUND profiles.
   */
  async updateProfileByStaff(
    actor: StudentActor,
    profileId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<MonitorStudentDto | AdminStudentDto> {
    if (actor.role !== 'monitor' && actor.role !== 'admin') {
      throw new ApiError(
        'Only monitors or admins can update student profiles',
        403,
        'PROFILE_ACCESS_DENIED'
      );
    }

    const parsed = UpdateStaffStudentProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const data = parsed.data;

    const updated = await this.runTx(async (client) => {
      const existing = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!existing) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      if (existing.status === 'ARCHIVED') {
        throw new ApiError('Cannot edit archived student profile', 409, 'PROFILE_ARCHIVED');
      }

      if (actor.role === 'monitor') {
        if (!actor.monitorProfileId) {
          throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
        }

        if (existing.status === 'UNBOUND') {
          const isOwner = existing.trialOwnerMonitorId === actor.monitorProfileId;
          const hasAccess =
            isOwner ||
            (await this.hasMonitorStudentAccess(actor.monitorProfileId, profileId, client));
          if (!hasAccess) {
            throw new ApiError(
              'Access denied to trial student profile',
              403,
              'PROFILE_ACCESS_DENIED'
            );
          }
        } else {
          const hasAccess = await this.hasMonitorStudentAccess(
            actor.monitorProfileId,
            profileId,
            client
          );
          if (!hasAccess) {
            throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
          }

          if (
            data.realName !== undefined ||
            data.age !== undefined ||
            data.gender !== undefined ||
            data.avatarKey !== undefined
          ) {
            throw new ApiError(
              'Monitors cannot edit identity fields on active student profiles',
              403,
              'PROFILE_ACCESS_DENIED'
            );
          }
        }
      }

      const updateInput: UpdateStudentProfileDbInput & {
        preferredScheduleSlots?: PreferredScheduleSlot[];
      } = {};
      if (data.contactInfo !== undefined) {
        updateInput.contactInfo = data.contactInfo;
      }
      if (data.classinQrKey !== undefined) {
        updateInput.classinQrKey = data.classinQrKey;
      }
      if (data.avatarKey !== undefined) {
        updateInput.avatarKey = data.avatarKey;
      }
      if (data.realName !== undefined) {
        updateInput.realName = data.realName;
      }
      if (data.age !== undefined) {
        updateInput.age = data.age;
      }
      if (data.gender !== undefined) {
        updateInput.gender = data.gender;
      }
      if (data.preferredScheduleSlots !== undefined) {
        updateInput.preferredScheduleSlots = mapScheduleSlotPreferencesToDb(
          data.preferredScheduleSlots
        );
      }

      const nextRecord = await this.studentProfileMapper.updateById(profileId, updateInput, client);
      if (!nextRecord) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      const diff = AuditHelper.computeFieldDiff(
        {
          contactInfo: existing.contactInfo,
          classinQrKey: existing.classinQrKey,
          avatarKey: existing.avatarKey,
          realName: existing.realName,
          age: existing.age,
          gender: existing.gender,
          preferredScheduleSlots: existing.preferredScheduleSlots,
        },
        {
          contactInfo: nextRecord.contactInfo,
          classinQrKey: nextRecord.classinQrKey,
          avatarKey: nextRecord.avatarKey,
          realName: nextRecord.realName,
          age: nextRecord.age,
          gender: nextRecord.gender,
          preferredScheduleSlots: nextRecord.preferredScheduleSlots,
        }
      );

      if (Object.keys(diff.afterState).length > 0) {
        await this.auditLogMapper.append(
          {
            actorAccountId: actor.accountId,
            module: 'M1A',
            action: 'STUDENT_PROFILE_UPDATED',
            targetType: 'student_profile',
            targetId: profileId,
            beforeState: diff.beforeState,
            afterState: diff.afterState,
            traceId: traceId ?? null,
          },
          client
        );
      }

      return nextRecord;
    });

    return actor.role === 'admin' ? mapRecordToAdminDto(updated) : mapRecordToMonitorDto(updated);
  }

  /**
   * Controlled canonical English name update by monitor or admin.
   * Only updates english_name, surname_initial, nickname_suffix, and nickname (never age).
   */
  async updateCanonicalNicknameByStaff(
    actor: StudentActor,
    profileId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<MonitorStudentDto | AdminStudentDto> {
    if (actor.role !== 'monitor' && actor.role !== 'admin') {
      throw new ApiError(
        'Only monitors or admins can update canonical English name',
        403,
        'PROFILE_ACCESS_DENIED'
      );
    }

    const parsed = UpdateStudentNicknameSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const nextNickname = parsed.data.nickname;
    const { englishName, surnameInitial, nicknameSuffix } = parseCanonicalNickname(nextNickname);

    const { record: updated, changed } = await this.runTx(async (client) => {
      const existing = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!existing) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      if (actor.role === 'monitor') {
        if (!actor.monitorProfileId) {
          throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
        }

        const monitorProfile = await this.monitorProfileMapper.findById(
          actor.monitorProfileId,
          client
        );
        if (!monitorProfile || monitorProfile.status === 'RESIGNED') {
          throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
        }
        if (monitorProfile.status === 'HANDOVER_FROZEN') {
          throw new ApiError(
            'Monitor is currently frozen for handover',
            403,
            'MONITOR_HANDOVER_FROZEN'
          );
        }

        let hasAccess = false;
        if (existing.status === 'ACTIVE') {
          hasAccess = await this.studentProfileMapper.hasMonitorDynamicAccess(
            actor.monitorProfileId,
            monitorProfile.accountId,
            profileId,
            client
          );
        } else if (existing.status === 'UNBOUND') {
          hasAccess =
            existing.trialOwnerMonitorId === actor.monitorProfileId ||
            (await this.studentProfileMapper.hasMonitorDynamicAccess(
              actor.monitorProfileId,
              monitorProfile.accountId,
              profileId,
              client
            ));
        } else if (existing.status === 'ARCHIVED') {
          if (existing.archiveReasonType === 'TRIAL_EXPIRED') {
            hasAccess = existing.trialOwnerMonitorId === actor.monitorProfileId;
          } else {
            hasAccess = await this.studentProfileMapper.hasMonitorDynamicAccess(
              actor.monitorProfileId,
              monitorProfile.accountId,
              profileId,
              client
            );
          }
        }

        if (!hasAccess) {
          throw new ApiError('Access denied to student profile', 403, 'PROFILE_ACCESS_DENIED');
        }
      }

      if (nextNickname === existing.nickname) {
        return { record: existing, changed: false };
      }

      const exists = await this.studentProfileMapper.existsByNicknameCaseInsensitive(
        nextNickname,
        profileId,
        client
      );
      if (exists) {
        throw new ApiError('Canonical nickname already exists', 409, 'NICKNAME_ALREADY_EXISTS');
      }

      let nextRecord: StudentProfileRecord | null;
      try {
        nextRecord = await this.studentProfileMapper.updateCanonicalNicknameById(
          profileId,
          {
            englishName,
            surnameInitial,
            nicknameSuffix,
            nickname: nextNickname,
          },
          client
        );
      } catch (err) {
        if ((err as { code?: unknown } | null)?.code === '23505') {
          throw new ApiError('Canonical nickname already exists', 409, 'NICKNAME_ALREADY_EXISTS');
        }
        throw err;
      }

      if (!nextRecord) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      const diff = AuditHelper.computeFieldDiff(
        {
          nickname: existing.nickname,
          englishName: existing.englishName,
          surnameInitial: existing.surnameInitial,
          nicknameSuffix: existing.nicknameSuffix,
        },
        {
          nickname: nextRecord.nickname,
          englishName: nextRecord.englishName,
          surnameInitial: nextRecord.surnameInitial,
          nicknameSuffix: nextRecord.nicknameSuffix,
        }
      );

      if (Object.keys(diff.afterState).length > 0) {
        await this.auditLogMapper.append(
          {
            actorAccountId: actor.accountId,
            module: 'M1A',
            action: 'STUDENT_PROFILE_UPDATED',
            targetType: 'student_profile',
            targetId: profileId,
            beforeState: diff.beforeState,
            afterState: diff.afterState,
            traceId: traceId ?? null,
          },
          client
        );
      }

      return { record: nextRecord, changed: true };
    });

    if (changed) {
      this.entityDisplayCacheService?.invalidate('student', [profileId]);
    }

    return actor.role === 'admin' ? mapRecordToAdminDto(updated) : mapRecordToMonitorDto(updated);
  }

  /**
   * Updates student_note with optimistic concurrency control (noteVersion -> 409 STALE_DATA_CONFLICT).
   */
  async updateStudentNote(
    actor: StudentActor,
    profileId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<RoleScopedStudentDto> {
    const parsed = UpdateStudentNoteSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const updated = await this.runTx(async (client) => {
      const existing = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!existing) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      await this.assertActorReadAccess(actor, existing, client);

      if (existing.status === 'ARCHIVED') {
        throw new ApiError('Cannot edit archived student profile', 409, 'PROFILE_ARCHIVED');
      }

      if (
        existing.studentNote === parsed.data.studentNote &&
        existing.noteVersion === parsed.data.noteVersion
      ) {
        return existing;
      }

      const nextRecord = await this.studentProfileMapper.updateNoteOptimistic(
        profileId,
        parsed.data.studentNote,
        parsed.data.noteVersion,
        client
      );
      if (!nextRecord) {
        throw new ApiError(
          'Student note has been updated by another user; please refresh and retry',
          409,
          'STALE_DATA_CONFLICT'
        );
      }

      const diff = AuditHelper.computeFieldDiff(
        { studentNote: existing.studentNote },
        { studentNote: nextRecord.studentNote }
      );
      if (Object.keys(diff.afterState).length > 0) {
        await this.auditLogMapper.append(
          {
            actorAccountId: actor.accountId,
            module: 'M1A',
            action: 'STUDENT_NOTE_UPDATED',
            targetType: 'student_profile',
            targetId: profileId,
            beforeState: diff.beforeState,
            afterState: diff.afterState,
            traceId: traceId ?? null,
          },
          client
        );
      }

      return nextRecord;
    });

    return this.projectByRole(actor.role, updated);
  }

  /**
   * Updates preferred_schedule_slots with optimistic concurrency control (schedulePrefVersion -> 409 STALE_DATA_CONFLICT).
   */
  async updateSchedulePrefs(
    actor: StudentActor,
    profileId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<RoleScopedStudentDto> {
    const parsed = UpdateSchedulePrefsSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    if (actor.role === 'teacher') {
      throw new ApiError(
        'Teachers are not allowed to modify student schedule preferences',
        403,
        'PROFILE_ACCESS_DENIED'
      );
    }

    const mappedSlots = mapScheduleSlotPreferencesToDb(parsed.data.preferredScheduleSlots);

    const updated = await this.runTx(async (client) => {
      const existing = await this.studentProfileMapper.findByIdForUpdate(profileId, client);
      if (!existing) {
        throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
      }

      await this.assertActorReadAccess(actor, existing, client);

      if (existing.status === 'ARCHIVED') {
        throw new ApiError('Cannot edit archived student profile', 409, 'PROFILE_ARCHIVED');
      }

      const nextRecord = await this.studentProfileMapper.updateSchedulePrefsOptimistic(
        profileId,
        mappedSlots,
        parsed.data.schedulePrefVersion,
        client
      );
      if (!nextRecord) {
        throw new ApiError(
          'Schedule preferences were updated by another user; please refresh and retry',
          409,
          'STALE_DATA_CONFLICT'
        );
      }

      const diff = AuditHelper.computeFieldDiff(
        { preferredScheduleSlots: existing.preferredScheduleSlots },
        { preferredScheduleSlots: nextRecord.preferredScheduleSlots }
      );
      if (Object.keys(diff.afterState).length > 0) {
        await this.auditLogMapper.append(
          {
            actorAccountId: actor.accountId,
            module: 'M1A',
            action: 'STUDENT_SCHEDULE_PREFS_UPDATED',
            targetType: 'student_profile',
            targetId: profileId,
            beforeState: diff.beforeState,
            afterState: diff.afterState,
            traceId: traceId ?? null,
          },
          client
        );
      }

      return nextRecord;
    });

    return this.projectByRole(actor.role, updated);
  }

  /**
   * Returns a role-sanitized student drawer DTO.
   * Strips realName, preferredScheduleSlots, contactInfo, classinQrKey, trialContact, and internal logs from teacher;
   * strips trialContact and internal logs from parent.
   */
  async getDrawerDto(actor: StudentActor, profileId: string): Promise<StudentDrawerDto> {
    const profile = await this.studentProfileMapper.findById(profileId);
    if (!profile) {
      throw new ApiError('Student profile not found', 404, 'PROFILE_NOT_FOUND');
    }

    await this.assertActorReadAccess(actor, profile);

    const projected = this.projectByRole(actor.role, profile);
    if (actor.role === 'teacher' || actor.role === 'parent') {
      return {
        profile: projected,
        statusLogs: [],
      };
    }

    const logs = await this.studentProfileStatusLogMapper.listByStudentProfileId(profileId);
    return {
      profile: projected,
      statusLogs: logs.map(mapStatusLogToDto),
    };
  }

  /**
   * Lists student profiles projected for the caller's role.
   */
  async listByRole(
    actor: StudentActor,
    options: ListStudentsByRoleOptions = {}
  ): Promise<
    ParentStudentDto[] | MonitorStudentDto[] | TeacherStudentDto[] | AdminStudentDto[]
  > {
    if (actor.role === 'parent') {
      const records = await this.studentProfileMapper.listByParentAccount(
        actor.accountId,
        options.includeArchivedPaused ?? false
      );
      return records.map(mapRecordToParentDto);
    }

    if (actor.role === 'monitor') {
      if (!actor.monitorProfileId) {
        return [];
      }
      if (options.trialOnly) {
        const records = await this.studentProfileMapper.listTrialByMonitor(actor.monitorProfileId);
        return records.map(mapRecordToMonitorDto);
      }
      const monitorProfile = await this.monitorProfileMapper.findById(actor.monitorProfileId);
      if (monitorProfile?.status === 'RESIGNED') {
        return [];
      }
      const accountId = monitorProfile?.accountId ?? actor.accountId ?? null;
      const records = await this.studentProfileMapper.listDynamicForMonitor(
        actor.monitorProfileId,
        accountId
      );
      return records.map(mapRecordToMonitorDto);
    }

    if (actor.role === 'admin') {
      const records = options.trialOnly
        ? await this.studentProfileMapper.listAllTrial()
        : await this.studentProfileMapper.listAllNonDeleted();
      if (records.length === 0) {
        return [];
      }
      const associationsByStudent = this.groupMonitorAssociations(
        await this.studentProfileMapper.listMonitorAssociationsByStudentIds(
          records.map((record) => record.id)
        )
      );
      return records.map((record) =>
        mapRecordToAdminDto(record, associationsByStudent.get(record.id) ?? [])
      );
    }

    if (actor.role === 'teacher') {
      if (!actor.teacherProfileId) {
        return [];
      }

      const cycleRange = await this.resolveCurrentCycleRange();
      const records = await this.studentProfileMapper.listByTeacher(actor.teacherProfileId);
      if (records.length === 0) {
        return [];
      }

      const cycleStats = await this.timeslotMapper.countTeacherStudentCycleLessons(
        actor.teacherProfileId,
        cycleRange.startDate,
        cycleRange.endDateExclusive
      );

      return records.map((record) => mapRecordToTeacherDto(record, cycleStats.get(record.id)));
    }

    return [];
  }
}

/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import { StudentProfileStatusLogMapper } from '../../db/StudentProfileStatusLogMapper.js';
import type {
  StudentProfileRecord,
  UpdateStudentProfileDbInput,
} from '../../types/studentProfile.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import {
  AdminStudentDto,
  CANONICAL_NICKNAME_REGEX,
  CreateOfficialStudentSchema,
  MonitorStudentDto,
  ParentStudentDto,
  RoleScopedStudentDto,
  StudentActor,
  StudentDrawerDto,
  TeacherStudentAccessPort,
  TeacherStudentDto,
  UpdateOfficialStudentSchema,
  UpdateSchedulePrefsSchema,
  UpdateStudentNoteSchema,
  mapRecordToAdminDto,
  mapRecordToMonitorDto,
  mapRecordToParentDto,
  mapRecordToTeacherDto,
  mapScheduleSlotPreferencesToDb,
  mapStatusLogToDto,
} from './student.types.js';

export const MAX_OFFICIAL_PROFILES_PER_ACCOUNT = 10;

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
}

export interface StudentProfileServiceDeps {
  db?: DatabaseService;
  studentProfileMapper?: StudentProfileMapper;
  studentProfileStatusLogMapper?: StudentProfileStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  teacherStudentAccessPort?: TeacherStudentAccessPort;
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
  const match = /^([A-Za-z]{1,24})([A-Z])([a-z]{0,2})(\d{1,2})$/.exec(trimmed);
  if (!match) {
    throw new ApiError('Invalid canonical nickname format', 400, 'INVALID_CANONICAL_NICKNAME');
  }
  const age = Number(match[4]);
  if (!Number.isInteger(age) || age < 1 || age > 99) {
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
  private readonly teacherStudentAccessPort?: TeacherStudentAccessPort;

  constructor(deps: StudentProfileServiceDeps = {}) {
    this.db = deps.db;
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.studentProfileStatusLogMapper =
      deps.studentProfileStatusLogMapper ?? new StudentProfileStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.teacherStudentAccessPort = deps.teacherStudentAccessPort;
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
      if (this.teacherStudentAccessPort) {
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
      }
      return;
    }

    if (actor.role === 'monitor') {
      if (
        profile.status === 'UNBOUND' &&
        actor.monitorProfileId &&
        profile.trialOwnerMonitorId &&
        profile.trialOwnerMonitorId !== actor.monitorProfileId
      ) {
        throw new ApiError('Access denied to trial student profile', 403, 'PROFILE_ACCESS_DENIED');
      }
    }
  }

  /**
   * Checks whether a canonical nickname is available (case-insensitive) and returns up to 3 suggestions if taken.
   */
  async checkNicknameAvailability(
    englishName: string,
    surnameInitial: string,
    age: number,
    nicknameSuffix: string = ''
  ): Promise<NicknameAvailabilityResult> {
    const nickname = generateCanonicalNickname(englishName, surnameInitial, nicknameSuffix, age);
    const exists = await this.studentProfileMapper.existsByNicknameCaseInsensitive(nickname);
    if (!exists) {
      return { nickname, available: true, suggestions: [] };
    }

    const suggestions: string[] = [];
    for (const candidateSuffix of CANDIDATE_SUFFIXES) {
      if (candidateSuffix === nicknameSuffix.toLowerCase()) {
        continue;
      }
      const candidate = generateCanonicalNickname(englishName, surnameInitial, candidateSuffix, age);
      const taken = await this.studentProfileMapper.existsByNicknameCaseInsensitive(candidate);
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
          preferredCourseTypeIds: existing.preferredCourseTypeIds,
        },
        {
          realName: nextRecord.realName,
          age: nextRecord.age,
          gender: nextRecord.gender,
          birthDate: nextRecord.birthDate,
          avatarKey: nextRecord.avatarKey,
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
   * Strips realName, preferredScheduleSlots, trialContact, and internal logs from teacher;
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
      const records = await this.studentProfileMapper.listTrialByMonitor(actor.monitorProfileId);
      return records.map(mapRecordToMonitorDto);
    }

    if (actor.role === 'admin') {
      const records = await this.studentProfileMapper.listAllTrial();
      return records.map(mapRecordToAdminDto);
    }

    return [];
  }
}

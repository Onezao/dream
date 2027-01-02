/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ApiError,
  DatabaseService,
  executeTx as defaultExecuteTx,
} from '@topeetop/shared-core';
import { AuditLogMapper } from '../../db/AuditLogMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { PriceTierMapper } from '../../db/PriceTierMapper.js';
import { StaffStatusLogMapper } from '../../db/StaffStatusLogMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import {
  TeacherPriceScheduleMapper,
  TeacherPriceScheduleRecord,
} from '../../db/TeacherPriceScheduleMapper.js';
import { PublicTeacherFilters, TeacherProfileMapper } from '../../db/TeacherProfileMapper.js';
import {
  TeacherSlotOccupancyMapper,
  TeacherSlotOccupancyRecord,
} from '../../db/TeacherSlotOccupancyMapper.js';
import {
  SlotsByDayMap,
  TeacherWeeklyTemplateMapper,
  TeacherWeeklyTemplateRecord,
  WeeklyDayKey,
  createEmptySlotsByDay,
} from '../../db/TeacherWeeklyTemplateMapper.js';
import { TimeslotMapper } from '../../db/TimeslotMapper.js';
import type {
  MonitorProfileRecord,
  TeacherProfileRecord,
  TeacherProfileStatus,
  TeacherProfileWithDetailsRecord,
  UpdateTeacherProfileDbInput,
} from '../../types/teacherProfile.types.js';
import { TimeSlotClock } from '../scheduling/scheduling.types.js';
import { AuditHelper } from '../shared/AuditHelper.js';
import { CycleAnchorCalculator } from '../shared/CycleAnchorCalculator.js';
import { EntityDisplayCacheService } from '../shared/EntityDisplayCacheService.js';
import { SystemConfigService } from '../shared/SystemConfigService.js';
import {
  renderNotificationTemplate,
  type ScheduleDisplayInput,
  type StudentDisplayInput,
} from '../notification/templates/index.js';
import {
  AuthAccountPort,
  AuthAccountSummary,
  maskEmailAddress,
} from '../identity/identity.types.js';
import type {
  BusinessView,
  M4NotificationPort,
  NotificationDispatchItem,
  PreparedDispatchHandle,
} from '../notification/notification.types.js';
import {
  BindTeacherAccountInput,
  BindTeacherAccountSchema,
  CreateTeacherSchema,
  FailClosedStaffLifecycleGuardStub,
  MonitorTeacherListItemDto,
  PendingTeacherPriceScheduleSummary,
  PublicTeacherCardDto,
  StaffTeacherListItemDto,
  StaffAccountLookupResult,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
  TeacherAvailabilityQueryPort,
  TeacherEffectivePricingPort,
  TeacherPricingQueryPort,
  TeacherResignationSchema,
  TeacherSelfMonitorInfo,
  TeacherSelfProfileDto,
  TeacherWeeklyTemplateDto,
  UpdateTeacherProfileSchema,
  UpdateTeacherWeeklyTemplateSchema,
  mapRecordToPublicTeacherCardDto,
  parseEmailLookupInput,
  resolveActiveAccountIdByEmail,
} from './teacher.types.js';

const GLOBAL_CYCLE_ANCHOR_CONFIG_KEY = 'global_4week_anchor_monday';
const UTC8_OFFSET_MS = 8 * 3_600_000;
const WEEKLY_DAY_KEYS: readonly WeeklyDayKey[] = ['1', '2', '3', '4', '5', '6', '7'];

export interface TeacherServiceDeps {
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  priceTierMapper?: PriceTierMapper;
  teacherPriceScheduleMapper?: TeacherPriceScheduleMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  timeslotMapper?: TimeslotMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  courseOrderMapper?: CourseOrderMapper;
  staffStatusLogMapper?: StaffStatusLogMapper;
  auditLogMapper?: AuditLogMapper;
  systemConfigService?: SystemConfigService;
  staffLifecycleGuardPort?: StaffLifecycleGuardPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  accountLookupPort?: AuthAccountPort;
  m4NotificationPort?: M4NotificationPort;
  entityDisplayCacheService?: EntityDisplayCacheService;
  now?: () => number;
}

export interface DailyTeacherBatchResult {
  todayUtc8Date: string;
  appliedSchedulesCount: number;
  resignedTeachersCount: number;
  skippedResignationsDueToGuard: boolean;
  warnings: string[];
}

function formatUtc8Date(utcMs: number): string {
  return new Date(utcMs + UTC8_OFFSET_MS).toISOString().slice(0, 10);
}

const RESIGNATION_MAX_DAYS_AHEAD = 60;
const STAFF_STATUS_LOG_REASON_MAX_LENGTH = 200;

interface ResignationDateWindow {
  todayUtc8: string;
  maxDate: string;
}

function resolveResignationDateWindow(utcMs: number): ResignationDateWindow {
  const todayUtc8 = formatUtc8Date(utcMs);
  return {
    todayUtc8,
    maxDate: TimeSlotClock.addDaysIsoDate(todayUtc8, RESIGNATION_MAX_DAYS_AHEAD),
  };
}

function assertResignationDateWithinWindow(
  resignationDate: string,
  window: ResignationDateWindow
): void {
  const details = {
    resignationDate,
    minDate: window.todayUtc8,
    maxDate: window.maxDate,
  };

  if (!isValidIsoCalendarDate(resignationDate)) {
    throw new ApiError(
      'Resignation date is not a valid calendar date',
      400,
      'INVALID_RESIGNATION_DATE',
      details
    );
  }

  if (resignationDate < window.todayUtc8 || resignationDate > window.maxDate) {
    throw new ApiError(
      'Resignation date is outside the allowed window',
      400,
      'INVALID_RESIGNATION_DATE',
      details
    );
  }
}

function isValidIsoCalendarDate(dateStr: string): boolean {
  try {
    TimeSlotClock.parseIsoDate(dateStr);
    return true;
  } catch {
    return false;
  }
}

function truncateStatusLogReason(reason: string | undefined): string | null {
  if (!reason) {
    return null;
  }
  return reason.slice(0, STAFF_STATUS_LOG_REASON_MAX_LENGTH);
}

function getIsoWeekdayFromDateOnly(dateStr: string): WeeklyDayKey | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (utcDay === 0 ? '7' : String(utcDay)) as WeeklyDayKey;
}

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

/**
 * Domain service for teacher profiles, weekly availability templates, pricing schedules, and resignation lifecycle.
 */
export class TeacherService
  implements TeacherPricingQueryPort, TeacherAvailabilityQueryPort, TeacherEffectivePricingPort {
  private readonly db?: DatabaseService;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly priceTierMapper: PriceTierMapper;
  private readonly teacherPriceScheduleMapper: TeacherPriceScheduleMapper;
  private readonly teacherWeeklyTemplateMapper: TeacherWeeklyTemplateMapper;
  private readonly teacherSlotOccupancyMapper: TeacherSlotOccupancyMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly staffStatusLogMapper: StaffStatusLogMapper;
  private readonly auditLogMapper: AuditLogMapper;
  private readonly systemConfigService: SystemConfigService;
  private readonly staffLifecycleGuardPort: StaffLifecycleGuardPort;
  private readonly staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  private readonly accountLookupPort?: AuthAccountPort;
  private readonly m4NotificationPort?: M4NotificationPort;
  private readonly entityDisplayCacheService?: EntityDisplayCacheService;
  private readonly now: () => number;

  constructor(deps: TeacherServiceDeps = {}) {
    this.db = deps.db;
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.priceTierMapper = deps.priceTierMapper ?? new PriceTierMapper(deps.db);
    this.teacherPriceScheduleMapper =
      deps.teacherPriceScheduleMapper ?? new TeacherPriceScheduleMapper(deps.db);
    this.teacherWeeklyTemplateMapper =
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper(deps.db);
    this.teacherSlotOccupancyMapper =
      deps.teacherSlotOccupancyMapper ?? new TeacherSlotOccupancyMapper(deps.db);
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.staffStatusLogMapper = deps.staffStatusLogMapper ?? new StaffStatusLogMapper(deps.db);
    this.auditLogMapper = deps.auditLogMapper ?? new AuditLogMapper(deps.db);
    this.systemConfigService =
      deps.systemConfigService ?? new SystemConfigService({ db: deps.db, now: deps.now });
    this.staffLifecycleGuardPort =
      deps.staffLifecycleGuardPort ?? new FailClosedStaffLifecycleGuardStub();
    this.staffRoleInvalidationPort = deps.staffRoleInvalidationPort;
    this.accountLookupPort = deps.accountLookupPort;
    this.m4NotificationPort = deps.m4NotificationPort;
    this.entityDisplayCacheService = deps.entityDisplayCacheService;
    this.now = deps.now ?? (() => Date.now());
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Looks up an M0A account by email and computes teacher binding eligibility.
   */
  async lookupAccountByEmail(rawInput: unknown): Promise<StaffAccountLookupResult> {
    if (!this.accountLookupPort) {
      throw new ApiError('Account lookup port is not ready', 503, 'GUARD_NOT_READY');
    }

    const email = parseEmailLookupInput(rawInput);
    const account = await this.accountLookupPort.findByEmail(email);
    if (!account || account.accountStatus === 'DEACTIVATED') {
      return { found: false, eligibility: 'NOT_FOUND' };
    }

    const emailMasked = maskEmailAddress(account.email);
    if (account.accountStatus !== 'ACTIVE') {
      return {
        found: true,
        eligibility: 'ACCOUNT_BANNED',
        accountId: account.id,
        emailMasked,
      };
    }

    const existing = await this.teacherProfileMapper.findByAccountId(account.id);
    if (existing) {
      const eligibility =
        existing.status === 'RESIGNED' ? 'ELIGIBLE_REHIRE' : 'ALREADY_BOUND_TEACHER';
      return {
        found: true,
        eligibility,
        accountId: account.id,
        emailMasked,
        displayName: existing.displayName,
        existingProfileId: existing.id,
      };
    }

    return {
      found: true,
      eligibility: 'ELIGIBLE',
      accountId: account.id,
      emailMasked,
    };
  }

  /**
   * Creates a teacher profile, enforcing account uniqueness if `accountId` or `accountEmail` is provided.
   */
  async createTeacher(
    actorAccountId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const parsed = CreateTeacherSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const input = parsed.data;
    const resolvedAccountId =
      !input.accountId && input.accountEmail
        ? await resolveActiveAccountIdByEmail(this.accountLookupPort, input.accountEmail)
        : input.accountId ?? null;
    if (!resolvedAccountId) {
      throw new ApiError('Teacher account is required', 400, 'VALIDATION_FAILED');
    }

    return this.runTx(async (client) => {
      if (resolvedAccountId) {
        const existingByAccount = await this.teacherProfileMapper.findByAccountId(
          resolvedAccountId,
          client
        );
        if (existingByAccount) {
          throw new ApiError(
            'A teacher profile already exists for this account',
            409,
            'TEACHER_ACCOUNT_ALREADY_EXISTS'
          );
        }
      }

      if (input.currentPriceTierId) {
        const tier = await this.priceTierMapper.findById(input.currentPriceTierId, client);
        if (!tier) {
          throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
        }
      }

      let resolvedMonitorProfileId: string;
      if (input.monitorProfileId !== undefined) {
        const targetMonitor = await this.assertTargetMonitorActive(
          input.monitorProfileId,
          client
        );
        resolvedMonitorProfileId = targetMonitor.id;
      } else {
        const platformDirect = await this.monitorProfileMapper.findPlatformDirect(client);
        if (!platformDirect) {
          throw new ApiError(
            'Platform direct monitor profile is missing',
            500,
            'PLATFORM_DIRECT_MONITOR_MISSING'
          );
        }
        resolvedMonitorProfileId = platformDirect.id;
      }

      const created = await this.teacherProfileMapper.create(
        {
          accountId: resolvedAccountId,
          displayName: input.displayName,
          monitorProfileId: resolvedMonitorProfileId,
          nationalityTimezone: input.nationalityTimezone,
          currentPriceTierId: input.currentPriceTierId ?? null,
          introZh: input.introZh,
          introEn: input.introEn,
          photoKey: input.photoKey ?? null,
          avatarCropKey: input.avatarCropKey ?? null,
          avatarCropSourceKey: input.avatarCropSourceKey ?? null,
          galleryPhotos: input.galleryPhotos,
          videoKey: input.videoKey ?? null,
          classinQrKey: input.classinQrKey ?? null,
        },
        client
      );

      await this.staffStatusLogMapper.append(
        {
          entityType: 'TEACHER',
          entityId: created.id,
          fromStatus: null,
          toStatus: created.status,
          triggerSource: 'TEACHER_CREATED',
          actorAccountId,
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'TEACHER_CREATED',
          targetType: 'teacher_profile',
          targetId: created.id,
          beforeState: null,
          afterState: {
            accountId: created.accountId,
            status: created.status,
            displayName: created.displayName,
            monitorProfileId: created.monitorProfileId,
            currentPriceTierId: created.currentPriceTierId,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return created;
    });
  }

  /**
   * Ensures a target monitor profile exists and is ACTIVE before assigning a teacher to it.
   */
  private async assertTargetMonitorActive(
    monitorProfileId: string,
    client: PoolClient
  ): Promise<MonitorProfileRecord> {
    const monitor = await this.monitorProfileMapper.findById(monitorProfileId, client);
    if (!monitor) {
      throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
    }
    if (monitor.status !== 'ACTIVE') {
      throw new ApiError('Target monitor profile must be ACTIVE', 409, 'MONITOR_NOT_ACTIVE');
    }
    return monitor;
  }

  /**
   * Ensures a monitor profile exists and is ACTIVE (not HANDOVER_FROZEN or RESIGNED) before write actions.
   */
  async assertMonitorActiveForWrite(
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<MonitorProfileRecord> {
    const monitor = await this.monitorProfileMapper.findById(monitorProfileId, client);
    if (!monitor) {
      throw new ApiError('Monitor profile not found', 404, 'MONITOR_NOT_FOUND');
    }
    if (monitor.status === 'HANDOVER_FROZEN') {
      throw new ApiError(
        'Handover-frozen monitor cannot modify teachers',
        403,
        'MONITOR_HANDOVER_FROZEN'
      );
    }
    if (monitor.status !== 'ACTIVE') {
      throw new ApiError('Monitor profile is not active', 403, 'FORBIDDEN');
    }
    return monitor;
  }

  private async resolveActorMonitorForInactiveAction(
    actor: { accountId: string; role: 'admin' | 'monitor'; monitorProfileId?: string | null },
    client: PoolClient
  ): Promise<MonitorProfileRecord | null> {
    if (actor.role === 'admin') {
      return null;
    }
    if (actor.monitorProfileId) {
      return this.assertMonitorActiveForWrite(actor.monitorProfileId, client);
    }
    const monitor = await this.monitorProfileMapper.findByAccountId(actor.accountId, client);
    if (!monitor || monitor.deletedAt) {
      throw new ApiError('Monitor profile not found', 403, 'FORBIDDEN');
    }
    return this.assertMonitorActiveForWrite(monitor.id, client);
  }

  /**
   * Activates an INACTIVE teacher profile to ACTIVE after checking all 7 readiness requirements.
   */
  async activateInactiveTeacher(
    actor: { accountId: string; role: 'admin' | 'monitor'; monitorProfileId?: string | null },
    teacherId: string,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const result = await this.runTx(async (client) => {
      const actorMonitor = await this.resolveActorMonitorForInactiveAction(actor, client);
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (actorMonitor && teacher.monitorProfileId !== actorMonitor.id) {
        throw new ApiError(
          'Monitors can only activate teachers assigned to them',
          403,
          'FORBIDDEN'
        );
      }
      if (teacher.status !== 'INACTIVE') {
        throw new ApiError('Teacher profile is not inactive', 409, 'TEACHER_NOT_INACTIVE');
      }

      const missingFields: string[] = [];

      const trimmedName = teacher.displayName.trim();
      if (trimmedName.length < 1 || trimmedName.length > 64) {
        missingFields.push('displayName');
      }

      if (!teacher.currentPriceTierId) {
        missingFields.push('currentPriceTierId');
      } else {
        const tier = await this.priceTierMapper.findById(teacher.currentPriceTierId, client);
        if (!tier || tier.status !== 'ACTIVE') {
          missingFields.push('currentPriceTierId');
        }
      }

      const assignedMonitor = await this.monitorProfileMapper.findById(
        teacher.monitorProfileId,
        client
      );
      if (!assignedMonitor || assignedMonitor.deletedAt || assignedMonitor.status !== 'ACTIVE') {
        missingFields.push('monitorProfileId');
      }

      const trimmedIntroZh = teacher.introZh.trim();
      if (trimmedIntroZh.length === 0 || trimmedIntroZh.length > 2000) {
        missingFields.push('introZh');
      }

      const trimmedIntroEn = teacher.introEn.trim();
      if (trimmedIntroEn.length === 0 || trimmedIntroEn.length > 2000) {
        missingFields.push('introEn');
      }

      if (!teacher.photoKey || teacher.photoKey.trim().length === 0) {
        missingFields.push('photoKey');
      }
      if (!Array.isArray(teacher.galleryPhotos) || teacher.galleryPhotos.length < 1) {
        missingFields.push('galleryPhotos');
      }

      if (this.accountLookupPort) {
        const accounts = await this.accountLookupPort.findByIds([teacher.accountId], client);
        const account = accounts.get(teacher.accountId);
        if (!account || account.accountStatus !== 'ACTIVE' || account.deletedAt) {
          missingFields.push('accountStatus');
        }
      }

      if (missingFields.length > 0) {
        throw new ApiError(
          'Teacher does not meet activation requirements',
          400,
          'TEACHER_ACTIVATION_REQUIREMENTS_UNMET',
          { missingFields }
        );
      }

      const activated = await this.teacherProfileMapper.activateFromInactive(teacherId, client);
      if (!activated) {
        throw new ApiError('Teacher profile is not inactive', 409, 'TEACHER_NOT_INACTIVE');
      }

      await this.staffStatusLogMapper.append(
        {
          entityType: 'TEACHER',
          entityId: teacherId,
          fromStatus: 'INACTIVE',
          toStatus: 'ACTIVE',
          triggerSource: 'STAFF_ACTIVATE_INACTIVE',
          actorAccountId: actor.accountId,
          metadata: { accountId: teacher.accountId },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1B',
          action: 'TEACHER_ACTIVATED',
          targetType: 'teacher_profile',
          targetId: teacherId,
          beforeState: { status: 'INACTIVE' },
          afterState: { status: 'ACTIVE', accountId: teacher.accountId },
          traceId: traceId ?? null,
        },
        client
      );

      return { activated, accountId: teacher.accountId };
    });

    if (this.staffRoleInvalidationPort) {
      try {
        await this.staffRoleInvalidationPort.invalidateAccounts([result.accountId]);
      } catch (err: unknown) {
        console.warn({
          event: 'STAFF_ROLE_INVALIDATION_FAILED',
          accountId: result.accountId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return result.activated;
  }

  /**
   * Soft-deletes an INACTIVE teacher profile only when zero business records exist across all domains.
   */
  async deleteInactiveTeacher(
    actor: { accountId: string; role: 'admin' | 'monitor'; monitorProfileId?: string | null },
    teacherId: string,
    traceId?: string
  ): Promise<void> {
    if (!this.staffLifecycleGuardPort.isReady()) {
      throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    const accountId = await this.runTx(async (client) => {
      const actorMonitor = await this.resolveActorMonitorForInactiveAction(actor, client);
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (actorMonitor && teacher.monitorProfileId !== actorMonitor.id) {
        throw new ApiError(
          'Monitors can only delete teachers assigned to them',
          403,
          'FORBIDDEN'
        );
      }
      if (teacher.status !== 'INACTIVE') {
        throw new ApiError('Teacher profile is not inactive', 409, 'TEACHER_NOT_INACTIVE');
      }

      const hasRecords = await this.staffLifecycleGuardPort.hasAnyBusinessRecordsForTeacherDelete(
        teacherId,
        client
      );
      if (hasRecords) {
        throw new ApiError(
          'Teacher has existing business records and cannot be deleted',
          409,
          'TEACHER_HAS_BUSINESS_RECORDS'
        );
      }

      const deleted = await this.teacherProfileMapper.softDeleteInactive(teacherId, client);
      if (!deleted) {
        throw new ApiError('Teacher profile is not inactive', 409, 'TEACHER_NOT_INACTIVE');
      }

      await this.staffStatusLogMapper.append(
        {
          entityType: 'TEACHER',
          entityId: teacherId,
          fromStatus: 'INACTIVE',
          toStatus: 'DELETED',
          triggerSource: 'STAFF_DELETE_INACTIVE',
          actorAccountId: actor.accountId,
          metadata: { accountId: teacher.accountId },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId: actor.accountId,
          module: 'M1B',
          action: 'TEACHER_INACTIVE_DELETED',
          targetType: 'teacher_profile',
          targetId: teacherId,
          beforeState: { status: 'INACTIVE', accountId: teacher.accountId },
          afterState: { status: 'DELETED' },
          traceId: traceId ?? null,
        },
        client
      );

      return teacher.accountId;
    });

    if (this.staffRoleInvalidationPort) {
      try {
        await this.staffRoleInvalidationPort.invalidateAccounts([accountId]);
      } catch (err: unknown) {
        console.warn({
          event: 'STAFF_ROLE_INVALIDATION_FAILED',
          accountId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  /**
   * Resolves and validates an M0A account for teacher binding.
   * Missing accounts fail 404 ACCOUNT_NOT_FOUND; anything not normally active
   * (unverified/banned/locked/deleted) fails 409 ACCOUNT_NOT_ACTIVE.
   */
  private async resolveBindableAccount(
    input: BindTeacherAccountInput
  ): Promise<AuthAccountSummary> {
    if (!this.accountLookupPort) {
      throw new ApiError('Account lookup port is not ready', 503, 'GUARD_NOT_READY');
    }

    let account: AuthAccountSummary | null;
    if (input.accountId) {
      const accounts = await this.accountLookupPort.findByIds([input.accountId]);
      account = accounts.get(input.accountId) ?? null;
    } else {
      account = await this.accountLookupPort.findByEmail(input.email as string);
    }

    if (!account) {
      throw new ApiError(
        'Account not found for the specified account',
        404,
        'ACCOUNT_NOT_FOUND'
      );
    }

    const nowMs = this.now();
    const bannedActive =
      account.bannedUntil instanceof Date && account.bannedUntil.getTime() > nowMs;
    const lockedActive =
      account.lockedUntil instanceof Date && account.lockedUntil.getTime() > nowMs;

    if (
      account.accountStatus !== 'ACTIVE' ||
      Boolean(account.deletedAt) ||
      bannedActive ||
      lockedActive
    ) {
      throw new ApiError('Target account is not active', 409, 'ACCOUNT_NOT_ACTIVE');
    }

    return account;
  }

  /**
   * Applies the account binding update, translating the unique partial index conflict
   * into the documented 409 so a concurrent bind cannot surface a raw DB error.
   */
  private async applyTeacherAccountBinding(
    client: PoolClient,
    teacherId: string,
    data: UpdateTeacherProfileDbInput
  ): Promise<TeacherProfileRecord | null> {
    try {
      return await this.teacherProfileMapper.update(teacherId, data, client);
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw new ApiError(
          'Account is already bound to another teacher profile',
          409,
          'TEACHER_ACCOUNT_ALREADY_BOUND'
        );
      }
      throw err;
    }
  }

  /**
   * Rebinds a non-resigned teacher profile to a different active M0A account.
   * Preserves the teacher's current status. Repeated binding of the same account
   * to the same teacher is idempotent (no new logs).
   */
  async bindAccount(
    actorAccountId: string,
    teacherId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const parsed = BindTeacherAccountSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const result = await this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status === 'RESIGNED') {
        throw new ApiError(
          'Resigned teacher profile cannot be bound to an account',
          409,
          'TEACHER_NOT_BINDABLE'
        );
      }

      const account = await this.resolveBindableAccount(parsed.data);

      const existingBinding = await this.teacherProfileMapper.findByAccountId(account.id, client);
      if (existingBinding && existingBinding.id !== teacherId) {
        throw new ApiError(
          'Account is already bound to another teacher profile',
          409,
          'TEACHER_ACCOUNT_ALREADY_BOUND'
        );
      }

      const nextStatus: TeacherProfileStatus = teacher.status;
      const isIdempotent = teacher.accountId === account.id && nextStatus === teacher.status;
      if (isIdempotent) {
        return { record: teacher, accountId: account.id, changed: false };
      }

      const updated = await this.applyTeacherAccountBinding(client, teacherId, {
        accountId: account.id,
        ...(nextStatus !== teacher.status ? { status: nextStatus } : {}),
      });
      if (!updated) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }

      await this.staffStatusLogMapper.append(
        {
          entityType: 'TEACHER',
          entityId: teacherId,
          fromStatus: teacher.status,
          toStatus: nextStatus,
          triggerSource: 'ADMIN_BIND_ACCOUNT',
          actorAccountId,
          metadata: {
            accountId: account.id,
            previousAccountId: teacher.accountId,
          },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'TEACHER_ACCOUNT_BOUND',
          targetType: 'teacher_profile',
          targetId: teacherId,
          beforeState: {
            accountId: teacher.accountId,
            status: teacher.status,
          },
          afterState: {
            accountId: account.id,
            status: nextStatus,
          },
          traceId: traceId ?? null,
        },
        client
      );

      return { record: updated, accountId: account.id, changed: true };
    });

    if (result.changed) {
      if (this.staffRoleInvalidationPort) {
        try {
          await this.staffRoleInvalidationPort.invalidateAccounts([result.accountId]);
        } catch (err: unknown) {
          console.warn({
            event: 'STAFF_ROLE_INVALIDATION_FAILED',
            accountId: result.accountId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      } else {
        console.warn({
          event: 'STAFF_ROLE_INVALIDATION_PORT_MISSING',
          accountId: result.accountId,
        });
      }
    }

    return result.record;
  }

  /**
   * Updates teacher profile attributes and writes field-level audit diffs via AuditHelper.
   */
  async updateProfile(
    actorAccountId: string,
    teacherId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const parsed = UpdateTeacherProfileSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const input = parsed.data;
    const resolvedVideoKey = input.videoKey !== undefined ? input.videoKey : input.introVideoKey;

    const dbUpdate: UpdateTeacherProfileDbInput = {};
    if (input.displayName !== undefined) dbUpdate.displayName = input.displayName;
    if (input.nationalityTimezone !== undefined) {
      dbUpdate.nationalityTimezone = input.nationalityTimezone;
    }
    if (input.introZh !== undefined) dbUpdate.introZh = input.introZh;
    if (input.introEn !== undefined) dbUpdate.introEn = input.introEn;
    if (input.photoKey !== undefined) dbUpdate.photoKey = input.photoKey;
    if (input.avatarCropKey !== undefined) dbUpdate.avatarCropKey = input.avatarCropKey;
    if (input.avatarCropSourceKey !== undefined) {
      dbUpdate.avatarCropSourceKey = input.avatarCropSourceKey;
    }
    if (input.galleryPhotos !== undefined) dbUpdate.galleryPhotos = input.galleryPhotos;
    if (resolvedVideoKey !== undefined) dbUpdate.videoKey = resolvedVideoKey;
    if (input.classinQrKey !== undefined) dbUpdate.classinQrKey = input.classinQrKey;

    return this.runTx(async (client) => {
      const existing = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!existing) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (existing.status === 'RESIGNED') {
        throw new ApiError(
          'Resigned teacher profile is read-only',
          409,
          'TEACHER_RESIGNED_READONLY'
        );
      }

      if (
        input.monitorProfileId !== undefined &&
        input.monitorProfileId !== existing.monitorProfileId
      ) {
        await this.assertTargetMonitorActive(input.monitorProfileId, client);
        dbUpdate.monitorProfileId = input.monitorProfileId;
      }

      let previousTierIcon: string | null | undefined;
      let nextTierIcon: string | null | undefined;
      if (
        input.currentPriceTierId !== undefined &&
        input.currentPriceTierId !== existing.currentPriceTierId
      ) {
        if (existing.status !== 'INACTIVE') {
          throw new ApiError(
            'Changing price tier for an active teacher requires permanent master admin',
            403,
            'TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN'
          );
        }
        const targetTier = await this.priceTierMapper.findById(input.currentPriceTierId, client);
        if (!targetTier) {
          throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
        }
        if (targetTier.status !== 'ACTIVE') {
          throw new ApiError('Price tier is disabled', 409, 'PRICE_TIER_DISABLED');
        }
        dbUpdate.currentPriceTierId = input.currentPriceTierId;
        nextTierIcon = targetTier.icon ?? null;
        if (existing.currentPriceTierId) {
          const prevTier = await this.priceTierMapper.findById(existing.currentPriceTierId, client);
          previousTierIcon = prevTier?.icon ?? null;
        }
      }

      const updated = await this.teacherProfileMapper.update(teacherId, dbUpdate, client);
      if (!updated) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }

      const beforeAudit: Record<string, unknown> = {
        displayName: existing.displayName,
        monitorProfileId: existing.monitorProfileId,
        nationalityTimezone: existing.nationalityTimezone,
        currentPriceTierId: existing.currentPriceTierId,
        introZh: existing.introZh,
        introEn: existing.introEn,
        photoKey: existing.photoKey,
        avatarCropKey: existing.avatarCropKey,
        avatarCropSourceKey: existing.avatarCropSourceKey,
        galleryPhotos: existing.galleryPhotos,
        videoKey: existing.videoKey,
        classinQrKey: existing.classinQrKey,
      };
      const afterAudit: Record<string, unknown> = {
        displayName: updated.displayName,
        monitorProfileId: updated.monitorProfileId,
        nationalityTimezone: updated.nationalityTimezone,
        currentPriceTierId: updated.currentPriceTierId,
        introZh: updated.introZh,
        introEn: updated.introEn,
        photoKey: updated.photoKey,
        avatarCropKey: updated.avatarCropKey,
        avatarCropSourceKey: updated.avatarCropSourceKey,
        galleryPhotos: updated.galleryPhotos,
        videoKey: updated.videoKey,
        classinQrKey: updated.classinQrKey,
      };
      if (nextTierIcon !== undefined) {
        beforeAudit.priceTierIcon = previousTierIcon ?? null;
        afterAudit.priceTierIcon = nextTierIcon;
      }

      const diff = AuditHelper.computeFieldDiff(beforeAudit, afterAudit);

      if (Object.keys(diff.afterState).length > 0) {
        await this.auditLogMapper.append(
          {
            actorAccountId,
            module: 'M1B',
            action: 'TEACHER_PROFILE_UPDATED',
            targetType: 'teacher_profile',
            targetId: teacherId,
            beforeState: diff.beforeState,
            afterState: diff.afterState,
            traceId: traceId ?? null,
          },
          client
        );
      }

      return updated;
    });
  }

  /**
   * Returns public-facing teacher cards (never RESIGNED, strips PII and internal audit fields).
   */
  async getPublicList(filters?: PublicTeacherFilters): Promise<PublicTeacherCardDto[]> {
    const todayUtc8 = formatUtc8Date(this.now());
    const records = await this.teacherProfileMapper.findPublicList(todayUtc8, filters);
    return records
      .filter((record) => record.status !== 'RESIGNED')
      .map(mapRecordToPublicTeacherCardDto);
  }

  /**
   * Returns the teacher's private ClassIn QR storage key only to a parent who has at least
   * one PAID ONE_ON_ONE course order. The read URL itself stays guarded by getPrivateReadUrl.
   */
  async getClassinQrKeyForParent(
    actorAccountId: string,
    teacherId: string
  ): Promise<{ key: string }> {
    const teacher = await this.teacherProfileMapper.findById(teacherId);
    if (!teacher || teacher.status === 'RESIGNED') {
      throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
    }
    if (!teacher.classinQrKey) {
      throw new ApiError('ClassIn QR code is not set', 404, 'CLASSIN_QR_NOT_SET');
    }
    const paidOrders = await this.courseOrderMapper.listByFilter({
      parentAccountId: actorAccountId,
      status: 'PAID',
      orderKind: 'ONE_ON_ONE',
      limit: 1,
    });
    if (paidOrders.length === 0) {
      throw new ApiError(
        'ClassIn contact unlocks after purchase',
        403,
        'CLASSIN_QR_REQUIRES_PURCHASE'
      );
    }
    return { key: teacher.classinQrKey };
  }

  private computeClosedWeeklySlotKeys(
    previous: SlotsByDayMap | undefined,
    next: SlotsByDayMap
  ): Set<string> {
    const closed = new Set<string>();
    if (!previous) {
      return closed;
    }
    for (const day of WEEKLY_DAY_KEYS) {
      const nextSet = new Set(next[day] ?? []);
      for (const slot of previous[day] ?? []) {
        if (!nextSet.has(slot)) {
          closed.add(`${day}|${slot}`);
        }
      }
    }
    return closed;
  }

  private buildScheduleFromOccupancies(
    occupancies: TeacherSlotOccupancyRecord[]
  ): ScheduleDisplayInput | undefined {
    if (occupancies.length === 0) {
      return undefined;
    }
    const sorted = [...occupancies].sort((a, b) => {
      const dateCmp = a.lessonDate.localeCompare(b.lessonDate);
      return dateCmp !== 0 ? dateCmp : a.slotStartAt.localeCompare(b.slotStartAt);
    });
    const uniqueSlots: Array<{ lessonDate: string; startAt: string; endAt?: string }> = [];
    const seen = new Set<string>();
    for (const occ of sorted) {
      const key = `${occ.lessonDate}|${occ.slotStartAt}|${occ.slotEndAt}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueSlots.push({
          lessonDate: occ.lessonDate,
          startAt: occ.slotStartAt,
          endAt: occ.slotEndAt,
        });
      }
    }
    if (uniqueSlots.length <= 3) {
      return {
        mode: 'SINGLE_OR_FEW',
        slots: uniqueSlots,
      };
    }
    return {
      mode: 'IRREGULAR_MULTI',
      slots: uniqueSlots,
      firstLessonDate: uniqueSlots[0].lessonDate,
      lastLessonDate: uniqueSlots[uniqueSlots.length - 1].lessonDate,
      totalLessons: occupancies.length,
    };
  }

  private async buildWeeklyTemplateCloseNotifications(
    actorAccountId: string,
    teacher: TeacherProfileRecord,
    templateVersion: number,
    _closedSlotCount: number,
    matchingOccupancies: TeacherSlotOccupancyRecord[],
    client: PoolClient
  ): Promise<NotificationDispatchItem[]> {
    const itemsByRecipientKey = new Map<string, NotificationDispatchItem>();
    const monitorAccountCache = new Map<string, string | null>();

    const resolveMonitorAccountId = async (
      monitorProfileId: string | null | undefined
    ): Promise<string | null> => {
      if (!monitorProfileId) {
        return null;
      }
      if (monitorAccountCache.has(monitorProfileId)) {
        return monitorAccountCache.get(monitorProfileId) ?? null;
      }
      const monitor = await this.monitorProfileMapper.findById(monitorProfileId, client);
      const accountId = monitor?.accountId ?? null;
      monitorAccountCache.set(monitorProfileId, accountId);
      return accountId;
    };

    const addRecipientItem = (
      accountId: string | null | undefined,
      businessView: BusinessView,
      context: {
        occupancies: TeacherSlotOccupancyRecord[];
        className?: string;
        student?: StudentDisplayInput;
      }
    ): void => {
      if (!accountId || accountId === actorAccountId) {
        return;
      }
      const recipientKey = `${businessView}_${accountId}`;
      if (itemsByRecipientKey.has(recipientKey)) {
        return;
      }
      const dedupKey = `WEEKLY_TEMPLATE_CLOSE:${teacher.id}:${templateVersion}_${recipientKey}`.slice(
        0,
        96
      );
      const rendered = renderNotificationTemplate({
        templateKey: 'M1B_WEEKLY_TEMPLATE_CONFLICT',
        businessView,
        isGroupClass: Boolean(context.className),
        payload: {
          teacherName: teacher.displayName,
          schedule: this.buildScheduleFromOccupancies(context.occupancies),
          affectedLessonCount: context.occupancies.length,
          className: context.className,
          student: context.student,
        },
      });
      itemsByRecipientKey.set(recipientKey, {
        recipientAccountId: accountId,
        businessView,
        controlledTag: 'CLASS_COLLABORATION',
        cardSurface: 'WARNING_YELLOW',
        titleZh: rendered.titleZh,
        titleEn: rendered.titleEn,
        summaryZh: rendered.summaryZh,
        summaryEn: rendered.summaryEn,
        bodyZh: rendered.bodyZh,
        bodyEn: rendered.bodyEn,
        targetEntityType: 'TEACHER_PROFILE',
        targetEntityId: teacher.id,
        dedupKey,
        sendEmail: false,
      });
    };

    addRecipientItem(teacher.accountId, 'TEACHER', {
      occupancies: matchingOccupancies,
    });

    if (teacher.monitorProfileId) {
      const monitorAccountId = await resolveMonitorAccountId(teacher.monitorProfileId);
      addRecipientItem(monitorAccountId, 'MONITOR', {
        occupancies: matchingOccupancies,
      });
    }

    const timeslotIds = Array.from(
      new Set(
        matchingOccupancies
          .map((occ) => occ.timeslotId)
          .filter((id): id is string => Boolean(id))
      )
    );
    const timeslots =
      timeslotIds.length > 0
        ? (await this.timeslotMapper.findByIds(timeslotIds, client)) ?? []
        : [];
    const timeslotById = new Map(timeslots.map((ts) => [ts.id, ts]));

    const occupanciesByClassId = new Map<string, TeacherSlotOccupancyRecord[]>();
    const occupanciesByStudentId = new Map<string, TeacherSlotOccupancyRecord[]>();

    for (const occ of matchingOccupancies) {
      if (occ.holdClassId) {
        const list = occupanciesByClassId.get(occ.holdClassId) ?? [];
        list.push(occ);
        occupanciesByClassId.set(occ.holdClassId, list);
      } else if (occ.holdStudentProfileId) {
        const list = occupanciesByStudentId.get(occ.holdStudentProfileId) ?? [];
        list.push(occ);
        occupanciesByStudentId.set(occ.holdStudentProfileId, list);
      }

      if (occ.timeslotId) {
        const ts = timeslotById.get(occ.timeslotId);
        if (ts) {
          if (ts.classId) {
            const list = occupanciesByClassId.get(ts.classId) ?? [];
            list.push(occ);
            occupanciesByClassId.set(ts.classId, list);
          } else {
            const studentId = ts.actualStudentProfileId ?? ts.studentProfileId;
            if (studentId) {
              const list = occupanciesByStudentId.get(studentId) ?? [];
              list.push(occ);
              occupanciesByStudentId.set(studentId, list);
            }
          }
        }
      }
    }

    const classDisplayMap =
      this.entityDisplayCacheService && occupanciesByClassId.size > 0
        ? await this.entityDisplayCacheService.getClassDisplayByIds(
            Array.from(occupanciesByClassId.keys())
          )
        : undefined;

    for (const [classId, classOccupancies] of occupanciesByClassId.entries()) {
      const groupClass = await this.classMapper.findById(classId, client);
      if (groupClass?.monitorProfileId) {
        const groupOwnerAccountId = await resolveMonitorAccountId(groupClass.monitorProfileId);
        const className = classDisplayMap?.get(classId)?.className ?? groupClass.name;
        addRecipientItem(groupOwnerAccountId, 'GROUP_MASTER', {
          occupancies: classOccupancies,
          className,
        });
      }
    }

    const studentDisplayMap =
      this.entityDisplayCacheService && occupanciesByStudentId.size > 0
        ? await this.entityDisplayCacheService.getStudentParentDisplayByIds(
            Array.from(occupanciesByStudentId.keys())
          )
        : undefined;

    for (const [studentId, studentOccupancies] of occupanciesByStudentId.entries()) {
      const student = await this.studentProfileMapper.findById(studentId, client);
      if (student?.accountId) {
        const cached = studentDisplayMap?.get(studentId);
        const canonicalEnglishName = cached?.canonicalEnglishName ?? student.nickname;
        const petName = cached?.petName ?? student.realName ?? null;
        addRecipientItem(student.accountId, 'PARENT', {
          occupancies: studentOccupancies,
          student: canonicalEnglishName
            ? { canonicalEnglishName, petName }
            : undefined,
        });
      }
    }

    return Array.from(itemsByRecipientKey.values());
  }

  /**
   * Builds neutral M4 renewal cards for parents holding a fixed 1v1 slot under the teacher
   * within the current cycle. Recipients are deduplicated and the acting account is excluded.
   */
  private async buildPriceChangeNotifications(params: {
    actorAccountId: string;
    teacher: TeacherProfileRecord;
    tierPoints: number;
    tierIcon?: string | null;
    effectiveDate: string;
    scheduled: boolean;
    cycleStartDate: string;
    nextCycleStartDate: string;
    dedupKey: string;
    client: PoolClient;
  }): Promise<NotificationDispatchItem[]> {
    const accountIds = await this.timeslotMapper.listFixedLessonParentAccountIdsByTeacher(
      params.teacher.id,
      params.cycleStartDate,
      params.nextCycleStartDate,
      params.client
    );

    const rendered = renderNotificationTemplate({
      templateKey: params.scheduled
        ? 'M1B_PRICE_CHANGE_SCHEDULED'
        : 'M1B_PRICE_CHANGE_APPLIED',
      businessView: 'PARENT',
      isGroupClass: false,
      payload: {
        teacherName: params.teacher.displayName,
        price: {
          tierPoints: params.tierPoints,
          priceTierIcon: params.tierIcon ?? null,
        },
        effectiveDate: params.effectiveDate,
      },
    });

    const seen = new Set<string>();
    const items: NotificationDispatchItem[] = [];
    for (const accountId of accountIds) {
      if (!accountId || accountId === params.actorAccountId || seen.has(accountId)) {
        continue;
      }
      seen.add(accountId);
      items.push({
        recipientAccountId: accountId,
        businessView: 'PARENT',
        controlledTag: 'RENEWAL_REMINDER',
        cardSurface: 'NEUTRAL',
        titleZh: rendered.titleZh,
        titleEn: rendered.titleEn,
        summaryZh: rendered.summaryZh,
        summaryEn: rendered.summaryEn,
        bodyZh: rendered.bodyZh,
        bodyEn: rendered.bodyEn,
        targetEntityType: 'TEACHER_PROFILE',
        targetEntityId: params.teacher.id,
        dedupKey: params.dedupKey.slice(0, 96),
        sendEmail: false,
      });
    }

    return items;
  }

  /**
   * Updates a teacher's weekly availability template using optimistic locking (`409 STALE_DATA_CONFLICT`),
   * future occupancy conflict detection (`409 WEEKLY_TEMPLATE_CONFLICTS`), and M4 notifications.
   */
  async updateWeeklyTemplate(
    actorAccountId: string,
    teacherId: string,
    slotsByDay: SlotsByDayMap,
    expectedVersion: number,
    traceId?: string,
    options?: { confirmConflicts?: boolean }
  ): Promise<TeacherWeeklyTemplateRecord> {
    const parsed = UpdateTeacherWeeklyTemplateSchema.safeParse({
      slotsByDay,
      expectedVersion,
      confirmConflicts: options?.confirmConflicts ?? false,
    });
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const txResult = await this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findById(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status === 'RESIGNED') {
        throw new ApiError(
          'Resigned teacher profile is read-only',
          409,
          'TEACHER_RESIGNED_READONLY'
        );
      }

      const previousTemplate = await this.teacherWeeklyTemplateMapper.findByTeacherId(
        teacherId,
        client
      );
      const closedSlotKeys = this.computeClosedWeeklySlotKeys(
        previousTemplate?.slotsByDay,
        parsed.data.slotsByDay
      );

      let matchingOccupancies: TeacherSlotOccupancyRecord[] = [];
      if (closedSlotKeys.size > 0) {
        const todayUtc8 = formatUtc8Date(this.now());
        const futureOccupancies =
          (await this.teacherSlotOccupancyMapper.findByTeacherInRange(
            teacherId,
            todayUtc8,
            '2099-12-31',
            client
          )) ?? [];

        matchingOccupancies = futureOccupancies.filter((occ) => {
          if (
            occ.occupancyKind !== 'LESSON_PRIMARY' &&
            occ.occupancyKind !== 'LESSON_SUB_COVER' &&
            occ.occupancyKind !== 'RENEWAL_HOLD'
          ) {
            return false;
          }
          const weekday = getIsoWeekdayFromDateOnly(occ.lessonDate);
          if (!weekday) {
            return false;
          }
          return closedSlotKeys.has(`${weekday}|${occ.slotStartAt.slice(0, 5)}`);
        });

        if (matchingOccupancies.length > 0 && !parsed.data.confirmConflicts) {
          throw new ApiError(
            'Closed slots have existing future lessons or holds',
            409,
            'WEEKLY_TEMPLATE_CONFLICTS',
            {
              conflictCount: matchingOccupancies.length,
              closedSlotCount: closedSlotKeys.size,
            }
          );
        }
      }

      const updated = await this.teacherWeeklyTemplateMapper.upsertOptimistic(
        teacherId,
        parsed.data.slotsByDay,
        parsed.data.expectedVersion,
        actorAccountId,
        client
      );
      if (!updated) {
        throw new ApiError(
          'Teacher weekly template was modified by another request',
          409,
          'STALE_DATA_CONFLICT'
        );
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'TEACHER_WEEKLY_TEMPLATE_UPDATED',
          targetType: 'teacher_weekly_template',
          targetId: updated.id,
          beforeState: { version: parsed.data.expectedVersion },
          afterState: { version: updated.version, teacherProfileId: teacherId },
          traceId: traceId ?? null,
        },
        client
      );

      let dispatchHandle: PreparedDispatchHandle | null = null;
      if (matchingOccupancies.length > 0 && this.m4NotificationPort?.isReady()) {
        const items = await this.buildWeeklyTemplateCloseNotifications(
          actorAccountId,
          teacher,
          updated.version,
          closedSlotKeys.size,
          matchingOccupancies,
          client
        );
        if (items.length > 0) {
          dispatchHandle = await this.m4NotificationPort.enqueueInTx(client, items);
        }
      }

      return { updated, dispatchHandle };
    });

    if (txResult.dispatchHandle && this.m4NotificationPort?.isReady()) {
      await this.m4NotificationPort.flushPostCommit(txResult.dispatchHandle);
    }

    return txResult.updated;
  }

  /**
   * Immediately updates a teacher's price tier and cancels any PENDING scheduled price change.
   * Parent renewal notifications are enqueued in-transaction and flushed post-commit.
   */
  async updateImmediatePrice(
    actorAccountId: string,
    teacherId: string,
    toPriceTierId: string,
    reason?: string,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const txResult = await this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status === 'RESIGNED') {
        throw new ApiError('Cannot update price for a resigned teacher', 409, 'TEACHER_RESIGNED');
      }
      if (teacher.status === 'INACTIVE') {
        throw new ApiError(
          'Operation is not allowed for an inactive teacher',
          409,
          'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED'
        );
      }
      if (toPriceTierId === teacher.currentPriceTierId) {
        throw new ApiError(
          'Requested price tier is already the teacher current price tier',
          409,
          'PRICE_UNCHANGED'
        );
      }

      const tier = await this.priceTierMapper.findById(toPriceTierId, client);
      if (!tier) {
        throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
      }
      if (tier.status !== 'ACTIVE') {
        throw new ApiError('Price tier is disabled', 409, 'PRICE_TIER_DISABLED');
      }

      const cancelledSchedule = await this.teacherPriceScheduleMapper.cancelPending(
        teacherId,
        'CANCELLED_BY_IMMEDIATE',
        actorAccountId,
        client
      );

      const updated = await this.teacherProfileMapper.update(
        teacherId,
        { currentPriceTierId: toPriceTierId },
        client
      );
      if (!updated) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'TEACHER_PRICE_UPDATED_IMMEDIATE',
          targetType: 'teacher_profile',
          targetId: teacherId,
          beforeState: {
            currentPriceTierId: teacher.currentPriceTierId,
            cancelledPendingScheduleId: cancelledSchedule?.id ?? null,
          },
          afterState: {
            currentPriceTierId: toPriceTierId,
            ...(reason?.trim() ? { reason: reason.trim() } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      let dispatchHandle: PreparedDispatchHandle | null = null;
      if (this.m4NotificationPort?.isReady()) {
        const nowMs = this.now();
        const rawAnchorConfig = await this.systemConfigService.getConfigValue(
          GLOBAL_CYCLE_ANCHOR_CONFIG_KEY
        );
        const anchorMonday = extractAnchorMonday(rawAnchorConfig);
        const cycleMeta = CycleAnchorCalculator.calculateCycle(anchorMonday, nowMs);
        const items = await this.buildPriceChangeNotifications({
          actorAccountId,
          teacher,
          tierPoints: tier.points,
          tierIcon: tier.icon ?? null,
          effectiveDate: formatUtc8Date(nowMs),
          scheduled: false,
          cycleStartDate: cycleMeta.cycleStartDate,
          nextCycleStartDate: cycleMeta.nextCycleStartDate,
          dedupKey: `TEACHER_PRICE_IMMEDIATE:${teacherId}:${updated.updatedAt.getTime()}`,
          client,
        });
        if (items.length > 0) {
          dispatchHandle = await this.m4NotificationPort.enqueueInTx(client, items);
        }
      }

      return { updated, dispatchHandle };
    });

    if (txResult.dispatchHandle && this.m4NotificationPort?.isReady()) {
      await this.m4NotificationPort.flushPostCommit(txResult.dispatchHandle);
    }

    return txResult.updated;
  }

  /**
   * Schedules a price tier change for the next 4-week cycle start Monday.
   * Enforces at most 1 PENDING schedule per teacher and closes writes after the current
   * cycle's week-4 Monday 08:30:00 UTC+8 cutoff. Parent notices are flushed post-commit.
   */
  async scheduleNextCyclePrice(
    actorAccountId: string,
    teacherId: string,
    toPriceTierId: string,
    reason?: string,
    traceId?: string,
    confirmOverwrite?: boolean
  ): Promise<TeacherPriceScheduleRecord> {
    const nowMs = this.now();
    const rawAnchorConfig = await this.systemConfigService.getConfigValue(
      GLOBAL_CYCLE_ANCHOR_CONFIG_KEY
    );
    const anchorMonday = extractAnchorMonday(rawAnchorConfig);
    const cycleMeta = CycleAnchorCalculator.calculateCycle(anchorMonday, nowMs);
    const cutoff = CycleAnchorCalculator.getNextCyclePriceCutoff(anchorMonday, nowMs);

    const txResult = await this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status === 'RESIGNED') {
        throw new ApiError('Cannot schedule price for a resigned teacher', 409, 'TEACHER_RESIGNED');
      }
      if (teacher.status === 'INACTIVE') {
        throw new ApiError(
          'Operation is not allowed for an inactive teacher',
          409,
          'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED'
        );
      }
      if (!teacher.currentPriceTierId) {
        throw new ApiError(
          'Teacher does not have a current price tier set',
          400,
          'TEACHER_NO_CURRENT_PRICE_TIER'
        );
      }
      if (toPriceTierId === teacher.currentPriceTierId) {
        throw new ApiError(
          'Requested price tier is already the teacher current price tier',
          409,
          'PRICE_UNCHANGED'
        );
      }

      const tier = await this.priceTierMapper.findById(toPriceTierId, client);
      if (!tier) {
        throw new ApiError('Price tier not found', 404, 'PRICE_TIER_NOT_FOUND');
      }
      if (tier.status !== 'ACTIVE') {
        throw new ApiError('Price tier is disabled', 409, 'PRICE_TIER_DISABLED');
      }

      const existingPending = await this.teacherPriceScheduleMapper.findPendingByTeacherId(
        teacherId,
        client
      );
      if (existingPending && !confirmOverwrite) {
        throw new ApiError(
          'A pending price schedule already exists for this teacher',
          409,
          'PENDING_PRICE_SCHEDULE_EXISTS'
        );
      }

      if (
        existingPending &&
        confirmOverwrite === true &&
        existingPending.toPriceTierId === toPriceTierId
      ) {
        throw new ApiError(
          'Requested price tier already matches the pending price schedule',
          409,
          'PRICE_UNCHANGED'
        );
      }

      if (!CycleAnchorCalculator.isNextCyclePriceScheduleOpen(anchorMonday, nowMs)) {
        throw new ApiError(
          'The next-cycle price schedule window has closed',
          409,
          'PRICE_SCHEDULE_CUTOFF_PASSED',
          {
            cutoffAt: cutoff.cutoffAt.toISOString(),
            nextCycleStartDate: cycleMeta.nextCycleStartDate,
          }
        );
      }

      if (existingPending && confirmOverwrite === true) {
        await this.teacherPriceScheduleMapper.cancelPending(
          teacherId,
          'CANCELLED_MANUAL',
          actorAccountId,
          client
        );
      }

      const schedule = await this.teacherPriceScheduleMapper.createPending(
        {
          teacherProfileId: teacherId,
          fromPriceTierId: teacher.currentPriceTierId,
          toPriceTierId,
          effectiveDate: cycleMeta.nextCycleStartDate,
          createdBy: actorAccountId,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'TEACHER_PRICE_SCHEDULED',
          targetType: 'teacher_price_schedule',
          targetId: schedule.id,
          beforeState: {
            currentPriceTierId: teacher.currentPriceTierId,
            ...(existingPending
              ? {
                  overwrittenScheduleId: existingPending.id,
                  previousToPriceTierId: existingPending.toPriceTierId,
                }
              : {}),
          },
          afterState: {
            toPriceTierId,
            effectiveDate: schedule.effectiveDate,
            ...(reason?.trim() ? { reason: reason.trim() } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      let dispatchHandle: PreparedDispatchHandle | null = null;
      if (this.m4NotificationPort?.isReady()) {
        const items = await this.buildPriceChangeNotifications({
          actorAccountId,
          teacher,
          tierPoints: tier.points,
          tierIcon: tier.icon ?? null,
          effectiveDate: schedule.effectiveDate,
          scheduled: true,
          cycleStartDate: cycleMeta.cycleStartDate,
          nextCycleStartDate: cycleMeta.nextCycleStartDate,
          dedupKey: `TEACHER_PRICE_SCHEDULED:${teacherId}:${schedule.id}`,
          client,
        });
        if (items.length > 0) {
          dispatchHandle = await this.m4NotificationPort.enqueueInTx(client, items);
        }
      }

      return { schedule, dispatchHandle };
    });

    if (txResult.dispatchHandle && this.m4NotificationPort?.isReady()) {
      await this.m4NotificationPort.flushPostCommit(txResult.dispatchHandle);
    }

    return txResult.schedule;
  }

  /**
   * Manually cancels a teacher's PENDING next-cycle price schedule (`CANCELLED_MANUAL`).
   * Resigned teachers cannot have schedules cancelled; audit only, no notification.
   */
  async cancelScheduledPrice(
    actorAccountId: string,
    teacherId: string,
    reason?: string,
    traceId?: string
  ): Promise<TeacherPriceScheduleRecord> {
    const normalizedReason = reason?.trim() ? reason.trim() : undefined;

    return this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status === 'RESIGNED') {
        throw new ApiError('Cannot cancel price schedule for a resigned teacher', 409, 'TEACHER_RESIGNED');
      }

      const pending = await this.teacherPriceScheduleMapper.findPendingByTeacherId(
        teacherId,
        client
      );
      if (!pending) {
        throw new ApiError(
          'No pending price schedule exists for this teacher',
          404,
          'NO_PENDING_PRICE_SCHEDULE'
        );
      }

      const cancelled = await this.teacherPriceScheduleMapper.cancelPending(
        teacherId,
        'CANCELLED_MANUAL',
        actorAccountId,
        client
      );
      if (!cancelled) {
        throw new ApiError(
          'No pending price schedule exists for this teacher',
          404,
          'NO_PENDING_PRICE_SCHEDULE'
        );
      }

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: 'TEACHER_PRICE_SCHEDULE_CANCELLED',
          targetType: 'teacher_price_schedule',
          targetId: cancelled.id,
          beforeState: {
            status: pending.status,
            toPriceTierId: pending.toPriceTierId,
            effectiveDate: pending.effectiveDate,
          },
          afterState: {
            status: 'CANCELLED_MANUAL',
            ...(normalizedReason ? { reason: normalizedReason } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return cancelled;
    });
  }

  /**
   * Schedules a teacher's resignation (immediate RESIGNED when D = today, otherwise RESIGNING),
   * cancelling any PENDING price schedule. Fail-Closed if StaffLifecycleGuardPort is not ready.
   */
  async scheduleResignation(
    actorAccountId: string,
    teacherId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const parsed = TeacherResignationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const nowMs = this.now();
    const dateWindow = resolveResignationDateWindow(nowMs);
    assertResignationDateWithinWindow(parsed.data.resignationDate, dateWindow);

    if (!this.staffLifecycleGuardPort.isReady()) {
      throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    const resignationDate = parsed.data.resignationDate;
    const immediate = resignationDate === dateWindow.todayUtc8;

    const result = await this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status === 'RESIGNED') {
        throw new ApiError('Teacher is already resigned', 409, 'TEACHER_ALREADY_RESIGNED');
      }
      if (teacher.status === 'INACTIVE') {
        throw new ApiError(
          'Operation is not allowed for an inactive teacher',
          409,
          'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED'
        );
      }

      const hasBlocking = await this.staffLifecycleGuardPort.hasBlockingAssetsForTeacherResign(
        teacherId,
        client,
        resignationDate
      );
      if (hasBlocking) {
        throw new ApiError(
          'Teacher has blocking active classes or settlements',
          409,
          'TEACHER_HAS_BLOCKING_ASSETS'
        );
      }

      const cancelledSchedule = await this.teacherPriceScheduleMapper.cancelPending(
        teacherId,
        'CANCELLED_BY_RESIGN',
        actorAccountId,
        client
      );

      const resignedAt = immediate ? new Date(nowMs) : undefined;
      const updated = await this.teacherProfileMapper.update(
        teacherId,
        {
          status: immediate ? 'RESIGNED' : 'RESIGNING',
          ...(resignedAt ? { resignedAt } : {}),
          resignationDate,
          resignationSetBy: actorAccountId,
          resignationSetAt: new Date(nowMs),
        },
        client
      );
      if (!updated) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }

      const triggerSource = immediate
        ? 'TEACHER_RESIGNATION_IMMEDIATE'
        : 'TEACHER_RESIGNATION_SCHEDULED';
      const toStatus = immediate ? 'RESIGNED' : 'RESIGNING';

      await this.staffStatusLogMapper.append(
        {
          entityType: 'TEACHER',
          entityId: teacherId,
          fromStatus: teacher.status,
          toStatus,
          triggerSource,
          actorAccountId,
          reason: truncateStatusLogReason(parsed.data.reason),
          metadata: {
            resignationDate,
            cancelledPriceScheduleId: cancelledSchedule?.id ?? null,
            ...(immediate ? { resignedBy: actorAccountId } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: triggerSource,
          targetType: 'teacher_profile',
          targetId: teacherId,
          beforeState: {
            status: teacher.status,
            resignationDate: teacher.resignationDate,
          },
          afterState: {
            status: updated.status,
            resignationDate: updated.resignationDate,
            ...(resignedAt ? { resignedAt, resignedBy: actorAccountId } : {}),
            ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return { updated, accountId: teacher.accountId };
    });

    if (immediate && result.accountId && this.staffRoleInvalidationPort) {
      try {
        await this.staffRoleInvalidationPort.invalidateAccounts([result.accountId]);
      } catch (err: unknown) {
        console.warn({
          event: 'STAFF_ROLE_INVALIDATION_FAILED',
          accountId: result.accountId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return result.updated;
  }

  /**
   * Modifies a RESIGNING teacher's effective resignation date after re-running the asset guard.
   * A new date of today completes the resignation immediately.
   */
  async rescheduleResignation(
    actorAccountId: string,
    teacherId: string,
    rawInput: unknown,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const parsed = TeacherResignationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ApiError('Validation failed', 400, 'VALIDATION_FAILED', parsed.error.flatten());
    }

    const nowMs = this.now();
    const dateWindow = resolveResignationDateWindow(nowMs);
    assertResignationDateWithinWindow(parsed.data.resignationDate, dateWindow);

    if (!this.staffLifecycleGuardPort.isReady()) {
      throw new ApiError('Staff lifecycle guard is not ready', 503, 'GUARD_NOT_READY');
    }

    const resignationDate = parsed.data.resignationDate;
    const immediate = resignationDate === dateWindow.todayUtc8;

    const result = await this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status === 'RESIGNED') {
        throw new ApiError('Teacher is already resigned', 409, 'TEACHER_ALREADY_RESIGNED');
      }
      if (teacher.status === 'INACTIVE') {
        throw new ApiError(
          'Operation is not allowed for an inactive teacher',
          409,
          'TEACHER_INACTIVE_OPERATION_NOT_ALLOWED'
        );
      }
      if (teacher.status !== 'RESIGNING') {
        throw new ApiError(
          'Teacher is not in a resigning state',
          409,
          'TEACHER_NOT_RESIGNING'
        );
      }

      const hasBlocking = await this.staffLifecycleGuardPort.hasBlockingAssetsForTeacherResign(
        teacherId,
        client,
        resignationDate
      );
      if (hasBlocking) {
        throw new ApiError(
          'Teacher has blocking active classes or settlements',
          409,
          'TEACHER_HAS_BLOCKING_ASSETS'
        );
      }

      const cancelledSchedule = await this.teacherPriceScheduleMapper.cancelPending(
        teacherId,
        'CANCELLED_BY_RESIGN',
        actorAccountId,
        client
      );

      const resignedAt = immediate ? new Date(nowMs) : undefined;
      const updated = await this.teacherProfileMapper.update(
        teacherId,
        {
          status: immediate ? 'RESIGNED' : 'RESIGNING',
          ...(resignedAt ? { resignedAt } : {}),
          resignationDate,
          resignationSetBy: actorAccountId,
          resignationSetAt: new Date(nowMs),
        },
        client
      );
      if (!updated) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }

      const toStatus = immediate ? 'RESIGNED' : 'RESIGNING';
      const triggerSource = 'TEACHER_RESIGNATION_RESCHEDULED';

      await this.staffStatusLogMapper.append(
        {
          entityType: 'TEACHER',
          entityId: teacherId,
          fromStatus: 'RESIGNING',
          toStatus,
          triggerSource,
          actorAccountId,
          reason: truncateStatusLogReason(parsed.data.reason),
          metadata: {
            previousResignationDate: teacher.resignationDate,
            resignationDate,
            cancelledPriceScheduleId: cancelledSchedule?.id ?? null,
            ...(immediate ? { resignedBy: actorAccountId } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: triggerSource,
          targetType: 'teacher_profile',
          targetId: teacherId,
          beforeState: {
            status: teacher.status,
            resignationDate: teacher.resignationDate,
          },
          afterState: {
            status: updated.status,
            resignationDate: updated.resignationDate,
            ...(resignedAt ? { resignedAt, resignedBy: actorAccountId } : {}),
            ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return { updated, accountId: teacher.accountId };
    });

    if (immediate && result.accountId && this.staffRoleInvalidationPort) {
      try {
        await this.staffRoleInvalidationPort.invalidateAccounts([result.accountId]);
      } catch (err: unknown) {
        console.warn({
          event: 'STAFF_ROLE_INVALIDATION_FAILED',
          accountId: result.accountId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return result.updated;
  }

  /**
   * Cancels a pending resignation, returning the teacher to ACTIVE and clearing the scheduled date.
   */
  async cancelResignation(
    actorAccountId: string,
    teacherId: string,
    reason?: string,
    traceId?: string
  ): Promise<TeacherProfileRecord> {
    const normalizedReason = reason?.trim() ? reason.trim() : undefined;

    return this.runTx(async (client) => {
      const teacher = await this.teacherProfileMapper.findByIdForUpdate(teacherId, client);
      if (!teacher) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }
      if (teacher.status !== 'RESIGNING') {
        throw new ApiError(
          'Teacher is not in a resigning state',
          409,
          'TEACHER_NOT_RESIGNING'
        );
      }

      const updated = await this.teacherProfileMapper.update(
        teacherId,
        {
          status: 'ACTIVE',
          resignationDate: null,
          resignationSetBy: null,
          resignationSetAt: null,
        },
        client
      );
      if (!updated) {
        throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
      }

      const triggerSource = 'TEACHER_RESIGNATION_CANCELLED';

      await this.staffStatusLogMapper.append(
        {
          entityType: 'TEACHER',
          entityId: teacherId,
          fromStatus: 'RESIGNING',
          toStatus: 'ACTIVE',
          triggerSource,
          actorAccountId,
          reason: truncateStatusLogReason(normalizedReason),
          metadata: { previousResignationDate: teacher.resignationDate },
          traceId: traceId ?? null,
        },
        client
      );

      await this.auditLogMapper.append(
        {
          actorAccountId,
          module: 'M1B',
          action: triggerSource,
          targetType: 'teacher_profile',
          targetId: teacherId,
          beforeState: {
            status: teacher.status,
            resignationDate: teacher.resignationDate,
          },
          afterState: {
            status: updated.status,
            resignationDate: updated.resignationDate,
            ...(normalizedReason ? { reason: normalizedReason } : {}),
          },
          traceId: traceId ?? null,
        },
        client
      );

      return updated;
    });
  }

  /**
   * Daily batch job: applies due PENDING price schedules and transitions due RESIGNING teachers to RESIGNED.
   * Skips resignation transitions with a warning if StaffLifecycleGuardPort is not ready.
   */
  async runDailyResignationAndPriceBatch(
    todayUtc8Date?: string
  ): Promise<DailyTeacherBatchResult> {
    const targetDate = todayUtc8Date ?? formatUtc8Date(this.now());
    const warnings: string[] = [];
    let appliedSchedulesCount = 0;
    let resignedTeachersCount = 0;
    let skippedResignationsDueToGuard = false;

    const dueSchedules = await this.teacherPriceScheduleMapper.findDuePendingSchedules(targetDate);
    for (const schedule of dueSchedules) {
      const applied = await this.runTx(async (client) => {
        const teacher = await this.teacherProfileMapper.findByIdForUpdate(
          schedule.teacherProfileId,
          client
        );
        if (!teacher || teacher.status === 'RESIGNED') {
          return false;
        }

        await this.teacherProfileMapper.update(
          teacher.id,
          { currentPriceTierId: schedule.toPriceTierId },
          client
        );
        const marked = await this.teacherPriceScheduleMapper.markApplied(schedule.id, client);
        if (!marked) {
          return false;
        }

        await this.auditLogMapper.append(
          {
            actorAccountId: 'system',
            module: 'M1B',
            action: 'TEACHER_PRICE_SCHEDULE_APPLIED',
            targetType: 'teacher_price_schedule',
            targetId: schedule.id,
            beforeState: { currentPriceTierId: teacher.currentPriceTierId },
            afterState: { currentPriceTierId: schedule.toPriceTierId, effectiveDate: targetDate },
            traceId: null,
          },
          client
        );

        return true;
      });

      if (applied) {
        appliedSchedulesCount += 1;
      }
    }

    if (!this.staffLifecycleGuardPort.isReady()) {
      skippedResignationsDueToGuard = true;
      warnings.push(
        'StaffLifecycleGuardPort is not ready; skipped RESIGNING -> RESIGNED batch transitions'
      );
      return {
        todayUtc8Date: targetDate,
        appliedSchedulesCount,
        resignedTeachersCount,
        skippedResignationsDueToGuard,
        warnings,
      };
    }

    const dueTeachers = await this.teacherProfileMapper.findResigningDueByDate(targetDate);
    const invalidatedAccountIds: string[] = [];

    for (const dueTeacher of dueTeachers) {
      const accountIdToInvalidate = await this.runTx(async (client) => {
        const locked = await this.teacherProfileMapper.findByIdForUpdate(dueTeacher.id, client);
        if (!locked || locked.status !== 'RESIGNING') {
          return null;
        }

        const hasBlocking = await this.staffLifecycleGuardPort.hasBlockingAssetsForTeacherResign(
          locked.id,
          client,
          locked.resignationDate ?? undefined
        );
        if (hasBlocking) {
          warnings.push(`Skipped resignation for teacher ${locked.id} due to blocking assets`);
          return null;
        }

        const updated = await this.teacherProfileMapper.update(
          locked.id,
          {
            status: 'RESIGNED',
            resignedAt: new Date(this.now()),
          },
          client
        );
        if (!updated) {
          return null;
        }

        const cancelledSchedule = await this.teacherPriceScheduleMapper.cancelPending(
          locked.id,
          'CANCELLED_BY_RESIGN',
          'system',
          client
        );

        await this.staffStatusLogMapper.append(
          {
            entityType: 'TEACHER',
            entityId: locked.id,
            fromStatus: 'RESIGNING',
            toStatus: 'RESIGNED',
            triggerSource: 'DAILY_RESIGNATION_BATCH',
            actorAccountId: 'system',
            metadata: {
              targetDate,
              ...(cancelledSchedule
                ? {
                    cancelledPriceScheduleId: cancelledSchedule.id,
                    cancelledPriceScheduleStatus: cancelledSchedule.status,
                  }
                : {}),
            },
            traceId: null,
          },
          client
        );

        await this.auditLogMapper.append(
          {
            actorAccountId: 'system',
            module: 'M1B',
            action: 'TEACHER_RESIGNATION_COMPLETED',
            targetType: 'teacher_profile',
            targetId: locked.id,
            beforeState: { status: 'RESIGNING' },
            afterState: {
              status: 'RESIGNED',
              targetDate,
              ...(cancelledSchedule
                ? {
                    cancelledPriceScheduleId: cancelledSchedule.id,
                    cancelledPriceScheduleStatus: cancelledSchedule.status,
                  }
                : {}),
            },
            traceId: null,
          },
          client
        );

        return locked.accountId;
      });

      if (accountIdToInvalidate !== null) {
        resignedTeachersCount += 1;
        if (accountIdToInvalidate) {
          invalidatedAccountIds.push(accountIdToInvalidate);
        }
      } else if (dueTeacher.accountId === null) {
        // Count unbound teachers that transitioned cleanly as well
        const refreshed = await this.teacherProfileMapper.findById(dueTeacher.id);
        if (refreshed?.status === 'RESIGNED') {
          resignedTeachersCount += 1;
        }
      }
    }

    if (invalidatedAccountIds.length > 0 && this.staffRoleInvalidationPort) {
      await this.staffRoleInvalidationPort.invalidateAccounts(invalidatedAccountIds);
    }

    return {
      todayUtc8Date: targetDate,
      appliedSchedulesCount,
      resignedTeachersCount,
      skippedResignationsDueToGuard,
      warnings,
    };
  }

  /**
   * TeacherPricingQueryPort: returns current price points for a single teacher.
   */
  async getCurrentPricePoints(teacherId: string, client?: PoolClient): Promise<number | null> {
    const teacher = await this.teacherProfileMapper.findById(teacherId, client);
    if (!teacher || !teacher.currentPriceTierId) {
      return null;
    }

    const tier = await this.priceTierMapper.findById(teacher.currentPriceTierId, client);
    return tier ? tier.points : null;
  }

  /**
   * TeacherPricingQueryPort: batch-reads current price points for multiple teachers.
   */
  async getBatchPricePoints(
    teacherIds: string[],
    client?: PoolClient
  ): Promise<Map<string, number | null>> {
    const result = new Map<string, number | null>();
    if (teacherIds.length === 0) {
      return result;
    }

    const uniqueIds = Array.from(new Set(teacherIds));
    const tiers = await this.priceTierMapper.listAll(client);
    const tierPointsById = new Map<string, number>();
    for (const tier of tiers) {
      tierPointsById.set(tier.id, tier.points);
    }

    for (const teacherId of uniqueIds) {
      const teacher = await this.teacherProfileMapper.findById(teacherId, client);
      if (!teacher || !teacher.currentPriceTierId) {
        result.set(teacherId, null);
        continue;
      }
      result.set(teacherId, tierPointsById.get(teacher.currentPriceTierId) ?? null);
    }

    return result;
  }

  /**
   * TeacherEffectivePricingPort: returns the effective price tier on a target UTC+8 date.
   * A pending price schedule wins when its effectiveDate has arrived (YYYY-MM-DD
   * lexicographic comparison); otherwise the teacher's current tier applies.
   */
  async getEffectiveTierOnDate(
    teacherId: string,
    targetDateUtc8: string,
    client?: PoolClient
  ): Promise<{ priceTierId: string | null; pricePoints: number | null }> {
    const teacher = await this.teacherProfileMapper.findById(teacherId, client);
    if (!teacher) {
      return { priceTierId: null, pricePoints: null };
    }

    const pending = await this.teacherPriceScheduleMapper.findPendingByTeacherId(teacherId, client);
    const tierId =
      pending && pending.effectiveDate <= targetDateUtc8
        ? pending.toPriceTierId
        : teacher.currentPriceTierId;

    if (!tierId) {
      return { priceTierId: null, pricePoints: null };
    }

    const tier = await this.priceTierMapper.findById(tierId, client);
    return {
      priceTierId: tierId,
      pricePoints: tier ? tier.points : null,
    };
  }

  /**
   * TeacherAvailabilityQueryPort: returns a teacher's weekly availability template.
   */
  async getWeeklyTemplate(teacherId: string, client?: PoolClient): Promise<SlotsByDayMap> {
    const record = await this.teacherWeeklyTemplateMapper.findByTeacherId(teacherId, client);
    return record ? record.slotsByDay : createEmptySlotsByDay();
  }

  /**
   * Aggregates masked account emails for staff teacher list projections in a single batch call.
   * `emailPlaintext` is only populated when `includePlaintext` is true and the account email
   * is non-empty; otherwise it is `null`. Missing port, missing account, or a failing batch
   * degrades both email fields to `null`.
   */
  private async attachEmailProjection<T extends { accountId: string | null }>(
    records: T[],
    includePlaintext: boolean
  ): Promise<Array<T & { emailMasked: string | null; emailPlaintext: string | null }>> {
    const accountIds = Array.from(
      new Set(
        records
          .map((record) => record.accountId)
          .filter((accountId): accountId is string => Boolean(accountId))
      )
    );

    let accounts = new Map<string, AuthAccountSummary>();
    if (accountIds.length > 0 && this.accountLookupPort) {
      try {
        accounts = await this.accountLookupPort.findByIds(accountIds);
      } catch {
        accounts = new Map();
      }
    }

    return records.map((record) => {
      const account = record.accountId ? accounts.get(record.accountId) : undefined;
      return {
        ...record,
        emailMasked: account ? maskEmailAddress(account.email) : null,
        emailPlaintext:
          includePlaintext && account && account.email && account.email.trim()
            ? account.email
            : null,
      };
    });
  }

  private buildPendingPriceScheduleSummary(
    schedule: TeacherPriceScheduleRecord,
    targetTier?: { points: number; icon: string; labelZh: string; labelEn: string } | null
  ): PendingTeacherPriceScheduleSummary {
    return {
      id: schedule.id,
      toPriceTierId: schedule.toPriceTierId,
      toPriceTierPoints: targetTier ? targetTier.points : null,
      toPriceTierIcon: targetTier ? targetTier.icon : null,
      toPriceTierLabelZh: targetTier ? targetTier.labelZh : null,
      toPriceTierLabelEn: targetTier ? targetTier.labelEn : null,
      effectiveDate: schedule.effectiveDate,
    };
  }

  /**
   * Lists all non-deleted teachers with monitor and price tier details (Admin view),
   * enriched with server-side masked account emails and optionally plaintext emails.
   */
  async listAdminTeachers(
    options: { client?: PoolClient; includePlaintextEmail?: boolean } = {}
  ): Promise<StaffTeacherListItemDto[]> {
    const client = options.client;
    const records = await this.teacherProfileMapper.findAllWithDetails(client);
    const enriched = await this.attachEmailProjection(
      records,
      options.includePlaintextEmail === true
    );
    const pendingSchedules = (await this.teacherPriceScheduleMapper.findAllPending(client)) ?? [];

    if (pendingSchedules.length === 0) {
      return enriched.map((item) => ({
        ...item,
        pendingPriceSchedule: null,
      }));
    }

    const tiers = (await this.priceTierMapper.listAll(client)) ?? [];
    const tierById = new Map(tiers.map((tier) => [tier.id, tier]));
    const pendingByTeacherId = new Map<string, PendingTeacherPriceScheduleSummary>();

    for (const schedule of pendingSchedules) {
      if (pendingByTeacherId.has(schedule.teacherProfileId)) {
        continue;
      }
      pendingByTeacherId.set(
        schedule.teacherProfileId,
        this.buildPendingPriceScheduleSummary(schedule, tierById.get(schedule.toPriceTierId))
      );
    }

    return enriched.map((item) => ({
      ...item,
      pendingPriceSchedule: pendingByTeacherId.get(item.id) ?? null,
    }));
  }

  /**
   * Retrieves a single non-deleted teacher with monitor and price tier details (Admin view),
   * matching the projection returned by `listAdminTeachers`.
   */
  async getAdminTeacherById(
    teacherProfileId: string,
    options: { client?: PoolClient; includePlaintextEmail?: boolean } = {}
  ): Promise<StaffTeacherListItemDto> {
    const client = options.client;
    const record = await this.teacherProfileMapper.findByIdWithDetails(teacherProfileId, client);
    if (!record) {
      throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
    }

    const [enriched] = await this.attachEmailProjection(
      [record],
      options.includePlaintextEmail === true
    );

    const pendingSchedule = await this.teacherPriceScheduleMapper.findPendingByTeacherId(
      teacherProfileId,
      client
    );
    let pendingPriceSchedule: PendingTeacherPriceScheduleSummary | null = null;
    if (pendingSchedule) {
      const targetTier = await this.priceTierMapper.findById(
        pendingSchedule.toPriceTierId,
        client
      );
      pendingPriceSchedule = this.buildPendingPriceScheduleSummary(pendingSchedule, targetTier);
    }

    return {
      ...enriched,
      pendingPriceSchedule,
    };
  }

  /**
   * Lists non-deleted teacher profiles assigned to a given monitor,
   * enriched with server-side masked account emails.
   */
  async listMonitorTeachers(
    monitorProfileId: string,
    client?: PoolClient
  ): Promise<MonitorTeacherListItemDto[]> {
    const records = await this.teacherProfileMapper.findByMonitorProfileId(
      monitorProfileId,
      client
    );
    const enriched = await this.attachEmailProjection(records, false);
    return enriched.map((item) => {
      const { emailPlaintext: _ignoredPlaintext, ...rest } = item;
      return rest;
    });
  }

  /**
   * Retrieves a single non-deleted teacher profile owned by the specified monitor,
   * returning 404 if missing and 403 if assigned to another monitor.
   */
  async getMonitorTeacherById(
    monitorProfileId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<MonitorTeacherListItemDto> {
    const existing = await this.teacherProfileMapper.findById(teacherProfileId, client);
    if (!existing) {
      throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
    }
    if (existing.monitorProfileId !== monitorProfileId) {
      throw new ApiError(
        'Cannot access a teacher not assigned to your monitor profile',
        403,
        'FORBIDDEN'
      );
    }
    const [enriched] = await this.attachEmailProjection([existing], false);
    const { emailPlaintext: _ignoredPlaintext, ...rest } = enriched;
    return rest;
  }

  /**
   * Ensures a teacher exists and is assigned to the specified monitor profile (`404` / `403`).
   */
  async assertMonitorOwnsTeacher(
    monitorProfileId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<TeacherProfileRecord> {
    const existing = await this.teacherProfileMapper.findById(teacherProfileId, client);
    if (!existing) {
      throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
    }
    if (existing.monitorProfileId !== monitorProfileId) {
      throw new ApiError(
        'Cannot modify a teacher not assigned to your monitor profile',
        403,
        'FORBIDDEN'
      );
    }
    return existing;
  }

  /**
   * Ensures a monitor is active for write and owns the target teacher profile.
   */
  async assertMonitorCanEditTeacher(
    monitorProfileId: string,
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<TeacherProfileRecord> {
    await this.assertMonitorActiveForWrite(monitorProfileId, client);
    return this.assertMonitorOwnsTeacher(monitorProfileId, teacherProfileId, client);
  }

  /**
   * Returns a teacher's full weekly availability template record (or an empty version-0 default)
   * enriched with optional teacher header metadata.
   */
  async getWeeklyTemplateRecord(
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<TeacherWeeklyTemplateDto> {
    const existing = await this.teacherWeeklyTemplateMapper.findByTeacherId(
      teacherProfileId,
      client
    );
    const teacher = await this.teacherProfileMapper.findById(teacherProfileId, client);
    const metadata = teacher
      ? {
          teacherDisplayName: teacher.displayName,
          teacherStatus: teacher.status,
          resignationDate: teacher.resignationDate,
        }
      : {};

    if (existing) {
      return {
        ...existing,
        ...metadata,
      };
    }

    return {
      id: '',
      teacherProfileId,
      slotsByDay: createEmptySlotsByDay(),
      version: 0,
      updatedBy: null,
      createdAt: '',
      updatedAt: '',
      ...metadata,
    };
  }

  /**
   * Returns a teacher's self-profile card along with pending price schedule and assigned active monitor info.
   */
  async getSelfProfile(
    teacherProfileId: string,
    client?: PoolClient
  ): Promise<TeacherSelfProfileDto> {
    let teacher: TeacherProfileWithDetailsRecord | null = null;
    if (typeof this.teacherProfileMapper.findByIdWithDetails === 'function') {
      teacher = await this.teacherProfileMapper.findByIdWithDetails(teacherProfileId, client);
    } else {
      const base = await this.teacherProfileMapper.findById(teacherProfileId, client);
      if (base) {
        teacher = {
          ...base,
          monitorDisplayName: null,
          priceTierPoints: null,
          priceTierIcon: null,
          priceTierLabelZh: null,
          priceTierLabelEn: null,
        };
      }
    }

    if (!teacher) {
      throw new ApiError('Teacher profile not found', 404, 'TEACHER_NOT_FOUND');
    }
    if (teacher.status === 'RESIGNED') {
      throw new ApiError('Teacher profile is resigned', 403, 'TEACHER_RESIGNED');
    }

    const pendingSchedule = await this.teacherPriceScheduleMapper.findPendingByTeacherId(
      teacherProfileId,
      client
    );
    let pendingPriceSchedule: PendingTeacherPriceScheduleSummary | null = null;
    if (pendingSchedule) {
      pendingPriceSchedule = {
        id: pendingSchedule.id,
        toPriceTierId: pendingSchedule.toPriceTierId,
        toPriceTierPoints: null,
        toPriceTierIcon: null,
        toPriceTierLabelZh: null,
        toPriceTierLabelEn: null,
        effectiveDate: pendingSchedule.effectiveDate,
      };
    }

    let monitor: TeacherSelfMonitorInfo | null = null;
    if (teacher.monitorProfileId) {
      const monitorRecord = await this.monitorProfileMapper.findById(
        teacher.monitorProfileId,
        client
      );
      if (monitorRecord && monitorRecord.status !== 'RESIGNED') {
        monitor = {
          id: monitorRecord.id,
          displayName: monitorRecord.displayName,
          wechatQrKey: monitorRecord.wechatQrKey,
        };
      }
    }

    return {
      ...teacher,
      currentPriceTierId: null,
      priceTierPoints: null,
      priceTierIcon: null,
      priceTierLabelZh: null,
      priceTierLabelEn: null,
      pendingPriceSchedule,
      monitor,
    };
  }
}

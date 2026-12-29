/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  CalendarGridService,
  compactCalendarWeekGrid,
  compactTodayDispatch,
  ParentBrowseGateService,
  SlotOverrideService,
  type DispatchScope,
  type SchedulingActorContext,
  type TodayDispatchCellDto,
  type TodayDispatchItemDto,
  type UpsertSlotOverrideInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface CalendarControllerDeps {
  calendarGridService?: CalendarGridService;
  slotOverrideService?: SlotOverrideService;
  parentBrowseGateService?: ParentBrowseGateService;
}

export interface TeacherWeekQuery {
  teacherId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
  studentProfileId?: string;
  bookingMode?: 'PARENT_TEACHER_PICK';
  compact?: boolean;
}

export interface StudentWeekQuery {
  studentProfileId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
  compact?: boolean;
}

export interface GroupClassWeekQuery {
  classId: string;
  cycleOffset?: number;
  weekIndex?: number;
  anchorDate?: string;
  compact?: boolean;
}

export interface TodayDispatchQuery {
  dayOffset?: number;
  viewMode?: 'TEACHER' | 'STUDENT_CLASS';
  scope?: DispatchScope;
  keyword?: string;
  onlyAnomaly?: boolean;
  compact?: boolean;
}

function matchesAnyField(needle: string, fields: Array<string | null | undefined>): boolean {
  return fields.some((val) => typeof val === 'string' && val.toLowerCase().includes(needle));
}

function extractDispatchSearchFields(
  entry: Pick<
    TodayDispatchCellDto,
    | 'timeslotId'
    | 'originalTeacherId'
    | 'currentTeacherId'
    | 'originalTeacherName'
    | 'currentTeacherName'
    | 'studentProfileId'
    | 'studentNickname'
    | 'classId'
    | 'classShortName'
    | 'className'
    | 'monitorDisplayName'
    | 'isCrossGroupMasked'
  >
): Array<string | null | undefined> {
  const fields: Array<string | null | undefined> = [
    entry.timeslotId,
    entry.originalTeacherId,
    entry.currentTeacherId,
    entry.originalTeacherName,
    entry.currentTeacherName,
    entry.studentProfileId,
    entry.studentNickname,
    entry.classId,
    entry.classShortName,
  ];
  if (!entry.isCrossGroupMasked) {
    fields.push(entry.className, entry.monitorDisplayName);
  }
  return fields;
}

function matchesDispatchKeyword(item: TodayDispatchItemDto, keyword: string): boolean {
  const needle = keyword.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  return matchesAnyField(needle, extractDispatchSearchFields(item));
}

function matchesDispatchCellKeyword(cell: TodayDispatchCellDto, needle: string): boolean {
  if (cell.color === 'GRAY_OFF' || cell.coveredByPrevSlot) {
    return false;
  }
  return matchesAnyField(needle, extractDispatchSearchFields(cell));
}

/**
 * HTTP controller for M3A 7-color weekly calendar grids, today dispatch, and slot overrides.
 */
export class CalendarController {
  private readonly calendarGridService: CalendarGridService;
  private readonly slotOverrideService: SlotOverrideService;
  private readonly parentBrowseGateService: ParentBrowseGateService;

  constructor(deps: CalendarControllerDeps = {}) {
    this.calendarGridService = deps.calendarGridService ?? new CalendarGridService();
    this.slotOverrideService = deps.slotOverrideService ?? new SlotOverrideService();
    this.parentBrowseGateService =
      deps.parentBrowseGateService ?? new ParentBrowseGateService();
  }

  private getAuthenticatedAccountId(request: FastifyRequest): string {
    const user = request.user as AuthUser | undefined;
    const accountId = request.identity?.accountId ?? user?.id;
    if (!accountId) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return accountId;
  }

  private getEffectiveRoles(request: FastifyRequest): string[] {
    if (request.identity?.effectiveRoles) {
      return request.identity.effectiveRoles;
    }
    const user = request.user as AuthUser | undefined;
    return Array.isArray(user?.roles) ? user.roles : [];
  }

  private buildActor(request: FastifyRequest): SchedulingActorContext {
    const accountId = this.getAuthenticatedAccountId(request);
    const roles = this.getEffectiveRoles(request);
    const monitorProfileId = request.identity?.monitorProfile?.id ?? null;
    const teacherProfileId = request.identity?.teacherProfile?.id ?? null;
    const accountName =
      request.identity?.adminAccount?.displayName ??
      request.identity?.monitorProfile?.displayName ??
      request.identity?.teacherProfile?.displayName ??
      accountId;

    if (roles.includes('admin')) {
      return {
        accountId,
        accountName,
        role: 'ADMIN',
        isPermanentMasterAdmin: Boolean(request.identity?.adminAccount?.isPermanentPrimary),
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('monitor')) {
      return {
        accountId,
        accountName,
        role: 'MONITOR',
        isPermanentMasterAdmin: false,
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('teacher')) {
      return {
        accountId,
        accountName,
        role: 'TEACHER',
        isPermanentMasterAdmin: false,
        monitorProfileId,
        teacherProfileId,
      };
    }
    return {
      accountId,
      accountName,
      role: 'PARENT',
      isPermanentMasterAdmin: false,
      monitorProfileId: null,
      teacherProfileId: null,
    };
  }

  getTeacherWeek = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = request.query as TeacherWeekQuery;
    if (actor.role === 'TEACHER') {
      if (!actor.teacherProfileId || query.teacherId !== actor.teacherProfileId) {
        throw new ApiError('Forbidden: Teachers can only view their own schedule', 403, 'FORBIDDEN');
      }
    } else if (actor.role === 'PARENT') {
      await this.parentBrowseGateService.assertCanBrowse({
        accountId: actor.accountId,
        effectiveRoles: this.getEffectiveRoles(request),
      });
    }
    const grid = await this.calendarGridService.getTeacherWeekGrid(
      {
        teacherId: query.teacherId,
        cycleOffset: query.cycleOffset,
        weekIndex: query.weekIndex,
        anchorDate: query.anchorDate,
        studentProfileId: query.studentProfileId,
        bookingMode: query.bookingMode,
      },
      actor
    );
    return reply.status(200).send(query.compact ? compactCalendarWeekGrid(grid) : grid);
  };

  getMonitorTeachersLoad = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as { weekStart?: string };
    const items = await this.calendarGridService.getMonitorTeachersWeeklyLoad(
      query.weekStart,
      actor
    );
    return reply.status(200).send({ items });
  };

  getStudentWeek = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = request.query as StudentWeekQuery;
    const grid = await this.calendarGridService.getStudentWeekGrid(
      {
        studentProfileId: query.studentProfileId,
        cycleOffset: query.cycleOffset,
        weekIndex: query.weekIndex,
        anchorDate: query.anchorDate,
      },
      actor
    );
    return reply.status(200).send(query.compact ? compactCalendarWeekGrid(grid) : grid);
  };

  getGroupClassWeek = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = request.query as GroupClassWeekQuery;
    const grid = await this.calendarGridService.getGroupClassWeekGrid(
      {
        classId: query.classId,
        cycleOffset: query.cycleOffset,
        weekIndex: query.weekIndex,
        anchorDate: query.anchorDate,
      },
      actor
    );
    return reply.status(200).send(query.compact ? compactCalendarWeekGrid(grid) : grid);
  };

  getTodayDispatch = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as TodayDispatchQuery;
    const result = await this.calendarGridService.getTodayDispatch(
      {
        dayOffset: query.dayOffset ?? 0,
        viewMode: query.viewMode ?? 'TEACHER',
        scope: query.scope ?? 'MANAGED',
        onlyAnomaly: query.onlyAnomaly ?? false,
      },
      actor
    );

    const keyword = query.keyword?.trim();
    if (!keyword) {
      return reply.status(200).send(query.compact ? compactTodayDispatch(result) : result);
    }

    const needle = keyword.toLowerCase();
    const filtered = {
      ...result,
      teachers: (result.teachers ?? []).filter(
        (col) =>
          matchesAnyField(needle, [
            col.teacherId,
            col.displayName,
            col.shortName,
            col.monitorDisplayName,
          ]) || Object.values(col.cells).some((cell) => matchesDispatchCellKeyword(cell, needle))
      ),
      students: (result.students ?? []).filter(
        (col) =>
          matchesAnyField(needle, [
            col.studentProfileId,
            col.nickname,
            col.monitorDisplayName,
          ]) || Object.values(col.cells).some((cell) => matchesDispatchCellKeyword(cell, needle))
      ),
      groupClasses: (result.groupClasses ?? []).filter(
        (col) =>
          matchesAnyField(needle, [
            col.classId,
            col.shortName,
            col.name,
            col.monitorDisplayName,
          ]) || Object.values(col.cells).some((cell) => matchesDispatchCellKeyword(cell, needle))
      ),
      anomalies: result.anomalies.filter((item) => matchesDispatchKeyword(item, keyword)),
      items: result.items.filter((item) => matchesDispatchKeyword(item, keyword)),
    };
    return reply.status(200).send(query.compact ? compactTodayDispatch(filtered) : filtered);
  };

  upsertOverride = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as UpsertSlotOverrideInput;
    const override = await this.slotOverrideService.applyAction(body, actor);
    return reply.status(200).send({ override });
  };
}

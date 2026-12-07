/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { ApiError } from '@topeetop/shared-core';
import {
  SchedulingEngineService,
  SearchSchedulingStudentCandidatesQuerySchema,
  SlotOverrideMapper,
  StudentProfileMapper,
  TeacherProfileMapper,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
  TimeSlotClock,
  TimeslotMapper,
  type QuickBookAndOrderInput,
  type SchedulingActorContext,
  type SubmitSchedulingBatchInput,
  type WeeklyDayKey,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface SchedulingControllerDeps {
  schedulingEngineService?: SchedulingEngineService;
  teacherProfileMapper?: TeacherProfileMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  timeslotMapper?: TimeslotMapper;
  studentProfileMapper?: StudentProfileMapper;
}

export interface AvailabilityBoardQuery {
  studentProfileId?: string;
  classId?: string;
  mode?: 'TEMP' | 'FIXED' | 'GROUP';
  dateFrom?: string;
  dateTo?: string;
  priceTier?: number;
}

export interface AvailabilityTeacherSummary {
  teacherId: string;
  displayName: string;
  priceTierPoints: number | null;
  monitorProfileId: string | null;
  resignationDate: string | null;
  openSlotCount: number;
  matchScore: number;
  availableByDate: Record<string, string[]>;
}

const WEEKDAY_FROM_ISO = (dateStr: string): WeeklyDayKey => {
  const { year, month, day } = TimeSlotClock.parseIsoDate(dateStr);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return String(utcDay === 0 ? 7 : utcDay) as WeeklyDayKey;
};

/**
 * HTTP controller for M3D availability board, batch scheduling, quick-book-and-order, and unschedule.
 */
export class SchedulingController {
  private readonly schedulingEngineService: SchedulingEngineService;
  private readonly teacherProfileMapper: TeacherProfileMapper;
  private readonly teacherWeeklyTemplateMapper: TeacherWeeklyTemplateMapper;
  private readonly slotOverrideMapper: SlotOverrideMapper;
  private readonly occupancyMapper: TeacherSlotOccupancyMapper;
  private readonly timeslotMapper: TimeslotMapper;
  private readonly studentProfileMapper: StudentProfileMapper;

  constructor(deps: SchedulingControllerDeps = {}) {
    this.schedulingEngineService = deps.schedulingEngineService ?? new SchedulingEngineService();
    this.teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper();
    this.teacherWeeklyTemplateMapper =
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper();
    this.slotOverrideMapper = deps.slotOverrideMapper ?? new SlotOverrideMapper();
    this.occupancyMapper = deps.occupancyMapper ?? new TeacherSlotOccupancyMapper();
    this.timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper();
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

    if (roles.includes('admin')) {
      return {
        accountId,
        role: 'ADMIN',
        isPermanentMasterAdmin: Boolean(request.identity?.adminAccount?.isPermanentPrimary),
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('monitor')) {
      return {
        accountId,
        role: 'MONITOR',
        isPermanentMasterAdmin: false,
        monitorProfileId,
        teacherProfileId,
      };
    }
    if (roles.includes('teacher')) {
      return {
        accountId,
        role: 'TEACHER',
        isPermanentMasterAdmin: false,
        monitorProfileId,
        teacherProfileId,
      };
    }
    return {
      accountId,
      role: 'PARENT',
      isPermanentMasterAdmin: false,
      monitorProfileId: null,
      teacherProfileId: null,
    };
  }

  getAvailabilityBoard = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = (request.query ?? {}) as AvailabilityBoardQuery;
    if (actor.role === 'TEACHER') {
      throw new ApiError('Teachers cannot access the scheduling availability board', 403, 'FORBIDDEN');
    }

    if (actor.role === 'PARENT' && query.studentProfileId) {
      const owned = await this.studentProfileMapper.isOwnedByAccount(
        query.studentProfileId,
        actor.accountId
      );
      if (!owned) {
        throw new ApiError('Student profile does not belong to current parent', 403, 'FORBIDDEN');
      }
    }

    const todayUtc8 = TimeSlotClock.getTodayDateUtc8();
    const dateFrom = query.dateFrom ?? todayUtc8;
    const dateTo = query.dateTo ?? TimeSlotClock.addDaysIsoDate(dateFrom, 6);
    if (dateTo < dateFrom) {
      throw new ApiError('dateTo must be on or after dateFrom', 400, 'INVALID_DATE_RANGE');
    }

    const dates: string[] = [];
    for (let i = 0; i < 28; i += 1) {
      const d = TimeSlotClock.addDaysIsoDate(dateFrom, i);
      if (d > dateTo) {
        break;
      }
      dates.push(d);
    }

    const allTeachers = await this.teacherProfileMapper.findAllWithDetails();
    const filteredTeachers = allTeachers.filter((teacher) => {
      if (teacher.status !== 'ACTIVE') {
        return false;
      }
      if (query.priceTier !== undefined && teacher.priceTierPoints !== query.priceTier) {
        return false;
      }
      return true;
    });

    const summaries: AvailabilityTeacherSummary[] = await Promise.all(
      filteredTeachers.map(async (teacher) => {
        const [templateRecord, overrides, occupancies, lessons] = await Promise.all([
          this.teacherWeeklyTemplateMapper.findByTeacherId(teacher.id),
          this.slotOverrideMapper.findByTeacherInRange(teacher.id, dateFrom, dateTo),
          this.occupancyMapper.findByTeacherInRange(teacher.id, dateFrom, dateTo),
          this.timeslotMapper.findTeacherLessonsInRange(teacher.id, dateFrom, dateTo),
        ]);

        const occupiedSet = new Set<string>();
        for (const occ of occupancies) {
          occupiedSet.add(`${occ.lessonDate}|${occ.slotStartAt}`);
        }
        for (const lesson of lessons) {
          if (lesson.lessonDate && lesson.slotStartAt) {
            occupiedSet.add(`${lesson.lessonDate}|${lesson.slotStartAt}`);
            if (lesson.slotKind === 'GROUP') {
              const nextIdx = TimeSlotClock.hmToSlotIndex(lesson.slotStartAt) + 1;
              if (nextIdx < 48) {
                occupiedSet.add(`${lesson.lessonDate}|${TimeSlotClock.slotIndexToHm(nextIdx)}`);
              }
            }
          }
        }

        const overrideMap = new Map<string, string>();
        for (const ov of overrides) {
          overrideMap.set(`${ov.lessonDate}|${ov.slotStartAt}`, ov.overrideType);
        }

        const resignationDate = teacher.resignationDate ?? null;

        const availableByDate: Record<string, string[]> = {};
        let openSlotCount = 0;

        for (const dateStr of dates) {
          if (resignationDate && dateStr >= resignationDate) {
            availableByDate[dateStr] = [];
            continue;
          }
          const weekdayKey = WEEKDAY_FROM_ISO(dateStr);
          const templateSlots = new Set<string>(templateRecord?.slotsByDay?.[weekdayKey] ?? []);
          const daySlots: string[] = [];

          for (let slotIndex = 12; slotIndex <= 47; slotIndex += 1) {
            const hm = TimeSlotClock.slotIndexToHm(slotIndex);
            const key = `${dateStr}|${hm}`;
            if (occupiedSet.has(key)) {
              continue;
            }
            const overrideType = overrideMap.get(key);
            if (overrideType === 'LOCKED_UNAVAILABLE' || overrideType === 'LEAVE_UNAVAILABLE') {
              continue;
            }
            if (overrideType === 'TEMP_OPEN' || templateSlots.has(hm)) {
              daySlots.push(hm);
              openSlotCount += 1;
            }
          }

          availableByDate[dateStr] = daySlots;
        }

        return {
          teacherId: teacher.id,
          displayName: teacher.displayName,
          priceTierPoints: teacher.priceTierPoints ?? null,
          monitorProfileId: teacher.monitorProfileId ?? null,
          resignationDate,
          openSlotCount,
          matchScore: openSlotCount > 0 ? Math.min(100, 40 + openSlotCount * 5) : 0,
          availableByDate,
        };
      })
    );

    summaries.sort((a, b) => b.matchScore - a.matchScore || b.openSlotCount - a.openSlotCount);

    return reply.status(200).send({
      dateFrom,
      dateTo,
      mode: query.mode ?? 'TEMP',
      teachers: summaries,
    });
  };

  submitBatch = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as SubmitSchedulingBatchInput;
    const result = await this.schedulingEngineService.submitBatch(body, actor);
    return reply.status(201).send(result);
  };

  quickBookAndOrder = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const body = request.body as QuickBookAndOrderInput;
    const result = await this.schedulingEngineService.quickBookWithTempOrder(body, actor);
    return reply.status(201).send(result);
  };

  unscheduleTimeslot = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const params = request.params as { id: string };
    const timeslot = await this.schedulingEngineService.unscheduleTimeslot(params.id, actor);
    return reply.status(200).send({ timeslot });
  };

  searchStudentCandidates = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildActor(request);
    const query = request.query as z.input<typeof SearchSchedulingStudentCandidatesQuerySchema>;
    const data = await this.schedulingEngineService.searchStudentCandidates(query, actor);
    return reply.status(200).send({ data });
  };
}

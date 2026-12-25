/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  CalendarGridService,
  compactCalendarWeekGrid,
  hydrateCalendarWeekGrid,
  SlotOverrideService,
  type SchedulingActorContext,
} from '../../src/index.js';

function makeTeacherTimeslot(lessonDate: string, slotStartAt: string, id: string) {
  const [hh, mm] = slotStartAt.split(':').map(Number);
  const start = new Date(`${lessonDate}T${slotStartAt}:00+08:00`);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const endHour = Math.floor((hh * 60 + mm + 30) / 60);
  const endMin = (hh * 60 + mm + 30) % 60;
  const slotEndAt = `${String(endHour).padStart(2, '0')}:${String(endMin).padStart(2, '0')}`;
  return {
    id,
    orderId: 'ord_00000001',
    slotKind: 'ONE_ON_ONE' as const,
    status: 'SCHEDULED' as const,
    scheduleKind: 'FIXED' as const,
    leaveState: 'NONE' as const,
    lessonDate,
    slotStartAt,
    slotEndAt,
    lessonStartAt: start,
    lessonEndAt: end,
    originalTeacherId: 'tch_00000001',
    currentTeacherId: 'tch_00000001',
    studentProfileId: 'stu_00000001',
    classId: null,
  };
}

function createCalendarService(params: {
  lessons?: Array<ReturnType<typeof makeTeacherTimeslot>>;
  overrides?: Array<{ lessonDate: string; slotStartAt: string; overrideType: string }>;
  weeklyTemplate?: Record<string, string[]>;
  status?: string;
  resignationDate?: string | null;
  nowMs?: number;
}) {
  const nowMs = params.nowMs ?? new Date('2026-12-07T10:00:00+08:00').getTime();
  return new CalendarGridService({
    now: () => nowMs,
    cycleAnchorDate: '2026-12-07',
    timeslotMapper: {
      findTeacherLessonsInRange: jest.fn().mockResolvedValue(params.lessons ?? []),
    } as never,
    occupancyMapper: {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    } as never,
    slotOverrideMapper: {
      findByTeacherInRange: jest.fn().mockResolvedValue(params.overrides ?? []),
    } as never,
    studentProfileMapper: {
      listByParentAccount: jest.fn().mockResolvedValue([]),
      findByIds: jest.fn().mockResolvedValue(
        new Map([
          [
            'stu_00000001',
            { id: 'stu_00000001', englishName: 'Mia', studentNote: null, status: 'ACTIVE' },
          ],
        ])
      ),
    } as never,
    teacherProfileMapper: {
      findAllWithDetails: jest.fn().mockResolvedValue([
        {
          id: 'tch_00000001',
          displayName: 'Teacher A',
          monitorProfileId: 'mon_00000001',
          classinQrKey: null,
        },
      ]),
    } as never,
    monitorProfileMapper: {
      findById: jest.fn().mockResolvedValue({
        id: 'mon_00000001',
        displayName: 'Monitor A',
        wechatQrKey: null,
      }),
    } as never,
    courseOrderMapper: {
      hasPaidOneOnOneOrderByParentAccount: jest.fn().mockResolvedValue(false),
    } as never,
    teacherScheduleQueryPort: {
      getScheduleContext: jest.fn().mockResolvedValue({
        teacherId: 'tch_00000001',
        displayName: 'Teacher A',
        monitorProfileId: 'mon_00000001',
        status: params.status ?? 'ACTIVE',
        resignationDate: params.resignationDate ?? null,
        currentPriceTierId: 'tier_18',
        currentPricePoints: 18,
        pendingPriceSchedule: null,
        weeklyTemplate: params.weeklyTemplate ?? {
          '1': [],
          '2': [],
          '3': [],
          '4': [],
          '5': [],
          '6': [],
          '7': [],
        },
      }),
    },
  });
}

function countVisibleSlots(visibleSlots: string[], foldedGaps: Array<{ slotCount: number }>): number {
  const foldedCount = foldedGaps.reduce((sum, gap) => sum + gap.slotCount, 0);
  return visibleSlots.length - foldedCount;
}

describe('getTeacherWeekGrid full-day smart fold (AC-3A-33)', () => {
  const teacherActor: SchedulingActorContext = {
    accountId: 'acc_tch001',
    role: 'TEACHER',
    teacherProfileId: 'tch_00000001',
  };
  const ownerMonitorActor: SchedulingActorContext = {
    accountId: 'acc_mon001',
    role: 'MONITOR',
    monitorProfileId: 'mon_00000001',
  };
  const otherMonitorActor: SchedulingActorContext = {
    accountId: 'acc_mon002',
    role: 'MONITOR',
    monitorProfileId: 'mon_00000002',
  };
  const adminActor: SchedulingActorContext = {
    accountId: 'acc_adm001',
    role: 'ADMIN',
  };
  const parentActor: SchedulingActorContext = {
    accountId: 'acc_par001',
    role: 'PARENT',
  };

  it.each([
    ['TEACHER', teacherActor],
    ['MONITOR', ownerMonitorActor],
    ['ADMIN', adminActor],
  ])(
    'returns 36 slots and folds 06:00-10:00 and 16:00-24:00 for an empty week (%s)',
    async (_label, actor) => {
      const service = createCalendarService({});
      const grid = await service.getTeacherWeekGrid(
        { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
        actor
      );

      expect(grid.minTimeSlot).toBe('06:00');
      expect(grid.maxTimeSlot).toBe('24:00');
      expect(grid.visibleTimeSlots).toHaveLength(36);
      expect(grid.foldedGaps).toEqual([
        { startAt: '06:00', endAt: '10:00', slotCount: 8 },
        { startAt: '16:00', endAt: '24:00', slotCount: 16 },
      ]);
      expect(countVisibleSlots(grid.visibleTimeSlots, grid.foldedGaps)).toBe(12);
      expect(grid.teacherMeta?.status).toBe('ACTIVE');

      const compact = compactCalendarWeekGrid(grid);
      expect(compact.teacherMeta?.status).toBe('ACTIVE');
      const hydrated = hydrateCalendarWeekGrid(compact);
      expect(hydrated.teacherMeta?.status).toBe('ACTIVE');
    }
  );

  it('keeps at least 12 directly visible slots for a single morning lesson (07:30-08:00)', async () => {
    const service = createCalendarService({
      lessons: [makeTeacherTimeslot('2026-12-08', '07:30', 'ts_m1')],
    });
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      teacherActor
    );

    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '07:30', slotCount: 3 },
      { startAt: '13:30', endAt: '24:00', slotCount: 21 },
    ]);
    expect(countVisibleSlots(grid.visibleTimeSlots, grid.foldedGaps)).toBe(12);
  });

  it('keeps at least 12 directly visible slots for two evening lessons (19:00-20:00)', async () => {
    const service = createCalendarService({
      lessons: [
        makeTeacherTimeslot('2026-12-09', '19:00', 'ts_e1'),
        makeTeacherTimeslot('2026-12-09', '19:30', 'ts_e2'),
      ],
    });
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      ownerMonitorActor
    );

    expect(grid.foldedGaps).toEqual([{ startAt: '06:00', endAt: '18:00', slotCount: 24 }]);
    expect(countVisibleSlots(grid.visibleTimeSlots, grid.foldedGaps)).toBe(12);
  });

  it('preserves daytime >= 2h fold for wide span (07:00-21:00 with 11:00-15:00 empty)', async () => {
    const service = createCalendarService({
      lessons: [
        makeTeacherTimeslot('2026-12-08', '07:00', 'ts_w1'),
        makeTeacherTimeslot('2026-12-08', '10:30', 'ts_w2'),
        makeTeacherTimeslot('2026-12-08', '15:00', 'ts_w3'),
        makeTeacherTimeslot('2026-12-08', '20:30', 'ts_w4'),
      ],
    });
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      adminActor
    );

    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '07:00', slotCount: 2 },
      { startAt: '07:30', endAt: '10:30', slotCount: 6 },
      { startAt: '11:00', endAt: '15:00', slotCount: 8 },
      { startAt: '15:30', endAt: '20:30', slotCount: 10 },
      { startAt: '21:00', endAt: '24:00', slotCount: 6 },
    ]);
  });

  it('falls back to 10:00-16:00 default window when all open slots are expired', async () => {
    const service = createCalendarService({
      nowMs: new Date('2026-12-07T22:00:00+08:00').getTime(),
      weeklyTemplate: {
        '1': ['09:00', '09:30'],
      },
    });
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      teacherActor
    );

    expect(grid.days[0].cells['09:00'].color).toBe('GRAY_EXPIRED');
    expect(grid.foldedGaps).toEqual([
      { startAt: '06:00', endAt: '10:00', slotCount: 8 },
      { startAt: '16:00', endAt: '24:00', slotCount: 16 },
    ]);
    expect(countVisibleSlots(grid.visibleTimeSlots, grid.foldedGaps)).toBe(12);
  });

  it('keeps original bounding-box crop without full-day fold for PARENT role', async () => {
    const service = createCalendarService({
      weeklyTemplate: {
        '1': ['19:00', '19:30'],
      },
    });
    const grid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      parentActor
    );

    expect(grid.minTimeSlot).toBe('19:00');
    expect(grid.maxTimeSlot).toBe('20:00');
    expect(grid.visibleTimeSlots).toEqual(['19:00', '19:30']);
    expect(grid.foldedGaps).toEqual([]);
  });

  it('marks GRAY_OFF read-only for non-responsible monitor and LOCKED_UNAVAILABLE read-only for TEACHER only', async () => {
    const service = createCalendarService({
      overrides: [
        { lessonDate: '2026-12-08', slotStartAt: '15:00', overrideType: 'LOCKED_UNAVAILABLE' },
      ],
    });

    const otherMonGrid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      otherMonitorActor
    );
    expect(otherMonGrid.days[1].cells['10:00'].color).toBe('GRAY_OFF');
    expect(otherMonGrid.days[1].cells['10:00'].isReadOnly).toBe(true);

    const teacherGrid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      teacherActor
    );
    expect(teacherGrid.days[1].cells['10:00'].color).toBe('GRAY_OFF');
    expect(teacherGrid.days[1].cells['10:00'].isReadOnly).toBeUndefined();
    expect(teacherGrid.days[1].cells['15:00'].color).toBe('GRAY_OFF');
    expect(teacherGrid.days[1].cells['15:00'].isReadOnly).toBe(true);

    const ownerMonGrid = await service.getTeacherWeekGrid(
      { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
      ownerMonitorActor
    );
    expect(ownerMonGrid.days[1].cells['15:00'].color).toBe('GRAY_OFF');
    expect(ownerMonGrid.days[1].cells['15:00'].isReadOnly).toBeUndefined();
  });

  it.each(['PENDING_BIND', 'RESIGNED'] as const)(
    'marks GRAY_OFF, GREEN_OPEN, and RED_LEAVE read-only and exposes teacherMeta.status=%s',
    async (status) => {
      const service = createCalendarService({
        status,
        weeklyTemplate: { '2': ['11:00'] },
        overrides: [
          { lessonDate: '2026-12-08', slotStartAt: '12:00', overrideType: 'LEAVE_UNAVAILABLE' },
        ],
      });
      const grid = await service.getTeacherWeekGrid(
        { teacherId: 'tch_00000001', cycleOffset: 0, weekIndex: 1, anchorDate: '2026-12-07' },
        adminActor
      );

      expect(grid.teacherMeta?.status).toBe(status);
      expect(grid.days[1].cells['10:00'].color).toBe('GRAY_OFF');
      expect(grid.days[1].cells['10:00'].isReadOnly).toBe(true);
      expect(grid.days[1].cells['11:00'].color).toBe('GREEN_OPEN');
      expect(grid.days[1].cells['11:00'].isReadOnly).toBe(true);
      expect(grid.days[1].cells['12:00'].color).toBe('RED_LEAVE');
      expect(grid.days[1].cells['12:00'].isReadOnly).toBe(true);
    }
  );
});

describe('SlotOverrideService guards (AC-3A-33)', () => {
  // 2026-12-07 14:00:00 UTC+8
  const NOW_MS = Date.UTC(2026, 11, 7, 6, 0, 0, 0);

  function createOverrideService(options?: {
    status?: string;
    monitorProfileId?: string | null;
    resignationDate?: string | null;
    existingOverrideType?: string | null;
  }) {
    const db = {
      executeTx: jest.fn(async (fn: (client: unknown) => Promise<unknown>) => fn({})),
    };
    const slotOverrideMapper = {
      findOneForUpdate: jest.fn().mockResolvedValue(
        options?.existingOverrideType
          ? {
              id: 'ov_00000001',
              overrideType: options.existingOverrideType,
              sourceBefore: null,
            }
          : null
      ),
      upsertOverride: jest.fn().mockResolvedValue({ id: 'ov_00000001', overrideType: 'TEMP_OPEN' }),
      deleteOverride: jest.fn().mockResolvedValue(1),
    };
    const occupancyMapper = {
      findByTeacherInRange: jest.fn().mockResolvedValue([]),
    };
    const operationRecordMapper = {
      append: jest.fn().mockResolvedValue({ id: 'opr_00000001' }),
    };
    const service = new SlotOverrideService({
      db: db as never,
      slotOverrideMapper: slotOverrideMapper as never,
      occupancyMapper: occupancyMapper as never,
      operationRecordMapper: operationRecordMapper as never,
      teacherScheduleQueryPort: {
        getScheduleContext: jest.fn().mockResolvedValue({
          teacherId: 'tch_00000001',
          monitorProfileId: options?.monitorProfileId ?? 'mon_00000001',
          status: options?.status ?? 'ACTIVE',
          resignationDate: options?.resignationDate ?? null,
          currentPriceTierId: 'tier_18',
          currentPricePoints: 18,
          pendingPriceSchedule: null,
          weeklyTemplate: {},
        }),
      },
      now: () => NOW_MS,
    });
    return { service, db, slotOverrideMapper, operationRecordMapper };
  }

  it('allows cross-week future OPEN and same-day <3h non-expired OPEN with zero audit notifications', async () => {
    const { service, slotOverrideMapper, operationRecordMapper } = createOverrideService();
    const teacherActor: SchedulingActorContext = {
      accountId: 'acc_tch001',
      role: 'TEACHER',
      teacherProfileId: 'tch_00000001',
    };

    // Same-day <3h (15:00 vs 14:00)
    await service.applyAction(
      { teacherId: 'tch_00000001', lessonDate: '2026-12-07', slotStartAt: '15:00', action: 'OPEN' },
      teacherActor
    );
    // Future week (4 weeks ahead)
    await service.applyAction(
      { teacherId: 'tch_00000001', lessonDate: '2027-01-05', slotStartAt: '06:00', action: 'OPEN' },
      teacherActor
    );

    expect(slotOverrideMapper.upsertOverride).toHaveBeenCalledTimes(2);
    expect(operationRecordMapper.append).not.toHaveBeenCalled();
  });

  it('rejects non-responsible monitor OPEN with 403 FORBIDDEN_CROSS_MONITOR_ACTION', async () => {
    const { service, db } = createOverrideService({ monitorProfileId: 'mon_00000001' });
    await expect(
      service.applyAction(
        { teacherId: 'tch_00000001', lessonDate: '2026-12-08', slotStartAt: '07:00', action: 'OPEN' },
        { accountId: 'acc_mon002', role: 'MONITOR', monitorProfileId: 'mon_00000002' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN_CROSS_MONITOR_ACTION' });
    expect(db.executeTx).not.toHaveBeenCalled();
  });

  it('rejects TEACHER OPEN over LOCKED_UNAVAILABLE with 403 FORBIDDEN', async () => {
    const { service, slotOverrideMapper } = createOverrideService({
      existingOverrideType: 'LOCKED_UNAVAILABLE',
    });
    await expect(
      service.applyAction(
        { teacherId: 'tch_00000001', lessonDate: '2026-12-08', slotStartAt: '07:00', action: 'OPEN' },
        { accountId: 'acc_tch001', role: 'TEACHER', teacherProfileId: 'tch_00000001' }
      )
    ).rejects.toMatchObject({ statusCode: 403, errorCode: 'FORBIDDEN' });
    expect(slotOverrideMapper.upsertOverride).not.toHaveBeenCalled();
  });

  it('rejects OPEN for PENDING_BIND teacher with 409 TEACHER_PENDING_BIND_READONLY', async () => {
    const { service, db } = createOverrideService({ status: 'PENDING_BIND' });
    await expect(
      service.applyAction(
        { teacherId: 'tch_00000001', lessonDate: '2026-12-08', slotStartAt: '07:00', action: 'OPEN' },
        { accountId: 'acc_adm001', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'TEACHER_PENDING_BIND_READONLY' });
    expect(db.executeTx).not.toHaveBeenCalled();
  });

  it('rejects OPEN for RESIGNED teacher with 409 TEACHER_RESIGNED_READONLY', async () => {
    const { service, db } = createOverrideService({ status: 'RESIGNED' });
    await expect(
      service.applyAction(
        { teacherId: 'tch_00000001', lessonDate: '2026-12-08', slotStartAt: '07:00', action: 'OPEN' },
        { accountId: 'acc_adm001', role: 'ADMIN' }
      )
    ).rejects.toMatchObject({ statusCode: 409, errorCode: 'TEACHER_RESIGNED_READONLY' });
    expect(db.executeTx).not.toHaveBeenCalled();
  });
});

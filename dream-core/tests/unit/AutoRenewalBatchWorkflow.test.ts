/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  AutoRenewalBatchWorkflow,
  type AutoRenewalBatchWorkflowDeps,
  type GroupClassRecord,
  type MonitorProfileRecord,
  type PriceTierRecord,
  type StudentProfileRecord,
  type TeacherProfileRecord,
  type TimeslotRecord,
} from '../../src/index.js';

const ANCHOR = '2026-01-05';
const WEEK4_NOW = new Date('2026-01-30T00:30:00Z');
const NEXT_CYCLE = '2026-02-02';
const NOW_MS = WEEK4_NOW.getTime();
const CYCLE_WEEKS = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'];

function makeTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts0000000001',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord000000001',
    studentProfileId: 'stu000000001',
    classId: null,
    holderAccountId: 'acc000000001',
    priceTierPoints: 120,
    extraPrepFeePoints: 0,
    totalPoints: 120,
    scheduleKind: 'FIXED',
    cancelledReason: null,
    lessonDate: '2026-01-05',
    slotStartAt: '09:00',
    slotEndAt: '09:30',
    lessonStartAt: new Date('2026-01-05T01:00:00Z'),
    lessonEndAt: new Date('2026-01-05T01:30:00Z'),
    originalTeacherId: 'tch000000001',
    currentTeacherId: 'tch000000001',
    actualStudentProfileId: 'stu000000001',
    leaveState: 'NONE',
    scheduleBatchId: null,
    completedAt: null,
    transferNote: null,
    handoverTransferOrderId: null,
    createdAt: new Date('2026-01-05T00:00:00Z'),
    updatedAt: new Date('2026-01-05T00:00:00Z'),
    ...overrides,
  };
}

function makeTeacher(overrides: Partial<TeacherProfileRecord> = {}): TeacherProfileRecord {
  return {
    id: 'tch000000001',
    accountId: 'accTeacher01',
    status: 'ACTIVE',
    displayName: 'Teacher A',
    monitorProfileId: 'mon000000001',
    nationalityTimezone: 'Asia/Shanghai',
    currentPriceTierId: 'prt000000001',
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
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeMonitor(overrides: Partial<MonitorProfileRecord> = {}): MonitorProfileRecord {
  return {
    id: 'mon000000001',
    accountId: 'accMon00001',
    status: 'ACTIVE',
    displayName: 'Monitor A',
    phone: null,
    wechatQrKey: null,
    appointedBy: null,
    appointedAt: new Date('2026-01-01T00:00:00Z'),
    handoverFrozenAt: null,
    handoverExpiresAt: null,
    resignedAt: null,
    resignedBy: null,
    isPlatformDirect: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeStudent(overrides: Partial<StudentProfileRecord> = {}): StudentProfileRecord {
  return {
    id: 'stu000000001',
    accountId: 'accParent001',
    status: 'ACTIVE',
    realName: 'Alice',
    englishName: 'Alice',
    surnameInitial: 'Z',
    age: 12,
    nickname: 'AliceZ12',
    nicknameSuffix: '12',
    gender: 'female',
    birthDate: null,
    avatarKey: null,
    preferredCourseTypeIds: [],
    archiveReasonType: null,
    preferredScheduleSlots: [],
    studentNote: '',
    noteVersion: 0,
    schedulePrefVersion: 0,
    trialOwnerMonitorId: null,
    trialContact: null,
    contactInfo: '',
    classinQrKey: null,
    claimedAt: null,
    archivedAt: null,
    reactivatedAt: null,
    reactivateCount: 0,
    lastTrialTsSettledAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeClass(overrides: Partial<GroupClassRecord> = {}): GroupClassRecord {
  return {
    id: 'cls000000001',
    name: 'Group A',
    shortName: 'GrpA',
    monitorProfileId: 'mon000000001',
    teacherProfileId: 'tchGroup001',
    maxStudents: 4,
    feePointsPerLesson: 200,
    status: 'ACTIVE',
    hasEverOrdered: true,
    firstScheduledAt: null,
    autoRenewalPaused: false,
    dissolveReason: null,
    dissolveDisposition: null,
    dissolveRemark: null,
    dissolvedAt: null,
    archivedAt: null,
    createdBy: 'accMon00001',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeTier(overrides: Partial<PriceTierRecord> = {}): PriceTierRecord {
  return {
    id: 'prt000000001',
    points: 120,
    icon: '🍭',
    labelZh: '120',
    labelEn: '120',
    status: 'ACTIVE',
    createdBy: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    deletedAt: null,
    ...overrides,
  };
}

function oneOnOneLessons(
  studentId = 'stu000000001',
  teacherId = 'tch000000001',
  holder = 'accHolder001'
): TimeslotRecord[] {
  return CYCLE_WEEKS.map((date, index) =>
    makeTimeslot({
      id: `ts1v1${index}`,
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      scheduleKind: 'FIXED',
      studentProfileId: studentId,
      classId: null,
      originalTeacherId: teacherId,
      currentTeacherId: teacherId,
      holderAccountId: holder,
      lessonDate: date,
      slotStartAt: '09:00',
    })
  );
}

function groupLessons(classId = 'cls000000001'): TimeslotRecord[] {
  return CYCLE_WEEKS.map((date, index) =>
    makeTimeslot({
      id: `tsgrp${index}`,
      slotKind: 'GROUP',
      status: 'SCHEDULED',
      scheduleKind: null,
      studentProfileId: null,
      classId,
      originalTeacherId: null,
      currentTeacherId: null,
      holderAccountId: 'accHolder001',
      lessonDate: date,
      slotStartAt: '09:00',
    })
  );
}

interface WorkflowHarness {
  workflow: AutoRenewalBatchWorkflow;
  client: PoolClient;
  db: { executeTx: jest.Mock };
  systemConfigService: { getGlobalCycleAnchorMonday: jest.Mock };
  timeslotMapper: { listFixedCycleLessonsForRenewal: jest.Mock };
  teacherProfileMapper: { findById: jest.Mock };
  monitorProfileMapper: { findById: jest.Mock; findByAccountId: jest.Mock };
  studentProfileMapper: { findById: jest.Mock };
  classMapper: { findById: jest.Mock };
  priceTierMapper: { listAll: jest.Mock };
  courseOrderMapper: {
    findAutoRenewalNonCancelled: jest.Mock;
    createAutoRenewalOrderIdempotent: jest.Mock;
    updateAutoRenewalBoundary: jest.Mock;
  };
  courseOrderItemMapper: { bulkInsert: jest.Mock };
  scheduleHoldPort: { isReady: jest.Mock; reserveHolds: jest.Mock };
  teacherPricingPort: { getEffectiveTierOnDate: jest.Mock };
  notificationPort: { dispatchAfterCommit: jest.Mock };
  entityStateLogMapper: { append: jest.Mock };
}

function buildWorkflow(
  overrides: Partial<Record<string, unknown>> = {}
): WorkflowHarness {
  const client = { query: jest.fn(), release: jest.fn() } as unknown as PoolClient;
  const db = {
    executeTx: jest.fn(async (cb: (c: PoolClient) => Promise<unknown>) => cb(client)),
  };
  const systemConfigService = {
    getGlobalCycleAnchorMonday: jest.fn().mockResolvedValue(ANCHOR),
  };
  const timeslotMapper = {
    listFixedCycleLessonsForRenewal: jest.fn().mockResolvedValue([]),
  };
  const teacherProfileMapper = { findById: jest.fn() };
  const monitorProfileMapper = {
    findById: jest.fn(),
    findByAccountId: jest.fn().mockResolvedValue(null),
  };
  const studentProfileMapper = { findById: jest.fn() };
  const classMapper = { findById: jest.fn() };
  const priceTierMapper = { listAll: jest.fn() };
  const courseOrderMapper = {
    findAutoRenewalNonCancelled: jest.fn().mockResolvedValue(null),
    createAutoRenewalOrderIdempotent: jest.fn(),
    updateAutoRenewalBoundary: jest.fn(),
  };
  const courseOrderItemMapper = { bulkInsert: jest.fn() };
  const scheduleHoldPort = { isReady: jest.fn(), reserveHolds: jest.fn() };
  const teacherPricingPort = { getEffectiveTierOnDate: jest.fn() };
  const notificationPort = { dispatchAfterCommit: jest.fn().mockResolvedValue(undefined) };
  const entityStateLogMapper = { append: jest.fn().mockResolvedValue({ id: 'log1' }) };

  const deps: AutoRenewalBatchWorkflowDeps = {
    db: db as never,
    systemConfigService: systemConfigService as never,
    timeslotMapper: timeslotMapper as never,
    teacherProfileMapper: teacherProfileMapper as never,
    monitorProfileMapper: monitorProfileMapper as never,
    studentProfileMapper: studentProfileMapper as never,
    classMapper: classMapper as never,
    priceTierMapper: priceTierMapper as never,
    courseOrderMapper: courseOrderMapper as never,
    courseOrderItemMapper: courseOrderItemMapper as never,
    scheduleHoldPort: scheduleHoldPort as never,
    teacherPricingPort: teacherPricingPort as never,
    notificationPort: notificationPort as never,
    entityStateLogMapper: entityStateLogMapper as never,
    now: () => NOW_MS,
    ...(overrides as Partial<AutoRenewalBatchWorkflowDeps>),
  };

  const workflow = new AutoRenewalBatchWorkflow(deps);

  return {
    workflow,
    client,
    db,
    systemConfigService,
    timeslotMapper,
    teacherProfileMapper,
    monitorProfileMapper,
    studentProfileMapper,
    classMapper,
    priceTierMapper,
    courseOrderMapper,
    courseOrderItemMapper,
    scheduleHoldPort,
    teacherPricingPort,
    notificationPort,
    entityStateLogMapper,
  };
}

function setupOneOnOneSuccess(
  h: WorkflowHarness,
  lessons: TimeslotRecord[] = oneOnOneLessons()
): void {
  h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(lessons);
  h.teacherProfileMapper.findById.mockResolvedValue(
    makeTeacher({ monitorProfileId: 'mon000000001' })
  );
  h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
  h.studentProfileMapper.findById.mockResolvedValue(makeStudent({ accountId: 'accParent001' }));
  h.teacherPricingPort.getEffectiveTierOnDate.mockResolvedValue({
    priceTierId: 'prt000000001',
    pricePoints: 120,
  });
  h.courseOrderMapper.createAutoRenewalOrderIdempotent.mockResolvedValue({ id: 'ord1' });
  h.courseOrderMapper.updateAutoRenewalBoundary.mockResolvedValue({ id: 'ord1' });
  h.scheduleHoldPort.isReady.mockReturnValue(true);
  h.scheduleHoldPort.reserveHolds.mockResolvedValue({
    reservedSlots: [
      {
        weekIndex: 1,
        weekday: 1,
        startSlot: 18,
        lessonStartAtUtc8: new Date('2026-02-02T01:00:00Z'),
      },
    ],
    skippedWeeks: [],
  });
}

function setupGroupSuccess(
  h: WorkflowHarness,
  opts: { tier?: PriceTierRecord | null; teacher?: TeacherProfileRecord | null } = {}
): void {
  h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(groupLessons());
  h.classMapper.findById.mockResolvedValue(
    makeClass({
      id: 'cls000000001',
      monitorProfileId: 'mon000000001',
      teacherProfileId: 'tchGroup001',
      feePointsPerLesson: 200,
    })
  );
  h.teacherProfileMapper.findById.mockResolvedValue(
    opts.teacher === undefined ? makeTeacher({ id: 'tchGroup001' }) : opts.teacher
  );
  h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
  h.priceTierMapper.listAll.mockResolvedValue(
    opts.tier === null ? [] : [opts.tier ?? makeTier({ id: 'prt200', points: 200 })]
  );
  h.courseOrderMapper.createAutoRenewalOrderIdempotent.mockResolvedValue({ id: 'ordGrp' });
  h.courseOrderMapper.updateAutoRenewalBoundary.mockResolvedValue({ id: 'ordGrp' });
  h.scheduleHoldPort.isReady.mockReturnValue(true);
  h.scheduleHoldPort.reserveHolds.mockResolvedValue({
    reservedSlots: [
      { weekIndex: 1, weekday: 1, startSlot: 18, lessonStartAtUtc8: new Date('2026-02-02T01:00:00Z') },
      { weekIndex: 2, weekday: 1, startSlot: 18, lessonStartAtUtc8: new Date('2026-02-09T01:00:00Z') },
      { weekIndex: 3, weekday: 1, startSlot: 18, lessonStartAtUtc8: new Date('2026-02-16T01:00:00Z') },
      { weekIndex: 4, weekday: 1, startSlot: 18, lessonStartAtUtc8: new Date('2026-02-23T01:00:00Z') },
    ],
    skippedWeeks: [],
  });
}

describe('AutoRenewalBatchWorkflow', () => {
  it('returns all-zero without querying lessons when not in week 4', async () => {
    const h = buildWorkflow();

    const result = await h.workflow.runMondayAutoRenewalScan(new Date('2026-01-06T00:30:00Z'));

    expect(result).toEqual({
      generatedOrderCount: 0,
      reservedHoldCount: 0,
      skippedCount: 0,
      skippedReasons: {},
    });
    expect(h.timeslotMapper.listFixedCycleLessonsForRenewal).not.toHaveBeenCalled();
  });

  it('creates a 1v1 order with item, holds and min-branch boundary, then dispatches FIRST_BILL', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 1,
      reservedHoldCount: 1,
      skippedCount: 0,
      skippedReasons: {},
    });

    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        orderKind: 'ONE_ON_ONE',
        source: 'AUTO_RENEWAL',
        status: 'PENDING_CONFIRM',
        studentProfileId: 'stu000000001',
        parentAccountId: 'accParent001',
        classId: null,
        holderAccountId: 'accHolder001',
        intendedTeacherProfileId: 'tch000000001',
        totalLessons: 4,
        expectedPoints: 480,
        receivedPoints: 480,
        renewalCycleStart: NEXT_CYCLE,
        renewalTargetKey: '1v1:stu000000001:tch000000001',
        createdBy: 'SYSTEM',
        holdSkipReason: null,
      }),
      h.client
    );

    expect(h.courseOrderItemMapper.bulkInsert).toHaveBeenCalledWith(
      'ord1',
      [
        {
          lineNo: 1,
          priceTierId: 'prt000000001',
          priceTierPoints: 120,
          lessonCount: 4,
          allocatedPoints: 480,
        },
      ],
      h.client
    );

    expect(h.scheduleHoldPort.reserveHolds).toHaveBeenCalledWith(
      h.client,
      expect.objectContaining({
        orderId: 'ord1',
        slotKind: 'ONE_ON_ONE',
        teacherId: 'tch000000001',
        studentProfileId: 'stu000000001',
        classId: null,
        nextCycleStartUtc8: NEXT_CYCLE,
        slots: [1, 2, 3, 4].map((weekIndex) => ({
          weekday: 1,
          startSlot: 18,
          weekIndex,
        })),
      })
    );

    expect(h.courseOrderMapper.updateAutoRenewalBoundary).toHaveBeenCalledWith(
      'ord1',
      { overdueCancelAt: new Date('2026-02-01T01:00:00Z'), holdSkipReason: null, holdSkippedWeeks: null },
      h.client
    );

    expect(h.entityStateLogMapper.append).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'COURSE_ORDER',
        entityId: 'ord1',
        fromStatus: null,
        toStatus: 'PENDING_CONFIRM',
      }),
      h.client
    );

    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'FIRST_BILL',
      orderId: 'ord1',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accHolder001',
      parentAccountId: 'accParent001',
      classId: null,
    });
  });

  it('derives the 1v1 funds holder from the earliest FIXED lesson, ignoring an earlier TEMP lesson', async () => {
    const h = buildWorkflow();
    const temp = makeTimeslot({
      id: 'tsTemp0',
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      scheduleKind: 'TEMP',
      studentProfileId: 'stu000000001',
      classId: null,
      originalTeacherId: 'tch000000001',
      currentTeacherId: 'tch000000001',
      holderAccountId: 'accTempHolder',
      lessonDate: '2026-01-05',
      slotStartAt: '09:00',
    });
    const fixed = ['2026-01-12', '2026-01-19', '2026-01-26'].map((date, index) =>
      makeTimeslot({
        id: `tsFix${index}`,
        slotKind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
        scheduleKind: 'FIXED',
        studentProfileId: 'stu000000001',
        classId: null,
        originalTeacherId: 'tch000000001',
        currentTeacherId: 'tch000000001',
        holderAccountId: 'accHolder001',
        lessonDate: date,
        slotStartAt: '09:00',
      })
    );
    setupOneOnOneSuccess(h, [temp, ...fixed]);

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.generatedOrderCount).toBe(1);
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ holderAccountId: 'accHolder001' }),
      h.client
    );
  });

  it('keeps Sunday 00:00 boundary with ZERO_FREE_WEEKS when reservation is empty (0/4)', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);
    h.scheduleHoldPort.reserveHolds.mockResolvedValue({
      reservedSlots: [],
      skippedWeeks: [1, 2, 3, 4],
    });

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 1,
      reservedHoldCount: 0,
      skippedCount: 0,
      skippedReasons: {},
    });
    expect(h.courseOrderMapper.updateAutoRenewalBoundary).toHaveBeenCalledWith(
      'ord1',
      {
        overdueCancelAt: new Date('2026-01-31T16:00:00Z'),
        holdSkipReason: 'ZERO_FREE_WEEKS',
        holdSkippedWeeks: null,
      },
      h.client
    );
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledTimes(2);
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'FIRST_BILL', orderId: 'ord1' })
    );
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'ZERO_FREE_WEEKS',
      orderId: 'ord1',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accHolder001',
      parentAccountId: 'accParent001',
      classId: null,
      cycleStart: NEXT_CYCLE,
    });
  });

  it('does not emit ZERO_FREE_WEEKS when at least one week is reserved', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);

    await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledTimes(1);
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'FIRST_BILL', orderId: 'ord1' })
    );
    expect(
      h.notificationPort.dispatchAfterCommit.mock.calls.some(
        ([event]) => (event as { type: string }).type === 'ZERO_FREE_WEEKS'
      )
    ).toBe(false);
  });

  it('still creates the order with HOLD_PORT_NOT_READY when the hold port is not ready', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);
    h.scheduleHoldPort.isReady.mockReturnValue(false);

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 1,
      reservedHoldCount: 0,
      skippedCount: 0,
      skippedReasons: {},
    });
    expect(h.scheduleHoldPort.reserveHolds).not.toHaveBeenCalled();
    expect(h.courseOrderMapper.updateAutoRenewalBoundary).toHaveBeenCalledWith(
      'ord1',
      {
        overdueCancelAt: new Date('2026-01-31T16:00:00Z'),
        holdSkipReason: 'HOLD_PORT_NOT_READY',
        holdSkippedWeeks: null,
      },
      h.client
    );
  });

  it('skips ALREADY_EXISTS without re-inserting when a non-cancelled renewal order exists', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);
    h.courseOrderMapper.findAutoRenewalNonCancelled.mockResolvedValue({ id: 'ordExisting' });

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 0,
      reservedHoldCount: 0,
      skippedCount: 1,
      skippedReasons: { ALREADY_EXISTS: 1 },
    });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips ALREADY_EXISTS on an in-transaction unique-index conflict (insert returns null)', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);
    h.courseOrderMapper.createAutoRenewalOrderIdempotent.mockResolvedValue(null);

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 0,
      reservedHoldCount: 0,
      skippedCount: 1,
      skippedReasons: { ALREADY_EXISTS: 1 },
    });
    expect(h.courseOrderItemMapper.bulkInsert).not.toHaveBeenCalled();
    expect(h.courseOrderMapper.updateAutoRenewalBoundary).not.toHaveBeenCalled();
    expect(h.entityStateLogMapper.append).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips with TEACHER_RESIGNATION and dispatches SKIPPED_RESIGNATION without creating an order', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(oneOnOneLessons());
    h.teacherProfileMapper.findById.mockResolvedValue(
      makeTeacher({ monitorProfileId: 'mon000000001', resignationDate: '2026-02-02' })
    );
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.studentProfileMapper.findById.mockResolvedValue(makeStudent({ accountId: 'accParent001' }));

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ TEACHER_RESIGNATION: 1 });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'SKIPPED_RESIGNATION',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accMon00001',
      parentAccountId: null,
      classId: null,
    });
  });

  it('skips 1v1 renewal with STUDENT_NOT_ACTIVE when the student status is ARCHIVED', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(oneOnOneLessons());
    h.teacherProfileMapper.findById.mockResolvedValue(
      makeTeacher({ monitorProfileId: 'mon000000001' })
    );
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.studentProfileMapper.findById.mockResolvedValue(makeStudent({ status: 'ARCHIVED' }));

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ STUDENT_NOT_ACTIVE: 1 });
    expect(result.generatedOrderCount).toBe(0);
    expect(result.reservedHoldCount).toBe(0);
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.scheduleHoldPort.reserveHolds).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips 1v1 renewal with STUDENT_NOT_ACTIVE when the student profile is missing', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(oneOnOneLessons());
    h.teacherProfileMapper.findById.mockResolvedValue(
      makeTeacher({ monitorProfileId: 'mon000000001' })
    );
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.studentProfileMapper.findById.mockResolvedValue(null);

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ STUDENT_NOT_ACTIVE: 1 });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.scheduleHoldPort.reserveHolds).not.toHaveBeenCalled();
  });

  it('skips with HANDOVER_FROZEN against the funds holder and dispatches holder + parent', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(oneOnOneLessons());
    h.teacherProfileMapper.findById.mockResolvedValue(
      makeTeacher({ monitorProfileId: 'mon000000001' })
    );
    // Teacher's monitor is not frozen; the funds holder's monitor is.
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.monitorProfileMapper.findByAccountId.mockResolvedValue(
      makeMonitor({
        id: 'monHolder01',
        accountId: 'accHolder001',
        handoverFrozenAt: new Date('2026-01-20T00:00:00Z'),
        handoverExpiresAt: new Date('2026-02-15T00:00:00Z'),
      })
    );
    h.studentProfileMapper.findById.mockResolvedValue(
      makeStudent({ accountId: 'accParent001' })
    );

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ HANDOVER_FROZEN: 1 });
    expect(h.monitorProfileMapper.findByAccountId).toHaveBeenCalledWith('accHolder001');
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'SKIPPED_HANDOVER_FROZEN',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accHolder001',
      parentAccountId: 'accParent001',
      classId: null,
    });
  });

  it('skips with NO_EFFECTIVE_TIER and dispatches SKIPPED_NO_EFFECTIVE_TIER without creating an order', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(oneOnOneLessons());
    h.teacherProfileMapper.findById.mockResolvedValue(makeTeacher({ monitorProfileId: 'mon000000001' }));
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.studentProfileMapper.findById.mockResolvedValue(makeStudent());
    h.teacherPricingPort.getEffectiveTierOnDate.mockResolvedValue({
      priceTierId: null,
      pricePoints: null,
    });

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ NO_EFFECTIVE_TIER: 1 });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'SKIPPED_NO_EFFECTIVE_TIER',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accMon00001',
      parentAccountId: 'accParent001',
      classId: null,
    });
  });

  it('creates a GROUP order with class fee pricing, NULL expected_points and GROUP double-slot reservation', async () => {
    const h = buildWorkflow();
    setupGroupSuccess(h);

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 1,
      reservedHoldCount: 4,
      skippedCount: 0,
      skippedReasons: {},
    });

    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        orderKind: 'GROUP',
        studentProfileId: null,
        classId: 'cls000000001',
        holderAccountId: 'accMon00001',
        intendedTeacherProfileId: null,
        totalLessons: 4,
        expectedPoints: null,
        receivedPoints: 800,
        renewalTargetKey: 'grp:cls000000001',
      }),
      h.client
    );

    expect(h.priceTierMapper.listAll).not.toHaveBeenCalled();
    expect(h.courseOrderItemMapper.bulkInsert).not.toHaveBeenCalled();

    expect(h.scheduleHoldPort.reserveHolds).toHaveBeenCalledWith(
      h.client,
      expect.objectContaining({
        slotKind: 'GROUP',
        teacherId: 'tchGroup001',
        studentProfileId: null,
        classId: 'cls000000001',
        slots: [1, 2, 3, 4].map((weekIndex) => ({ weekday: 1, startSlot: 18, weekIndex })),
      })
    );

    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'FIRST_BILL',
        orderId: 'ordGrp',
        kind: 'GROUP',
        holderAccountId: 'accMon00001',
        parentAccountId: null,
        classId: 'cls000000001',
      })
    );
  });

  it('creates GROUP order directly from class feePointsPerLesson even when no price_tiers row matches', async () => {
    const h = buildWorkflow();
    setupGroupSuccess(h, { tier: null });

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 1,
      reservedHoldCount: 4,
      skippedCount: 0,
      skippedReasons: {},
    });
    expect(h.priceTierMapper.listAll).not.toHaveBeenCalled();
    expect(h.courseOrderItemMapper.bulkInsert).not.toHaveBeenCalled();
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        orderKind: 'GROUP',
        expectedPoints: null,
        receivedPoints: 800,
      }),
      h.client
    );
  });

  it('skips GROUP with GROUP_TEACHER_UNASSIGNED when the class has no teacher', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(groupLessons());
    h.classMapper.findById.mockResolvedValue(
      makeClass({ id: 'cls000000001', monitorProfileId: 'mon000000001', teacherProfileId: null })
    );

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ GROUP_TEACHER_UNASSIGNED: 1 });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it.each(['DISSOLVED_EARLY', 'ARCHIVED'] as const)(
    'skips GROUP with GROUP_NOT_ACTIVE when class status is %s',
    async (status) => {
      const h = buildWorkflow();
      h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(groupLessons());
      h.classMapper.findById.mockResolvedValue(
        makeClass({
          id: 'cls000000001',
          monitorProfileId: 'mon000000001',
          teacherProfileId: 'tchGroup001',
          status,
        })
      );

      const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

      expect(result.skippedReasons).toEqual({ GROUP_NOT_ACTIVE: 1 });
      expect(h.teacherProfileMapper.findById).not.toHaveBeenCalled();
      expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
      expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
    }
  );

  it('skips GROUP with GROUP_AUTO_RENEWAL_PAUSED when the class paused fixed renewal', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(groupLessons());
    h.classMapper.findById.mockResolvedValue(
      makeClass({
        id: 'cls000000001',
        monitorProfileId: 'mon000000001',
        teacherProfileId: 'tchGroup001',
        autoRenewalPaused: true,
      })
    );

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ GROUP_AUTO_RENEWAL_PAUSED: 1 });
    expect(h.teacherProfileMapper.findById).not.toHaveBeenCalled();
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('skips GROUP with TEACHER_RESIGNATION when the group teacher resigns before a reserved date', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(groupLessons());
    h.classMapper.findById.mockResolvedValue(
      makeClass({ id: 'cls000000001', monitorProfileId: 'mon000000001', teacherProfileId: 'tchGroup001' })
    );
    h.teacherProfileMapper.findById.mockResolvedValue(
      makeTeacher({ id: 'tchGroup001', resignationDate: '2026-02-02' })
    );
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ TEACHER_RESIGNATION: 1 });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'SKIPPED_RESIGNATION',
      targetKey: 'grp:cls000000001',
      kind: 'GROUP',
      holderAccountId: 'accMon00001',
      parentAccountId: null,
      classId: 'cls000000001',
    });
  });

  it('skips GROUP with HANDOVER_FROZEN when the class monitor is frozen', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(groupLessons());
    h.classMapper.findById.mockResolvedValue(
      makeClass({ id: 'cls000000001', monitorProfileId: 'mon000000001', teacherProfileId: 'tchGroup001' })
    );
    h.teacherProfileMapper.findById.mockResolvedValue(makeTeacher({ id: 'tchGroup001' }));
    h.monitorProfileMapper.findById.mockResolvedValue(
      makeMonitor({
        accountId: 'accMon00001',
        handoverFrozenAt: new Date('2026-01-20T00:00:00Z'),
        handoverExpiresAt: new Date('2026-02-15T00:00:00Z'),
      })
    );

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ HANDOVER_FROZEN: 1 });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'SKIPPED_HANDOVER_FROZEN',
      targetKey: 'grp:cls000000001',
      kind: 'GROUP',
      holderAccountId: 'accMon00001',
      parentAccountId: null,
      classId: 'cls000000001',
    });
  });

  it('isolates a per-candidate error and continues generating later candidates', async () => {
    const h = buildWorkflow();
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue([
      ...oneOnOneLessons('stu000000001', 'tch000000001', 'accHolder001'),
      ...oneOnOneLessons('stu000000002', 'tch000000002', 'accHolder002'),
    ]);
    h.teacherProfileMapper.findById.mockImplementation((id: string) => {
      if (id === 'tch000000001') {
        return Promise.reject(new Error('teacher lookup boom'));
      }
      return Promise.resolve(makeTeacher({ id }));
    });
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.studentProfileMapper.findById.mockImplementation((id: string) =>
      Promise.resolve(makeStudent({ id, accountId: `accParent_${id}` }))
    );
    h.teacherPricingPort.getEffectiveTierOnDate.mockResolvedValue({
      priceTierId: 'prt000000001',
      pricePoints: 120,
    });
    h.courseOrderMapper.createAutoRenewalOrderIdempotent.mockResolvedValue({ id: 'ord2' });
    h.scheduleHoldPort.isReady.mockReturnValue(true);
    h.scheduleHoldPort.reserveHolds.mockResolvedValue({
      reservedSlots: [
        { weekIndex: 1, weekday: 1, startSlot: 18, lessonStartAtUtc8: new Date('2026-02-02T01:00:00Z') },
      ],
      skippedWeeks: [],
    });

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.generatedOrderCount).toBe(1);
    expect(result.skippedReasons).toEqual({ ERROR: 1 });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledTimes(1);
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ renewalTargetKey: '1v1:stu000000002:tch000000002' }),
      h.client
    );
  });

  it('records ERROR and skips boundary/state-log/notification when the item insert fails', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);
    h.courseOrderItemMapper.bulkInsert.mockRejectedValue(new Error('detail insert failed'));

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 0,
      reservedHoldCount: 0,
      skippedCount: 1,
      skippedReasons: { ERROR: 1 },
    });
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledTimes(1);
    expect(h.courseOrderMapper.updateAutoRenewalBoundary).not.toHaveBeenCalled();
    expect(h.entityStateLogMapper.append).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).not.toHaveBeenCalled();
  });

  it('persists PARTIAL_CONFLICT_SKIPPED with holdSkippedWeeks and dispatches PARTIAL_WEEKS_SKIPPED', async () => {
    const h = buildWorkflow();
    setupOneOnOneSuccess(h);
    h.scheduleHoldPort.reserveHolds.mockResolvedValue({
      reservedSlots: [
        { weekIndex: 1, weekday: 1, startSlot: 18, lessonStartAtUtc8: new Date('2026-02-02T01:00:00Z') },
        { weekIndex: 3, weekday: 1, startSlot: 18, lessonStartAtUtc8: new Date('2026-02-16T01:00:00Z') },
      ],
      skippedWeeks: [2, 4],
    });

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result).toEqual({
      generatedOrderCount: 1,
      reservedHoldCount: 2,
      skippedCount: 0,
      skippedReasons: {},
    });

    const expectedSkippedWeeks = [
      { weekIndex: 2, lessonDate: '2026-02-09', reason: 'CONFLICT_OR_UNAVAILABLE' },
      { weekIndex: 4, lessonDate: '2026-02-23', reason: 'CONFLICT_OR_UNAVAILABLE' },
    ];
    expect(h.courseOrderMapper.updateAutoRenewalBoundary).toHaveBeenCalledWith(
      'ord1',
      {
        overdueCancelAt: new Date('2026-02-01T01:00:00Z'),
        holdSkipReason: 'PARTIAL_CONFLICT_SKIPPED',
        holdSkippedWeeks: expectedSkippedWeeks,
      },
      h.client
    );

    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ type: 'FIRST_BILL', orderId: 'ord1' })
    );
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenNthCalledWith(2, {
      type: 'PARTIAL_WEEKS_SKIPPED',
      orderId: 'ord1',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accHolder001',
      parentAccountId: 'accParent001',
      classId: null,
      skippedWeeks: expectedSkippedWeeks,
      teacherMonitorAccountId: 'accMon00001',
    });
  });

  it('generates 1v1 auto-renewal for UNBOUND trial student when within trial lesson limit', async () => {
    const h = buildWorkflow({
      systemConfigService: {
        getTrialOrderMaxLessons: jest.fn().mockResolvedValue(5),
        getGlobalCycleAnchorMonday: jest.fn().mockResolvedValue('2026-01-05'),
        getUrgentRemindHours: jest.fn().mockResolvedValue(24),
      } as never,
    });
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(oneOnOneLessons());
    h.teacherProfileMapper.findById.mockResolvedValue(
      makeTeacher({ monitorProfileId: 'mon000000001' })
    );
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.monitorProfileMapper.findByAccountId.mockResolvedValue(
      makeMonitor({ accountId: 'accHolder001', handoverFrozenAt: null })
    );
    h.studentProfileMapper.findById.mockResolvedValue(
      makeStudent({ status: 'UNBOUND', accountId: null })
    );
    h.courseOrderMapper.findAutoRenewalNonCancelled.mockResolvedValue(null);
    h.teacherPricingPort.getEffectiveTierOnDate.mockResolvedValue({
      priceTierId: 'prt000000001',
      pricePoints: 120,
    });
    h.courseOrderMapper.createAutoRenewalOrderIdempotent.mockResolvedValue({
      order: { id: 'ord_trial_ren1', editVersion: 0 },
      created: true,
    });
    h.scheduleHoldPort.reserveHolds.mockResolvedValue({
      reservedSlots: [{ lessonStartAtUtc8: new Date('2026-02-02T01:00:00Z') }],
      skippedWeeks: [],
    });

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.generatedOrderCount).toBe(1);
    expect(result.skippedCount).toBe(0);
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        parentAccountId: null,
        holderAccountId: 'accHolder001',
      }),
      h.client
    );
  });

  it('skips UNBOUND 1v1 auto-renewal with TRIAL_ORDER_LESSON_LIMIT using total 4-week lessonCount and scheduleSummary', async () => {
    const h = buildWorkflow({
      systemConfigService: {
        getTrialOrderMaxLessons: jest.fn().mockResolvedValue(3),
        getGlobalCycleAnchorMonday: jest.fn().mockResolvedValue('2026-01-05'),
        getUrgentRemindHours: jest.fn().mockResolvedValue(24),
      } as never,
    });
    h.timeslotMapper.listFixedCycleLessonsForRenewal.mockResolvedValue(oneOnOneLessons());
    h.teacherProfileMapper.findById.mockResolvedValue(
      makeTeacher({ monitorProfileId: 'mon000000001' })
    );
    h.monitorProfileMapper.findById.mockResolvedValue(makeMonitor({ accountId: 'accMon00001' }));
    h.studentProfileMapper.findById.mockResolvedValue(
      makeStudent({ status: 'UNBOUND', accountId: null })
    );

    const result = await h.workflow.runMondayAutoRenewalScan(WEEK4_NOW);

    expect(result.skippedReasons).toEqual({ TRIAL_ORDER_LESSON_LIMIT: 1 });
    expect(result.generatedOrderCount).toBe(0);
    expect(h.courseOrderMapper.createAutoRenewalOrderIdempotent).not.toHaveBeenCalled();
    expect(h.notificationPort.dispatchAfterCommit).toHaveBeenCalledWith({
      type: 'SKIPPED_TRIAL_LIMIT',
      targetKey: '1v1:stu000000001:tch000000001',
      kind: 'ONE_ON_ONE',
      holderAccountId: 'accHolder001',
      parentAccountId: null,
      classId: null,
      reason: 'Mon 09:00',
      lessonCount: 4,
      maxLessons: 3,
    });
  });
});

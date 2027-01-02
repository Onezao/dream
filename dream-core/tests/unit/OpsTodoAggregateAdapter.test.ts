/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { EntityDisplayCacheService, OpsTodoAggregateAdapter } from '../../src/index.js';

const NOW_MS = Date.parse('2026-03-15T10:00:00.000Z');
const MS_PER_HOUR = 3_600_000;

const MON_ID = 'mon_00000001';
const MON_ACCOUNT = 'acc_mon_0001';
const TCH_ID = 'tch_00000001';
const TCH_ID_2 = 'tch_00000002';
const CLS_ID = 'cls_00000001';
const STU_ID = 'stu_00000001';

function makeMonitor(id = MON_ID, accountId = MON_ACCOUNT, displayName = 'Monitor One') {
  return { id, accountId, displayName, status: 'ACTIVE' };
}

function makeTeacher(
  id = TCH_ID,
  monitorProfileId: string | null = MON_ID,
  displayName = 'Teacher One',
  monitorDisplayName = 'Monitor One'
) {
  return {
    id,
    accountId: 'acc_teacher1',
    status: 'ACTIVE',
    displayName,
    monitorProfileId,
    nationalityTimezone: '',
    currentPriceTierId: null,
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
    createdAt: new Date(NOW_MS),
    updatedAt: new Date(NOW_MS),
    deletedAt: null,
    monitorDisplayName,
    priceTierPoints: null,
    priceTierLabelZh: null,
    priceTierLabelEn: null,
  };
}

function makeTs(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord_00000001',
    studentProfileId: STU_ID,
    classId: null,
    holderAccountId: MON_ACCOUNT,
    priceTierPoints: null,
    extraPrepFeePoints: 0,
    totalPoints: 0,
    scheduleKind: 'FIXED',
    cancelledReason: null,
    lessonDate: '2026-03-15',
    slotStartAt: '18:00',
    slotEndAt: '18:50',
    lessonStartAt: new Date(NOW_MS + 2 * MS_PER_HOUR),
    lessonEndAt: new Date(NOW_MS + 2 * MS_PER_HOUR + 50 * 60 * 1000),
    originalTeacherId: TCH_ID,
    currentTeacherId: TCH_ID,
    actualStudentProfileId: STU_ID,
    leaveState: 'NONE',
    scheduleBatchId: null,
    completedAt: null,
    transferNote: null,
    handoverTransferOrderId: null,
    createdAt: new Date(NOW_MS),
    updatedAt: new Date(NOW_MS),
    ...overrides,
  };
}

interface MockMappers {
  substitutionTicketMapper: { findActivePendingTicketsForTab3: jest.Mock };
  timeslotMapper: { findByIds: jest.Mock };
  attendanceAnomalyMapper: { list: jest.Mock };
  courseOrderMapper: { listByFilter: jest.Mock };
  transferOrderMapper: { list: jest.Mock };
  teacherSalaryReportMapper: { list: jest.Mock };
  teacherProfileMapper: {
    findAllWithDetails: jest.Mock;
    findById: jest.Mock;
  };
  classMapper: {
    findByIds: jest.Mock;
    findById: jest.Mock;
  };
  monitorProfileMapper: {
    findAllActiveMinimal: jest.Mock;
    findById: jest.Mock;
  };
  studentProfileMapper: { findNamesByIds: jest.Mock };
  homeBadgeReadMapper?: {
    queryAdminOpsBadges: jest.Mock;
    queryMonitorOpsBadges: jest.Mock;
  };
}

function buildAdapter(overrides: Partial<MockMappers> = {}) {
  const mappers: MockMappers = {
    substitutionTicketMapper: {
      findActivePendingTicketsForTab3: jest.fn(async () => []),
    },
    timeslotMapper: { findByIds: jest.fn(async () => []) },
    attendanceAnomalyMapper: { list: jest.fn(async () => []) },
    courseOrderMapper: { listByFilter: jest.fn(async () => []) },
    transferOrderMapper: { list: jest.fn(async () => []) },
    teacherSalaryReportMapper: { list: jest.fn(async () => []) },
    teacherProfileMapper: {
      findAllWithDetails: jest.fn(async () => []),
      findById: jest.fn(async () => null),
    },
    classMapper: {
      findByIds: jest.fn(async () => new Map()),
      findById: jest.fn(async () => null),
    },
    monitorProfileMapper: {
      findAllActiveMinimal: jest.fn(async () => []),
      findById: jest.fn(async () => null),
    },
    studentProfileMapper: { findNamesByIds: jest.fn(async () => new Map()) },
    ...overrides,
  };

  const adapter = new OpsTodoAggregateAdapter({
    ...mappers,
    now: () => NOW_MS,
  } as never);
  return { adapter, mappers };
}

describe('OpsTodoAggregateAdapter', () => {
  it('normalizes all five categories for admin ALL scope and keeps REFUND zero', async () => {
    const tsSub = makeTs('ts_000000001', { leaveState: 'PENDING_REASSIGN' });
    const tsDispatch = makeTs('ts_000000002', {
      currentTeacherId: TCH_ID_2,
      originalTeacherId: TCH_ID_2,
      lessonStartAt: new Date(NOW_MS + 1 * MS_PER_HOUR),
    });
    const orderManual = {
      id: 'or_000000001',
      orderKind: 'ONE_ON_ONE',
      source: 'MANUAL',
      status: 'PENDING_CONFIRM',
      studentProfileId: STU_ID,
      parentAccountId: null,
      classId: null,
      holderAccountId: MON_ACCOUNT,
      intendedTeacherProfileId: TCH_ID,
      hasExtraPrepFee: false,
      totalLessons: 10,
      expectedPoints: 1000,
      receivedPoints: 1000,
      forceSubmitReason: null,
      cancelReason: null,
      negotiationStatus: null,
      negotiationTags: null,
      negotiationNote: null,
      hasProof: false,
      renewalCycleStart: null,
      renewalTargetKey: null,
      overdueCancelAt: null,
      holdSkipReason: null,
      linkedDissolvedClassId: null,
      businessRemark: null,
      editVersion: 0,
      createdBy: 'acc_admin_1',
      createdAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
    };
    const orderRenewal = {
      ...orderManual,
      id: 'or_000000002',
      source: 'AUTO_RENEWAL',
      hasProof: true,
    };
    const transfer = {
      id: 'tf_000000001',
      orderNo: 'TRF-0001',
      orderType: 'WEEKLY',
      holderAccountId: MON_ACCOUNT,
      weekStartDate: '2026-03-09',
      weekEndDate: '2026-03-15',
      status: 'PENDING_CONFIRM',
      totalPoints: 100,
      prePooledPoints: 0,
      cashDuePoints: 100,
      totalSlotCount: 2,
      proofFileKeys: [],
      proxySubmittedBy: null,
      proxyNote: null,
      rejectReason: null,
      voidReason: null,
      approvedBy: null,
      approvedAt: null,
      dueAt: new Date(NOW_MS + 2 * MS_PER_HOUR),
      createdAt: new Date(NOW_MS - 2 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 2 * MS_PER_HOUR),
    };
    const salaryReport = {
      id: 'sr_000000001',
      reportNo: 'SAL-0001',
      teacherId: TCH_ID,
      isoWeekCode: '2026-W11',
      weekStartDate: '2026-03-09',
      weekEndDate: '2026-03-15',
      status: 'DRAFT_REVIEW',
      oneOnOneRegularCount: 1,
      subCoverCount: 0,
      sub1v1Count: 0,
      subGroupCount: 0,
      groupRegularCount: 0,
      extraPrepFeeCount: 0,
      actualAttendanceTotalCount: 1,
      adjustmentNetCount: 0,
      payoutSettlementTotalCount: 100,
      hasIrregularWarning: false,
      manual1v1RatePoints: null,
      manualGroupRatePoints: null,
      trialTotalPoints: null,
      proofFileKey: null,
      payoutNote: null,
      warningMessage: null,
      paidBy: null,
      paidAt: null,
      createdAt: new Date(NOW_MS - 3 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 3 * MS_PER_HOUR),
    };

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000000001', timeslotId: tsSub.id },
        ]),
      },
      attendanceAnomalyMapper: {
        list: jest.fn(async () => [
          {
            id: 'an_000000001',
            timeslotId: tsDispatch.id,
            anomalyType: 'TEACHER_ABSENT',
          },
        ]),
      },
      courseOrderMapper: {
        listByFilter: jest.fn(async () => [orderManual, orderRenewal]),
      },
      transferOrderMapper: {
        list: jest.fn(async () => [transfer]),
      },
      teacherSalaryReportMapper: {
        list: jest.fn(async (filter: { status?: string }) =>
          filter.status === 'DRAFT_REVIEW' ? [salaryReport] : []
        ),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [
          makeTeacher(TCH_ID, MON_ID, 'Teacher One'),
          makeTeacher(TCH_ID_2, MON_ID, 'Teacher Two'),
        ]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      timeslotMapper: {
        findByIds: jest.fn(async () => [tsSub, tsDispatch]),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map([[STU_ID, { englishName: 'Leo Zhang', nickname: 'Leo' }]])),
      },
    });

    const result = await adapter.getOpsTodos({
      role: 'admin',
      accountId: 'acc_admin_1',
      nowMs: NOW_MS,
      query: { monitorScope: 'ALL', category: 'ALL', limit: 20 },
    });

    expect(result.counts).toEqual({
      ALL: 6,
      SCHEDULING: 2,
      RENEWAL: 2,
      REFUND: 0,
      TRANSFER: 1,
      SALARY: 1,
    });

    const byType = new Map(result.items.map((i) => [i.todoType, i]));
    expect(byType.get('SUB_REQUIRED')?.category).toBe('SCHEDULING');
    expect(byType.get('DAILY_DISPATCH')?.category).toBe('SCHEDULING');
    expect(byType.get('COURSE_ORDER')?.category).toBe('RENEWAL');
    expect(byType.get('RENEWAL')?.category).toBe('RENEWAL');
    expect(byType.get('RENEWAL')?.badgeCode).toBe('RENEWAL_PROOF_PENDING_REVIEW');
    expect(byType.get('TRANSFER_AUDIT')?.category).toBe('TRANSFER');
    expect(byType.get('WEEKLY_SETTLEMENT')?.category).toBe('SALARY');
    expect(result.items.every((i) => i.todoId.length === 12)).toBe(true);
  });

  it('merges adjacent group double slots into one card and dedups anomalies per timeslot', async () => {
    const tsG1 = makeTs('ts_000000010', {
      slotKind: 'GROUP',
      classId: CLS_ID,
      studentProfileId: null,
      actualStudentProfileId: null,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      lessonStartAt: new Date(NOW_MS + 2 * MS_PER_HOUR),
    });
    const tsG2 = makeTs('ts_000000011', {
      slotKind: 'GROUP',
      classId: CLS_ID,
      studentProfileId: null,
      actualStudentProfileId: null,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '19:00',
      slotEndAt: '20:00',
      lessonStartAt: new Date(NOW_MS + 3 * MS_PER_HOUR),
    });

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000000010', timeslotId: tsG1.id },
          { id: 'tk_000000011', timeslotId: tsG2.id },
        ]),
      },
      attendanceAnomalyMapper: {
        list: jest.fn(async () => [
          { id: 'an_000000010', timeslotId: 'ts_000000020', anomalyType: 'TEACHER_ABSENT' },
          { id: 'an_000000011', timeslotId: 'ts_000000020', anomalyType: 'TEACHER_LATE' },
        ]),
      },
      timeslotMapper: {
        findByIds: jest.fn(async (ids: string[]) => {
          const all = [tsG1, tsG2, makeTs('ts_000000020', { lessonStartAt: new Date(NOW_MS + 1 * MS_PER_HOUR) })];
          return all.filter((t) => ids.includes(t.id));
        }),
      },
      classMapper: {
        findByIds: jest.fn(async () => new Map([[CLS_ID, { id: CLS_ID, monitorProfileId: MON_ID, name: 'Class A', shortName: 'A', teacherProfileId: TCH_ID }]])),
        findById: jest.fn(async () => ({ id: CLS_ID, monitorProfileId: MON_ID })),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map()),
      },
    });

    const result = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'all', category: 'ALL', limit: 20 },
    });

    const subItems = result.items.filter((i) => i.todoType === 'SUB_REQUIRED');
    expect(subItems).toHaveLength(1);
    expect(subItems[0].startTime).toBe('18:00');
    expect(subItems[0].endTime).toBe('20:00');
    expect(subItems[0].lessonCount).toBe(2);
    expect(subItems[0].isGroup).toBe(true);
    expect(subItems[0].className).toBe('Class A');
    expect(subItems[0].timeslotIds).toEqual([tsG1.id, tsG2.id]);
    expect(subItems[0].ticketIds).toEqual(['tk_000000010', 'tk_000000011']);
    expect(subItems[0].slots).toEqual([
      { tsId: tsG1.id, ticketId: 'tk_000000010', startTime: '18:00', endTime: '19:00' },
      { tsId: tsG2.id, ticketId: 'tk_000000011', startTime: '19:00', endTime: '20:00' },
    ]);
    expect(result.items.filter((i) => i.todoType === 'DAILY_DISPATCH')).toHaveLength(1);
    expect(result.counts.SCHEDULING).toBe(2);
  });

  it('merges strictly consecutive 1v1 SUB_REQUIRED slots for the same student and splits non-consecutive or different-student slots', async () => {
    const stu2 = 'stu_00000002';
    const tsS1A = makeTs('ts_000001001', {
      studentProfileId: STU_ID,
      actualStudentProfileId: STU_ID,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:00',
      slotEndAt: '18:30',
      lessonStartAt: new Date(NOW_MS + 2 * MS_PER_HOUR),
    });
    const tsS1B = makeTs('ts_000001002', {
      studentProfileId: STU_ID,
      actualStudentProfileId: STU_ID,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:30',
      slotEndAt: '19:00',
      lessonStartAt: new Date(NOW_MS + 2.5 * MS_PER_HOUR),
    });
    const tsS1Gap = makeTs('ts_000001003', {
      studentProfileId: STU_ID,
      actualStudentProfileId: STU_ID,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '19:30',
      slotEndAt: '20:00',
      lessonStartAt: new Date(NOW_MS + 3.5 * MS_PER_HOUR),
    });
    const tsS2 = makeTs('ts_000001004', {
      studentProfileId: stu2,
      actualStudentProfileId: stu2,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '19:00',
      slotEndAt: '19:30',
      lessonStartAt: new Date(NOW_MS + 3 * MS_PER_HOUR),
    });

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000001002', timeslotId: tsS1B.id },
          { id: 'tk_000001004', timeslotId: tsS2.id },
          { id: 'tk_000001001', timeslotId: tsS1A.id },
          { id: 'tk_000001003', timeslotId: tsS1Gap.id },
        ]),
      },
      timeslotMapper: {
        findByIds: jest.fn(async () => [tsS1A, tsS1B, tsS1Gap, tsS2]),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () =>
          new Map([
            [STU_ID, { englishName: 'Leo Zhang', nickname: 'Leo' }],
            [stu2, { englishName: 'Mia Chen', nickname: 'Mia' }],
          ])
        ),
      },
    });

    const result = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'SCHEDULING', limit: 20 },
    });

    expect(result.counts.SCHEDULING).toBe(3);
    expect(result.counts.ALL).toBe(3);
    expect(result.items).toHaveLength(3);

    const mergedCard = result.items.find((i) => i.todoId === 'tk_000001001');
    expect(mergedCard).toMatchObject({
      todoId: 'tk_000001001',
      tsId: tsS1A.id,
      startTime: '18:00',
      endTime: '19:00',
      lessonCount: 2,
      timeslotIds: [tsS1A.id, tsS1B.id],
      ticketIds: ['tk_000001001', 'tk_000001002'],
      isGroup: false,
      slots: [
        { tsId: tsS1A.id, ticketId: 'tk_000001001', startTime: '18:00', endTime: '18:30' },
        { tsId: tsS1B.id, ticketId: 'tk_000001002', startTime: '18:30', endTime: '19:00' },
      ],
    });

    const gapCard = result.items.find((i) => i.todoId === 'tk_000001003');
    expect(gapCard).toMatchObject({
      lessonCount: 1,
      startTime: '19:30',
      endTime: '20:00',
      timeslotIds: [tsS1Gap.id],
      ticketIds: ['tk_000001003'],
    });

    const stu2Card = result.items.find((i) => i.todoId === 'tk_000001004');
    expect(stu2Card).toMatchObject({
      lessonCount: 1,
      startTime: '19:00',
      endTime: '19:30',
      studentProfileId: stu2,
      timeslotIds: [tsS2.id],
      ticketIds: ['tk_000001004'],
    });
  });

  it('keeps non-consecutive GROUP SUB_REQUIRED slots split even when gap is within 30 minutes', async () => {
    const tsG1 = makeTs('ts_000001010', {
      slotKind: 'GROUP',
      classId: CLS_ID,
      studentProfileId: null,
      actualStudentProfileId: null,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:00',
      slotEndAt: '19:00',
      lessonStartAt: new Date(NOW_MS + 2 * MS_PER_HOUR),
    });
    const tsG2 = makeTs('ts_000001011', {
      slotKind: 'GROUP',
      classId: CLS_ID,
      studentProfileId: null,
      actualStudentProfileId: null,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '19:30',
      slotEndAt: '20:30',
      lessonStartAt: new Date(NOW_MS + 3.5 * MS_PER_HOUR),
    });

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000001010', timeslotId: tsG1.id },
          { id: 'tk_000001011', timeslotId: tsG2.id },
        ]),
      },
      timeslotMapper: { findByIds: jest.fn(async () => [tsG1, tsG2]) },
      classMapper: {
        findByIds: jest.fn(
          async () =>
            new Map([
              [CLS_ID, { id: CLS_ID, monitorProfileId: MON_ID, name: 'Class Alpha', shortName: 'A', teacherProfileId: TCH_ID }],
            ])
        ),
        findById: jest.fn(async () => ({ id: CLS_ID, monitorProfileId: MON_ID })),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: { findNamesByIds: jest.fn(async () => new Map()) },
    });

    const result = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'SCHEDULING', limit: 20 },
    });

    expect(result.counts.SCHEDULING).toBe(2);
    expect(result.items).toHaveLength(2);
    expect(result.items.every((i) => i.isGroup === true && i.className === 'Class Alpha' && i.lessonCount === 1)).toBe(true);
  });

  it('does not leak an adjacent >=3h slot into a cross-group <3h rescue card', async () => {
    const tsUnder3h = makeTs('ts_000001020', {
      currentTeacherId: TCH_ID_2,
      originalTeacherId: TCH_ID_2,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:00',
      slotEndAt: '18:30',
      lessonStartAt: new Date(NOW_MS + 2 * MS_PER_HOUR + 40 * 60 * 1000),
    });
    const tsAt3hPlus = makeTs('ts_000001021', {
      currentTeacherId: TCH_ID_2,
      originalTeacherId: TCH_ID_2,
      leaveState: 'PENDING_REASSIGN',
      slotStartAt: '18:30',
      slotEndAt: '19:00',
      lessonStartAt: new Date(NOW_MS + 3 * MS_PER_HOUR + 10 * 60 * 1000),
    });

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000001020', timeslotId: tsUnder3h.id },
          { id: 'tk_000001021', timeslotId: tsAt3hPlus.id },
        ]),
      },
      timeslotMapper: { findByIds: jest.fn(async () => [tsUnder3h, tsAt3hPlus]) },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [
          makeTeacher(TCH_ID_2, 'mon_00000002', 'Teacher Two', 'Monitor Two'),
        ]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [
          makeMonitor(MON_ID, MON_ACCOUNT, 'Monitor One'),
          makeMonitor('mon_00000002', 'acc_mon_0002', 'Monitor Two'),
        ]),
        findById: jest.fn(async (id: string) =>
          id === 'mon_00000002'
            ? makeMonitor('mon_00000002', 'acc_mon_0002', 'Monitor Two')
            : makeMonitor()
        ),
      },
      studentProfileMapper: { findNamesByIds: jest.fn(async () => new Map()) },
    });

    const crossResult = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'all', category: 'SCHEDULING', limit: 20 },
    });
    expect(crossResult.counts.SCHEDULING).toBe(1);
    expect(crossResult.items).toHaveLength(1);
    expect(crossResult.items[0]).toMatchObject({
      todoId: 'tk_000001020',
      tsId: tsUnder3h.id,
      startTime: '18:00',
      endTime: '18:30',
      lessonCount: 1,
      timeslotIds: [tsUnder3h.id],
      ticketIds: ['tk_000001020'],
      isCrossGroupRescue: true,
      tierRank: 2,
    });
    expect(crossResult.items[0].studentProfileId).toBeUndefined();
    expect(crossResult.items[0].teacherId).toBeUndefined();

    const ownerResult = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: 'acc_mon_0002',
      monitorProfileId: 'mon_00000002',
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'SCHEDULING', limit: 20 },
    });
    expect(ownerResult.counts.SCHEDULING).toBe(1);
    expect(ownerResult.items[0]).toMatchObject({
      todoId: 'tk_000001020',
      startTime: '18:00',
      endTime: '19:00',
      lessonCount: 2,
      timeslotIds: [tsUnder3h.id, tsAt3hPlus.id],
      ticketIds: ['tk_000001020', 'tk_000001021'],
      isCrossGroupRescue: false,
      tierRank: 1,
    });
  });

  it('applies <3h boundary: other-group visible at 2h59m, invisible at 3h, own 3-24h is tier 3', async () => {
    const ownNear = makeTs('ts_000000030', {
      currentTeacherId: TCH_ID,
      originalTeacherId: TCH_ID,
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date(NOW_MS + 2 * MS_PER_HOUR),
    });
    const otherUnder3h = makeTs('ts_000000031', {
      currentTeacherId: TCH_ID_2,
      originalTeacherId: TCH_ID_2,
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date(NOW_MS + 3 * MS_PER_HOUR - 1000),
    });
    const otherAt3h = makeTs('ts_000000032', {
      currentTeacherId: TCH_ID_2,
      originalTeacherId: TCH_ID_2,
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date(NOW_MS + 3 * MS_PER_HOUR),
    });
    const ownMid = makeTs('ts_000000033', {
      currentTeacherId: TCH_ID,
      originalTeacherId: TCH_ID,
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date(NOW_MS + 10 * MS_PER_HOUR),
    });

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000000030', timeslotId: ownNear.id },
          { id: 'tk_000000031', timeslotId: otherUnder3h.id },
          { id: 'tk_000000032', timeslotId: otherAt3h.id },
          { id: 'tk_000000033', timeslotId: ownMid.id },
        ]),
      },
      timeslotMapper: {
        findByIds: jest.fn(async () => [ownNear, otherUnder3h, otherAt3h, ownMid]),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [
          makeTeacher(TCH_ID, MON_ID, 'Teacher One'),
          makeTeacher(TCH_ID_2, 'mon_00000002', 'Teacher Two', 'Monitor Two'),
        ]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [
          makeMonitor(MON_ID, MON_ACCOUNT, 'Monitor One'),
          makeMonitor('mon_00000002', 'acc_mon_0002', 'Monitor Two'),
        ]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map()),
      },
    });

    const result = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'all', category: 'ALL', limit: 20 },
    });

    const todoIds = result.items.map((i) => i.todoId);
    expect(todoIds).toContain('tk_000000030'); // own near -> tier 1
    expect(todoIds).toContain('tk_000000031'); // other 2h59m -> visible
    expect(todoIds).not.toContain('tk_000000032'); // other 3h -> invisible
    expect(todoIds).toContain('tk_000000033'); // own 10h -> tier 3

    const ownMidItem = result.items.find((i) => i.todoId === 'tk_000000033');
    expect(ownMidItem?.tierRank).toBe(3);
    expect(ownMidItem?.severity).toBe('warning');

    const crossItem = result.items.find((i) => i.todoId === 'tk_000000031');
    expect(crossItem?.isCrossGroupRescue).toBe(true);
    expect(crossItem?.rescueAllowed).toBe(true);
    expect(crossItem?.tierRank).toBe(2);
    expect(crossItem?.studentProfileId).toBeUndefined();
    expect(crossItem?.teacherId).toBeUndefined();
  });

  it('bounds cross-group rescue with a 1h lower grace and keeps own past dispatch at tier 3', async () => {
    const tsRecent = makeTs('ts_000000070', {
      currentTeacherId: TCH_ID_2,
      originalTeacherId: TCH_ID_2,
      lessonStartAt: new Date(NOW_MS - 30 * 60 * 1000),
    });
    const tsStale = makeTs('ts_000000071', {
      currentTeacherId: TCH_ID_2,
      originalTeacherId: TCH_ID_2,
      lessonStartAt: new Date(NOW_MS - 10 * MS_PER_HOUR),
    });
    const tsOwnStale = makeTs('ts_000000072', {
      currentTeacherId: TCH_ID,
      originalTeacherId: TCH_ID,
      lessonStartAt: new Date(NOW_MS - 10 * MS_PER_HOUR),
    });

    const { adapter } = buildAdapter({
      attendanceAnomalyMapper: {
        list: jest.fn(async () => [
          { id: 'an_000000070', timeslotId: tsRecent.id, anomalyType: 'TEACHER_ABSENT' },
          { id: 'an_000000071', timeslotId: tsStale.id, anomalyType: 'TEACHER_ABSENT' },
          { id: 'an_000000072', timeslotId: tsOwnStale.id, anomalyType: 'TEACHER_ABSENT' },
        ]),
      },
      timeslotMapper: {
        findByIds: jest.fn(async () => [tsRecent, tsStale, tsOwnStale]),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [
          makeTeacher(TCH_ID, MON_ID, 'Teacher One'),
          makeTeacher(TCH_ID_2, 'mon_00000002', 'Teacher Two', 'Monitor Two'),
        ]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [
          makeMonitor(MON_ID, MON_ACCOUNT, 'Monitor One'),
          makeMonitor('mon_00000002', 'acc_mon_0002', 'Monitor Two'),
        ]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map()),
      },
    });

    const result = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'all', category: 'ALL', limit: 20 },
    });

    const ids = result.items.map((i) => i.todoId);
    expect(ids).toContain('ts_000000070'); // other 30m ago -> within 1h grace -> visible tier 2
    expect(ids).not.toContain('ts_000000071'); // other 10h ago -> excluded, no count inflation
    expect(ids).toContain('ts_000000072'); // own 10h ago -> visible as warning

    const recent = result.items.find((i) => i.todoId === 'ts_000000070');
    expect(recent?.isCrossGroupRescue).toBe(true);
    expect(recent?.tierRank).toBe(2);
    expect(recent?.severity).toBe('urgent');

    const ownStale = result.items.find((i) => i.todoId === 'ts_000000072');
    expect(ownStale?.tierRank).toBe(3);
    expect(ownStale?.severity).toBe('warning');

    expect(result.counts.SCHEDULING).toBe(2);
  });

  it('pages through more than 200 pending course orders without truncating counts', async () => {
    const makeOrder = (i: number) => ({
      id: `or_${String(i).padStart(9, '0')}`,
      orderKind: 'ONE_ON_ONE',
      source: 'MANUAL',
      status: 'PENDING_CONFIRM',
      studentProfileId: STU_ID,
      parentAccountId: null,
      classId: null,
      holderAccountId: MON_ACCOUNT,
      intendedTeacherProfileId: TCH_ID,
      hasExtraPrepFee: false,
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
      forceSubmitReason: null,
      cancelReason: null,
      negotiationStatus: null,
      negotiationTags: null,
      negotiationNote: null,
      hasProof: false,
      renewalCycleStart: null,
      renewalTargetKey: null,
      overdueCancelAt: null,
      holdSkipReason: null,
      linkedDissolvedClassId: null,
      businessRemark: null,
      editVersion: 0,
      createdBy: 'acc_admin_1',
      createdAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
    });

    const allOrders = Array.from({ length: 201 }, (_, i) => makeOrder(i));
    const listByFilter = jest.fn(async (filter: { offset?: number; limit?: number }) => {
      const offset = filter.offset ?? 0;
      const limit = filter.limit ?? 200;
      return allOrders.slice(offset, offset + limit);
    });

    const { adapter } = buildAdapter({
      courseOrderMapper: { listByFilter },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map([[STU_ID, { englishName: 'Leo Zhang', nickname: 'Leo' }]])),
      },
    });

    const result = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'ALL', limit: 20 },
    });

    expect(listByFilter).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 0, limit: 200 })
    );
    expect(listByFilter).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 200, limit: 200 })
    );
    expect(result.counts.ALL).toBe(201);
    expect(result.counts.RENEWAL).toBe(201);
  });

  it('filters admin SPECIFIC and MINE scope to the target monitor account', async () => {
    const orderMon1 = {
      id: 'or_000000080',
      orderKind: 'ONE_ON_ONE',
      source: 'MANUAL',
      status: 'PENDING_CONFIRM',
      studentProfileId: STU_ID,
      parentAccountId: null,
      classId: null,
      holderAccountId: MON_ACCOUNT,
      intendedTeacherProfileId: TCH_ID,
      hasExtraPrepFee: false,
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
      forceSubmitReason: null,
      cancelReason: null,
      negotiationStatus: null,
      negotiationTags: null,
      negotiationNote: null,
      hasProof: false,
      renewalCycleStart: null,
      renewalTargetKey: null,
      overdueCancelAt: null,
      holdSkipReason: null,
      linkedDissolvedClassId: null,
      businessRemark: null,
      editVersion: 0,
      createdBy: 'acc_admin_1',
      createdAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
    };
    const orderMon2 = { ...orderMon1, id: 'or_000000081', holderAccountId: 'acc_mon_0002' };

    const { adapter } = buildAdapter({
      courseOrderMapper: {
        listByFilter: jest.fn(async (filter: { holderAccountId?: string }) => {
          const orders = [orderMon1, orderMon2];
          return filter.holderAccountId
            ? orders.filter((o) => o.holderAccountId === filter.holderAccountId)
            : orders;
        }),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => []),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [
          makeMonitor(MON_ID, MON_ACCOUNT, 'Monitor One'),
          makeMonitor('mon_00000002', 'acc_mon_0002', 'Monitor Two'),
        ]),
        findById: jest.fn(async (id: string) =>
          id === 'mon_00000002'
            ? makeMonitor('mon_00000002', 'acc_mon_0002', 'Monitor Two')
            : makeMonitor()
        ),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map()),
      },
    });

    const specific = await adapter.getOpsTodos({
      role: 'admin',
      accountId: 'acc_admin_1',
      nowMs: NOW_MS,
      query: { monitorScope: 'SPECIFIC', monitorProfileId: 'mon_00000002', category: 'ALL', limit: 20 },
    });
    expect(specific.items.map((i) => i.todoId)).toEqual(['or_000000081']);
    expect(specific.counts.RENEWAL).toBe(1);

    const mine = await adapter.getOpsTodos({
      role: 'admin',
      accountId: 'acc_admin_1',
      monitorProfileId: 'mon_00000002',
      nowMs: NOW_MS,
      query: { monitorScope: 'MINE', category: 'ALL', limit: 20 },
    });
    expect(mine.items.map((i) => i.todoId)).toEqual(['or_000000081']);
  });

  it('counts are independent of category filter but shrink under keyword filter', async () => {
    const tsSub = makeTs('ts_000000040', { leaveState: 'PENDING_REASSIGN' });
    const order = {
      id: 'or_000000040',
      orderKind: 'ONE_ON_ONE',
      source: 'MANUAL',
      status: 'PENDING_CONFIRM',
      studentProfileId: STU_ID,
      parentAccountId: null,
      classId: null,
      holderAccountId: MON_ACCOUNT,
      intendedTeacherProfileId: TCH_ID,
      hasExtraPrepFee: false,
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
      forceSubmitReason: null,
      cancelReason: null,
      negotiationStatus: null,
      negotiationTags: null,
      negotiationNote: null,
      hasProof: false,
      renewalCycleStart: null,
      renewalTargetKey: null,
      overdueCancelAt: null,
      holdSkipReason: null,
      linkedDissolvedClassId: null,
      businessRemark: null,
      editVersion: 0,
      createdBy: 'acc_admin_1',
      createdAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
    };

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000000040', timeslotId: tsSub.id },
        ]),
      },
      courseOrderMapper: {
        listByFilter: jest.fn(async () => [order]),
      },
      timeslotMapper: { findByIds: jest.fn(async () => [tsSub]) },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map([[STU_ID, { englishName: 'Leo Zhang', nickname: 'Leo' }]])),
      },
    });

    const base = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'RENEWAL', limit: 20 },
    });
    expect(base.counts).toEqual({ ALL: 2, SCHEDULING: 1, RENEWAL: 1, REFUND: 0, TRANSFER: 0, SALARY: 0 });
    expect(base.items).toHaveLength(1);
    expect(base.items[0].todoType).toBe('COURSE_ORDER');

    const keywordHit = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'ALL', keyword: 'or_000000040', limit: 20 },
    });
    expect(keywordHit.counts).toEqual({ ALL: 1, SCHEDULING: 0, RENEWAL: 1, REFUND: 0, TRANSFER: 0, SALARY: 0 });
  });

  it('paginates by keyset without dropping or duplicating same-sortTs items', async () => {
    const mk = (id: string, startMs: number) =>
      makeTs(id, { leaveState: 'PENDING_REASSIGN', lessonStartAt: new Date(startMs) });

    const tsA = mk('ts_000000050', NOW_MS + 2 * MS_PER_HOUR);
    const tsB = mk('ts_000000051', NOW_MS + 2 * MS_PER_HOUR);
    const tsC = mk('ts_000000052', NOW_MS + 2 * MS_PER_HOUR);

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000000050', timeslotId: tsA.id },
          { id: 'tk_000000051', timeslotId: tsB.id },
          { id: 'tk_000000052', timeslotId: tsC.id },
        ]),
      },
      timeslotMapper: { findByIds: jest.fn(async () => [tsA, tsB, tsC]) },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: { findNamesByIds: jest.fn(async () => new Map()) },
    });

    const page1 = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'ALL', limit: 2 },
    });
    expect(page1.items.map((i) => i.todoId)).toEqual(['tk_000000050', 'tk_000000051']);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: {
        ownership: 'mine',
        category: 'ALL',
        limit: 2,
        cursorTier: page1.nextCursor!.tierRank,
        cursorTs: page1.nextCursor!.sortTs,
        cursorId: page1.nextCursor!.itemId,
      },
    });
    expect(page2.items.map((i) => i.todoId)).toEqual(['tk_000000052']);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();
  });

  it('exposes badge probes: dispatch/courseOrders same-source, refund always false', async () => {
    const tsSub = makeTs('ts_000000060', { leaveState: 'PENDING_REASSIGN' });
    const order = {
      id: 'or_000000060',
      orderKind: 'ONE_ON_ONE',
      source: 'MANUAL',
      status: 'PENDING_CONFIRM',
      studentProfileId: STU_ID,
      parentAccountId: null,
      classId: null,
      holderAccountId: MON_ACCOUNT,
      intendedTeacherProfileId: TCH_ID,
      hasExtraPrepFee: false,
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
      forceSubmitReason: null,
      cancelReason: null,
      negotiationStatus: null,
      negotiationTags: null,
      negotiationNote: null,
      hasProof: false,
      renewalCycleStart: null,
      renewalTargetKey: null,
      overdueCancelAt: null,
      holdSkipReason: null,
      linkedDissolvedClassId: null,
      businessRemark: null,
      editVersion: 0,
      createdBy: 'acc_admin_1',
      createdAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 6 * MS_PER_HOUR),
    };

    const { adapter } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          { id: 'tk_000000060', timeslotId: tsSub.id },
        ]),
      },
      courseOrderMapper: {
        listByFilter: jest.fn(async () => [order]),
      },
      timeslotMapper: { findByIds: jest.fn(async () => [tsSub]) },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => makeTeacher(TCH_ID, MON_ID, 'Teacher One')),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: { findNamesByIds: jest.fn(async () => new Map()) },
    });

    await expect(adapter.opsBadgeProbes.dispatch!.hasPendingDispatchBadge(MON_ID)).resolves.toBe(
      true
    );
    await expect(adapter.opsBadgeProbes.courseOrders!.hasPendingBadge(MON_ID)).resolves.toBe(true);
    await expect(adapter.opsBadgeProbes.refundOrders!.hasPendingBadge(MON_ID)).resolves.toBe(false);
  });

  it('delegates resolveOpsBadges fast path to HomeBadgeReadMapper for admin and monitor scopes', async () => {
    const queryAdminOpsBadges = jest.fn(async () => ({
      hasPendingDispatchTicket: false,
      hasTodayDispatchAnomaly: true,
      hasPendingCourseOrder: true,
      hasPendingAdminTransferAudit: true,
      hasPendingSalaryPayout: false,
      hasAbnormalRollback: true,
    }));
    const queryMonitorOpsBadges = jest.fn(async () => ({
      hasPendingDispatchTicket: true,
      hasTodayDispatchAnomaly: false,
      hasPendingCourseOrder: false,
      hasPendingMonitorTransfer: true,
    }));

    const { adapter } = buildAdapter({
      homeBadgeReadMapper: {
        queryAdminOpsBadges,
        queryMonitorOpsBadges,
      } as unknown as never,
    });

    const adminResult = await adapter.opsBadgeProbes.resolveOpsBadges!({
      kind: 'admin',
      isMasterAdmin: true,
    });
    expect(queryAdminOpsBadges).toHaveBeenCalledWith({
      isMasterAdmin: true,
      minLessonStartAt: new Date(NOW_MS - MS_PER_HOUR),
      todayUtc8: '2026-03-15',
      dispatchAnomalyTypes: [
        'TEACHER_ABSENT',
        'TEACHER_LATE',
        'TEACHER_EARLY_LEAVE',
        'STUDENT_ABSENT',
      ],
    });
    expect(adminResult).toEqual({
      dailyDispatch: true,
      courseOrders: true,
      refundOrders: false,
      monitorTransferSubmit: false,
      adminTransferAudit: true,
      weeklySettlements: false,
      abnormalRollback: true,
    });

    const monitorResult = await adapter.opsBadgeProbes.resolveOpsBadges!({
      kind: 'monitor',
      monitorProfileId: MON_ID,
      accountId: MON_ACCOUNT,
    });
    expect(queryMonitorOpsBadges).toHaveBeenCalledWith({
      monitorProfileId: MON_ID,
      holderAccountId: MON_ACCOUNT,
      minLessonStartAt: new Date(NOW_MS - MS_PER_HOUR),
      todayUtc8: '2026-03-15',
      dispatchAnomalyTypes: [
        'TEACHER_ABSENT',
        'TEACHER_LATE',
        'TEACHER_EARLY_LEAVE',
        'STUDENT_ABSENT',
      ],
    });
    expect(monitorResult).toEqual({
      dailyDispatch: true,
      courseOrders: false,
      refundOrders: false,
      monitorTransferSubmit: true,
      adminTransferAudit: false,
      weeklySettlements: false,
      abnormalRollback: false,
    });
  });

  it('emits GROUP_MAKEUP urgent todo when active group classes have unscheduled timeslots and urgent RENEWAL todo for PARTIAL_CONFLICT_SKIPPED', async () => {
    const partialRenewalOrder = {
      id: 'ord_partial_1',
      orderKind: 'ONE_ON_ONE' as const,
      source: 'AUTO_RENEWAL' as const,
      status: 'PENDING_CONFIRM' as const,
      studentProfileId: STU_ID,
      parentAccountId: 'acc_par_1',
      classId: null,
      holderAccountId: MON_ACCOUNT,
      intendedTeacherProfileId: TCH_ID,
      hasExtraPrepFee: false,
      totalLessons: 4,
      expectedPoints: 400,
      receivedPoints: 400,
      forceSubmitReason: null,
      cancelReason: null,
      negotiationStatus: null,
      negotiationTags: null,
      negotiationNote: null,
      hasProof: false,
      renewalCycleStart: null,
      renewalTargetKey: '1v1:stu_1:tch_1',
      overdueCancelAt: new Date(NOW_MS + 24 * MS_PER_HOUR),
      holdSkipReason: 'PARTIAL_CONFLICT_SKIPPED',
      holdSkippedWeeks: [
        { weekIndex: 2, lessonDate: '2026-12-14', reason: 'CONFLICT_OR_UNAVAILABLE' },
      ],
      linkedDissolvedClassId: null,
      businessRemark: null,
      editVersion: 0,
      createdBy: 'SYSTEM',
      createdAt: new Date(NOW_MS - 1 * MS_PER_HOUR),
      updatedAt: new Date(NOW_MS - 1 * MS_PER_HOUR),
    };

    const countUnscheduledByClasses = jest.fn(async () => new Map([[CLS_ID, 2]]));

    const { adapter } = buildAdapter({
      courseOrderMapper: {
        listByFilter: jest.fn(async () => [partialRenewalOrder]),
      },
      classMapper: {
        findByIds: jest.fn(async () => new Map()),
        findById: jest.fn(async () => null),
        listByFilter: jest.fn(async () => [
          {
            id: CLS_ID,
            name: 'Group Class Alpha',
            shortName: 'Alpha-G1',
            coursewareId: 'cw_1',
            teacherProfileId: TCH_ID,
            monitorProfileId: MON_ID,
            feePointsPerLesson: 50,
            status: 'ACTIVE',
            firstScheduledAt: null,
            createdAt: new Date(NOW_MS - 2 * MS_PER_HOUR),
            updatedAt: new Date(NOW_MS - 2 * MS_PER_HOUR),
            deletedAt: null,
          },
        ]),
      } as never,
      timeslotMapper: {
        findByIds: jest.fn(async () => []),
        countUnscheduledByClasses,
      } as never,
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds: jest.fn(async () => new Map([[STU_ID, { englishName: 'Leo', nickname: 'Leo' }]])),
      },
    });

    const firstRes = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'ALL', limit: 20 },
    });

    expect(firstRes.counts).toMatchObject({ ALL: 2, SCHEDULING: 1, RENEWAL: 1 });

    const makeupItem = firstRes.items.find((i) => i.todoType === 'GROUP_MAKEUP');
    expect(makeupItem).toMatchObject({
      todoId: CLS_ID,
      todoType: 'GROUP_MAKEUP',
      category: 'SCHEDULING',
      severity: 'urgent',
      tierRank: 1,
      classId: CLS_ID,
      teacherId: TCH_ID,
      studentNickname: 'Alpha-G1',
    });

    const renewalItem = firstRes.items.find((i) => i.todoType === 'RENEWAL');
    expect(renewalItem).toMatchObject({
      todoType: 'RENEWAL',
      category: 'RENEWAL',
      severity: 'urgent',
      tierRank: 1,
      orderId: 'ord_partial_1',
    });

    // Once unscheduled group timeslots are consumed (count becomes 0), GROUP_MAKEUP disappears.
    countUnscheduledByClasses.mockResolvedValueOnce(new Map([[CLS_ID, 0]]));
    const secondRes = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'SCHEDULING', limit: 20 },
    });
    expect(secondRes.items).toHaveLength(0);
  });

  it('uses EntityDisplayCacheService.getStudentDisplayByIds (zero petName) when injected and skips studentProfileMapper.findNamesByIds', async () => {
    const cache = new EntityDisplayCacheService({
      studentProfileMapper: {
        findByIds: jest.fn(async () =>
          new Map([
            [
              STU_ID,
              {
                id: STU_ID,
                nickname: 'LeoCached',
                realName: 'SecretPetName',
                status: 'ACTIVE',
              },
            ],
          ])
        ) as never,
      },
    });
    const getStudentDisplaySpy = jest.spyOn(cache, 'getStudentDisplayByIds');
    const getStudentParentDisplaySpy = jest.spyOn(cache, 'getStudentParentDisplayByIds');
    const findNamesByIds = jest.fn(async () => new Map());

    const ts = makeTs('ts_cache_01', {
      studentProfileId: STU_ID,
      leaveState: 'PENDING_REASSIGN',
      lessonStartAt: new Date(NOW_MS + 1 * MS_PER_HOUR),
    });

    const { mappers } = buildAdapter({
      substitutionTicketMapper: {
        findActivePendingTicketsForTab3: jest.fn(async () => [
          {
            id: 'sub_cache_01',
            timeslotId: 'ts_cache_01',
            originalTeacherId: TCH_ID,
            status: 'OPEN',
            createdAt: new Date(NOW_MS),
          },
        ]),
      },
      timeslotMapper: {
        findByIds: jest.fn(async () => [ts]),
      },
      teacherProfileMapper: {
        findAllWithDetails: jest.fn(async () => [makeTeacher(TCH_ID, MON_ID, 'Teacher One')]),
        findById: jest.fn(async () => null),
      },
      monitorProfileMapper: {
        findAllActiveMinimal: jest.fn(async () => [makeMonitor()]),
        findById: jest.fn(async () => makeMonitor()),
      },
      studentProfileMapper: {
        findNamesByIds,
      },
    });

    const adapter = new OpsTodoAggregateAdapter({
      ...mappers,
      now: () => NOW_MS,
      entityDisplayCacheService: cache,
    } as never);

    const result = await adapter.getOpsTodos({
      role: 'monitor',
      accountId: MON_ACCOUNT,
      monitorProfileId: MON_ID,
      nowMs: NOW_MS,
      query: { ownership: 'mine', category: 'ALL', limit: 20 },
    });

    expect(getStudentDisplaySpy).toHaveBeenCalledWith([STU_ID]);
    expect(getStudentParentDisplaySpy).not.toHaveBeenCalled();
    expect(findNamesByIds).not.toHaveBeenCalled();
    expect(result.items).toHaveLength(1);
    expect(result.items[0].studentNickname).toBe('LeoCached');
    expect(JSON.stringify(result)).not.toContain('SecretPetName');
  });
});

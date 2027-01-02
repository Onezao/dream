/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  ClassMapper,
  CourseOrderMapper,
  MonitorProfileMapper,
  StaffLifecycleGuardAdapter,
  StudentProfileMapper,
  SubstitutionTicketMapper,
  TeacherProfileMapper,
  TeacherSalaryItemMapper,
  TeacherSalaryReportMapper,
  TeacherSlotOccupancyMapper,
  TimeSlotClock,
  TimeslotMapper,
} from '../../src/index.js';

interface AdapterMocks {
  teacherProfileMapper: TeacherProfileMapper;
  monitorProfileMapper: MonitorProfileMapper;
  studentProfileMapper: StudentProfileMapper;
  timeslotMapper: TimeslotMapper;
  occupancyMapper: TeacherSlotOccupancyMapper;
  courseOrderMapper: CourseOrderMapper;
  classMapper: ClassMapper;
  substitutionTicketMapper: SubstitutionTicketMapper;
  teacherSalaryReportMapper: TeacherSalaryReportMapper;
  teacherSalaryItemMapper: TeacherSalaryItemMapper;
}

function buildMocks(
  overrides: Partial<Record<keyof AdapterMocks, Record<string, unknown>>> = {}
): AdapterMocks {
  return {
    teacherProfileMapper: {
      findById: jest.fn().mockResolvedValue({
        id: 'tchProf00001',
        status: 'RESIGNING',
        resignationDate: '2026-12-31',
      }),
      findByMonitorProfileId: jest.fn().mockResolvedValue([]),
      ...overrides.teacherProfileMapper,
    } as unknown as TeacherProfileMapper,
    monitorProfileMapper: {
      findById: jest.fn().mockResolvedValue({
        id: 'monProf00001',
        accountId: 'accMonitor01',
      }),
      ...overrides.monitorProfileMapper,
    } as unknown as MonitorProfileMapper,
    studentProfileMapper: {
      listTrialByMonitor: jest.fn().mockResolvedValue([]),
      ...overrides.studentProfileMapper,
    } as unknown as StudentProfileMapper,
    timeslotMapper: {
      hasScheduledTeacherLessonFromDate: jest.fn().mockResolvedValue(false),
      hasBlockingGroupTsByClass: jest.fn().mockResolvedValue(false),
      hasBlockingTimeslotsForMonitorResign: jest.fn().mockResolvedValue(false),
      existsAnyByTeacherId: jest.fn().mockResolvedValue(false),
      ...overrides.timeslotMapper,
    } as unknown as TimeslotMapper,
    occupancyMapper: {
      countHoldsByTeacher: jest.fn().mockResolvedValue(0),
      hasHoldsByHolderAccount: jest.fn().mockResolvedValue(false),
      existsAnyByTeacherId: jest.fn().mockResolvedValue(false),
      ...overrides.occupancyMapper,
    } as unknown as TeacherSlotOccupancyMapper,
    courseOrderMapper: {
      countPendingByHolder: jest.fn().mockResolvedValue(0),
      ...overrides.courseOrderMapper,
    } as unknown as CourseOrderMapper,
    classMapper: {
      countActiveByTeacher: jest.fn().mockResolvedValue(0),
      countActiveByMonitor: jest.fn().mockResolvedValue(0),
      listByFilter: jest.fn().mockResolvedValue([]),
      existsAnyByTeacherId: jest.fn().mockResolvedValue(false),
      ...overrides.classMapper,
    } as unknown as ClassMapper,
    substitutionTicketMapper: {
      countAssignedByTeacher: jest.fn().mockResolvedValue(0),
      existsAnyByTeacherId: jest.fn().mockResolvedValue(false),
      ...overrides.substitutionTicketMapper,
    } as unknown as SubstitutionTicketMapper,
    teacherSalaryReportMapper: {
      existsAnyByTeacherId: jest.fn().mockResolvedValue(false),
      ...overrides.teacherSalaryReportMapper,
    } as unknown as TeacherSalaryReportMapper,
    teacherSalaryItemMapper: {
      existsAnyByTeacherId: jest.fn().mockResolvedValue(false),
      ...overrides.teacherSalaryItemMapper,
    } as unknown as TeacherSalaryItemMapper,
  };
}

describe('StaffLifecycleGuardAdapter', () => {
  const mockClient = { query: jest.fn() } as unknown as PoolClient;

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('isReady returns true', () => {
    const adapter = new StaffLifecycleGuardAdapter(buildMocks());
    expect(adapter.isReady()).toBe(true);
  });

  describe('hasBlockingAssetsForTeacherResign', () => {
    it('returns false when the teacher record is missing', async () => {
      const mocks = buildMocks({
        teacherProfileMapper: { findById: jest.fn().mockResolvedValue(null) },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(false);
      expect(
        (mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>)
          .hasScheduledTeacherLessonFromDate
      ).not.toHaveBeenCalled();
    });

    it('returns false when every defense line is empty and passes the client through', async () => {
      const mocks = buildMocks();
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(false);

      const timeslotMapper = mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>;
      expect(timeslotMapper.hasScheduledTeacherLessonFromDate).toHaveBeenCalledWith(
        'tchProf00001',
        'TEMP',
        '2026-12-31',
        mockClient
      );
      expect(timeslotMapper.hasScheduledTeacherLessonFromDate).toHaveBeenCalledWith(
        'tchProf00001',
        'FIXED',
        '2026-12-31',
        mockClient
      );
      expect(
        (mocks.occupancyMapper as unknown as jest.Mocked<TeacherSlotOccupancyMapper>)
          .countHoldsByTeacher
      ).toHaveBeenCalledWith('tchProf00001', '2026-12-31', mockClient);
      expect(
        (mocks.substitutionTicketMapper as unknown as jest.Mocked<SubstitutionTicketMapper>)
          .countAssignedByTeacher
      ).toHaveBeenCalledWith('tchProf00001', '2026-12-31', mockClient);
      expect(
        (mocks.classMapper as unknown as jest.Mocked<ClassMapper>).countActiveByTeacher
      ).toHaveBeenCalledWith('tchProf00001', mockClient);
    });

    it('defense line 1: returns true for a scheduled 1v1 TEMP lesson', async () => {
      const mocks = buildMocks({
        timeslotMapper: {
          hasScheduledTeacherLessonFromDate: jest
            .fn()
            .mockImplementation(async (_teacherId: string, scheduleKind: string) => {
              return scheduleKind === 'TEMP';
            }),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 2a: returns true for a scheduled 1v1 FIXED lesson', async () => {
      const mocks = buildMocks({
        timeslotMapper: {
          hasScheduledTeacherLessonFromDate: jest
            .fn()
            .mockImplementation(async (_teacherId: string, scheduleKind: string) => {
              return scheduleKind === 'FIXED';
            }),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 2b: returns true for an outstanding RENEWAL_HOLD occupancy', async () => {
      const mocks = buildMocks({
        occupancyMapper: { countHoldsByTeacher: jest.fn().mockResolvedValue(1) },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 3: returns true for an active group class with an unfinished schedule', async () => {
      const mocks = buildMocks({
        classMapper: {
          countActiveByTeacher: jest.fn().mockResolvedValue(1),
          listByFilter: jest.fn().mockResolvedValue([{ id: 'cls000000001' }]),
        },
        timeslotMapper: {
          hasBlockingGroupTsByClass: jest.fn().mockResolvedValue(true),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(true);

      expect(
        (mocks.classMapper as unknown as jest.Mocked<ClassMapper>).listByFilter
      ).toHaveBeenCalledWith(
        { teacherProfileId: 'tchProf00001', status: 'ACTIVE' },
        mockClient
      );
      expect(
        (mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>).hasBlockingGroupTsByClass
      ).toHaveBeenCalledWith('cls000000001', '2026-12-31', mockClient);
    });

    it('defense line 3: returns false when active classes have no unfinished schedule', async () => {
      const mocks = buildMocks({
        classMapper: {
          countActiveByTeacher: jest.fn().mockResolvedValue(1),
          listByFilter: jest.fn().mockResolvedValue([{ id: 'cls000000001' }]),
        },
        timeslotMapper: {
          hasBlockingGroupTsByClass: jest.fn().mockResolvedValue(false),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(false);
    });

    it('defense line 4: returns true for an ASSIGNED substitution ticket', async () => {
      const mocks = buildMocks({
        substitutionTicketMapper: {
          countAssignedByTeacher: jest.fn().mockResolvedValue(1),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('falls back to todayUtc8 when resignationDate is null', async () => {
      jest.spyOn(TimeSlotClock, 'getTodayDateUtc8').mockReturnValue('2026-12-09');
      const mocks = buildMocks({
        teacherProfileMapper: {
          findById: jest.fn().mockResolvedValue({
            id: 'tchProf00001',
            status: 'RESIGNING',
            resignationDate: null,
          }),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await adapter.hasBlockingAssetsForTeacherResign('tchProf00001', mockClient);

      expect(
        (mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>)
          .hasScheduledTeacherLessonFromDate
      ).toHaveBeenCalledWith('tchProf00001', 'TEMP', '2026-12-09', mockClient);
    });

    it('prefers an explicit effective resignation date over the persisted one', async () => {
      const mocks = buildMocks({
        teacherProfileMapper: {
          findById: jest.fn().mockResolvedValue({
            id: 'tchProf00001',
            status: 'RESIGNING',
            resignationDate: '2026-12-31',
          }),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await adapter.hasBlockingAssetsForTeacherResign(
        'tchProf00001',
        mockClient,
        '2027-03-01'
      );

      const timeslotMapper = mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>;
      expect(timeslotMapper.hasScheduledTeacherLessonFromDate).toHaveBeenCalledWith(
        'tchProf00001',
        'TEMP',
        '2027-03-01',
        mockClient
      );
      expect(
        (mocks.occupancyMapper as unknown as jest.Mocked<TeacherSlotOccupancyMapper>)
          .countHoldsByTeacher
      ).toHaveBeenCalledWith('tchProf00001', '2027-03-01', mockClient);
      expect(
        (mocks.substitutionTicketMapper as unknown as jest.Mocked<SubstitutionTicketMapper>)
          .countAssignedByTeacher
      ).toHaveBeenCalledWith('tchProf00001', '2027-03-01', mockClient);
    });
  });

  describe('hasBlockingAssetsForMonitorResign', () => {
    it('returns false when the monitor record is missing', async () => {
      const mocks = buildMocks({
        monitorProfileMapper: { findById: jest.fn().mockResolvedValue(null) },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(false);
    });

    it('returns false when every defense line is empty and passes the client through', async () => {
      const mocks = buildMocks();
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(false);

      expect(
        (mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>)
          .hasBlockingTimeslotsForMonitorResign
      ).toHaveBeenCalledWith('accMonitor01', mockClient);
      expect(
        (mocks.courseOrderMapper as unknown as jest.Mocked<CourseOrderMapper>)
          .countPendingByHolder
      ).toHaveBeenCalledWith('accMonitor01', mockClient);
      expect(
        (mocks.occupancyMapper as unknown as jest.Mocked<TeacherSlotOccupancyMapper>)
          .hasHoldsByHolderAccount
      ).toHaveBeenCalledWith('accMonitor01', mockClient);
      expect(
        (mocks.teacherProfileMapper as unknown as jest.Mocked<TeacherProfileMapper>)
          .findByMonitorProfileId
      ).toHaveBeenCalledWith('monProf00001', mockClient);
      expect(
        (mocks.classMapper as unknown as jest.Mocked<ClassMapper>).countActiveByMonitor
      ).toHaveBeenCalledWith('monProf00001', mockClient);
      expect(
        (mocks.studentProfileMapper as unknown as jest.Mocked<StudentProfileMapper>)
          .listTrialByMonitor
      ).toHaveBeenCalledWith('monProf00001', mockClient);
    });

    it('defense line 1a: returns true for blocking timeslots', async () => {
      const mocks = buildMocks({
        timeslotMapper: {
          hasBlockingTimeslotsForMonitorResign: jest.fn().mockResolvedValue(true),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 1b: returns true for a PENDING_CONFIRM order held by the monitor', async () => {
      const mocks = buildMocks({
        courseOrderMapper: { countPendingByHolder: jest.fn().mockResolvedValue(1) },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 1c: returns true for renewal holds funded by the monitor', async () => {
      const mocks = buildMocks({
        occupancyMapper: { hasHoldsByHolderAccount: jest.fn().mockResolvedValue(true) },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 2a: returns true when a non-RESIGNED teacher remains', async () => {
      const mocks = buildMocks({
        teacherProfileMapper: {
          findByMonitorProfileId: jest
            .fn()
            .mockResolvedValue([{ id: 'tchProf00001', status: 'ACTIVE' }]),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 2a: ignores teachers that are already RESIGNED', async () => {
      const mocks = buildMocks({
        teacherProfileMapper: {
          findByMonitorProfileId: jest
            .fn()
            .mockResolvedValue([{ id: 'tchProf00001', status: 'RESIGNED' }]),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(false);
    });

    it('defense line 2b: returns true for an ACTIVE class owned by the monitor', async () => {
      const mocks = buildMocks({
        classMapper: { countActiveByMonitor: jest.fn().mockResolvedValue(1) },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 2c: returns true for an UNBOUND trial student', async () => {
      const mocks = buildMocks({
        studentProfileMapper: {
          listTrialByMonitor: jest.fn().mockResolvedValue([{ id: 'stu000000001', status: 'UNBOUND' }]),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('defense line 2c: ignores non-UNBOUND trial students', async () => {
      const mocks = buildMocks({
        studentProfileMapper: {
          listTrialByMonitor: jest.fn().mockResolvedValue([{ id: 'stu000000001', status: 'ACTIVE' }]),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasBlockingAssetsForMonitorResign('monProf00001', mockClient)
      ).resolves.toBe(false);
    });
  });

  describe('hasAnyBusinessRecordsForTeacherDelete', () => {
    it('returns false when all 6 all-time business record checks are empty and passes client through', async () => {
      const mocks = buildMocks();
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasAnyBusinessRecordsForTeacherDelete('tchProf00001', mockClient)
      ).resolves.toBe(false);

      expect(
        (mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>).existsAnyByTeacherId
      ).toHaveBeenCalledWith('tchProf00001', mockClient);
      expect(
        (mocks.classMapper as unknown as jest.Mocked<ClassMapper>).existsAnyByTeacherId
      ).toHaveBeenCalledWith('tchProf00001', mockClient);
      expect(
        (mocks.substitutionTicketMapper as unknown as jest.Mocked<SubstitutionTicketMapper>)
          .existsAnyByTeacherId
      ).toHaveBeenCalledWith('tchProf00001', mockClient);
      expect(
        (mocks.occupancyMapper as unknown as jest.Mocked<TeacherSlotOccupancyMapper>)
          .existsAnyByTeacherId
      ).toHaveBeenCalledWith('tchProf00001', mockClient);
      expect(
        (mocks.teacherSalaryReportMapper as unknown as jest.Mocked<TeacherSalaryReportMapper>)
          .existsAnyByTeacherId
      ).toHaveBeenCalledWith('tchProf00001', mockClient);
      expect(
        (mocks.teacherSalaryItemMapper as unknown as jest.Mocked<TeacherSalaryItemMapper>)
          .existsAnyByTeacherId
      ).toHaveBeenCalledWith('tchProf00001', mockClient);
    });

    it.each([
      ['timeslotMapper'],
      ['classMapper'],
      ['substitutionTicketMapper'],
      ['occupancyMapper'],
      ['teacherSalaryReportMapper'],
      ['teacherSalaryItemMapper'],
    ] as const)('returns true when %s reports an existing record', async (mapperKey) => {
      const mocks = buildMocks({
        [mapperKey]: {
          existsAnyByTeacherId: jest.fn().mockResolvedValue(true),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasAnyBusinessRecordsForTeacherDelete('tchProf00001', mockClient)
      ).resolves.toBe(true);
    });

    it('short-circuits sequentially without querying remaining mappers once a match is found', async () => {
      const mocks = buildMocks({
        classMapper: {
          existsAnyByTeacherId: jest.fn().mockResolvedValue(true),
        },
      });
      const adapter = new StaffLifecycleGuardAdapter(mocks);

      await expect(
        adapter.hasAnyBusinessRecordsForTeacherDelete('tchProf00001', mockClient)
      ).resolves.toBe(true);

      expect(
        (mocks.timeslotMapper as unknown as jest.Mocked<TimeslotMapper>).existsAnyByTeacherId
      ).toHaveBeenCalledTimes(1);
      expect(
        (mocks.classMapper as unknown as jest.Mocked<ClassMapper>).existsAnyByTeacherId
      ).toHaveBeenCalledTimes(1);
      expect(
        (mocks.substitutionTicketMapper as unknown as jest.Mocked<SubstitutionTicketMapper>)
          .existsAnyByTeacherId
      ).not.toHaveBeenCalled();
      expect(
        (mocks.occupancyMapper as unknown as jest.Mocked<TeacherSlotOccupancyMapper>)
          .existsAnyByTeacherId
      ).not.toHaveBeenCalled();
      expect(
        (mocks.teacherSalaryReportMapper as unknown as jest.Mocked<TeacherSalaryReportMapper>)
          .existsAnyByTeacherId
      ).not.toHaveBeenCalled();
      expect(
        (mocks.teacherSalaryItemMapper as unknown as jest.Mocked<TeacherSalaryItemMapper>)
          .existsAnyByTeacherId
      ).not.toHaveBeenCalled();
    });
  });
});

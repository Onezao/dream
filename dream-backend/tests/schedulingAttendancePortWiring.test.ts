/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { PoolClient } from 'pg';
import type {
  AnomalyRefundService,
  CourseOrderService,
  LearningProgressService,
  NotificationCenterService,
  ScheduleHoldService,
  SlotOverrideService,
  TeacherScheduleQueryPort,
} from '@topeetop/dream-core';
import {
  createM3Services,
  type M3CompositionDeps,
  type M3Ports,
  type M3Services,
} from '../src/composition/schedulingAttendance.composition.js';

type Wired = { services: M3Services; ports: M3Ports };

interface FakeNotificationCenterService {
  isReady: jest.Mock<boolean, []>;
  enqueueInTx: jest.Mock;
  flushPostCommit: jest.Mock;
}

interface FakeCourseOrderService {
  checkActiveAutoRenewalOrders: jest.Mock;
  cancelOrderWithClient: jest.Mock;
  createPaidTempOrderAndMintTimeslots: jest.Mock;
}

interface FakeDeps {
  notificationCenterService: FakeNotificationCenterService;
  courseOrderService: FakeCourseOrderService;
  scheduleHoldService: Record<string, jest.Mock>;
  anomalyRefundService: Record<string, jest.Mock>;
  slotOverrideService: Record<string, jest.Mock>;
  teacherScheduleQueryPort: Record<string, jest.Mock>;
}

function buildFakeDeps(): FakeDeps {
  return {
    notificationCenterService: {
      isReady: jest.fn(() => true),
      enqueueInTx: jest.fn(),
      flushPostCommit: jest.fn(),
    },
    courseOrderService: {
      checkActiveAutoRenewalOrders: jest.fn(),
      cancelOrderWithClient: jest.fn(),
      createPaidTempOrderAndMintTimeslots: jest.fn(),
    },
    scheduleHoldService: {},
    anomalyRefundService: {},
    slotOverrideService: {},
    teacherScheduleQueryPort: {},
  };
}

function toCompositionDeps(fake: FakeDeps): M3CompositionDeps {
  return {
    notificationCenterService:
      fake.notificationCenterService as unknown as NotificationCenterService,
    courseOrderService: fake.courseOrderService as unknown as CourseOrderService,
    scheduleHoldService: fake.scheduleHoldService as unknown as ScheduleHoldService,
    anomalyRefundService: fake.anomalyRefundService as unknown as AnomalyRefundService,
    slotOverrideService: fake.slotOverrideService as unknown as SlotOverrideService,
    teacherScheduleQueryPort:
      fake.teacherScheduleQueryPort as unknown as TeacherScheduleQueryPort,
  };
}

function buildWiring(): { wiring: Wired; fake: FakeDeps; deps: M3CompositionDeps } {
  const fake = buildFakeDeps();
  const deps = toCompositionDeps(fake);
  return { wiring: createM3Services(deps), fake, deps };
}

function readPrivate<T = unknown>(instance: unknown, field: string): T {
  return (instance as unknown as Record<string, unknown>)[field] as T;
}

describe('createM3Services composition wiring', () => {
  describe('ports are fully wired with concrete adapters', () => {
    const { wiring } = buildWiring();
    const { ports } = wiring;

    it('exposes all 10 ports as non-null instances', () => {
      const portNames: Array<keyof M3Ports> = [
        'candidateTeacherPoolPort',
        'teacherOwnershipPort',
        'classOwnershipPort',
        'studentOwnershipPort',
        'attendanceTeacherPricingPort',
        'classSchedulePort',
        'm4AttendanceNotificationPort',
        'schedulingNotificationPort',
        'teacherNotesPort',
        'orderDeductionPort',
      ];

      expect(Object.keys(ports).sort()).toEqual([...portNames].sort());
      for (const portName of portNames) {
        expect(ports[portName]).toBeDefined();
        expect(ports[portName]).not.toBeNull();
      }
    });

    it('uses the expected concrete adapter constructor for each port', () => {
      expect(ports.candidateTeacherPoolPort.constructor.name).toBe(
        'CandidateTeacherPoolAdapter'
      );
      expect(ports.attendanceTeacherPricingPort.constructor.name).toBe(
        'AttendanceTeacherPricingAdapter'
      );
      expect(ports.classSchedulePort.constructor.name).toBe('ClassScheduleAdapter');
      expect(ports.m4AttendanceNotificationPort.constructor.name).toBe(
        'M4AttendanceNotificationAdapter'
      );
      expect(ports.schedulingNotificationPort.constructor.name).toBe(
        'SchedulingNotificationAdapter'
      );
      expect(ports.teacherNotesPort.constructor.name).toBe('TeacherNotesAdapter');
      expect(ports.orderDeductionPort.constructor.name).toBe('OrderDeductionAdapter');
    });

    it('shares one AttendanceOwnershipAdapter instance across teacher/class/student ports', () => {
      expect(ports.teacherOwnershipPort.constructor.name).toBe('AttendanceOwnershipAdapter');
      expect(ports.classOwnershipPort).toBe(ports.teacherOwnershipPort);
      expect(ports.studentOwnershipPort).toBe(ports.teacherOwnershipPort);
    });

    it('contains no Fail-Closed stub ports', () => {
      for (const port of Object.values(ports)) {
        expect((port as object).constructor.name).not.toMatch(/FailClosed/i);
      }
    });
  });

  describe('services receive the same port instances as the composition exposes', () => {
    const { wiring, fake } = buildWiring();
    const { services, ports } = wiring;

    it('wires SchedulingEngineService ports', () => {
      expect(readPrivate(services.schedulingEngineService, 'orderDeductionPort')).toBe(
        ports.orderDeductionPort
      );
      expect(readPrivate(services.schedulingEngineService, 'classSchedulePort')).toBe(
        ports.classSchedulePort
      );
      expect(readPrivate(services.schedulingEngineService, 'teacherOwnershipPort')).toBe(
        ports.teacherOwnershipPort
      );
      expect(readPrivate(services.schedulingEngineService, 'notificationPort')).toBe(
        ports.schedulingNotificationPort
      );
    });

    it('wires AttendanceService ports', () => {
      expect(readPrivate(services.attendanceService, 'teacherOwnershipPort')).toBe(
        ports.teacherOwnershipPort
      );
      expect(readPrivate(services.attendanceService, 'classOwnershipPort')).toBe(
        ports.classOwnershipPort
      );
      expect(readPrivate(services.attendanceService, 'notificationPort')).toBe(
        ports.m4AttendanceNotificationPort
      );
    });

    it('wires LeaveAndRescheduleService ports, including the injected slot override service', () => {
      expect(readPrivate(services.leaveAndRescheduleService, 'slotOverridePort')).toBe(
        fake.slotOverrideService
      );
      expect(readPrivate(services.leaveAndRescheduleService, 'teacherOwnershipPort')).toBe(
        ports.teacherOwnershipPort
      );
      expect(readPrivate(services.leaveAndRescheduleService, 'classOwnershipPort')).toBe(
        ports.classOwnershipPort
      );
      expect(readPrivate(services.leaveAndRescheduleService, 'studentOwnershipPort')).toBe(
        ports.studentOwnershipPort
      );
      expect(readPrivate(services.leaveAndRescheduleService, 'classSchedulePort')).toBe(
        ports.classSchedulePort
      );
      expect(readPrivate(services.leaveAndRescheduleService, 'notificationPort')).toBe(
        ports.m4AttendanceNotificationPort
      );
    });

    it('wires TeacherHistoryService notes port', () => {
      expect(readPrivate(services.teacherHistoryService, 'teacherNotesPort')).toBe(
        ports.teacherNotesPort
      );
    });

    it('passes the injected LearningProgressService into TeacherNotesAdapter', () => {
      const fake = buildFakeDeps();
      const learningProgressService = { updateProgress: jest.fn() };
      const wiring = createM3Services({
        ...toCompositionDeps(fake),
        learningProgressService: learningProgressService as unknown as LearningProgressService,
      });
      expect(readPrivate(wiring.ports.teacherNotesPort, 'learningProgressService')).toBe(
        learningProgressService
      );
    });

    it('wires SubstitutionService ports', () => {
      expect(readPrivate(services.substitutionService, 'candidateTeacherPoolPort')).toBe(
        ports.candidateTeacherPoolPort
      );
      expect(readPrivate(services.substitutionService, 'teacherPricingQueryPort')).toBe(
        ports.attendanceTeacherPricingPort
      );
      expect(readPrivate(services.substitutionService, 'teacherOwnershipPort')).toBe(
        ports.teacherOwnershipPort
      );
      expect(readPrivate(services.substitutionService, 'classOwnershipPort')).toBe(
        ports.classOwnershipPort
      );
      expect(readPrivate(services.substitutionService, 'notificationPort')).toBe(
        ports.m4AttendanceNotificationPort
      );
    });
  });

  describe('notification center readiness', () => {
    it('passes a ready notification center into the attendance notification port', () => {
      const { wiring, fake } = buildWiring();

      expect(fake.notificationCenterService.isReady()).toBe(true);
      expect(fake.notificationCenterService.isReady).toHaveBeenCalled();

      const injected = readPrivate<FakeNotificationCenterService>(
        wiring.ports.m4AttendanceNotificationPort,
        'notificationCenterService'
      );
      expect(injected).toBe(fake.notificationCenterService);
      expect(typeof injected.isReady).toBe('function');
      expect(injected.isReady()).toBe(true);
    });
  });

  describe('order deduction port delegation', () => {
    it('delegates checkActiveAutoRenewalOrders with identical arguments and result', async () => {
      const { wiring, fake } = buildWiring();
      const client = { query: jest.fn() } as unknown as PoolClient;
      const expected = { pendingOrderIds: ['ord_1'], hasProofPendingOrder: true };
      fake.courseOrderService.checkActiveAutoRenewalOrders.mockResolvedValue(expected);

      await expect(
        wiring.ports.orderDeductionPort.checkActiveAutoRenewalOrders(client, 'stu')
      ).resolves.toBe(expected);

      expect(fake.courseOrderService.checkActiveAutoRenewalOrders).toHaveBeenCalledTimes(1);
      expect(fake.courseOrderService.checkActiveAutoRenewalOrders).toHaveBeenCalledWith(
        client,
        'stu'
      );
    });
  });
});

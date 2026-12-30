/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import {
  AnomalyRefundService,
  AttendanceService,
  ClassMapper,
  ClassStudentMapper,
  CourseOrderService,
  CoursewareLevelMapper,
  CoursewareMapper,
  EntityDisplayCacheService,
  EntityStateLogMapper,
  LearningProgressMapper,
  LearningProgressService,
  LeaveAndRescheduleService,
  MonitorProfileMapper,
  NotificationCenterService,
  OperationRecordMapper,
  PriceTierMapper,
  ScheduleHoldService,
  SchedulingEngineService,
  SlotOverrideMapper,
  SlotOverrideService,
  StudentProfileMapper,
  SubstitutionService,
  SubstitutionTicketMapper,
  TeacherHistoryService,
  TeacherPriceScheduleMapper,
  TeacherProfileMapper,
  TeacherSalaryItemMapper,
  TeacherSalaryReportMapper,
  TeacherSlotOccupancyMapper,
  TeacherWeeklyTemplateMapper,
  TimeslotMapper,
  type AttendanceTeacherPricingQueryPort,
  type AutoRenewalNotificationPort,
  type CandidateTeacherPoolPort,
  type ClassOwnershipQueryPort,
  type ClassSchedulePort,
  type M4AttendanceNotificationPort,
  type OrderDeductionPort,
  type SchedulingNotificationPort,
  type StudentOwnershipQueryPort,
  type SystemConfigService,
  type TaskDelaySchedulerPort,
  type TeacherNotesPort,
  type TeacherOwnershipQueryPort,
  type TeacherScheduleQueryPort,
  type TrialForceSubmitAuditPort,
} from '@topeetop/dream-core';
import { AttendanceOwnershipAdapter } from '../adapters/attendanceOwnership.adapter.js';
import { AttendanceTeacherPricingAdapter } from '../adapters/attendanceTeacherPricing.adapter.js';
import { CandidateTeacherPoolAdapter } from '../adapters/candidateTeacherPool.adapter.js';
import { ClassScheduleAdapter } from '../adapters/classSchedule.adapter.js';
import { M4AttendanceNotificationAdapter } from '../adapters/m4AttendanceNotification.adapter.js';
import { OrderDeductionAdapter } from '../adapters/orderDeduction.adapter.js';
import { SchedulingNotificationAdapter } from '../adapters/schedulingNotification.adapter.js';
import { TeacherNotesAdapter } from '../adapters/teacherNotes.adapter.js';

export interface M3CompositionDeps {
  notificationCenterService: NotificationCenterService;
  courseOrderService: CourseOrderService;
  scheduleHoldService: ScheduleHoldService;
  anomalyRefundService: AnomalyRefundService;
  slotOverrideService: SlotOverrideService;
  teacherScheduleQueryPort: TeacherScheduleQueryPort;
  systemConfigService?: Pick<SystemConfigService, 'getGlobalCycleAnchorMonday'>;
  autoRenewalNotificationPort?: AutoRenewalNotificationPort;
  schedulingNotificationPort?: SchedulingNotificationPort;
  taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  trialForceSubmitAuditPort?: TrialForceSubmitAuditPort;
  // 可选 mapper 透传（测试用；缺省由适配器自行 new）
  db?: DatabaseService;
  teacherProfileMapper?: TeacherProfileMapper;
  priceTierMapper?: PriceTierMapper;
  teacherPriceScheduleMapper?: TeacherPriceScheduleMapper;
  classMapper?: ClassMapper;
  classStudentMapper?: ClassStudentMapper;
  studentProfileMapper?: StudentProfileMapper;
  timeslotMapper?: TimeslotMapper;
  occupancyMapper?: TeacherSlotOccupancyMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  learningProgressMapper?: LearningProgressMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
  coursewareMapper?: CoursewareMapper;
  learningProgressService?: LearningProgressService;
  teacherSalaryItemMapper?: TeacherSalaryItemMapper;
  teacherSalaryReportMapper?: TeacherSalaryReportMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  operationRecordMapper?: OperationRecordMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

export interface M3Ports {
  candidateTeacherPoolPort: CandidateTeacherPoolPort;
  teacherOwnershipPort: TeacherOwnershipQueryPort;
  classOwnershipPort: ClassOwnershipQueryPort;
  studentOwnershipPort: StudentOwnershipQueryPort;
  attendanceTeacherPricingPort: AttendanceTeacherPricingQueryPort;
  classSchedulePort: ClassSchedulePort;
  m4AttendanceNotificationPort: M4AttendanceNotificationPort;
  schedulingNotificationPort: SchedulingNotificationPort;
  teacherNotesPort: TeacherNotesPort;
  orderDeductionPort: OrderDeductionPort;
}

export interface M3Services {
  schedulingEngineService: SchedulingEngineService;
  attendanceService: AttendanceService;
  leaveAndRescheduleService: LeaveAndRescheduleService;
  teacherHistoryService: TeacherHistoryService;
  substitutionService: SubstitutionService;
}

export function createM3Services(deps: M3CompositionDeps): {
  services: M3Services;
  ports: M3Ports;
} {
  const candidateTeacherPoolPort = new CandidateTeacherPoolAdapter({
    db: deps.db,
    teacherProfileMapper: deps.teacherProfileMapper,
    priceTierMapper: deps.priceTierMapper,
  });

  // 同一实例同时作为 teacher/class/student 三个归属 Port。
  const attendanceOwnershipPort = new AttendanceOwnershipAdapter({
    db: deps.db,
    teacherProfileMapper: deps.teacherProfileMapper,
    classMapper: deps.classMapper,
    studentProfileMapper: deps.studentProfileMapper,
    entityDisplayCacheService: deps.entityDisplayCacheService,
  });

  const attendanceTeacherPricingPort = new AttendanceTeacherPricingAdapter({
    teacherScheduleQueryPort: deps.teacherScheduleQueryPort,
  });

  const classSchedulePort = new ClassScheduleAdapter({
    db: deps.db,
    timeslotMapper: deps.timeslotMapper,
    classMapper: deps.classMapper,
  });

  const m4AttendanceNotificationPort = new M4AttendanceNotificationAdapter({
    notificationCenterService: deps.notificationCenterService,
    db: deps.db,
    timeslotMapper: deps.timeslotMapper,
    teacherProfileMapper: deps.teacherProfileMapper,
    monitorProfileMapper: deps.monitorProfileMapper,
    studentProfileMapper: deps.studentProfileMapper,
    classStudentMapper: deps.classStudentMapper,
    classMapper: deps.classMapper,
    entityDisplayCacheService: deps.entityDisplayCacheService,
  });

  const schedulingNotificationPort =
    deps.schedulingNotificationPort ??
    new SchedulingNotificationAdapter({
      notificationCenterService: deps.notificationCenterService,
      db: deps.db,
      teacherProfileMapper: deps.teacherProfileMapper,
      monitorProfileMapper: deps.monitorProfileMapper,
      studentProfileMapper: deps.studentProfileMapper,
      classMapper: deps.classMapper,
      entityDisplayCacheService: deps.entityDisplayCacheService,
    });

  const teacherNotesPort = new TeacherNotesAdapter({
    db: deps.db,
    studentProfileMapper: deps.studentProfileMapper,
    learningProgressMapper: deps.learningProgressMapper,
    coursewareLevelMapper: deps.coursewareLevelMapper,
    entityStateLogMapper: deps.entityStateLogMapper,
    classMapper: deps.classMapper,
    learningProgressService: deps.learningProgressService,
  });

  const orderDeductionPort = new OrderDeductionAdapter({
    courseOrderService: deps.courseOrderService,
  });

  const ports: M3Ports = {
    candidateTeacherPoolPort,
    teacherOwnershipPort: attendanceOwnershipPort,
    classOwnershipPort: attendanceOwnershipPort,
    studentOwnershipPort: attendanceOwnershipPort,
    attendanceTeacherPricingPort,
    classSchedulePort,
    m4AttendanceNotificationPort,
    schedulingNotificationPort,
    teacherNotesPort,
    orderDeductionPort,
  };

  const schedulingEngineService = new SchedulingEngineService({
    timeslotMapper: deps.timeslotMapper,
    classMapper: deps.classMapper,
    classStudentMapper: deps.classStudentMapper,
    studentProfileMapper: deps.studentProfileMapper,
    entityStateLogMapper: deps.entityStateLogMapper,
    substitutionTicketMapper: deps.substitutionTicketMapper,
    operationRecordMapper: deps.operationRecordMapper,
    scheduleHoldPort: deps.scheduleHoldService,
    teacherScheduleQueryPort: deps.teacherScheduleQueryPort,
    systemConfigService: deps.systemConfigService,
    orderDeductionPort,
    classSchedulePort,
    teacherOwnershipPort: attendanceOwnershipPort,
    classOwnershipPort: attendanceOwnershipPort,
    notificationPort: schedulingNotificationPort,
    autoRenewalNotificationPort: deps.autoRenewalNotificationPort,
    trialForceSubmitAuditPort: deps.trialForceSubmitAuditPort,
  });

  const attendanceService = new AttendanceService({
    timeslotMapper: deps.timeslotMapper,
    entityStateLogMapper: deps.entityStateLogMapper,
    occupancyMapper: deps.occupancyMapper,
    settlementFreezePort: deps.anomalyRefundService,
    teacherOwnershipPort: attendanceOwnershipPort,
    classOwnershipPort: attendanceOwnershipPort,
    notificationPort: m4AttendanceNotificationPort,
  });

  const leaveAndRescheduleService = new LeaveAndRescheduleService({
    timeslotMapper: deps.timeslotMapper,
    classMapper: deps.classMapper,
    classStudentMapper: deps.classStudentMapper,
    studentProfileMapper: deps.studentProfileMapper,
    entityStateLogMapper: deps.entityStateLogMapper,
    slotOverrideMapper: deps.slotOverrideMapper ?? new SlotOverrideMapper(deps.db),
    teacherWeeklyTemplateMapper:
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper(deps.db),
    slotOverridePort: deps.slotOverrideService,
    teacherOwnershipPort: attendanceOwnershipPort,
    classOwnershipPort: attendanceOwnershipPort,
    classSchedulePort,
    studentOwnershipPort: attendanceOwnershipPort,
    notificationPort: m4AttendanceNotificationPort,
    teacherNotesPort,
    taskDelaySchedulerPort: deps.taskDelaySchedulerPort,
  });

  const teacherHistoryService = new TeacherHistoryService({
    timeslotMapper: deps.timeslotMapper,
    teacherNotesPort,
    studentProfileMapper: deps.studentProfileMapper,
    classMapper: deps.classMapper,
    classStudentMapper: deps.classStudentMapper,
    learningProgressMapper: deps.learningProgressMapper,
    teacherSalaryItemMapper: deps.teacherSalaryItemMapper,
    teacherSalaryReportMapper: deps.teacherSalaryReportMapper,
  });

  const substitutionService = new SubstitutionService({
    db: deps.db,
    timeslotMapper: deps.timeslotMapper,
    occupancyMapper: deps.occupancyMapper,
    teacherWeeklyTemplateMapper:
      deps.teacherWeeklyTemplateMapper ?? new TeacherWeeklyTemplateMapper(deps.db),
    slotOverrideMapper: deps.slotOverrideMapper ?? new SlotOverrideMapper(deps.db),
    classStudentMapper: deps.classStudentMapper,
    substitutionTicketMapper: deps.substitutionTicketMapper,
    operationRecordMapper: deps.operationRecordMapper,
    entityStateLogMapper: deps.entityStateLogMapper,
    studentProfileMapper: deps.studentProfileMapper,
    candidateTeacherPoolPort,
    teacherPricingQueryPort: attendanceTeacherPricingPort,
    teacherOwnershipPort: attendanceOwnershipPort,
    classOwnershipPort: attendanceOwnershipPort,
    notificationPort: m4AttendanceNotificationPort,
    taskDelaySchedulerPort: deps.taskDelaySchedulerPort,
  });

  return {
    services: {
      schedulingEngineService,
      attendanceService,
      leaveAndRescheduleService,
      teacherHistoryService,
      substitutionService,
    },
    ports,
  };
}

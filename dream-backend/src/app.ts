/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { serializerCompiler, validatorCompiler, ZodTypeProvider } from 'fastify-type-provider-zod';
import { ApiError, configureCompression, initializeDatabase, closePool } from '@topeetop/shared-core';
import { maskPII, telemetryContext } from '@topeetop/telemetry-core';
import type { SseManager } from '@topeetop/sse-core';
import { DeliveryClient } from '@topeetop/delivery-client';
import { TaskRelayClient } from '@topeetop/task-relay-client';
import {
  AccountLifecycleService,
  AdminAccountMapper,
  type AdminAccountPort,
  AdminGovernanceService,
  AnomalyRefundService,
  AttendanceAnomalyMapper,
  AttendanceService,
  AuthAccountPort,
  AuthSignupPort,
  AutoRenewalNotificationAdapter,
  AvailabilityBoardService,
  AvatarUploadService,
  CalendarGridService,
  ClassDissolveWorkflow,
  ClassLifecycleGuardAdapter,
  ClassLifecycleGuardPort,
  ClassMapper,
  ClassOrderLockAdapter,
  type ClassOrderLockPort,
  ClassService,
  ClassStudentService,
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderQueryService,
  CourseOrderService,
  CoursewareLevelMapper,
  CoursewareMapper,
  CoursewareService,
  CoursewareUsagePort,
  CreditDeductionOrderSliceMapper,
  CreditDeductionService,
  DeliveryNotificationEmailSender,
  EntityDisplayCacheService,
  EntityStateLogMapper,
  FileAccessGuardPort,
  FileStorageService,
  HomeBadgeService,
  IdentityContextService,
  InviteLinkService,
  InviteRegistrationOrchestrator,
  LearningProgressAuthPort,
  LearningProgressMapper,
  LearningProgressService,
  LeaveAndRescheduleService,
  MonitorHandoverWorkflow,
  MonitorProfileMapper,
  MonitorService,
  type NotificationBadgePort,
  NotificationCenterService,
  NotificationMapper,
  OperationRecordMapper,
  OperationRecordQueryService,
  type OpsBadgeProbePorts,
  OpsCapsulePort,
  OpsTodoAggregateAdapter,
  type OpsTodoAggregatePort,
  type OrderTeacherPricingPort,
  ParentBrowseGateService,
  ParentHomeFeedPort,
  ParentOpenClassService,
  PriceTierService,
  PriceTierUsageCheckPort,
  ScheduleHoldService,
  ScheduleBatchTaskMapper,
  QuickTrialBookingWorkflow,
  SchedulingEngineService,
  SlotOverrideMapper,
  SlotOverrideService,
  StaffAccountCheckPort,
  StaffLifecycleGuardAdapter,
  StaffLifecycleGuardPort,
  StaffRoleInvalidationPort,
  StudentArchivePropagationPort,
  StudentAssetCheckAdapter,
  StudentAssetCheckPort,
  StudentLifecycleService,
  StudentProfileMapper,
  StudentProfileService,
  SubstitutionService,
  SubstitutionTicketMapper,
  SystemConfigService,
  type TaskDelaySchedulerPort,
  TeacherDashboardPort,
  TeacherHistoryService,
  TeacherPriceScheduleMapper,
  TeacherProfileMapper,
  TeacherScheduleQueryAdapter,
  TeacherScheduleQueryPort,
  TeacherService,
  TeacherSlotOccupancyMapper,
  TeacherStudentAccessPort,
  TeacherWeeklyTemplateMapper,
  TeacherSalaryService,
  TimeslotMapper,
  TransferCollectionService,
  TrialForceSubmitAuditAdapter,
  type TrialForceSubmitAuditPort,
  TrialStudentService,
  WorkspaceHomeService,
} from '@topeetop/dream-core';
import { loadConfig, loadConfigAsync } from './config/env.config.js';
import { setIdentityContextService } from './middlewares/auth.middleware.js';
import { createDefaultFileStorageService } from './controllers/FileController.js';
import { NotificationRoleInvalidationNotifier } from './adapters/roleInvalidation.notifier.js';
import { NotificationSseAdapter } from './adapters/notificationSse.adapter.js';
import { TeacherStudentAccessAdapter } from './adapters/teacherStudentAccess.adapter.js';
import { PriceTierUsageAdapter } from './adapters/priceTierUsage.adapter.js';
import { CoursewareUsageAdapter } from './adapters/coursewareUsage.adapter.js';
import { LearningProgressAuthAdapter } from './adapters/learningProgressAuth.adapter.js';
import { StaffRoleInvalidationAdapter } from './adapters/staffRoleInvalidation.adapter.js';
import { AttendanceOwnershipAdapter } from './adapters/attendanceOwnership.adapter.js';
import {
  AuthAccountAdapter,
  AuthStaffAccountCheckAdapter,
} from './adapters/authAccount.adapter.js';
import { ClassScheduleAdapter } from './adapters/classSchedule.adapter.js';
import { AdminAccountPortAdapter } from './adapters/adminAccount.adapter.js';
import { OrderTeacherPricingAdapter } from './adapters/orderTeacherPricing.adapter.js';
import { SchedulingNotificationAdapter } from './adapters/schedulingNotification.adapter.js';
import { TaskRelayDelaySchedulerAdapter } from './adapters/taskDelayScheduler.adapter.js';
import {
  createDreamFileAccessGuard,
  denyAllPrivateFileGuard,
  type DreamFileAccessGuardDeps,
} from './adapters/fileAccessGuard.adapter.js';
import {
  createJwtProviderFromConfig,
  createSseProducer,
  decorateJwtContainer,
  registerAuthCorePlugin,
} from './plugins/authCore.plugin.js';
import { createM3Services } from './composition/schedulingAttendance.composition.js';
import { meRoutes } from './routes/me.routes.js';
import { adminRoutes } from './routes/admin.routes.js';
import { filesRoutes } from './routes/files.routes.js';
import { workspaceRoutes } from './routes/workspace.routes.js';
import { studentsRoutes } from './routes/students.routes.js';
import { staffRoutes } from './routes/staff.routes.js';
import { inviteRoutes } from './routes/invite.routes.js';
import type { InviteRateLimitCache } from './controllers/invite.controller.js';
import { classesCoursewareRoutes } from './routes/classesCourseware.routes.js';
import { notificationsRoutes } from './routes/notifications.routes.js';
import { ordersRoutes } from './routes/orders.routes.js';
import { calendarRoutes } from './routes/calendar.routes.js';
import { schedulingRoutes } from './routes/scheduling.routes.js';
import { attendanceRoutes } from './routes/attendance.routes.js';
import { substitutionRoutes } from './routes/substitution.routes.js';
import { financeRoutes } from './routes/finance.routes.js';
import { reportsRoutes } from './routes/reports.routes.js';

export {
  createDreamFileAccessGuard,
  denyAllPrivateFileGuard,
  type DreamFileAccessGuardDeps,
};

export interface BuildAppOptions {
  identityService?: IdentityContextService;
  parentBrowseGateService?: ParentBrowseGateService;
  adminGovernanceService?: AdminGovernanceService;
  accountLifecycleService?: AccountLifecycleService;
  avatarUploadService?: AvatarUploadService;
  fileStorageService?: FileStorageService;
  fileAccessGuard?: FileAccessGuardPort;
  systemConfigService?: SystemConfigService;
  homeBadgeService?: HomeBadgeService;
  notificationBadgePort?: NotificationBadgePort;
  workspaceHomeService?: WorkspaceHomeService;
  parentHomeFeedPort?: ParentHomeFeedPort;
  teacherDashboardPort?: TeacherDashboardPort;
  opsCapsulePort?: OpsCapsulePort;
  opsTodoAggregatePort?: OpsTodoAggregatePort;
  opsBadgeProbes?: OpsBadgeProbePorts;
  studentProfileService?: StudentProfileService;
  trialStudentService?: TrialStudentService;
  studentLifecycleService?: StudentLifecycleService;
  staffAccountCheckPort?: StaffAccountCheckPort;
  teacherStudentAccessPort?: TeacherStudentAccessPort;
  studentAssetCheckPort?: StudentAssetCheckPort;
  studentArchivePropagationPort?: StudentArchivePropagationPort;
  priceTierService?: PriceTierService;
  teacherService?: TeacherService;
  monitorService?: MonitorService;
  monitorHandoverWorkflow?: MonitorHandoverWorkflow;
  priceTierUsageCheckPort?: PriceTierUsageCheckPort;
  staffLifecycleGuardPort?: StaffLifecycleGuardPort;
  staffRoleInvalidationPort?: StaffRoleInvalidationPort;
  accountLookupPort?: AuthAccountPort;
  inviteLinkService?: InviteLinkService;
  inviteRegistrationOrchestrator?: InviteRegistrationOrchestrator;
  authSignupPort?: AuthSignupPort;
  inviteRateLimitCache?: InviteRateLimitCache;
  classService?: ClassService;
  classStudentService?: ClassStudentService;
  coursewareService?: CoursewareService;
  learningProgressService?: LearningProgressService;
  classDissolveWorkflow?: ClassDissolveWorkflow;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
  coursewareUsagePort?: CoursewareUsagePort;
  learningProgressAuthPort?: LearningProgressAuthPort;
  parentOpenClassService?: ParentOpenClassService;
  notificationCenterService?: NotificationCenterService;
  courseOrderService?: CourseOrderService;
  courseOrderQueryService?: CourseOrderQueryService;
  creditDeductionService?: CreditDeductionService;
  classOrderLockPort?: ClassOrderLockPort;
  orderTeacherPricingPort?: OrderTeacherPricingPort;
  adminAccountPort?: AdminAccountPort;
  adminAccountMapper?: AdminAccountMapper;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
  courseOrderProofMapper?: CourseOrderProofMapper;
  timeslotMapper?: TimeslotMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  deductionSliceMapper?: CreditDeductionOrderSliceMapper;
  calendarGridService?: CalendarGridService;
  slotOverrideService?: SlotOverrideService;
  schedulingEngineService?: SchedulingEngineService;
  quickTrialBookingWorkflow?: QuickTrialBookingWorkflow;
  availabilityBoardService?: AvailabilityBoardService;
  teacherScheduleQueryPort?: TeacherScheduleQueryPort;
  teacherProfileMapper?: TeacherProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherPriceScheduleMapper?: TeacherPriceScheduleMapper;
  teacherWeeklyTemplateMapper?: TeacherWeeklyTemplateMapper;
  slotOverrideMapper?: SlotOverrideMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  learningProgressMapper?: LearningProgressMapper;
  coursewareMapper?: CoursewareMapper;
  coursewareLevelMapper?: CoursewareLevelMapper;
  leaveAndRescheduleService?: LeaveAndRescheduleService;
  attendanceService?: AttendanceService;
  teacherHistoryService?: TeacherHistoryService;
  operationRecordMapper?: OperationRecordMapper;
  attendanceAnomalyMapper?: AttendanceAnomalyMapper;
  substitutionService?: SubstitutionService;
  substitutionTicketMapper?: SubstitutionTicketMapper;
  scheduleHoldService?: ScheduleHoldService;
  scheduleBatchTaskMapper?: ScheduleBatchTaskMapper;
  anomalyRefundService?: AnomalyRefundService;
  transferCollectionService?: TransferCollectionService;
  teacherSalaryService?: TeacherSalaryService;
  entityDisplayCacheService?: EntityDisplayCacheService;
  taskDelaySchedulerPort?: TaskDelaySchedulerPort;
  trialForceSubmitAuditPort?: TrialForceSubmitAuditPort;
  mountAuthPlugin?: boolean;
  /** @deprecated SSE gateway moved to standalone sse-server; kept for test option compatibility. */
  mountNotificationPlugin?: boolean;
  skipDbInit?: boolean;
  enableCompression?: boolean;
}

interface FastifyValidationItem {
  instancePath?: string;
  keyword?: string;
  message?: string;
  params?: Record<string, unknown>;
}

/** Normalize Fastify/Zod validation item path into dot-separated field name. */
function normalizeValidationField(item: FastifyValidationItem): string {
  const rawPath =
    typeof item.instancePath === 'string' ? item.instancePath.replace(/^\//, '').trim() : '';
  if (rawPath) {
    return rawPath.replace(/\//g, '.');
  }
  const missingProp = item.params?.missingProperty;
  if (typeof missingProp === 'string' && missingProp.trim()) {
    return missingProp.trim();
  }
  return '';
}

/**
 * Resolve pg.Pool SSL option. Tencent Cloud Lighthouse PostgreSQL uses a self-signed certificate,
 * so `{ rejectUnauthorized: false }` is required when SSL is enabled.
 */
export function resolveDatabaseSslOption(
  useSsl: boolean
): false | { rejectUnauthorized: false } {
  return useSsl ? { rejectUnauthorized: false } : false;
}

export async function buildApp(options?: BuildAppOptions) {
  const config = await loadConfigAsync();

  // 1. 初始化数据库连接池 (委托至 @topeetop/shared-core，单 Schema dream)
  if (!options?.skipDbInit && config.NODE_ENV !== 'test') {
    initializeDatabase({
      connectionString: config.DB_URL,
      max: config.DB_POOL_MAX,
      ssl: resolveDatabaseSslOption(config.DB_USE_SSL),
    });
  }

  // 2. 初始化共享家长浏览门禁服务与身份上下文服务单例 (共享 0-60s 整点分钟角色目录缓存)
  const sharedParentBrowseGateService =
    options?.parentBrowseGateService ?? new ParentBrowseGateService();
  const sharedIdentityService =
    options?.identityService ??
    new IdentityContextService({
      authAccountPort: options?.accountLookupPort ?? new AuthAccountAdapter(),
      parentBrowseGateService: sharedParentBrowseGateService,
    });
  setIdentityContextService(sharedIdentityService);

  // 3. 初始化 Fastify 实例并挂载 Zod Type Provider
  const app = Fastify({
    logger: config.NODE_ENV !== 'test',
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // 透传 W3C / 请求级 x-trace-id 至 @topeetop/telemetry-core AsyncLocalStorage
  app.addHook('onRequest', (request, reply, done) => {
    const incomingTrace = request.headers['x-trace-id'];
    const traceId =
      typeof incomingTrace === 'string' && incomingTrace.trim()
        ? incomingTrace.trim()
        : crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    reply.header('x-trace-id', traceId);
    telemetryContext.run({ traceId }, done);
  });

  // 4. 注册全局插件 (Compression, CORS 等)
  const enableCompression = options?.enableCompression ?? config.ENABLE_COMPRESSION;
  if (enableCompression) {
    await configureCompression(app as unknown as FastifyInstance);
  }

  await app.register(cors, {
    origin: config.CORS_ORIGIN,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Profile-Id', 'X-Account-Id', 'X-Trace-Id'],
  });

  // 5. 全局健康检查接口
  app.get('/health', async (request) => {
    const acceptEncoding = request.headers['accept-encoding'];
    return {
      status: 'ok',
      service: 'dream-backend',
      timestamp: new Date().toISOString(),
      compression: enableCompression,
      acceptEncoding: typeof acceptEncoding === 'string' ? acceptEncoding : null,
    };
  });

  // 6. 全局异常拦截器 (统合 ApiError 标准格式 + maskPII 脱敏日志)
  app.setErrorHandler((error, _request, reply) => {
    if (ApiError.isApiError(error) || error instanceof ApiError) {
      const apiErr = error as ApiError & { details?: unknown };
      const details = apiErr.details;
      const matchedWords =
        details && typeof details === 'object' && 'matchedWords' in details
          ? (details as { matchedWords?: unknown }).matchedWords
          : undefined;
      return reply.status(apiErr.statusCode).send({
        error: apiErr.message,
        code: (apiErr as any).code || apiErr.errorCode || 'BUSINESS_ERROR',
        ...(details !== undefined ? { details } : {}),
        ...(matchedWords !== undefined ? { matchedWords } : {}),
        timestamp: new Date().toISOString(),
      });
    }

    if ((error as { validation?: unknown }).validation) {
      const rawValidation = (error as { validation?: FastifyValidationItem[] }).validation;
      const validationItems = Array.isArray(rawValidation) ? rawValidation : [];
      return reply.status(400).send({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: rawValidation,
        fieldErrors: validationItems.map((item) => ({
          field: normalizeValidationField(item),
          code: item.keyword ?? 'invalid',
          message: item.message ?? 'Invalid value',
          ...(item.params ? { params: item.params } : {}),
        })),
        timestamp: new Date().toISOString(),
      });
    }

    app.log.error(maskPII({ message: (error as Error)?.message, name: (error as Error)?.name }));
    return reply.status(500).send({
      error: 'Internal Server Error',
      code: 'INTERNAL_ERROR',
      timestamp: new Date().toISOString(),
    });
  });

  // 7. 初始化 @topeetop/sse-core 生产者并挂载 @topeetop/auth-core 认证/JWKS 插件
  const jwtProvider = createJwtProviderFromConfig(config);
  const sseManager: SseManager | null = options?.skipDbInit ? null : createSseProducer();

  const shouldMountAuthPlugin =
    options?.mountAuthPlugin ??
    (config.MOUNT_AUTH_PLUGIN && config.NODE_ENV !== 'test' && !options?.skipDbInit);

  if (shouldMountAuthPlugin) {
    await registerAuthCorePlugin(app, config);
  } else if (jwtProvider) {
    decorateJwtContainer(app, jwtProvider);
  }

  const roleInvalidationNotifier = new NotificationRoleInvalidationNotifier(() => sseManager);
  const notificationSseAdapter = new NotificationSseAdapter(() => sseManager);
  const deliveryClient =
    config.DELIVERY_ENDPOINT?.trim() && config.DELIVERY_PSK?.trim()
      ? new DeliveryClient(config.DELIVERY_ENDPOINT.trim(), config.DELIVERY_PSK.trim())
      : null;
  const deliveryEmailSender = new DeliveryNotificationEmailSender({
    deliveryClient,
    notificationMapper: new NotificationMapper(),
    authAccountPort: options?.accountLookupPort ?? new AuthAccountAdapter(),
    logger: console,
  });
  const notificationCenterService =
    options?.notificationCenterService ??
    new NotificationCenterService({
      sseDispatcher: notificationSseAdapter,
      emailSender: deliveryEmailSender,
    });

  const entityDisplayCacheService =
    options?.entityDisplayCacheService ??
    new EntityDisplayCacheService({
      teacherProfileMapper: options?.teacherProfileMapper,
      studentProfileMapper: options?.studentProfileMapper,
      classMapper: options?.classMapper,
      monitorProfileMapper: options?.monitorProfileMapper,
      coursewareMapper: options?.coursewareMapper,
      coursewareLevelMapper: options?.coursewareLevelMapper,
    });

  const autoRenewalNotificationAdapter = new AutoRenewalNotificationAdapter({
    notificationCenterService,
    entityDisplayCacheService,
    onTelemetryEvent: (event) => {
      app.log.info(event, event.event);
    },
  });

  // 7.1 跨模块真实适配器装配 (Composition Root Cross-Module Wiring)
  const teacherStudentAccessPort =
    options?.teacherStudentAccessPort ?? new TeacherStudentAccessAdapter();
  const priceTierUsageCheckPort =
    options?.priceTierUsageCheckPort ?? new PriceTierUsageAdapter();
  const sharedPriceTierService =
    options?.priceTierService ??
    new PriceTierService({
      priceTierUsageCheckPort,
    });
  const coursewareUsagePort =
    options?.coursewareUsagePort ?? new CoursewareUsageAdapter();
  const learningProgressAuthPort =
    options?.learningProgressAuthPort ?? new LearningProgressAuthAdapter();
  const learningProgressService =
    options?.learningProgressService ??
    new LearningProgressService({ learningProgressAuthPort });
  const staffRoleInvalidationPort =
    options?.staffRoleInvalidationPort ??
    new StaffRoleInvalidationAdapter({
      roleInvalidationNotifier,
      logger: console,
    });
  const classLifecycleGuardPort =
    options?.classLifecycleGuardPort ?? new ClassLifecycleGuardAdapter();
  const studentAssetCheckPort =
    options?.studentAssetCheckPort ?? new StudentAssetCheckAdapter();
  const staffLifecycleGuardPort =
    options?.staffLifecycleGuardPort ?? new StaffLifecycleGuardAdapter();
  const scheduleHoldService =
    options?.scheduleHoldService ??
    new ScheduleHoldService({ classSchedulePort: new ClassScheduleAdapter() });
  const anomalyRefundService =
    options?.anomalyRefundService ??
    new AnomalyRefundService({
      m4NotificationPort: notificationCenterService,
      entityDisplayCacheService,
    });
  const systemConfigService = options?.systemConfigService ?? new SystemConfigService();
  const transferCollectionService =
    options?.transferCollectionService ??
    new TransferCollectionService({
      authAccountPort: options?.accountLookupPort ?? new AuthAccountAdapter(),
      systemConfigService,
      m4NotificationPort: notificationCenterService,
      entityDisplayCacheService,
    });
  const teacherSalaryService =
    options?.teacherSalaryService ??
    new TeacherSalaryService({
      m4NotificationPort: notificationCenterService,
      entityDisplayCacheService,
    });

  const adminAccountPort =
    options?.adminAccountPort ??
    new AdminAccountPortAdapter({
      adminAccountMapper: options?.adminAccountMapper,
    });

  const creditDeductionService =
    options?.creditDeductionService ??
    new CreditDeductionService({
      m4NotificationPort: notificationCenterService,
      adminAccountPort,
      entityDisplayCacheService,
    });
  const classService =
    options?.classService ??
    new ClassService({
      classMapper: options?.classMapper,
      classLifecycleGuardPort,
    });
  const classDissolveWorkflow =
    options?.classDissolveWorkflow ??
    new ClassDissolveWorkflow({
      classLifecycleGuardPort,
      classMapper: options?.classMapper,
      courseOrderMapper: options?.courseOrderMapper,
      timeslotMapper: options?.timeslotMapper,
      substitutionTicketMapper: options?.substitutionTicketMapper,
      monitorProfileMapper: options?.monitorProfileMapper,
      teacherProfileMapper: options?.teacherProfileMapper,
      studentProfileMapper: options?.studentProfileMapper,
      scheduleHoldPort: scheduleHoldService,
      creditDeductionService,
      adminAccountPort,
      m4NotificationPort: notificationCenterService,
      entityDisplayCacheService,
    });
  const taskRelayEndpoint = config.TASK_RELAY_ENDPOINT?.trim();
  const taskRelayToken = config.TASK_RELAY_TOKEN?.trim();
  const taskRelayClient =
    taskRelayEndpoint && taskRelayToken
      ? new TaskRelayClient(taskRelayEndpoint, taskRelayToken)
      : null;
  const taskDelaySchedulerPort =
    options?.taskDelaySchedulerPort ??
    new TaskRelayDelaySchedulerAdapter({
      relayClient: taskRelayClient,
      workerPublicBaseUrl: config.WORKER_PUBLIC_BASE_URL,
      logger: console,
    });

  const teacherScheduleQueryPort =
    options?.teacherScheduleQueryPort ?? new TeacherScheduleQueryAdapter();
  const classOrderLockPort =
    options?.classOrderLockPort ??
    new ClassOrderLockAdapter({
      classMapper: options?.classMapper,
      monitorProfileMapper: options?.monitorProfileMapper,
      classLifecycleGuardPort,
    });
  const orderTeacherPricingPort =
    options?.orderTeacherPricingPort ??
    new OrderTeacherPricingAdapter({
      teacherScheduleQueryPort,
    });

  const schedulingNotificationPort = new SchedulingNotificationAdapter({
    notificationCenterService,
    teacherProfileMapper: options?.teacherProfileMapper,
    monitorProfileMapper: options?.monitorProfileMapper,
    studentProfileMapper: options?.studentProfileMapper,
    classMapper: options?.classMapper,
    entityDisplayCacheService,
  });

  const trialForceSubmitAuditPort =
    options?.trialForceSubmitAuditPort ??
    new TrialForceSubmitAuditAdapter({
      notificationCenterService,
      adminAccountMapper: options?.adminAccountMapper,
      monitorProfileMapper: options?.monitorProfileMapper,
    });

  const courseOrderService =
    options?.courseOrderService ??
    new CourseOrderService({
      scheduleHoldPort: scheduleHoldService,
      m4NotificationPort: notificationCenterService,
      autoRenewalNotificationPort: autoRenewalNotificationAdapter,
      schedulingNotificationPort,
      taskDelaySchedulerPort,
      classOrderLockPort,
      teacherPricingPort: orderTeacherPricingPort,
      adminAccountPort,
      systemConfigService,
      trialForceSubmitAuditPort,
    });
  const calendarGridService =
    options?.calendarGridService ??
    new CalendarGridService({
      teacherScheduleQueryPort,
      learningProgressMapper: options?.learningProgressMapper,
      coursewareMapper: options?.coursewareMapper,
      coursewareLevelMapper: options?.coursewareLevelMapper,
      entityDisplayCacheService,
    });
  const slotOverrideOwnershipPort = new AttendanceOwnershipAdapter({
    teacherProfileMapper: options?.teacherProfileMapper,
    classMapper: options?.classMapper,
    studentProfileMapper: options?.studentProfileMapper,
    entityDisplayCacheService,
  });
  const slotOverrideService =
    options?.slotOverrideService ??
    new SlotOverrideService({
      teacherScheduleQueryPort,
      teacherOwnershipPort: slotOverrideOwnershipPort,
    });

  // 7.2 组合根装配 M3 端口与 5 个服务（生产注入全部 Port；显式覆盖优先）
  const m3 = createM3Services({
    notificationCenterService,
    courseOrderService,
    scheduleHoldService,
    anomalyRefundService,
    slotOverrideService,
    teacherScheduleQueryPort,
    systemConfigService,
    autoRenewalNotificationPort: autoRenewalNotificationAdapter,
    schedulingNotificationPort,
    taskDelaySchedulerPort,
    trialForceSubmitAuditPort,
    teacherProfileMapper: options?.teacherProfileMapper,
    classMapper: options?.classMapper,
    studentProfileMapper: options?.studentProfileMapper,
    timeslotMapper: options?.timeslotMapper,
    occupancyMapper: options?.teacherSlotOccupancyMapper,
    teacherPriceScheduleMapper: options?.teacherPriceScheduleMapper,
    entityStateLogMapper: options?.entityStateLogMapper,
    learningProgressMapper: options?.learningProgressMapper,
    coursewareMapper: options?.coursewareMapper,
    learningProgressService,
    entityDisplayCacheService,
  });
  const schedulingEngineService =
    options?.schedulingEngineService ?? m3.services.schedulingEngineService;
  const attendanceService =
    options?.attendanceService ?? m3.services.attendanceService;
  const leaveAndRescheduleService =
    options?.leaveAndRescheduleService ?? m3.services.leaveAndRescheduleService;
  const teacherHistoryService =
    options?.teacherHistoryService ?? m3.services.teacherHistoryService;
  const substitutionService =
    options?.substitutionService ?? m3.services.substitutionService;

  const fileStorageService =
    options?.fileStorageService ?? createDefaultFileStorageService(config);

  // 7.3 Ops todo aggregate + same-source red-dot probes wiring
  const opsTodoAggregatePort =
    options?.opsTodoAggregatePort ??
    new OpsTodoAggregateAdapter({
      entityDisplayCacheService,
    });
  const opsBadgeProbes =
    options?.opsBadgeProbes ??
    (opsTodoAggregatePort instanceof OpsTodoAggregateAdapter
      ? opsTodoAggregatePort.opsBadgeProbes
      : undefined);

  // 8. 挂载业务路由
  await app.register(meRoutes, {
    prefix: '/api/dream/v1',
    service: sharedIdentityService,
    accountLifecycleService: options?.accountLifecycleService,
    avatarUploadService: options?.avatarUploadService,
    fileStorageService,
    homeBadgeService: options?.homeBadgeService,
    notificationBadgePort: options?.notificationBadgePort,
    opsBadgeProbes,
  });

  await app.register(adminRoutes, {
    prefix: '/api/dream/v1',
    adminGovernanceService: options?.adminGovernanceService,
    identityService: options?.identityService,
    roleInvalidationNotifier,
    systemConfigService,
  });

  await app.register(filesRoutes, {
    prefix: '/api/dream/v1',
    fileStorageService,
    fileAccessGuard: options?.fileAccessGuard,
  });

  await app.register(workspaceRoutes, {
    prefix: '/api/dream/v1',
    workspaceHomeService: options?.workspaceHomeService,
    systemConfigService,
    parentHomeFeedPort: options?.parentHomeFeedPort,
    teacherDashboardPort: options?.teacherDashboardPort,
    opsCapsulePort: options?.opsCapsulePort,
    opsTodoAggregatePort,
    entityDisplayCacheService,
  });

  await app.register(studentsRoutes, {
    prefix: '/api/dream/v1',
    studentProfileService: options?.studentProfileService,
    trialStudentService: options?.trialStudentService,
    studentLifecycleService: options?.studentLifecycleService,
    staffAccountCheckPort: options?.staffAccountCheckPort,
    teacherStudentAccessPort,
    systemConfigService,
    studentAssetCheckPort,
    studentArchivePropagationPort: options?.studentArchivePropagationPort,
    entityDisplayCacheService,
  });

  await app.register(inviteRoutes, {
    prefix: '/api/dream/v1',
    inviteLinkService: options?.inviteLinkService,
    inviteRegistrationOrchestrator: options?.inviteRegistrationOrchestrator,
    authAccountPort: options?.accountLookupPort,
    authSignupPort: options?.authSignupPort,
    staffRoleInvalidationPort,
    rateLimitCache: options?.inviteRateLimitCache,
  });

  await app.register(staffRoutes, {
    prefix: '/api/dream/v1',
    priceTierService: sharedPriceTierService,
    teacherService: options?.teacherService,
    monitorService: options?.monitorService,
    monitorHandoverWorkflow: options?.monitorHandoverWorkflow,
    priceTierUsageCheckPort,
    staffLifecycleGuardPort,
    staffRoleInvalidationPort,
    accountLookupPort: options?.accountLookupPort,
    m4NotificationPort: notificationCenterService,
    parentBrowseGateService: sharedParentBrowseGateService,
  });

  await app.register(classesCoursewareRoutes, {
    prefix: '/api/dream/v1',
    classService,
    classStudentService: options?.classStudentService,
    coursewareService: options?.coursewareService,
    learningProgressService,
    classDissolveWorkflow,
    classLifecycleGuardPort,
    coursewareUsagePort,
    learningProgressAuthPort,
    systemConfigService,
    parentOpenClassService: options?.parentOpenClassService,
    parentBrowseGateService: sharedParentBrowseGateService,
  });

  await app.register(notificationsRoutes, {
    prefix: '/api/dream/v1',
    notificationCenterService,
  });

  await app.register(ordersRoutes, {
    prefix: '/api/dream/v1',
    courseOrderService,
    courseOrderQueryService: options?.courseOrderQueryService,
    creditDeductionService,
    systemConfigService,
    courseOrderMapper: options?.courseOrderMapper,
    courseOrderItemMapper: options?.courseOrderItemMapper,
    courseOrderProofMapper: options?.courseOrderProofMapper,
    timeslotMapper: options?.timeslotMapper,
    entityStateLogMapper: options?.entityStateLogMapper,
    deductionSliceMapper: options?.deductionSliceMapper,
    teacherSlotOccupancyMapper:
      options?.teacherSlotOccupancyMapper ?? new TeacherSlotOccupancyMapper(),
    monitorProfileMapper: options?.monitorProfileMapper ?? new MonitorProfileMapper(),
    scheduleBatchTaskMapper: options?.scheduleBatchTaskMapper,
    studentProfileMapper: options?.studentProfileMapper,
  });

  await app.register(calendarRoutes, {
    prefix: '/api/dream/v1',
    calendarGridService,
    slotOverrideService,
    parentBrowseGateService: sharedParentBrowseGateService,
  });

  await app.register(schedulingRoutes, {
    prefix: '/api/dream/v1',
    schedulingEngineService,
    quickTrialBookingWorkflow:
      options?.quickTrialBookingWorkflow ??
      new QuickTrialBookingWorkflow({
        trialStudentService:
          options?.trialStudentService ??
          new TrialStudentService({
            staffAccountCheckPort: options?.staffAccountCheckPort ?? new AuthStaffAccountCheckAdapter(),
          }),
        studentProfileMapper: options?.studentProfileMapper,
        timeslotMapper: options?.timeslotMapper,
        occupancyMapper: options?.teacherSlotOccupancyMapper,
        slotOverrideMapper: options?.slotOverrideMapper,
        entityStateLogMapper: options?.entityStateLogMapper,
        teacherScheduleQueryPort,
        orderDeductionPort: m3.ports.orderDeductionPort,
        scheduleHoldPort: scheduleHoldService,
        systemConfigService,
        notificationPort: m3.ports.schedulingNotificationPort,
        autoRenewalNotificationPort: autoRenewalNotificationAdapter,
        onTelemetryEvent: (event) => {
          app.log.info(event, event.event);
        },
      }),
    availabilityBoardService: options?.availabilityBoardService,
    teacherProfileMapper: options?.teacherProfileMapper,
    teacherPriceScheduleMapper: options?.teacherPriceScheduleMapper,
    teacherWeeklyTemplateMapper: options?.teacherWeeklyTemplateMapper,
    slotOverrideMapper: options?.slotOverrideMapper,
    occupancyMapper: options?.teacherSlotOccupancyMapper,
    timeslotMapper: options?.timeslotMapper,
    studentProfileMapper: options?.studentProfileMapper,
    classMapper: options?.classMapper,
    parentBrowseGateService: sharedParentBrowseGateService,
  });

  const operationRecordQueryService = new OperationRecordQueryService({
    operationRecordMapper: options?.operationRecordMapper,
    timeslotMapper: options?.timeslotMapper,
    entityDisplayCacheService,
  });
  await app.register(attendanceRoutes, {
    prefix: '/api/dream/v1',
    leaveAndRescheduleService,
    attendanceService,
    teacherHistoryService,
    operationRecordQueryService,
    operationRecordMapper: options?.operationRecordMapper,
    attendanceAnomalyMapper: options?.attendanceAnomalyMapper,
    timeslotMapper: options?.timeslotMapper,
  });

  await app.register(substitutionRoutes, {
    prefix: '/api/dream/v1',
    substitutionService,
    parentBrowseGateService: sharedParentBrowseGateService,
  });

  await app.register(financeRoutes, {
    prefix: '/api/dream/v1',
    anomalyRefundService,
    transferCollectionService,
    teacherSalaryService,
  });

  await app.register(reportsRoutes, {
    prefix: '/api/dream/v1',
    systemConfigService,
    entityDisplayCacheService: options?.entityDisplayCacheService,
  });

  return app;
}

// 独立启动入口
if (process.env.NODE_ENV !== 'test') {
  const start = async () => {
    const config = loadConfig();
    const sharedParentBrowseGateService = new ParentBrowseGateService();
    const app = await buildApp({
      parentBrowseGateService: sharedParentBrowseGateService,
      fileAccessGuard: createDreamFileAccessGuard({
        parentBrowseGateService: sharedParentBrowseGateService,
      }),
    });

    try {
      await app.listen({ port: config.PORT, host: config.HOST });
      console.log(`🚀 dream-backend running at http://${config.HOST}:${config.PORT}`);
    } catch (err) {
      app.log.error(err);
      await closePool();
      process.exit(1);
    }
  };

  start();
}

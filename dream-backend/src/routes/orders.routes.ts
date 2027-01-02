/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AddOrderProofsSchema,
  CancelOrderSchema,
  ConfirmPaymentSchema,
  CourseOrderItemMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CourseOrderQueryService,
  CourseOrderService,
  CreateCreditDeductionSchema,
  CreateGroupOrderSchema,
  CreateOneOnOneOrderSchema,
  CreditDeductionOrderSliceMapper,
  CreditDeductionService,
  DeleteOrderProofSchema,
  EntityStateLogMapper,
  ListOrdersQuerySchema,
  MonitorProfileMapper,
  ParentRenewalActionSchema,
  ReallocateCreditsSchema,
  ReverseReallocationCandidatesQuerySchema,
  ScheduleBatchTaskMapper,
  SearchOrderStudentCandidatesQuerySchema,
  ShortIdSchema,
  StudentProfileMapper,
  StudentVerificationSummaryParamsSchema,
  SystemConfigService,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
  UpdateAutoRenewalOrderSchema,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { OrdersController } from '../controllers/OrdersController.js';

export interface OrdersRouteOptions {
  courseOrderService?: CourseOrderService;
  courseOrderQueryService?: CourseOrderQueryService;
  creditDeductionService?: CreditDeductionService;
  systemConfigService?: Pick<SystemConfigService, 'getTrialOrderMaxLessons'>;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderItemMapper?: CourseOrderItemMapper;
  courseOrderProofMapper?: CourseOrderProofMapper;
  timeslotMapper?: TimeslotMapper;
  entityStateLogMapper?: EntityStateLogMapper;
  deductionSliceMapper?: CreditDeductionOrderSliceMapper;
  teacherSlotOccupancyMapper?: TeacherSlotOccupancyMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  scheduleBatchTaskMapper?: ScheduleBatchTaskMapper;
  studentProfileMapper?: StudentProfileMapper;
}

const OrderIdParamsSchema = z.object({
  id: ShortIdSchema,
});

const CreateOrderBodySchema = z.union([CreateOneOnOneOrderSchema, CreateGroupOrderSchema]);

const ListDeductionsQuerySchema = z.object({
  cursorTs: z.string().optional(),
  cursorId: ShortIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  studentProfileId: ShortIdSchema.optional(),
});

export const ordersRoutes: FastifyPluginAsync<OrdersRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new OrdersController({
    courseOrderService: options?.courseOrderService,
    courseOrderQueryService: options?.courseOrderQueryService,
    creditDeductionService: options?.creditDeductionService,
    systemConfigService: options?.systemConfigService,
    courseOrderMapper: options?.courseOrderMapper,
    courseOrderItemMapper: options?.courseOrderItemMapper,
    courseOrderProofMapper: options?.courseOrderProofMapper,
    timeslotMapper: options?.timeslotMapper,
    entityStateLogMapper: options?.entityStateLogMapper,
    deductionSliceMapper: options?.deductionSliceMapper,
    teacherSlotOccupancyMapper: options?.teacherSlotOccupancyMapper,
    monitorProfileMapper: options?.monitorProfileMapper,
    scheduleBatchTaskMapper: options?.scheduleBatchTaskMapper,
    studentProfileMapper: options?.studentProfileMapper,
  });

  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  // ==========================================
  // M2A Course Orders
  // ==========================================

  server.post(
    '/orders',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: {
        body: CreateOrderBodySchema,
      },
    },
    controller.createOrder
  );

  server.get(
    '/orders',
    {
      preHandler: [requireRole(['admin', 'monitor', 'parent'])],
      schema: {
        querystring: ListOrdersQuerySchema,
      },
    },
    controller.listOrders
  );

  server.get(
    '/orders/transfer/reverse-candidates',
    {
      preHandler: [requireRole(['admin', 'monitor'])],
      schema: {
        querystring: ReverseReallocationCandidatesQuerySchema,
      },
    },
    controller.listReverseReallocationCandidates
  );

  server.post(
    '/orders/transfer',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: {
        body: ReallocateCreditsSchema,
      },
    },
    controller.transferCredits
  );

  server.get(
    '/orders/student-candidates',
    {
      preHandler: [requireRole(['admin', 'monitor'])],
      schema: {
        querystring: SearchOrderStudentCandidatesQuerySchema,
      },
    },
    controller.searchStudentCandidates
  );

  server.get(
    '/orders/students/:studentId/verification-summary',
    {
      preHandler: [requireRole(['admin', 'monitor'])],
      schema: {
        params: StudentVerificationSummaryParamsSchema,
      },
    },
    controller.getStudentVerificationSummary
  );

  server.get(
    '/orders/operational-limits',
    {
      preHandler: [requireRole(['admin', 'monitor'])],
    },
    controller.getOperationalLimits
  );

  // ==========================================
  // M2B Credit Deductions (static before :id)
  // ==========================================

  server.post(
    '/orders/deductions/preview',
    {
      preHandler: [requireRole(['admin', 'monitor'])],
    },
    controller.previewDeductionLegacy
  );

  server.post(
    '/orders/:id/deductions/preview',
    {
      preHandler: [requireRole(['admin', 'monitor'])],
      schema: {
        params: OrderIdParamsSchema,
      },
    },
    controller.previewOrderDeduction
  );

  server.post(
    '/orders/deductions',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: {
        body: CreateCreditDeductionSchema,
      },
    },
    controller.createDeduction
  );

  server.get(
    '/orders/deductions',
    {
      preHandler: [requireRole(['admin', 'monitor', 'parent'])],
      schema: {
        querystring: ListDeductionsQuerySchema,
      },
    },
    controller.listDeductions
  );

  server.get(
    '/orders/deductions/:id',
    {
      preHandler: [requireRole(['admin', 'monitor', 'parent'])],
      schema: {
        params: OrderIdParamsSchema,
      },
    },
    controller.getDeductionDetail
  );

  // ==========================================
  // M2A Single Order Operations
  // ==========================================

  server.get(
    '/orders/:id',
    {
      preHandler: [requireRole(['admin', 'monitor', 'parent'])],
      schema: {
        params: OrderIdParamsSchema,
      },
    },
    controller.getOrderDetail
  );

  server.post(
    '/orders/:id/proof',
    {
      preHandler: [requireRole(['admin', 'monitor', 'parent']), verifyActiveAccount],
      schema: {
        params: OrderIdParamsSchema,
        body: AddOrderProofsSchema,
      },
    },
    controller.addProof
  );

  server.post(
    '/orders/:id/confirm-payment',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: {
        params: OrderIdParamsSchema,
        body: ConfirmPaymentSchema.nullish(),
      },
    },
    controller.confirmPayment
  );

  server.delete(
    '/orders/:id/proofs',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: {
        params: OrderIdParamsSchema,
        body: DeleteOrderProofSchema,
      },
    },
    controller.deleteProof
  );

  server.patch(
    '/orders/:id',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: {
        params: OrderIdParamsSchema,
        body: UpdateAutoRenewalOrderSchema,
      },
    },
    controller.updateAutoRenewalOrder
  );

  server.post(
    '/orders/:id/cancel',
    {
      preHandler: [requireRole(['admin', 'monitor']), verifyActiveAccount],
      schema: {
        params: OrderIdParamsSchema,
        body: CancelOrderSchema,
      },
    },
    controller.cancelOrder
  );

  server.post(
    '/orders/:id/renewal-action',
    {
      preHandler: [requireRole('parent'), verifyActiveAccount],
      schema: {
        params: OrderIdParamsSchema,
        body: ParentRenewalActionSchema,
      },
    },
    controller.handleParentRenewalAction
  );
};

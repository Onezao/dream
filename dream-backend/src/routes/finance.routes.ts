/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyPluginAsync } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AddSalaryAdjustmentSchema,
  AnomalyRefundSchema,
  AnomalyRefundService,
  BatchReleaseSalarySchema,
  CreateResignationHandoverSchema,
  IsoDateSchema,
  MarkSalaryPaidSchema,
  RejectTransferOrderSchema,
  ShortIdSchema,
  SubmitTransferProofSchema,
  TeacherSalaryService,
  TransferCollectionService,
  UpdateSalaryRatesSchema,
  VoidTransferOrderSchema,
} from '@topeetop/dream-core';
import {
  authenticateAndResolveProfile,
  requireRole,
  verifyActiveAccount,
} from '../middlewares/auth.middleware.js';
import { FinanceController } from '../controllers/FinanceController.js';

export interface FinanceRouteOptions {
  anomalyRefundService?: AnomalyRefundService;
  transferCollectionService?: TransferCollectionService;
  teacherSalaryService?: TeacherSalaryService;
}

const IdParamsSchema = z.object({
  id: ShortIdSchema,
});

const ListTransferOrdersQuerySchema = z.object({
  type: z.enum(['WEEKLY', 'RESIGNATION', 'RESIGNATION_HANDOVER']).optional(),
  status: z
    .enum(['DRAFT_PENDING_PAY', 'PENDING_CONFIRM', 'COMPLETED_DEPOSITED', 'VOIDED'])
    .optional(),
  overdueOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
});

const ResignationHandoverPreviewQuerySchema = z.object({
  monitorAccountId: z.string().trim().min(1).max(12),
});

const ListSalaryReportsQuerySchema = z.object({
  weekStart: IsoDateSchema.optional(),
  onlyIrregular: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
  status: z.enum(['DRAFT_REVIEW', 'READY_TO_PAY', 'PAID']).optional(),
});

export const financeRoutes: FastifyPluginAsync<FinanceRouteOptions> = async (
  fastify,
  options
): Promise<void> => {
  const controller = new FinanceController({
    anomalyRefundService: options?.anomalyRefundService,
    transferCollectionService: options?.transferCollectionService,
    teacherSalaryService: options?.teacherSalaryService,
  });

  const server = fastify.withTypeProvider<ZodTypeProvider>();
  server.addHook('preHandler', authenticateAndResolveProfile);

  server.post(
    '/finance/anomaly-refund',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: AnomalyRefundSchema,
      },
    },
    controller.executeAnomalyRefund
  );

  server.get(
    '/finance/transfer-orders',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: {
        querystring: ListTransferOrdersQuerySchema,
      },
    },
    controller.listTransferOrders
  );

  server.get(
    '/finance/resignation-handover/preview',
    {
      preHandler: [requireRole(['admin'])],
      schema: {
        querystring: ResignationHandoverPreviewQuerySchema,
      },
    },
    controller.getResignationHandoverPreview
  );

  server.get(
    '/finance/transfer-orders/:id',
    {
      preHandler: [requireRole(['monitor', 'admin'])],
      schema: {
        params: IdParamsSchema,
      },
    },
    controller.getTransferOrderDetail
  );

  server.post(
    '/finance/transfer-orders/:id/submit-proof',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
        body: SubmitTransferProofSchema,
      },
    },
    controller.submitTransferProof
  );

  server.post(
    '/finance/transfer-orders/:id/direct-reconcile',
    {
      preHandler: [requireRole(['admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
      },
    },
    controller.directReconcile
  );

  server.post(
    '/finance/transfer-orders/:id/approve',
    {
      preHandler: [requireRole(['admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
      },
    },
    controller.approveTransferOrder
  );

  server.post(
    '/finance/transfer-orders/:id/reject',
    {
      preHandler: [requireRole(['admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
        body: RejectTransferOrderSchema,
      },
    },
    controller.rejectTransferOrder
  );

  server.post(
    '/finance/transfer-orders/:id/void',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
        body: VoidTransferOrderSchema,
      },
    },
    controller.voidTransferOrder
  );

  server.post(
    '/finance/transfer-orders/resignation-handover',
    {
      preHandler: [requireRole(['monitor', 'admin']), verifyActiveAccount],
      schema: {
        body: CreateResignationHandoverSchema,
      },
    },
    controller.createResignationHandover
  );

  server.get(
    '/finance/salary-reports',
    {
      preHandler: [requireRole(['teacher', 'admin'])],
      schema: {
        querystring: ListSalaryReportsQuerySchema,
      },
    },
    controller.listSalaryReports
  );

  server.get(
    '/finance/salary-reports/:id',
    {
      preHandler: [requireRole(['teacher', 'admin'])],
      schema: {
        params: IdParamsSchema,
      },
    },
    controller.getSalaryReportDetail
  );

  server.patch(
    '/finance/salary-reports/:id/rates',
    {
      preHandler: [requireRole(['admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
        body: UpdateSalaryRatesSchema,
      },
    },
    controller.updateSalaryRates
  );

  server.post(
    '/finance/salary-reports/:id/adjustments',
    {
      preHandler: [requireRole(['admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
        body: AddSalaryAdjustmentSchema,
      },
    },
    controller.addSalaryAdjustment
  );

  server.post(
    '/finance/salary-reports/batch-release',
    {
      preHandler: [requireRole(['admin']), verifyActiveAccount],
      schema: {
        body: BatchReleaseSalarySchema,
      },
    },
    controller.batchReleaseSalaryReports
  );

  server.post(
    '/finance/salary-reports/:id/mark-paid',
    {
      preHandler: [requireRole(['admin']), verifyActiveAccount],
      schema: {
        params: IdParamsSchema,
        body: MarkSalaryPaidSchema,
      },
    },
    controller.markSalaryPaid
  );
};

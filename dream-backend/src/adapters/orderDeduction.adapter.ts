/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import {
  CourseOrderService,
  type CourseOrderRecord,
  type CreatePaidTempOrderParams,
  type CreatePaidTempOrderResult,
  type CreatePreScheduledOrderParams,
  type OrderDeductionPort,
  type PreScheduleKind,
} from '@topeetop/dream-core';

export interface OrderDeductionAdapterDeps {
  courseOrderService: CourseOrderService;
}

/**
 * Infrastructure adapter exposing the transactional M2 order operations required by
 * M3D scheduling. Pure delegation: no parameter rewriting and no error swallowing.
 */
export class OrderDeductionAdapter implements OrderDeductionPort {
  private readonly courseOrderService: CourseOrderService;

  constructor(deps: OrderDeductionAdapterDeps) {
    this.courseOrderService = deps.courseOrderService;
  }

  checkActiveAutoRenewalOrders(
    client: PoolClient,
    studentProfileId: string
  ): Promise<{ pendingOrderIds: string[]; hasProofPendingOrder: boolean }> {
    return this.courseOrderService.checkActiveAutoRenewalOrders(client, studentProfileId);
  }

  cancelOrderWithClient(
    client: PoolClient,
    orderId: string,
    actorAccountId: string,
    reason: string,
    traceId?: string
  ): Promise<CourseOrderRecord> {
    return this.courseOrderService.cancelOrderWithClient(
      client,
      orderId,
      actorAccountId,
      reason,
      traceId
    );
  }

  createPaidTempOrderAndMintTimeslots(
    client: PoolClient,
    params: CreatePaidTempOrderParams
  ): Promise<CreatePaidTempOrderResult> {
    return this.courseOrderService.createPaidTempOrderAndMintTimeslots(client, params);
  }

  findPreScheduledByIdempotencyKey(
    client: PoolClient,
    idempotencyKey: string
  ): Promise<CourseOrderRecord | null> {
    return this.courseOrderService.findPreScheduledByIdempotencyKey(client, idempotencyKey);
  }

  findActivePreScheduledByStudentTeacher(
    client: PoolClient,
    studentProfileId: string,
    teacherProfileId: string,
    preScheduleKind: PreScheduleKind
  ): Promise<CourseOrderRecord[]> {
    return this.courseOrderService.findActivePreScheduledByStudentTeacher(
      client,
      studentProfileId,
      teacherProfileId,
      preScheduleKind
    );
  }

  createPreScheduledOrderWithClient(
    client: PoolClient,
    params: CreatePreScheduledOrderParams
  ): Promise<CourseOrderRecord> {
    return this.courseOrderService.createPreScheduledOrderWithClient(client, params);
  }
}

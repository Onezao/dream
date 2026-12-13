/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, executeTx as defaultExecuteTx } from '@topeetop/shared-core';
import { AdminAccountMapper } from '../../db/AdminAccountMapper.js';
import { ClassMapper } from '../../db/ClassMapper.js';
import { CourseOrderMapper } from '../../db/CourseOrderMapper.js';
import { MonitorProfileMapper } from '../../db/MonitorProfileMapper.js';
import { StudentProfileMapper } from '../../db/StudentProfileMapper.js';
import type {
  BusinessView,
  CardSurface,
  M4NotificationPort,
  NotificationDispatchItem,
} from '../notification/notification.types.js';
import type {
  AutoRenewalNotificationEvent,
  AutoRenewalNotificationPort,
  CourseOrderRecord,
} from './orders.types.js';

export interface AutoRenewalNotificationAdapterDeps {
  db?: DatabaseService;
  notificationCenterService: M4NotificationPort;
  courseOrderMapper?: CourseOrderMapper;
  studentProfileMapper?: StudentProfileMapper;
  classMapper?: ClassMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  adminAccountMapper?: AdminAccountMapper;
  logger?: Pick<Console, 'error'>;
}

interface Recipient {
  accountId: string;
  businessView: BusinessView;
  sendEmail: boolean;
}

interface CopyTexts {
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh: string;
  actionLabelEn: string;
}

function cardSurfaceFor(type: AutoRenewalNotificationEvent['type']): CardSurface {
  switch (type) {
    case 'PROOF_PENDING_URGENT':
    case 'PARTIAL_WEEKS_SKIPPED':
      return 'URGENT_RED';
    case 'SKIPPED_RESIGNATION':
    case 'SKIPPED_HANDOVER_FROZEN':
    case 'SKIPPED_NO_EFFECTIVE_TIER':
      return 'NEUTRAL';
    case 'PARENT_PROOF_UPLOADED':
    case 'PARENT_DECLINED':
    case 'PROOF_REJECTED':
      return 'WARNING_YELLOW';
    default:
      return 'WARNING_YELLOW';
  }
}

function buildCopy(event: AutoRenewalNotificationEvent, className: string | null): CopyTexts {
  const orderId = event.orderId ?? '';
  const classLabel = className ? `班级 ${className}` : '';
  const classLabelEn = className ?? '';

  switch (event.type) {
    case 'FIRST_BILL':
      return {
        titleZh: '自动续费账单已生成',
        titleEn: 'Auto-renewal bill generated',
        summaryZh: `续费账单 ${orderId} 已生成，请及时确认`,
        summaryEn: `Renewal bill ${orderId} generated. Please confirm.`,
        bodyZh: `续费账单 ${orderId} 已生成，请在截止时间前确认续费。`,
        bodyEn: `Renewal bill ${orderId} has been generated. Please confirm before the deadline.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'ZERO_FREE_WEEKS':
      return {
        titleZh: '续费四周档期均冲突',
        titleEn: 'All renewal weeks conflicted',
        summaryZh: `续费单 ${orderId} 四周档期均冲突，请确认付款后另行补课`,
        summaryEn: `All four weeks conflict for renewal order ${orderId}. Confirm payment and arrange make-up lessons.`,
        bodyZh: `续费单 ${orderId} 四周档期均冲突，请确认付款后另行安排补课。`,
        bodyEn: `All four weeks conflict for renewal order ${orderId}. Please confirm payment and then arrange make-up lessons.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'T24H_REMINDER':
      return {
        titleZh: '续费确认即将截止',
        titleEn: 'Renewal confirmation deadline approaching',
        summaryZh: `续费单 ${orderId} 将在 24 小时内截止，请及时确认`,
        summaryEn: `Renewal order ${orderId} expires within 24h. Please confirm.`,
        bodyZh: `续费单 ${orderId} 即将在 24 小时内截止，请及时确认续费。`,
        bodyEn: `Renewal order ${orderId} expires within 24 hours. Please confirm in time.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'GROUP_T48H_REMINDER':
      return {
        titleZh: '小班续费待确认',
        titleEn: 'Group renewal pending',
        summaryZh: `${classLabel}续费单 ${orderId} 待确认`,
        summaryEn: `Renewal order ${orderId} for ${classLabelEn} pending.`,
        bodyZh: `小班${classLabel}续费单 ${orderId} 待确认，请及时处理。`,
        bodyEn: `Group renewal order ${orderId} is pending. Please handle it in time.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'PROOF_PENDING_URGENT':
      return {
        titleZh: '续费凭证待急核',
        titleEn: 'Renewal proof pending urgent verification',
        summaryZh: `续费单 ${orderId} 已传凭证待急核`,
        summaryEn: `Renewal order ${orderId} has proof pending urgent verification.`,
        bodyZh: `续费单 ${orderId} 已上传凭证待核，请尽快核验。`,
        bodyEn: `Renewal order ${orderId} has uploaded proof awaiting verification. Please verify urgently.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'OVERDUE_RELEASED':
      return {
        titleZh: '续费单已逾期作废',
        titleEn: 'Renewal order overdue and cancelled',
        summaryZh: `续费单 ${orderId} 已逾期自动作废`,
        summaryEn: `Renewal order ${orderId} overdue and cancelled.`,
        bodyZh: `续费单 ${orderId} 已逾期自动作废，已释放对应预占档期。`,
        bodyEn: `Renewal order ${orderId} was cancelled due to overdue payment; reserved slots released.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'SKIPPED_RESIGNATION':
      return {
        titleZh: '续费已跳过（老师离职）',
        titleEn: 'Renewal skipped (teacher resignation)',
        summaryZh: '本周期续费已跳过：老师预约离职',
        summaryEn: 'Renewal skipped: teacher scheduled to resign.',
        bodyZh: '本周期自动续费已跳过，原因：老师预约离职。',
        bodyEn: 'This cycle auto-renewal was skipped: teacher resignation scheduled.',
        actionLabelZh: '查看待办',
        actionLabelEn: 'View todo',
      };
    case 'SKIPPED_HANDOVER_FROZEN':
      return {
        titleZh: '续费已跳过（交接冻结）',
        titleEn: 'Renewal skipped (handover frozen)',
        summaryZh: '本周期续费已跳过：交接冻结',
        summaryEn: 'Renewal skipped: handover frozen.',
        bodyZh: '本周期自动续费已跳过，原因：交接冻结。',
        bodyEn: 'This cycle auto-renewal was skipped: handover frozen.',
        actionLabelZh: '查看待办',
        actionLabelEn: 'View todo',
      };
    case 'SKIPPED_NO_EFFECTIVE_TIER':
      return {
        titleZh: '续费已跳过（无生效价位）',
        titleEn: 'Renewal skipped (no effective price tier)',
        summaryZh: '本周期续费已跳过：无生效价位',
        summaryEn: 'Renewal skipped: no effective price tier.',
        bodyZh: '本周期自动续费已跳过，原因：无生效价位。',
        bodyEn: 'This cycle auto-renewal was skipped: no effective price tier.',
        actionLabelZh: '查看待办',
        actionLabelEn: 'View todo',
      };
    case 'GROUP_RENEWAL_PAUSED':
      return {
        titleZh: '小班自动续费已暂停',
        titleEn: 'Group auto-renewal paused',
        summaryZh: `${classLabel}连续逾期，自动续费已暂停`,
        summaryEn: `Auto-renewal paused for ${classLabelEn} after consecutive overdue.`,
        bodyZh: `${classLabel}连续两轮逾期，自动续费已暂停，请及时处理归档或解散。`,
        bodyEn: `Auto-renewal paused for ${classLabelEn} after two consecutive overdue cycles. Please handle archiving or dissolution.`,
        actionLabelZh: '查看待办',
        actionLabelEn: 'View todo',
      };
    case 'RENEWAL_UPDATED':
      return {
        titleZh: '续费单已更新',
        titleEn: 'Renewal order updated',
        summaryZh: `续费单 ${orderId} 已更新`,
        summaryEn: `Renewal order ${orderId} updated.`,
        bodyZh: `续费单 ${orderId} 已更新，请核对新排期与金额。`,
        bodyEn: `Renewal order ${orderId} has been updated. Please review the new schedule and amount.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'PARENT_REQUEST':
      return {
        titleZh: '家长提交续费调整诉求',
        titleEn: 'Parent requested renewal adjustment',
        summaryZh: `续费单 ${orderId} 收到家长调整诉求`,
        summaryEn: `Parent adjustment request received for renewal order ${orderId}.`,
        bodyZh: `续费单 ${orderId} 收到家长调整诉求，请及时处理。`,
        bodyEn: `Renewal order ${orderId} received a parent adjustment request. Please handle it in time.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'PARTIAL_WEEKS_SKIPPED': {
      const skippedLabel =
        event.skippedWeeks && event.skippedWeeks.length > 0
          ? event.skippedWeeks.map((w) => `W${w.weekIndex}(${w.lessonDate})`).join(', ')
          : 'some weeks';
      const title = 'Auto-renewal partial weeks skipped';
      const summary = `Renewal order ${orderId} skipped conflicted weeks: ${skippedLabel}`;
      const body = `Renewal order ${orderId} skipped conflicted weeks (${skippedLabel}) during reservation. Please review and arrange make-up lessons.`;
      const actionLabel = 'View renewal order';
      return {
        titleZh: title,
        titleEn: title,
        summaryZh: summary,
        summaryEn: summary,
        bodyZh: body,
        bodyEn: body,
        actionLabelZh: actionLabel,
        actionLabelEn: actionLabel,
      };
    }
    case 'PARENT_PROOF_UPLOADED':
      return {
        titleZh: '家长已上传付款凭证',
        titleEn: 'Parent uploaded payment proof',
        summaryZh: `续费单 ${orderId} 家长已上传付款凭证，待您核实`,
        summaryEn: `Parent uploaded payment proof for renewal order ${orderId}; please verify.`,
        bodyZh: `续费单 ${orderId} 家长已上传付款凭证，待您核实。`,
        bodyEn: `Parent uploaded payment proof for renewal order ${orderId}. Please verify it.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'PARENT_DECLINED':
      return {
        titleZh: '家长已放弃续费',
        titleEn: 'Parent declined renewal',
        summaryZh: `续费单 ${orderId} 家长已放弃续费，本单已作废`,
        summaryEn: `Parent declined renewal for order ${orderId}; the order is cancelled.`,
        bodyZh: `家长已放弃续费，续费单 ${orderId} 已作废。`,
        bodyEn: `Parent declined renewal; renewal order ${orderId} has been cancelled.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    case 'PROOF_REJECTED':
      return {
        titleZh: '续费凭证未通过核实',
        titleEn: 'Renewal proof rejected',
        summaryZh: `续费单 ${orderId} 凭证未通过核实，单据已作废`,
        summaryEn: `Proof for renewal order ${orderId} was rejected; the order is cancelled.`,
        bodyZh: `续费凭证未通过核实，续费单 ${orderId} 已作废，原因请查看详情。`,
        bodyEn: `The renewal proof was rejected and renewal order ${orderId} has been cancelled. See details for the reason.`,
        actionLabelZh: '查看续费单',
        actionLabelEn: 'View renewal order',
      };
    default:
      return {
        titleZh: '自动续费提醒',
        titleEn: 'Auto-renewal reminder',
        summaryZh: '自动续费状态更新',
        summaryEn: 'Auto-renewal status updated.',
        bodyZh: '自动续费状态更新，请查看详情。',
        bodyEn: 'Auto-renewal status updated. Please review.',
        actionLabelZh: '查看待办',
        actionLabelEn: 'View todo',
      };
  }
}

/**
 * M4 notification adapter for the auto-renewal chain. Zero SQL of its own: it only reads
 * through mappers and enqueues through {@link NotificationCenterService}.
 *
 * Hard recipient rules:
 * - GROUP events never resolve or send to parents; group email is only enabled for the
 *   ZERO_FREE_WEEKS monitor alert.
 * - Email is enabled for the 1v1 first-bill parent, the 1v1 T-24h parent, the proof-pending
 *   urgent holder + permanent master admin, and the ZERO_FREE_WEEKS holder (1v1 and group).
 * - Notification failures are logged and swallowed; they never roll back business state.
 */
export class AutoRenewalNotificationAdapter implements AutoRenewalNotificationPort {
  private readonly db?: DatabaseService;
  private readonly notificationCenterService: M4NotificationPort;
  private readonly courseOrderMapper: CourseOrderMapper;
  private readonly studentProfileMapper: StudentProfileMapper;
  private readonly classMapper: ClassMapper;
  private readonly monitorProfileMapper: MonitorProfileMapper;
  private readonly adminAccountMapper: AdminAccountMapper;
  private readonly logger: Pick<Console, 'error'>;

  constructor(deps: AutoRenewalNotificationAdapterDeps) {
    this.db = deps.db;
    this.notificationCenterService = deps.notificationCenterService;
    this.courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper(deps.db);
    this.studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper(deps.db);
    this.classMapper = deps.classMapper ?? new ClassMapper(deps.db);
    this.monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper(deps.db);
    this.adminAccountMapper = deps.adminAccountMapper ?? new AdminAccountMapper(deps.db);
    this.logger = deps.logger ?? console;
  }

  private async runTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.db) {
      return this.db.executeTx(fn);
    }
    return defaultExecuteTx(fn);
  }

  /**
   * Dispatches a renewal event to M4 after the owning business transaction has committed.
   * All failures are logged and swallowed.
   */
  async dispatchAfterCommit(event: AutoRenewalNotificationEvent): Promise<void> {
    try {
      if (!this.notificationCenterService.isReady()) {
        this.logger.error('[AutoRenewalNotification] notification center not ready; skipped', {
          type: event.type,
          targetKey: event.targetKey,
        });
        return;
      }

      const items = await this.buildDispatchItems(event);
      if (items.length === 0) {
        return;
      }

      const handle = await this.runTx((client) =>
        this.notificationCenterService.enqueueInTx(client, items)
      );
      await this.notificationCenterService.flushPostCommit(handle);
    } catch (error) {
      this.logger.error('[AutoRenewalNotification] dispatch failed', {
        type: event.type,
        targetKey: event.targetKey,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async buildDispatchItems(
    event: AutoRenewalNotificationEvent
  ): Promise<NotificationDispatchItem[]> {
    const order: CourseOrderRecord | null = event.orderId
      ? await this.courseOrderMapper.findById(event.orderId)
      : null;

    const classId = event.classId ?? order?.classId ?? null;
    let className: string | null = null;
    let groupMonitorAccountId: string | null = null;
    if (event.kind === 'GROUP' && classId) {
      const groupClass = await this.classMapper.findById(classId);
      className = groupClass?.name ?? null;
      if (groupClass?.monitorProfileId) {
        const monitor = await this.monitorProfileMapper.findById(groupClass.monitorProfileId);
        groupMonitorAccountId = monitor?.accountId ?? null;
      }
    }

    const holderAccountId =
      event.holderAccountId ?? order?.holderAccountId ?? groupMonitorAccountId ?? null;

    let parentAccountId = event.parentAccountId ?? order?.parentAccountId ?? null;
    if (event.kind === 'ONE_ON_ONE' && !parentAccountId && order?.studentProfileId) {
      const student = await this.studentProfileMapper.findById(order.studentProfileId);
      parentAccountId = student?.accountId ?? null;
    }

    let adminAccountId: string | null = null;
    if (event.type === 'PROOF_PENDING_URGENT') {
      const admin = await this.adminAccountMapper.findPermanentPrimaryActive();
      adminAccountId = admin?.accountId ?? null;
    }

    const cycleStart = order?.renewalCycleStart ?? event.cycleStart ?? null;
    const dedupKey = this.buildDedupKey(event, cycleStart);
    const cardSurface = cardSurfaceFor(event.type);
    const route = event.orderId ? `/orders/${event.orderId}` : '/workspace/ops-todos';
    const copy = buildCopy(event, className);

    const recipients = this.buildRecipients(
      event,
      holderAccountId,
      parentAccountId,
      adminAccountId
    );

    return recipients.map((recipient) => ({
      recipientAccountId: recipient.accountId,
      businessView: recipient.businessView,
      controlledTag: 'RENEWAL_REMINDER' as const,
      cardSurface,
      titleZh: copy.titleZh,
      titleEn: copy.titleEn,
      summaryZh: copy.summaryZh,
      summaryEn: copy.summaryEn,
      bodyZh: copy.bodyZh,
      bodyEn: copy.bodyEn,
      actionLabelZh: copy.actionLabelZh,
      actionLabelEn: copy.actionLabelEn,
      actionTargetRoute: route,
      targetEntityType: event.orderId ? 'COURSE_ORDER' : undefined,
      targetEntityId: event.orderId,
      dedupKey,
      sendEmail: recipient.sendEmail,
    }));
  }

  private buildRecipients(
    event: AutoRenewalNotificationEvent,
    holderAccountId: string | null,
    parentAccountId: string | null,
    adminAccountId: string | null
  ): Recipient[] {
    const recipients: Recipient[] = [];
    const add = (accountId: string | null, businessView: BusinessView, sendEmail: boolean): void => {
      if (!accountId) {
        return;
      }
      if (recipients.some((recipient) => recipient.accountId === accountId)) {
        return;
      }
      recipients.push({ accountId, businessView, sendEmail });
    };

    switch (event.type) {
      case 'FIRST_BILL':
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', true);
          add(holderAccountId, 'MONITOR', false);
        } else {
          add(holderAccountId, 'MONITOR', false);
        }
        break;
      case 'ZERO_FREE_WEEKS':
        add(holderAccountId, 'MONITOR', true);
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', false);
        }
        break;
      case 'T24H_REMINDER':
        // T-24h is 1v1-only and addressed to the parent; a group never receives it.
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', true);
        }
        break;
      case 'GROUP_T48H_REMINDER':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'PROOF_PENDING_URGENT':
        add(holderAccountId, 'MONITOR', true);
        add(adminAccountId, 'ADMIN', true);
        break;
      case 'OVERDUE_RELEASED':
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', false);
          add(holderAccountId, 'MONITOR', false);
        } else {
          add(holderAccountId, 'MONITOR', false);
        }
        break;
      case 'SKIPPED_RESIGNATION':
      case 'SKIPPED_HANDOVER_FROZEN':
      case 'SKIPPED_NO_EFFECTIVE_TIER':
      case 'GROUP_RENEWAL_PAUSED':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'RENEWAL_UPDATED':
        if (event.kind === 'ONE_ON_ONE') {
          add(parentAccountId, 'PARENT', true);
          add(holderAccountId, 'MONITOR', false);
        } else {
          add(holderAccountId, 'MONITOR', false);
        }
        break;
      case 'PARENT_REQUEST':
        add(holderAccountId, 'MONITOR', false);
        add(event.teacherMonitorAccountId ?? null, 'MONITOR', false);
        break;
      case 'PARENT_PROOF_UPLOADED':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'PARENT_DECLINED':
        add(holderAccountId, 'MONITOR', false);
        break;
      case 'PROOF_REJECTED':
        add(parentAccountId, 'PARENT', false);
        break;
      case 'PARTIAL_WEEKS_SKIPPED':
        add(event.teacherMonitorAccountId ?? null, 'MONITOR', true);
        add(holderAccountId, 'MONITOR', true);
        break;
      default:
        break;
    }

    return recipients;
  }

  private buildDedupKey(event: AutoRenewalNotificationEvent, cycleStart: string | null): string {
    const cycleAnchor = cycleStart ?? event.cycleStart ?? event.orderId ?? event.targetKey;
    switch (event.type) {
      case 'FIRST_BILL':
        return `RENEWAL_BILL:${event.orderId}:${cycleAnchor}`;
      case 'ZERO_FREE_WEEKS':
        return `RENEWAL_ZERO_FREE:${event.orderId}:${cycleAnchor}`;
      case 'T24H_REMINDER':
        return `RENEWAL_T24H:${event.orderId}:${cycleAnchor}`;
      case 'GROUP_T48H_REMINDER':
        return `RENEWAL_T48H:${event.orderId}:${cycleAnchor}`;
      case 'PROOF_PENDING_URGENT':
        return `RENEWAL_PROOF:${event.orderId}:${cycleAnchor}`;
      case 'OVERDUE_RELEASED':
        return `RENEWAL_OVERDUE:${event.orderId}:${cycleAnchor}`;
      case 'RENEWAL_UPDATED':
        return `RENEWAL_UPDATED:${event.orderId}:${cycleAnchor}:${event.editVersion ?? 0}`;
      case 'PARENT_REQUEST':
        return `RENEWAL_REQUEST:${event.orderId}:${cycleAnchor}:${event.eventVersion ?? 0}`;
      case 'PARTIAL_WEEKS_SKIPPED':
        return `RENEWAL_PARTIAL_SKIP:${event.orderId ?? event.targetKey}:${cycleAnchor}`;
      case 'PARENT_PROOF_UPLOADED':
        return `RENEWAL_PARENT_PROOF:${event.orderId}:${cycleAnchor}`;
      case 'PARENT_DECLINED':
        return `RENEWAL_PARENT_DECLINED:${event.orderId}:${cycleAnchor}`;
      case 'PROOF_REJECTED':
        return `RENEWAL_PROOF_REJECTED:${event.orderId}:${cycleAnchor}`;
      default:
        return `RENEWAL_SKIP:${event.targetKey}:${cycleAnchor}`;
    }
  }
}

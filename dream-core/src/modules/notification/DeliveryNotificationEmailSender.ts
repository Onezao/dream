/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { NotificationMapper } from '../../db/NotificationMapper.js';
import type { AuthAccountPort } from '../identity/identity.types.js';
import { buildNotificationEmailContent } from './buildNotificationEmailContent.js';
import type { NotificationEmailSenderPort } from './notification.types.js';

export interface DeliveryNotificationEmailSenderDeps {
  /**
   * Fire-and-forget delivery client. `null`/omitted disables email delivery
   * (e.g. local/test environments without `DELIVERY_ENDPOINT`/`DELIVERY_PSK`).
   */
  deliveryClient?: {
    sendEmail(to: string, subject: string, html: string, text?: string): Promise<unknown>;
  } | null;
  notificationMapper: Pick<NotificationMapper, 'findById'>;
  authAccountPort: Pick<AuthAccountPort, 'findByIds'>;
  logger?: Pick<Console, 'warn' | 'info'>;
}

/**
 * Sends business notification emails through the Topee delivery-server.
 *
 * Fire-and-forget by contract: failures are logged and swallowed so that a
 * delivery outage never blocks `NotificationCenterService.flushPostCommit`.
 */
export class DeliveryNotificationEmailSender implements NotificationEmailSenderPort {
  private readonly deliveryClient:
    | DeliveryNotificationEmailSenderDeps['deliveryClient']
    | null;
  private readonly notificationMapper: Pick<NotificationMapper, 'findById'>;
  private readonly authAccountPort: Pick<AuthAccountPort, 'findByIds'>;
  private readonly logger: Pick<Console, 'warn' | 'info'>;

  constructor(deps: DeliveryNotificationEmailSenderDeps) {
    this.deliveryClient = deps.deliveryClient ?? null;
    this.notificationMapper = deps.notificationMapper;
    this.authAccountPort = deps.authAccountPort;
    this.logger = deps.logger ?? console;
  }

  async sendNotificationEmail(payload: {
    notificationId: string;
    recipientAccountId: string;
  }): Promise<void> {
    try {
      await this.deliver(payload);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `[DeliveryNotificationEmailSender] Failed to process notification ${payload.notificationId}: ${message}`
      );
    }
  }

  private async deliver(payload: {
    notificationId: string;
    recipientAccountId: string;
  }): Promise<void> {
    const record = await this.notificationMapper.findById(payload.notificationId);
    if (!record || record.sendEmail !== true) {
      this.logger.warn(
        `[DeliveryNotificationEmailSender] Notification ${payload.notificationId} missing or sendEmail=false; skipping.`
      );
      return;
    }

    const accounts = await this.authAccountPort.findByIds([record.recipientAccountId]);
    const account = accounts.get(record.recipientAccountId);
    if (
      !account ||
      !account.email ||
      !account.emailConfirmedAt ||
      account.accountStatus === 'DEACTIVATED'
    ) {
      this.logger.warn(
        `[DeliveryNotificationEmailSender] Account ${record.recipientAccountId} has no confirmed active email; skipping ${record.id}.`
      );
      return;
    }

    if (!this.deliveryClient) {
      this.logger.warn(
        `[DeliveryNotificationEmailSender] deliveryClient is not configured; skipping email for ${record.id}.`
      );
      return;
    }

    const { subject, html, text } = buildNotificationEmailContent(record);
    try {
      await this.deliveryClient.sendEmail(account.email, subject, html, text);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `[DeliveryNotificationEmailSender] Failed to send email for ${record.id}: ${message}`
      );
    }
  }
}

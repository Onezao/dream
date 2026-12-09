/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  computeNotificationContentHash,
  DeliveryNotificationEmailSender,
  type NotificationRecord,
} from '../../src/index.js';

function buildRecord(overrides: Partial<NotificationRecord> = {}): NotificationRecord {
  return {
    id: 'ntc000000001',
    recipientAccountId: 'acc000000001',
    businessView: 'TEACHER',
    controlledTag: 'LESSON_CHANGE',
    cardSurface: 'URGENT_RED',
    readStatus: 'UNREAD',
    titleZh: '3 小时内代课变更',
    titleEn: 'Substitute change within 3 hours',
    summaryZh: '今日 18:00',
    summaryEn: 'Today 18:00',
    bodyZh: '今日 18:00 代课变更。',
    bodyEn: 'Substitute changed for today at 18:00.',
    actionLabelZh: null,
    actionLabelEn: null,
    actionTargetRoute: '/calendar',
    targetEntityType: 'TIMESLOT',
    targetEntityId: 'ts0000000001',
    dedupKey: null,
    contentHash: computeNotificationContentHash(
      '今日 18:00 代课变更。',
      'Substitute changed for today at 18:00.'
    ),
    sendEmail: true,
    emailSubjectZh: '紧急代课变更',
    emailSubjectEn: 'Urgent Substitute Change',
    dispatchState: 'PENDING_DISPATCH',
    dispatchedAt: null,
    readStateUpdatedAt: null,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    ...overrides,
  };
}

function createAccountMap(overrides: Record<string, unknown> = {}) {
  return new Map([
    [
      'acc000000001',
      {
        id: 'acc000000001',
        email: 'david@example.com',
        nickname: null,
        emailConfirmedAt: new Date('2026-11-01T00:00:00.000Z'),
        bannedUntil: null,
        lockedUntil: null,
        deletedAt: null,
        accountStatus: 'ACTIVE' as const,
        ...overrides,
      },
    ],
  ]);
}

function createLogger() {
  return {
    warn: jest.fn(),
    info: jest.fn(),
  };
}

describe('DeliveryNotificationEmailSender', () => {
  it('skips when the notification is missing or sendEmail=false', async () => {
    const logger = createLogger();
    const sendEmail = jest.fn();
    const mapper = { findById: jest.fn(async () => buildRecord({ sendEmail: false })) };
    const sender = new DeliveryNotificationEmailSender({
      deliveryClient: { sendEmail },
      notificationMapper: mapper as never,
      authAccountPort: { findByIds: jest.fn(async () => createAccountMap()) } as never,
      logger,
    });

    await sender.sendNotificationEmail({
      notificationId: 'ntc000000001',
      recipientAccountId: 'acc000000001',
    });

    expect(sendEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('missing or sendEmail=false')
    );

    const notFoundSender = new DeliveryNotificationEmailSender({
      deliveryClient: { sendEmail },
      notificationMapper: { findById: jest.fn(async () => null) } as never,
      authAccountPort: { findByIds: jest.fn(async () => new Map()) } as never,
      logger,
    });
    await notFoundSender.sendNotificationEmail({
      notificationId: 'ntc000000002',
      recipientAccountId: 'acc000000001',
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('skips when the account has no confirmed active email', async () => {
    const logger = createLogger();
    const sendEmail = jest.fn();
    const sender = new DeliveryNotificationEmailSender({
      deliveryClient: { sendEmail },
      notificationMapper: { findById: jest.fn(async () => buildRecord()) } as never,
      authAccountPort: {
        findByIds: jest.fn(async () =>
          createAccountMap({ emailConfirmedAt: null, accountStatus: 'UNVERIFIED' })
        ),
      } as never,
      logger,
    });

    await sender.sendNotificationEmail({
      notificationId: 'ntc000000001',
      recipientAccountId: 'acc000000001',
    });

    expect(sendEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('has no confirmed active email')
    );
  });

  it('calls deliveryClient.sendEmail with built bilingual content', async () => {
    const sendEmail = jest.fn<Promise<null>, [string, string, string, string?]>(
      async () => null
    );
    const sender = new DeliveryNotificationEmailSender({
      deliveryClient: { sendEmail },
      notificationMapper: { findById: jest.fn(async () => buildRecord()) } as never,
      authAccountPort: { findByIds: jest.fn(async () => createAccountMap()) } as never,
      logger: createLogger(),
    });

    await sender.sendNotificationEmail({
      notificationId: 'ntc000000001',
      recipientAccountId: 'acc000000001',
    });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [to, subject, html, text] = sendEmail.mock.calls[0];
    expect(to).toBe('david@example.com');
    expect(subject).toBe('Urgent Substitute Change');
    expect(text).toContain('Substitute changed for today');
    expect(text!.indexOf('Substitute changed')).toBeLessThan(text!.indexOf('代课变更'));
    expect(html).toContain('<p style="margin:0 0 12px 0;line-height:1.6;color:#1e293b;">');
    expect(html).not.toContain('<table');
  });

  it('swallows delivery failures without propagating', async () => {
    const logger = createLogger();
    const sendEmail = jest.fn(async () => {
      throw new Error('DELIVERY_DOWN');
    });
    const sender = new DeliveryNotificationEmailSender({
      deliveryClient: { sendEmail },
      notificationMapper: { findById: jest.fn(async () => buildRecord()) } as never,
      authAccountPort: { findByIds: jest.fn(async () => createAccountMap()) } as never,
      logger,
    });

    await expect(
      sender.sendNotificationEmail({
        notificationId: 'ntc000000001',
        recipientAccountId: 'acc000000001',
      })
    ).resolves.toBeUndefined();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to send email for ntc000000001: DELIVERY_DOWN')
    );
  });

  it('skips when deliveryClient is null', async () => {
    const logger = createLogger();
    const sender = new DeliveryNotificationEmailSender({
      deliveryClient: null,
      notificationMapper: { findById: jest.fn(async () => buildRecord()) } as never,
      authAccountPort: { findByIds: jest.fn(async () => createAccountMap()) } as never,
      logger,
    });

    await sender.sendNotificationEmail({
      notificationId: 'ntc000000001',
      recipientAccountId: 'acc000000001',
    });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('deliveryClient is not configured')
    );
  });

  it('swallows notificationMapper.findById rejections without propagating', async () => {
    const logger = createLogger();
    const sender = new DeliveryNotificationEmailSender({
      deliveryClient: { sendEmail: jest.fn() },
      notificationMapper: {
        findById: jest.fn(async () => {
          throw new Error('NOTIFICATION_LOOKUP_FAILED');
        }),
      } as never,
      authAccountPort: { findByIds: jest.fn(async () => createAccountMap()) } as never,
      logger,
    });

    await expect(
      sender.sendNotificationEmail({
        notificationId: 'ntc000000001',
        recipientAccountId: 'acc000000001',
      })
    ).resolves.toBeUndefined();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to process notification ntc000000001: NOTIFICATION_LOOKUP_FAILED')
    );
  });

  it('swallows authAccountPort.findByIds rejections without propagating', async () => {
    const logger = createLogger();
    const sendEmail = jest.fn();
    const sender = new DeliveryNotificationEmailSender({
      deliveryClient: { sendEmail },
      notificationMapper: { findById: jest.fn(async () => buildRecord()) } as never,
      authAccountPort: {
        findByIds: jest.fn(async () => {
          throw new Error('ACCOUNT_LOOKUP_FAILED');
        }),
      } as never,
      logger,
    });

    await expect(
      sender.sendNotificationEmail({
        notificationId: 'ntc000000001',
        recipientAccountId: 'acc000000001',
      })
    ).resolves.toBeUndefined();

    expect(sendEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to process notification ntc000000001: ACCOUNT_LOOKUP_FAILED')
    );
  });
});

/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  buildNotificationEmailContent,
  computeNotificationContentHash,
  parseInlineBold,
  parseNotificationBody,
  type NotificationRecord,
} from '../../src/index.js';

function makeRecord(overrides: Partial<NotificationRecord> = {}): NotificationRecord {
  const bodyZh = [
    '新一期自动续费账单已生成，请在截止时间前核对并确认付款。',
    '- **学员/小班**：**AliceZ12（乐乐）**',
    '- **上课时间**：**每周六 10:00-10:30（首节 12/20，共 4 节）**',
  ].join('\n');
  const bodyEn = [
    'A new auto-renewal bill has been generated. Please review and confirm payment before the deadline.',
    '- **Student / Class**: **AliceZ12 (乐乐)**',
    '- **Lesson Time**: **Every Sat 10:00-10:30 (First lesson 12/20, 4 lessons total)**',
  ].join('\n');

  return {
    id: 'ntc000000001',
    recipientAccountId: 'acc000000001',
    businessView: 'PARENT',
    controlledTag: 'RENEWAL_REMINDER',
    cardSurface: 'NEUTRAL',
    readStatus: 'UNREAD',
    titleZh: '新一期自动续费账单已生成',
    titleEn: 'New Auto-Renewal Bill Ready for Confirmation',
    summaryZh: 'AliceZ12 · 每周六 10:00-10:30',
    summaryEn: 'AliceZ12 · Every Sat 10:00-10:30',
    bodyZh,
    bodyEn,
    actionLabelZh: '前往确认续费',
    actionLabelEn: 'Confirm Renewal',
    actionTargetRoute: '/orders',
    targetEntityType: 'COURSE_ORDER',
    targetEntityId: 'ord000000001',
    dedupKey: null,
    contentHash: computeNotificationContentHash(bodyZh, bodyEn),
    sendEmail: true,
    emailSubjectZh: '新一期自动续费账单待确认',
    emailSubjectEn: 'New Auto-Renewal Bill Ready',
    dispatchState: 'PENDING_DISPATCH',
    dispatchedAt: null,
    readStateUpdatedAt: null,
    createdAt: new Date('2026-12-17T10:00:00.000Z'),
    ...overrides,
  };
}

describe('parseNotificationBody & buildNotificationEmailContent', () => {
  it('parses inline bold markers safely and preserves unmatched ** as literal text', () => {
    expect(parseInlineBold('Hello **World**!')).toEqual([
      { text: 'Hello ', bold: false },
      { text: 'World', bold: true },
      { text: '!', bold: false },
    ]);

    expect(parseInlineBold('Unmatched **bold text')).toEqual([
      { text: 'Unmatched **bold text', bold: false },
    ]);
  });

  it('parses lead paragraphs and bullets while remaining compatible with legacy plain text', () => {
    const structured = parseNotificationBody('Lead sentence.\n- **Key**: **Value**\n- Second item');
    expect(structured.paragraphs).toEqual([[{ text: 'Lead sentence.', bold: false }]]);
    expect(structured.bullets).toEqual([
      [
        { text: 'Key', bold: true },
        { text: ': ', bold: false },
        { text: 'Value', bold: true },
      ],
      [{ text: 'Second item', bold: false }],
    ]);

    const legacy = parseNotificationBody('Line one plain text.\nLine two plain text.');
    expect(legacy.paragraphs).toEqual([
      [{ text: 'Line one plain text.', bold: false }],
      [{ text: 'Line two plain text.', bold: false }],
    ]);
    expect(legacy.bullets).toEqual([]);
  });

  it('renders Chinese-first email for PARENT view with tag pill, bullets, app guidance, and DreamVip Team sign-off', () => {
    const { subject, html, text } = buildNotificationEmailContent(makeRecord());

    expect(subject).toBe('新一期自动续费账单待确认');
    expect(html).toContain('[续费提醒]');
    expect(html).toContain('<ul ');
    expect(html).toContain('<li ');
    expect(html).toContain('<strong ');
    expect(html).toContain('<hr ');
    expect(html).toContain('请打开 Dream 应用查看并处理。');
    expect(html).toContain('Please open the Dream app to view and handle this.');
    expect(html).toContain('DreamVip 团队');
    expect(html).toContain('The DreamVip Team');
    expect(html.indexOf('新一期自动续费账单已生成')).toBeLessThan(
      html.indexOf('A new auto-renewal bill has been generated')
    );
    expect(html.indexOf('DreamVip 团队')).toBeLessThan(html.indexOf('The DreamVip Team'));

    expect(html).not.toContain('<a href');
    expect(html).not.toContain('<button');

    expect(text).toContain('- 学员/小班：AliceZ12（乐乐）');
    expect(text).not.toContain('**');
    expect(text).toContain('请打开 Dream 应用查看并处理。');
    expect(text).toContain('DreamVip 团队');
  });

  it('renders English-first email for TEACHER view', () => {
    const { subject, html, text } = buildNotificationEmailContent(
      makeRecord({
        businessView: 'TEACHER',
        controlledTag: 'ATTENDANCE_ALERT',
      })
    );

    expect(subject).toBe('New Auto-Renewal Bill Ready');
    expect(html).toContain('[Attendance Alert]');
    expect(html.indexOf('A new auto-renewal bill has been generated')).toBeLessThan(
      html.indexOf('新一期自动续费账单已生成')
    );
    expect(html.indexOf('The DreamVip Team')).toBeLessThan(html.indexOf('DreamVip 团队'));
    expect(text.indexOf('Please open the Dream app')).toBeLessThan(
      text.indexOf('请打开 Dream 应用')
    );
  });

  it('escapes HTML and XSS payloads safely inside both lead and bullets', () => {
    const xss = '<script>alert("xss")</script><table><tr><td>bad</td></tr></table>';
    const { html } = buildNotificationEmailContent(
      makeRecord({
        bodyZh: `结论 **${xss}**\n- **备注**：<img src=x onerror=alert(1)>`,
        bodyEn: `Lead ${xss}`,
      })
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<table>');
    expect(html).not.toContain('<img ');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;table&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

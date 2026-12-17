/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { parseInlineBold, parseNotificationBody } from '../src/utils/parseNotificationBody';

describe('parseNotificationBody', () => {
  it('parses lead paragraphs and bullet items with inline bold spans', () => {
    const body = parseNotificationBody(
      '已完成 **Alice** 的排课。\n- 上课时间：**2026-12-20 10:00**\n- 授课老师：**Bob**',
    );

    expect(body.paragraphs).toEqual([
      [
        { text: '已完成 ', bold: false },
        { text: 'Alice', bold: true },
        { text: ' 的排课。', bold: false },
      ],
    ]);

    expect(body.bullets).toEqual([
      [
        { text: '上课时间：', bold: false },
        { text: '2026-12-20 10:00', bold: true },
      ],
      [
        { text: '授课老师：', bold: false },
        { text: 'Bob', bold: true },
      ],
    ]);
  });

  it('preserves unmatched ** markers as literal plain text', () => {
    expect(parseInlineBold('金额 **100 未闭合')).toEqual([
      { text: '金额 **100 未闭合', bold: false },
    ]);
    expect(parseInlineBold('**A** 和 **B')).toEqual([
      { text: 'A', bold: true },
      { text: ' 和 **B', bold: false },
    ]);
  });

  it('keeps HTML/XSS payloads as literal text spans without stripping or executing', () => {
    const body = parseNotificationBody(
      '<script>alert(1)</script>\n- **标签**：<img src=x onerror=alert(1)>',
    );

    expect(body.paragraphs).toEqual([
      [{ text: '<script>alert(1)</script>', bold: false }],
    ]);
    expect(body.bullets).toEqual([
      [
        { text: '标签', bold: true },
        { text: '：<img src=x onerror=alert(1)>', bold: false },
      ],
    ]);
  });

  it('remains backward-compatible with legacy plain-text notification bodies', () => {
    const body = parseNotificationBody('第一行历史纯文本通知。\n\n第二行补充说明。');

    expect(body.bullets).toEqual([]);
    expect(body.paragraphs).toEqual([
      [{ text: '第一行历史纯文本通知。', bold: false }],
      [{ text: '第二行补充说明。', bold: false }],
    ]);
  });
});

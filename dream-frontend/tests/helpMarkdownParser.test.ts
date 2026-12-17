/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { parseHelpMarkdown, parseInlineSpans } from '../src/utils/helpMarkdownParser';

describe('helpMarkdownParser', () => {
  const sampleMd = `---
title: 测试模块指南
subtitle: 验证解析器切片与权限块
role: admin
sourcePrd: docs/prd/m3b_attendance_substitution.md
sourceSections: ["4.1", "4.7"]
---

## 业务流程

> [!IMPORTANT]
> **权限提示**：仅管理员可见。

\`\`\`mermaid
flowchart TD
  A["开始"] --> B["[我] 审批"]
\`\`\`

## 业务规则

:::master-admin
- **永久主管理员专属**：可确认发薪。
:::

:::regular-admin
- **普通管理员**：仅可只读查验。
:::

| 列1 | 列2 |
| :--- | :--- |
| **加粗** | \`代码\` |

## 常见问题

### Q: 为什么看不到按钮？
请先检查权限状态。
`;

  it('parses frontmatter, sections, callouts, tables, and FAQs accurately', () => {
    const doc = parseHelpMarkdown(sampleMd, { isPermanentPrimary: true });

    expect(doc.frontmatter.title).toBe('测试模块指南');
    expect(doc.frontmatter.role).toBe('admin');
    expect(doc.frontmatter.sourceSections).toEqual(['4.1', '4.7']);
    expect(doc.sections.map((s) => s.title)).toEqual(['业务流程', '业务规则', '常见问题']);

    const flowSection = doc.sections[0];
    expect(flowSection.blocks[0].type).toBe('callout');
    expect(flowSection.blocks[1].type).toBe('flowchart');

    const rulesSection = doc.sections[1];
    expect(rulesSection.blocks[0].type).toBe('list');
    if (rulesSection.blocks[0].type === 'list') {
      expect(rulesSection.blocks[0].items[0][0].text).toBe('永久主管理员专属');
    }
    expect(rulesSection.blocks[1].type).toBe('table');

    const faqSection = doc.sections[2];
    expect(faqSection.blocks[0].type).toBe('faq');
    if (faqSection.blocks[0].type === 'faq') {
      expect(faqSection.blocks[0].question).toBe('为什么看不到按钮？');
    }
  });

  it('switches conditional fence content for regular admins', () => {
    const doc = parseHelpMarkdown(sampleMd, { isPermanentPrimary: false });
    const rulesSection = doc.sections[1];
    expect(rulesSection.blocks[0].type).toBe('list');
    if (rulesSection.blocks[0].type === 'list') {
      expect(rulesSection.blocks[0].items[0][0].text).toBe('普通管理员');
    }
  });

  it('neutralizes unsafe javascript: links into plain text', () => {
    const spans = parseInlineSpans('点击 [危险链接](javascript:alert(1)) 查看');
    const linkSpan = spans.find((s) => s.text === '危险链接');
    expect(linkSpan?.type).toBe('text');
    expect(linkSpan?.href).toBeUndefined();
  });
});

/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { resolveOpsTodoTarget, type OpsTodoTargetInput } from '../src/utils/opsTodoNavigation';
import i18n, { setLocale } from '../src/i18n';

function makeItem(overrides: Partial<OpsTodoTargetInput>): OpsTodoTargetInput {
  return {
    todoType: 'SCHEDULING',
    ...overrides,
  };
}

describe('resolveOpsTodoTarget', () => {
  it('routes SUB_REQUIRED with a teacher to the calendar in ops context', () => {
    expect(
      resolveOpsTodoTarget(makeItem({ todoType: 'SUB_REQUIRED', teacherId: 'tch_00000001' }), 'monitor')
    ).toBe('/calendar?teacherId=tch_00000001&from=ops');
  });

  it('routes SUB_REQUIRED without a teacher to today dispatch anomalies', () => {
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'SUB_REQUIRED' }), 'admin')).toBe(
      '/dispatch/today?onlyAnomaly=true'
    );
  });

  it('routes DAILY_DISPATCH to today dispatch anomalies', () => {
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'DAILY_DISPATCH' }), 'monitor')).toBe(
      '/dispatch/today?onlyAnomaly=true'
    );
  });

  it('routes COURSE_ORDER and RENEWAL to the order detail', () => {
    expect(
      resolveOpsTodoTarget(makeItem({ todoType: 'COURSE_ORDER', orderId: 'ord_00000001' }), 'admin')
    ).toBe('/orders/ord_00000001');
    expect(
      resolveOpsTodoTarget(makeItem({ todoType: 'RENEWAL', orderId: 'ord_00000002' }), 'monitor')
    ).toBe('/orders/ord_00000002');
  });

  it('routes TRANSFER_SUBMIT and TRANSFER_AUDIT to the transfer order detail', () => {
    expect(
      resolveOpsTodoTarget(
        makeItem({ todoType: 'TRANSFER_SUBMIT', transferOrderId: 'trf_00000001' }),
        'monitor'
      )
    ).toBe('/finance/transfer-orders/trf_00000001');
    expect(
      resolveOpsTodoTarget(
        makeItem({ todoType: 'TRANSFER_AUDIT', transferOrderId: 'trf_00000002' }),
        'admin'
      )
    ).toBe('/finance/transfer-orders/trf_00000002');
  });

  it('routes WEEKLY_SETTLEMENT to the salary report detail', () => {
    expect(
      resolveOpsTodoTarget(
        makeItem({ todoType: 'WEEKLY_SETTLEMENT', salaryReportId: 'sal_00000001' }),
        'admin'
      )
    ).toBe('/finance/salary-reports/sal_00000001');
  });

  it('routes GROUP_MAKEUP to the availability board with classId, mode, and optional focusTeacherId', () => {
    expect(
      resolveOpsTodoTarget(makeItem({ todoType: 'GROUP_MAKEUP', classId: 'cls_00000001' }), 'monitor')
    ).toBe('/scheduling/availability?classId=cls_00000001&mode=GROUP_MAKEUP');
    expect(
      resolveOpsTodoTarget(
        makeItem({ todoType: 'GROUP_MAKEUP', classId: 'cls_00000001', teacherId: 'tch_00000002' }),
        'admin'
      )
    ).toBe('/scheduling/availability?classId=cls_00000001&mode=GROUP_MAKEUP&focusTeacherId=tch_00000002');
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'GROUP_MAKEUP' }), 'admin')).toBeNull();
  });

  it('returns null when the required navigation id is missing', () => {
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'COURSE_ORDER' }), 'admin')).toBeNull();
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'RENEWAL' }), 'monitor')).toBeNull();
    expect(
      resolveOpsTodoTarget(makeItem({ todoType: 'TRANSFER_SUBMIT' }), 'monitor')
    ).toBeNull();
    expect(
      resolveOpsTodoTarget(makeItem({ todoType: 'TRANSFER_AUDIT' }), 'admin')
    ).toBeNull();
    expect(
      resolveOpsTodoTarget(makeItem({ todoType: 'WEEKLY_SETTLEMENT' }), 'admin')
    ).toBeNull();
  });

  it('returns null for todo types without a detail destination', () => {
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'ABNORMAL_ROLLBACK' }), 'admin')).toBeNull();
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'REFUND_ORDER' }), 'monitor')).toBeNull();
    expect(resolveOpsTodoTarget(makeItem({ todoType: 'UNKNOWN' }), 'monitor')).toBeNull();
  });

  it('does not embed monetary values in resolved paths', () => {
    const paths = [
      resolveOpsTodoTarget(makeItem({ todoType: 'COURSE_ORDER', orderId: 'ord_1' }), 'admin'),
      resolveOpsTodoTarget(
        makeItem({ todoType: 'WEEKLY_SETTLEMENT', salaryReportId: 'sal_1' }),
        'admin'
      ),
    ];
    for (const target of paths) {
      expect(target).not.toMatch(/amount|price|fee|points/i);
    }
  });
});

describe('OpsTodosView wiring contracts', () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, '../src/views/workspace/OpsTodosView.vue'),
    'utf8'
  );

  it('renders server counts instead of locally filtering the loaded page', () => {
    expect(source).toContain('counts');
    expect(source).toContain('counts.ALL');
    expect(source).not.toContain('filteredItems.length');
    expect(source).not.toContain('filteredItems');
  });

  it('sends the debounced keyword search to the server', () => {
    expect(source).toContain('searchKeyword');
    expect(source).toContain('maxlength="64"');
    expect(source).toContain('setTimeout');
    expect(source).toContain('300');
    expect(source).toContain('fetchTodos(false)');

    const commonQueryStart = source.indexOf('const commonQuery');
    const requestStart = source.indexOf('const res = isAdmin.value');
    expect(commonQueryStart).toBeGreaterThan(-1);
    expect(requestStart).toBeGreaterThan(commonQueryStart);
    const commonQueryBlock = source.slice(commonQueryStart, requestStart);
    expect(commonQueryBlock).toContain('keyword');
    expect(source.match(/\.\.\.commonQuery/g)).toHaveLength(2);
    expect(source).toContain('fetchAdminOpsTodos({');
    expect(source).toContain('fetchMonitorOpsTodos({');
  });

  it('opens todo cards through the resolver and supports keyboard enter and space', () => {
    expect(source).toContain('resolveOpsTodoTarget');
    expect(source).toContain('openTodo(item)');
    expect(source).toContain('router.push(target)');
    expect(source).toContain('@keydown.enter="openTodo(item)"');
    expect(source).toContain('@keydown.space.prevent="openTodo(item)"');
    expect(source).toContain("'cursor-pointer'");
    expect(source).toContain('tabindex');
    expect(source).toContain(':aria-label="todoTarget(item) ? t(\'workspaceShell.ops.openTodo\') : undefined"');
  });

  it('supports the admin SPECIFIC monitor scope with conditional monitorProfileId', () => {
    expect(source).toContain('SPECIFIC');
    expect(source).toContain('monitorProfileId');
    expect(source).toContain('listAdminMonitors');
    expect(source).toContain('monitorOptions');
    expect(source).toMatch(/monitorScope\.value === 'SPECIFIC'[\s\S]{0,120}monitorProfileId/);
  });

  it('resets SPECIFIC to ALL when the monitor selector is cleared', () => {
    expect(source).toMatch(/if \(!val\)[\s\S]*?monitorScope\.value = 'ALL'[\s\S]*?fetchTodos\(false\)/);
  });

  it('has count label i18n keys in both locales', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('workspaceShell.ops.catAllCount', { n: 3 })).toBe('全部(3)');
    expect(i18n.global.t('workspaceShell.ops.catSalaryCount', { n: 0 })).toBe('薪资(0)');
    expect(i18n.global.t('workspaceShell.ops.scopeSpecific')).toBe('指定班长');
    expect(i18n.global.t('workspaceShell.ops.selectMonitor')).toBe('选择班长');

    setLocale('en-US');
    expect(i18n.global.t('workspaceShell.ops.catAllCount', { n: 3 })).toBe('All (3)');
    expect(i18n.global.t('workspaceShell.ops.catSalaryCount', { n: 0 })).toBe('Payroll (0)');
    expect(i18n.global.t('workspaceShell.ops.scopeSpecific')).toBe('Specific Monitor');
    expect(i18n.global.t('workspaceShell.ops.selectMonitor')).toBe('Select Monitor');
  });
});

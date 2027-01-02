/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '../..', relativePath), 'utf8');
}

describe('UI-T2 F1 OrderCreateView & F5 OrderTransferView', () => {
  const routerSrc = readSource('src/router/index.ts');
  const ordersViewSrc = readSource('src/views/orders/OrdersView.vue');
  const orderCreateSrc = readSource('src/views/orders/OrderCreateView.vue');
  const orderTransferSrc = readSource('src/views/orders/OrderTransferView.vue');
  const quickTilesSrc = readSource('src/components/workspace/quickTiles.ts');
  const deductionSheetSrc = readSource('src/components/orders/OrderDeductionSheet.vue');
  const calendarSrc = readSource('src/views/calendar/CalendarView.vue');
  const classMgmtSrc = readSource('src/views/classes/ClassManagementView.vue');
  const classDetailSrc = readSource('src/views/classes/ClassDetailView.vue');

  it('registers /new and /transfer static routes before /:id/edit for admin and monitor', () => {
    const adminNewIdx = routerSrc.indexOf("path: '/admin/orders/new'");
    const adminTransferIdx = routerSrc.indexOf("path: '/admin/orders/transfer'");
    const adminEditIdx = routerSrc.indexOf("path: '/admin/orders/:id/edit'");
    expect(adminNewIdx).toBeGreaterThan(-1);
    expect(adminTransferIdx).toBeGreaterThan(adminNewIdx);
    expect(adminEditIdx).toBeGreaterThan(adminTransferIdx);

    const monitorNewIdx = routerSrc.indexOf("path: '/monitor/orders/new'");
    const monitorTransferIdx = routerSrc.indexOf("path: '/monitor/orders/transfer'");
    const monitorEditIdx = routerSrc.indexOf("path: '/monitor/orders/:id/edit'");
    expect(monitorNewIdx).toBeGreaterThan(-1);
    expect(monitorTransferIdx).toBeGreaterThan(monitorNewIdx);
    expect(monitorEditIdx).toBeGreaterThan(monitorTransferIdx);

    expect(routerSrc).toContain("import('../views/orders/OrderCreateView.vue')");
    expect(routerSrc).toContain("import('../views/orders/OrderTransferView.vue')");
  });

  it('removes create and transfer drawers from OrdersView and preserves legacy query redirects', () => {
    expect(ordersViewSrc).not.toContain('showCreateSheet');
    expect(ordersViewSrc).not.toContain('showTransferSheet');
    expect(ordersViewSrc).not.toContain('<DreamBottomSheet');

    expect(ordersViewSrc).toContain("router.push(`/${rolePrefix.value}/orders/new`)");
    expect(ordersViewSrc).toContain("router.push(`/${rolePrefix.value}/orders/transfer`)");

    // Legacy query compat redirects via router.replace
    expect(ordersViewSrc).toContain("route.query.create === '1'");
    expect(ordersViewSrc).toContain("router.replace({ path: `/${rolePrefix.value}/orders/new`, query: nextQuery })");
    expect(ordersViewSrc).toContain("route.query.openTransfer === '1'");
    expect(ordersViewSrc).toContain("router.replace({ path: `/${rolePrefix.value}/orders/transfer`, query: nextQuery })");
    expect(ordersViewSrc).toContain('route.query.editOrderId');
    expect(ordersViewSrc).toContain('router.replace(`/${rolePrefix.value}/orders/${nextId}/edit`)');
  });

  it('wires OrderCreateView with grouped card layout, unsaved guard, query prefill, and create replace redirect', () => {
    expect(orderCreateSrc).toContain('useUnsavedChangesGuard');
    expect(orderCreateSrc).toContain('resetBaseline()');
    expect(orderCreateSrc).toContain('markClean()');
    expect(orderCreateSrc).toContain('DreamEntityErrorState');
    expect(orderCreateSrc).toContain('StudentVerificationCard');
    expect(orderCreateSrc).toContain('data-testid="order-live-summary-card"');
    expect(orderCreateSrc).toContain("t('orders.lessonDurationAnchor')");
    expect(orderCreateSrc).toContain('route.query.kind');
    expect(orderCreateSrc).toContain('route.query.classId');
    expect(orderCreateSrc).toContain('route.query.studentProfileId');
    expect(orderCreateSrc).toContain('router.replace(`/orders/${created.id}`)');
    expect(orderCreateSrc).not.toContain('<style');
    expect(orderCreateSrc).not.toContain('<select');
    expect(orderCreateSrc).not.toContain('fixed inset-0');
  });

  it('wires OrderTransferView with prefill, reverse candidate lock, invariant summary, and unsaved guard', () => {
    expect(orderTransferSrc).toContain('useUnsavedChangesGuard');
    expect(orderTransferSrc).toContain('resetBaseline()');
    expect(orderTransferSrc).toContain('markClean()');
    expect(orderTransferSrc).toContain('route.query.fromStudentId');
    expect(orderTransferSrc).toContain('route.query.toStudentId');
    expect(orderTransferSrc).toContain('route.query.sourceOrderId');
    expect(orderTransferSrc).toContain('listReverseReallocationCandidates');
    expect(orderTransferSrc).toContain('data-testid="transfer-summary-card"');
    expect(orderTransferSrc).toContain("t('orders.transferSummaryInvariantHint')");
    expect(orderTransferSrc).toContain('data-testid="submit-transfer-btn"');
    expect(orderTransferSrc).not.toContain('<style');
    expect(orderTransferSrc).not.toContain('<select');
    expect(orderTransferSrc).not.toContain('fixed inset-0');
  });

  it('updates cross-module call sites to dedicated routes directly', () => {
    expect(quickTilesSrc).toContain("to: '/admin/orders/new'");
    expect(quickTilesSrc).not.toContain('/admin/orders?create=1');

    expect(deductionSheetSrc).toContain('path: `/${rolePrefix.value}/orders/transfer`');
    expect(deductionSheetSrc).not.toContain("openTransfer: '1'");

    expect(calendarSrc).toContain('path: `${renewalOrdersPath()}/${context.orderId}/edit`');
    expect(calendarSrc).not.toContain('editOrderId: context.orderId');

    expect(classMgmtSrc).toContain("path: isAdmin.value ? '/admin/orders/new' : '/monitor/orders/new'");
    expect(classMgmtSrc).not.toContain("create: '1'");

    expect(classDetailSrc).toContain("path: isAdmin.value ? '/admin/orders/new' : '/monitor/orders/new'");
    expect(classDetailSrc).not.toContain("create: '1'");
  });
});

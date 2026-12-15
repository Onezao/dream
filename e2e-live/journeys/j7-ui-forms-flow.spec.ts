/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import path from 'node:path';
import { expect, test } from '../fixtures/roles';
import { createRunContext, type TestStudent } from '../fixtures/dataFactory';

function unwrap<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

test.describe('@journey @ui J7: Pure UI form interactions (create student -> create order -> confirm payment)', () => {
  test('submits real UI forms with validation, proof upload, detail navigation, and modal confirmation', async ({
    adminApi,
    monitorApi,
    parentApi,
    monitorPage,
    parentPage,
  }) => {
    const ctx = createRunContext({ adminApi, monitorApi, parentApi });

    try {
      // 1. Parent UI flow: /parent/students -> create student via DreamBottomSheet
      await parentPage.goto('/parent/students', { waitUntil: 'domcontentloaded' });
      const addStudentBtn = parentPage.getByRole('button', { name: /新增正式学员|Add Student/ });
      await expect(addStudentBtn).toBeVisible({ timeout: 15_000 });
      await addStudentBtn.click();

      const sheet = parentPage.locator('.t-popup:visible').last();
      await expect(sheet).toBeVisible();

      const letters = ctx.runId.replace(/[^a-zA-Z]/g, '').slice(-6) || 'UiFlow';
      const englishName = `Ui${letters}`;

      await sheet.locator('input:not([type="file"])').nth(0).fill(ctx.runId.slice(0, 20));
      await sheet.locator('input:not([type="file"])').nth(1).fill(englishName);
      await sheet.locator('input:not([type="file"])').nth(2).fill('U');
      await sheet.locator('input[type="number"]').fill('9');

      // Trigger client-side validation without contactInfo
      await sheet.getByRole('button', { name: /保存|Save/ }).click();
      await expect(sheet.getByTestId('bottom-sheet-error')).toBeVisible();

      // Fill required contactInfo & submit
      await sheet.getByTestId('official-contact-info-input').locator('input').fill('13800009999');
      const createStudentPromise = parentPage.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/dream/v1/parent/student-profiles' &&
          res.request().method() === 'POST'
      );
      await sheet.getByRole('button', { name: /保存|Save/ }).click();
      const createStudentRes = await createStudentPromise;
      expect(createStudentRes.status()).toBe(201);

      const createdStudent = unwrap<TestStudent>(await createStudentRes.json());
      ctx.trackStudent(createdStudent);

      await expect(sheet).toBeHidden({ timeout: 10_000 });
      await expect(parentPage.getByText(createdStudent.nickname).first()).toBeVisible({
        timeout: 15_000,
      });

      // 2. Monitor UI flow: /monitor/orders -> open create order sheet -> select student & tier -> upload proof -> submit
      await monitorPage.goto('/monitor/orders', { waitUntil: 'domcontentloaded' });
      const newOrderBtn = monitorPage.getByRole('button', { name: /新建购课单|New Order/ });
      await expect(newOrderBtn).toBeVisible({ timeout: 15_000 });
      await newOrderBtn.click();

      const orderSheet = monitorPage.locator('.t-popup:visible').last();
      await expect(orderSheet.getByText(/购课类型|Order Type/)).toBeVisible();

      // Select student via DreamDrawerSelect (<button data-testid="drawer-select-trigger">)
      await orderSheet.getByTestId('drawer-select-trigger').nth(0).click();
      const studentPickerPopup = monitorPage.locator('.t-popup:visible').last();
      const searchInput = studentPickerPopup.locator('input').first();
      await expect(searchInput).toBeVisible({ timeout: 10_000 });
      await searchInput.fill(createdStudent.englishName);
      await studentPickerPopup.getByText(createdStudent.nickname).first().click({ timeout: 15_000 });

      // Select price tier (21 points) via DreamDrawerSelect (3rd trigger: student, teacher, tier)
      await orderSheet.getByTestId('drawer-select-trigger').nth(2).click();
      const tierPopup = monitorPage.locator('.t-popup:visible').last();
      await tierPopup.getByText(/21\s*(?:积分|Pts)/).first().click({ timeout: 10_000 });

      // Fill lessonCount = 1 and receivedPoints = 21
      const numInputs = orderSheet.locator('input[type="number"]');
      await numInputs.nth(0).fill('1');
      await numInputs.nth(1).fill('21');

      // Upload 1KB proof PNG if file input is present in the order sheet
      const fileInput = orderSheet.locator('input[type="file"]').first();
      if ((await fileInput.count()) > 0) {
        const uploadPromise = monitorPage.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === '/api/dream/v1/files/upload-url' &&
            res.request().method() === 'POST'
        );
        await fileInput.setInputFiles(
          path.resolve(process.cwd(), 'e2e-live/assets/test-proof.png')
        );
        const uploadRes = await uploadPromise;
        expect(uploadRes.status()).toBe(200);
      }

      // Submit order via UI button
      const createOrderPromise = monitorPage.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === '/api/dream/v1/orders' &&
          res.request().method() === 'POST'
      );
      await orderSheet.getByRole('button', { name: /提交购课单|Submit Order/ }).click();
      const createOrderRes = await createOrderPromise;
      expect(createOrderRes.status()).toBe(201);

      const createdOrder = unwrap<{ id: string }>(await createOrderRes.json());
      ctx.trackOrder(createdOrder.id);

      // Click the newly created order card to enter /orders/:id
      const orderCard = monitorPage.getByRole('button', { name: new RegExp(createdOrder.id) });
      await expect(orderCard).toBeVisible({ timeout: 15_000 });
      await orderCard.click();

      await expect(monitorPage).toHaveURL(new RegExp(`/orders/${createdOrder.id}`));
      await expect(monitorPage.getByText(/待付款确认|Pending Payment/).first()).toBeVisible({
        timeout: 15_000,
      });

      // Confirm payment via UI modal
      await monitorPage.getByRole('button', { name: /确认收款|Confirm Payment/ }).click();
      await expect(monitorPage.getByText(/确认收款并生成课次|Confirm payment/).first()).toBeVisible();

      const confirmPromise = monitorPage.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === `/api/dream/v1/orders/${createdOrder.id}/confirm-payment` &&
          res.request().method() === 'POST'
      );
      await monitorPage.getByRole('button', { name: /^确认$|^Confirm$/ }).click();
      const confirmRes = await confirmPromise;
      expect(confirmRes.status()).toBe(200);

      await expect(monitorPage.getByText(/已付款|Paid/).first()).toBeVisible({ timeout: 15_000 });

      const cleanupWarnings = await ctx.cleanup();
      expect(
        cleanupWarnings,
        `Teardown encountered warnings:\n${cleanupWarnings.join('\n')}`
      ).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  });
});

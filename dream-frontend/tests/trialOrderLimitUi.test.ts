/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { setLocale } from '../src/i18n';
import { resolveApiErrorMessage } from '../src/utils/apiError';

const adminSettingsPath = path.resolve(
  __dirname,
  '../src/views/admin/AdminSettingsView.vue'
);
const ordersViewPath = path.resolve(
  __dirname,
  '../src/views/orders/OrdersView.vue'
);
const renewalEditSheetPath = path.resolve(
  __dirname,
  '../src/components/orders/RenewalOrderEditSheet.vue'
);

describe('Trial order max lessons dynamic UI & error interpolation', () => {
  beforeEach(() => {
    setLocale('zh-CN');
  });

  describe('resolveApiErrorMessage dynamic {maxLessons} interpolation', () => {
    it('renders TRIAL_ORDER_LESSON_LIMIT with details.maxLessons in zh-CN and en-US', () => {
      setLocale('zh-CN');
      expect(
        resolveApiErrorMessage({
          code: 'TRIAL_ORDER_LESSON_LIMIT',
          details: { maxLessons: 20 },
        })
      ).toBe('试课购课单总节数需在 1 至 20 节之间');

      setLocale('en-US');
      expect(
        resolveApiErrorMessage({
          code: 'TRIAL_ORDER_LESSON_LIMIT',
          details: { maxLessons: 20 },
        })
      ).toBe('Trial orders must have between 1 and 20 lessons.');
    });

    it('renders TRIAL_LESSON_LIMIT_EXCEEDED with details.maxLessons in zh-CN and en-US', () => {
      setLocale('zh-CN');
      expect(
        resolveApiErrorMessage({
          code: 'TRIAL_LESSON_LIMIT_EXCEEDED',
          details: { maxLessons: 15 },
        })
      ).toBe('试课购课单总节数需在 1 至 15 节之间');

      setLocale('en-US');
      expect(
        resolveApiErrorMessage({
          code: 'TRIAL_LESSON_LIMIT_EXCEEDED',
          details: { maxLessons: 15 },
        })
      ).toBe('Trial orders must have between 1 and 15 lessons.');
    });

    it('falls back cleanly without literal {maxLessons} when details.maxLessons is missing or invalid', () => {
      setLocale('zh-CN');
      const zhMissing = resolveApiErrorMessage({
        code: 'TRIAL_LESSON_LIMIT_EXCEEDED',
      });
      expect(zhMissing).toBe('试课购课单总节数超出系统允许范围');
      expect(zhMissing).not.toContain('{maxLessons}');

      const zhInvalid = resolveApiErrorMessage({
        code: 'TRIAL_ORDER_LESSON_LIMIT',
        details: { maxLessons: 0 },
      });
      expect(zhInvalid).toBe('试课购课单总节数超出系统允许范围');
      expect(zhInvalid).not.toContain('{maxLessons}');

      setLocale('en-US');
      const enMissing = resolveApiErrorMessage({
        code: 'TRIAL_LESSON_LIMIT_EXCEEDED',
      });
      expect(enMissing).toBe('Trial order lesson count exceeds the allowed limit.');
      expect(enMissing).not.toContain('{maxLessons}');
    });
  });

  describe('AdminSettingsView.vue read-only contract', () => {
    const source = fs.readFileSync(adminSettingsPath, 'utf-8');

    it('includes trial_order_max_lessons in OPERATIONAL_PARAM_KEYS and formats lessonsUnit', () => {
      expect(source).toContain("'trial_order_max_lessons'");
      expect(source).toContain('OPERATIONAL_PARAM_KEYS');
      expect(source).toContain("t('adminSettings.lessonsUnit'");
    });

    it('remains strictly read-only without edit buttons, modals, or PUT calls', () => {
      expect(source).not.toContain('updateAdminConfig');
      expect(source).not.toContain('adminSettings.editBtn');
      expect(source).not.toContain('adminSettings.saveBtn');
      expect(source).not.toContain('<DreamModal');
      expect(source).not.toContain('<DreamBottomSheet');
    });
  });

  describe('OrdersView.vue and RenewalOrderEditSheet.vue dynamic limit wiring', () => {
    const ordersSource = fs.readFileSync(ordersViewPath, 'utf-8');
    const sheetSource = fs.readFileSync(renewalEditSheetPath, 'utf-8');

    it('wires live trialOrderMaxLessons in OrdersView and OrderCreateView without LocalStorage persistence', () => {
      const orderCreateSource = fs.readFileSync(
        path.resolve(__dirname, '../src/views/orders/OrderCreateView.vue'),
        'utf-8'
      );
      expect(ordersSource).toContain('fetchOrderOperationalLimits');
      expect(ordersSource).toContain(':trial-order-max-lessons="trialOrderMaxLessons"');
      expect(ordersSource).not.toContain('localStorage');
      expect(ordersSource).not.toContain('indexedDB');
      expect(orderCreateSource).toContain('fetchOrderOperationalLimits');
      expect(orderCreateSource).toContain("t('orders.trialRestrictionHint', { max: trialOrderMaxLessons })");
    });

    it('wires effectiveTrialOrderMaxLessons in RenewalOrderEditSheet with OrderDetailView fallback fetch', () => {
      expect(sheetSource).toContain('trialOrderMaxLessons?: number');
      expect(sheetSource).toContain('fetchOrderOperationalLimits');
      expect(sheetSource).toContain('effectiveTrialOrderMaxLessons');
      expect(sheetSource).toContain("t('orders.preScheduleLessonCountHint', { max: effectiveTrialOrderMaxLessons })");
    });
  });
});

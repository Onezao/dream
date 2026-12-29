/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import enCatalog from '../../src/modules/notification/templates/locales/en-US.json';
import zhCatalog from '../../src/modules/notification/templates/locales/zh-CN.json';
import {
  formatIsoWeekRange,
  formatLessonSchedule,
  formatPricePoints,
  formatStudentName,
  NOTIFICATION_TEMPLATE_KEYS,
  renderNotificationTemplate,
  sanitizePayloadForView,
  type NotificationTemplateKey,
  type NotificationTemplatePayloadMap,
} from '../../src/index.js';

const BANNED_GLOSSARY_TERMS = [
  '课节',
  '课时',
  '教师',
  '外教',
  '完课',
  '同师调课',
  '排班',
  '退费单',
  '归集单',
  '周结单',
  '发薪单',
  '转账凭证',
  '付款凭证',
  '试听课',
  '体验课',
  '锁位',
  '占座',
  '一对一',
  '1对多',
  '站内信',
  '课堂',
  '购课家长',
  '超管',
];

function collectLeafKeys(obj: unknown, prefix = ''): string[] {
  if (Array.isArray(obj)) {
    return obj.map((item, idx) => {
      if (typeof item === 'object' && item !== null && 'key' in item) {
        return `${prefix}[${String((item as { key: unknown }).key)}]`;
      }
      return `${prefix}[${idx}]`;
    });
  }
  if (typeof obj === 'object' && obj !== null) {
    const keys: string[] = [];
    for (const [k, v] of Object.entries(obj)) {
      const nextPrefix = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'object' && v !== null) {
        keys.push(...collectLeafKeys(v, nextPrefix));
      } else {
        keys.push(nextPrefix);
      }
    }
    return keys.sort();
  }
  return [prefix];
}

function buildSamplePayload<K extends NotificationTemplateKey>(
  key: K
): NotificationTemplatePayloadMap[K] {
  const sampleSchedule = {
    mode: 'WEEKLY_RECURRING' as const,
    weekday: 6,
    slotStartAt: '10:00',
    slotEndAt: '10:30',
    firstLessonDate: '2026-12-20',
    totalLessons: 4,
  };
  const sampleStudent = {
    canonicalEnglishName: 'AliceZ12',
    petName: '乐乐',
  };
  const samplePrice = {
    tierPoints: 18,
    totalLessons: 4,
    totalPoints: 72,
  };

  if (key.startsWith('M1B_')) {
    return {
      teacherName: 'Teacher Emma',
      student: sampleStudent,
      className: 'Starlight Group A',
      schedule: sampleSchedule,
      affectedLessonCount: 2,
      price: { tierPoints: 20 },
      effectiveDate: '2027-01-01',
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  if (key.startsWith('M1C_')) {
    return {
      className: 'Starlight Group A',
      groupMasterName: 'Monitor Lin',
      dissolveReason: 'MANUAL',
      voidedLessonCount: 6,
      releasedLessonCount: 6,
      cancelledLessonCount: 6,
      firstLessonDate: '2026-12-20',
      schedule: sampleSchedule,
      price: { totalPoints: 120 },
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  if (key === 'M2A_ADMIN_FALLBACK_DEDUCTION_ADMIN' || key === 'M2A_ADMIN_FALLBACK_DEDUCTION_MONITOR') {
    return {
      orderNo: 'DED-202612-01',
      student: sampleStudent,
      holderDisplayName: 'Monitor Lin',
      deductedLessonCount: 2,
      price: { tierPoints: 18, totalLessons: 2, totalPoints: 36 },
      financeRemark: 'Parent offline settlement confirmed',
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  if (key.startsWith('M2A_')) {
    return {
      orderNo: 'RENEW-202612-01',
      student: sampleStudent,
      className: key.includes('GROUP') ? 'Starlight Group A' : undefined,
      teacherName: 'Teacher Emma',
      schedule: sampleSchedule,
      price: samplePrice,
      deadlineAt: '2026-12-18 23:59',
      conflictCount: 4,
      uploadedAt: '2026-12-17 18:30',
      rejectReason: 'Amount mismatch',
      skippedWeeksText: '2026-W52',
      consecutiveOverdueRounds: 2,
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  if (key === 'M2B_ANOMALY_REFUND_COLLAB') {
    return {
      student: sampleStudent,
      teacherName: 'Teacher Emma',
      schedule: {
        mode: 'SINGLE_OR_FEW',
        slots: [{ lessonDate: '2026-12-20', startAt: '10:00', endAt: '10:30' }],
      },
      operatorName: 'Admin Wang',
      responsibility: 'TEACHER',
      returnedLessonCount: 1,
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  if (key.startsWith('M3B_')) {
    return {
      student: sampleStudent,
      oldStudent: { canonicalEnglishName: 'AliceZ12', petName: '乐乐' },
      newStudent: { canonicalEnglishName: 'BobW09', petName: '豆豆' },
      teacherName: 'Teacher Emma',
      originalTeacherName: 'Teacher Mia',
      substituteTeacherName: 'Teacher Emma',
      schedule: {
        mode: 'SINGLE_OR_FEW',
        slots: [{ lessonDate: '2026-12-20', startAt: '10:00', endAt: '10:30' }],
      },
      oldSchedule: {
        mode: 'SINGLE_OR_FEW',
        slots: [{ lessonDate: '2026-12-20', startAt: '10:00', endAt: '10:30' }],
      },
      newSchedule: {
        mode: 'SINGLE_OR_FEW',
        slots: [{ lessonDate: '2026-12-21', startAt: '14:00', endAt: '14:30' }],
      },
      lessonCount: 1,
      exceptionType: 'TEACHER_NO_SHOW',
      noteExcerpt: 'Focus on Unit 4 speaking practice.',
      reason: 'Family travel',
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  if (key.startsWith('M3D_')) {
    return {
      scheduleMode: 'FIXED',
      student: sampleStudent,
      className: key.includes('GROUP') || key.includes('CONFLICT') ? 'Starlight Group A' : undefined,
      teacherName: 'Teacher Emma',
      requesterMonitorName: 'Monitor Chen',
      schedule: sampleSchedule,
      oldSchedule: sampleSchedule,
      newSchedule: sampleSchedule,
      lessonCount: 4,
      orderNo: 'RENEW-202612-01',
      conflictType: 'EXISTING_1V1',
      subCancelled: true,
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  if (key.startsWith('M5A_')) {
    return {
      orderNo: 'TRF-202650-01',
      isoWeekCode: '2026-W50',
      price: {
        totalPoints: 360,
        cashDuePoints: key === 'M5A_WEEKLY_TRANSFER_PREPOOLED' ? 0 : 180,
        isFullyPrePooled: key === 'M5A_WEEKLY_TRANSFER_PREPOOLED',
      },
      holderDisplayName: 'Monitor Lin',
      proxyAdminName: 'Admin Wang',
      rejectReason: 'Receipt image blurry',
      deadlineHint: 'Please complete before Tuesday 18:00',
    } as unknown as NotificationTemplatePayloadMap[K];
  }

  // M5B_*
  return {
    reportNo: 'SAL-202650-01',
    isoWeekCode: '2026-W50',
    actualAttendanceTotalCount: key === 'M5B_SALARY_DRAFT_ZERO_ANOMALY' ? 0 : 12,
    payoutSettlementTotalCount: key === 'M5B_SALARY_DRAFT_ZERO_ANOMALY' ? 0 : 12,
    adjustmentsSummary: '+1 trial lesson bonus',
    warningMessage: '1 lesson still under attendance verification',
  } as NotificationTemplatePayloadMap[K];
}

function stripSafeCompoundPhrases(text: string): string {
  return text
    .replace(/(?:上|补|原|新)?课时间/g, '')
    .replace(/排课时段/g, '')
    .replace(/(?:授课|补课|约课|排课|结课)节数/g, '');
}

describe('NotificationTemplateEngine', () => {
  it('maintains 100% key parity between zh-CN.json and en-US.json', () => {
    const zhKeys = collectLeafKeys(zhCatalog);
    const enKeys = collectLeafKeys(enCatalog);
    expect(zhKeys).toEqual(enKeys);

    for (const key of NOTIFICATION_TEMPLATE_KEYS) {
      expect(zhCatalog.templates).toHaveProperty(key);
      expect(enCatalog.templates).toHaveProperty(key);
    }
  });

  it('contains zero GLOSSARY §5 banned terms in zh-CN.json', () => {
    const rawZh = stripSafeCompoundPhrases(JSON.stringify(zhCatalog));
    for (const term of BANNED_GLOSSARY_TERMS) {
      expect(rawZh).not.toContain(term);
    }
  });

  it('renders all 55 template keys cleanly without unresolved placeholders or null/undefined', () => {
    for (const key of NOTIFICATION_TEMPLATE_KEYS) {
      const rendered = renderNotificationTemplate({
        templateKey: key,
        businessView: 'MONITOR',
        payload: buildSamplePayload(key),
      });

      const fields = [
        rendered.titleZh,
        rendered.titleEn,
        rendered.summaryZh,
        rendered.summaryEn,
        rendered.bodyZh,
        rendered.bodyEn,
        rendered.emailSubjectZh,
        rendered.emailSubjectEn,
      ];

      for (const field of fields) {
        expect(field.length).toBeGreaterThan(0);
        expect(field).not.toContain('{{');
        expect(field).not.toContain('}}');
        expect(field).not.toContain('undefined');
        expect(field).not.toContain('null');
      }

      expect(rendered.summaryZh.length).toBeLessThanOrEqual(60);
      expect(rendered.summaryEn.length).toBeLessThanOrEqual(140);

      const sanitizedTitle = stripSafeCompoundPhrases(rendered.titleZh);
      const sanitizedBody = stripSafeCompoundPhrases(rendered.bodyZh);
      for (const term of BANNED_GLOSSARY_TERMS) {
        expect(sanitizedTitle).not.toContain(term);
        expect(sanitizedBody).not.toContain(term);
      }
    }
  });

  it('strips all finance fields and petName for TEACHER view', () => {
    const rendered = renderNotificationTemplate({
      templateKey: 'M2A_RENEWAL_FIRST_BILL',
      businessView: 'TEACHER',
      payload: {
        orderNo: 'RENEW-202612-01',
        student: { canonicalEnglishName: 'AliceZ12', petName: '乐乐' },
        teacherName: 'Teacher Emma',
        schedule: {
          mode: 'WEEKLY_RECURRING',
          weekday: 6,
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          firstLessonDate: '2026-12-20',
          totalLessons: 4,
        },
        price: { tierPoints: 18, totalLessons: 4, totalPoints: 72 },
        deadlineAt: '2026-12-18 23:59',
      },
    });

    expect(rendered.bodyEn).toContain('AliceZ12');
    expect(rendered.bodyZh).toContain('AliceZ12');
    expect(rendered.bodyZh).not.toContain('乐乐');
    expect(rendered.bodyEn).not.toContain('乐乐');
    expect(rendered.bodyZh).not.toContain('72');
    expect(rendered.bodyZh).not.toContain('积分');
    expect(rendered.bodyEn).not.toContain('pts');
    expect(rendered.summaryZh).not.toContain('72');
    expect(rendered.summaryEn).not.toContain('pts');
  });

  it('strips petName for MONITOR, GROUP_MASTER, and ADMIN views while keeping it for 1v1 PARENT', () => {
    const basePayload = {
      orderNo: 'RENEW-202612-01',
      student: { canonicalEnglishName: 'AliceZ12', petName: '乐乐' },
      teacherName: 'Teacher Emma',
      price: { tierPoints: 18, totalLessons: 4, totalPoints: 72 },
    };

    for (const view of ['MONITOR', 'GROUP_MASTER', 'ADMIN'] as const) {
      const rendered = renderNotificationTemplate({
        templateKey: 'M2A_RENEWAL_FIRST_BILL',
        businessView: view,
        payload: basePayload,
      });
      expect(rendered.bodyZh).toContain('AliceZ12');
      expect(rendered.bodyZh).not.toContain('乐乐');
    }

    const parent1v1 = renderNotificationTemplate({
      templateKey: 'M2A_RENEWAL_FIRST_BILL',
      businessView: 'PARENT',
      isGroupClass: false,
      payload: basePayload,
    });
    expect(parent1v1.bodyZh).toContain('AliceZ12（乐乐）');
    expect(parent1v1.bodyZh).toContain('72 积分');
  });

  it('strips finance fields and group peer fields for PARENT + isGroupClass=true', () => {
    const sanitized = sanitizePayloadForView('PARENT', true, {
      className: 'Starlight Group A',
      price: { tierPoints: 18, totalLessons: 4, totalPoints: 72 },
      classSize: 6,
      remainingSeats: 2,
      otherStudents: ['BobW09', 'CindyL03'],
      student: { canonicalEnglishName: 'AliceZ12', petName: '乐乐' },
    });

    expect(sanitized).not.toHaveProperty('price');
    expect(sanitized).not.toHaveProperty('classSize');
    expect(sanitized).not.toHaveProperty('remainingSeats');
    expect(sanitized).not.toHaveProperty('otherStudents');
    expect((sanitized.student as { petName?: string }).petName).toBeUndefined();
  });

  it('silently omits bullets whose evaluated values are missing or stripped', () => {
    const rendered = renderNotificationTemplate({
      templateKey: 'M3B_ONE_STEP_SUBSTITUTION',
      businessView: 'TEACHER',
      payload: {
        student: { canonicalEnglishName: 'AliceZ12', petName: '乐乐' },
        originalTeacherName: 'Teacher Mia',
        substituteTeacherName: 'Teacher Emma',
        schedule: {
          mode: 'SINGLE_OR_FEW',
          slots: [{ lessonDate: '2026-12-20', startAt: '10:00', endAt: '10:30' }],
        },
        // noteExcerpt intentionally omitted
      },
    });

    expect(rendered.bodyEn).not.toContain('Note Excerpt');
    expect(rendered.bodyZh).not.toContain('课次备注摘要');
    expect(rendered.bodyZh).not.toContain('待定');
    expect(rendered.bodyZh).not.toContain('null');
  });

  it('enforces summaryZh <= 60 chars and summaryEn <= 140 chars', () => {
    const rendered = renderNotificationTemplate({
      templateKey: 'M2A_PROOF_REJECTED',
      businessView: 'PARENT',
      payload: {
        orderNo: 'RENEW-202612-VERY-LONG-ORDER-NUMBER-999999',
        student: { canonicalEnglishName: 'AliceElizabethMontgomeryZ12', petName: '超级长的小名' },
        rejectReason:
          'This rejection reason is intentionally very long to test that summary truncation enforces strict character limits for both Chinese and English collapsed cards.',
      },
    });

    expect(rendered.summaryZh.length).toBeLessThanOrEqual(60);
    expect(rendered.summaryZh.endsWith('…')).toBe(true);
    expect(rendered.summaryEn.length).toBeLessThanOrEqual(140);
    expect(rendered.summaryEn.endsWith('…')).toBe(true);
  });

  it('formats schedules, prices, student names, and ISO week ranges accurately', () => {
    expect(
      formatLessonSchedule(
        {
          mode: 'WEEKLY_RECURRING',
          weekday: 6,
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          firstLessonDate: '2026-12-20',
          totalLessons: 4,
        },
        'zh'
      )
    ).toBe('每周六 10:00-10:30（首节 12/20，共 4 节）');

    expect(
      formatLessonSchedule(
        {
          mode: 'WEEKLY_RECURRING',
          weekday: 6,
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          firstLessonDate: '2026-12-20',
          totalLessons: 4,
        },
        'en'
      )
    ).toBe('Every Sat 10:00-10:30 (First lesson 12/20, 4 lessons total)');

    expect(
      formatLessonSchedule(
        {
          mode: 'SINGLE_OR_FEW',
          slots: [{ lessonDate: '2026-12-20', startAt: '10:00', endAt: '10:30' }],
        },
        'en'
      )
    ).toBe('Sun 2026-12-20 10:00-10:30');

    expect(
      formatLessonSchedule(
        {
          mode: 'IRREGULAR_MULTI',
          firstLessonDate: '2026-12-20',
          lastLessonDate: '2027-01-15',
          slotStartAt: '10:00',
          slotEndAt: '10:30',
          totalLessons: 6,
        },
        'zh'
      )
    ).toBe('2026-12-20 10:00-10:30 等（末节 01/15，共 6 节）');

    expect(
      formatPricePoints({ tierPoints: 18, totalLessons: 4, totalPoints: 72 }, 'zh')
    ).toBe('18 积分/节 × 4 节，共 72 积分');

    expect(
      formatPricePoints(
        { tierPoints: 18, priceTierIcon: '🍭', totalLessons: 4, totalPoints: 72 },
        'zh'
      )
    ).toBe('🍭 18 积分/节 × 4 节，共 72 积分');

    expect(
      formatPricePoints({ tierPoints: 18, priceTierIcon: '🍭' }, 'en')
    ).toBe('🍭 18 pts/lesson');

    expect(
      formatPricePoints({ totalPoints: 360, cashDuePoints: 0, isFullyPrePooled: true }, 'zh')
    ).toBe('总计 360 积分，待上交 0 积分（已全额预入池）');

    expect(
      sanitizePayloadForView('TEACHER', false, {
        teacherName: 'Emma',
        priceTierIcon: '🍭',
        price: { tierPoints: 18, priceTierIcon: '🍭' },
      })
    ).toEqual({ teacherName: 'Emma' });

    expect(
      sanitizePayloadForView('PARENT', true, {
        className: 'Group A',
        priceTierIcon: '🍭',
        price: { tierPoints: 18, priceTierIcon: '🍭' },
      })
    ).toEqual({ className: 'Group A' });

    expect(
      formatStudentName({ canonicalEnglishName: 'AliceZ12', petName: '乐乐' }, 'zh')
    ).toBe('AliceZ12（乐乐）');

    expect(formatIsoWeekRange('2026-W50', 'zh')).toBe('2026年第50周（12/07 - 12/13）');
    expect(formatIsoWeekRange('2026-W50', 'en')).toBe('2026-W50 (12/07 - 12/13)');
  });
});

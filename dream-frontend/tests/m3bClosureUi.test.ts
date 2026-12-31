/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('M3B-3/4/5 frontend integration', () => {
  it('exposes pauseGroupTimeslots and unavailableCandidates types in substitution API client', () => {
    const src = readSource('src/api/substitution.ts');
    expect(src).toContain('export interface UnavailableCandidateTeacherItem');
    expect(src).toContain('unavailableCandidates: UnavailableCandidateTeacherItem[]');
    expect(src).toContain('export async function pauseGroupTimeslots');
    expect(src).toContain("'/api/dream/v1/substitution/group-pause'");
  });

  it('exposes daySlots, getStudentRecentChangeStats, EXCEPTION, billableCount, exceptionCount, names, and confirmMatchedWords in attendance API client', () => {
    const src = readSource('src/api/attendance.ts');
    expect(src).toContain('export interface TeacherLeaveDaySlotItem');
    expect(src).toContain('daySlots: TeacherLeaveDaySlotItem[]');
    expect(src).toContain('export async function getStudentRecentChangeStats');
    expect(src).toContain('/recent-change-stats');
    expect(src).toContain("'EXCEPTION'");
    expect(src).toContain('studentEnglishName: string | null');
    expect(src).toContain('className: string | null');
    expect(src).toContain('exceptionCount: number');
    expect(src).toContain('billableCount: number');
    expect(src).toContain('confirmMatchedWords?: string[]');
  });

  it('wires GROUP_PAUSE, unavailableCandidates, daySlots + MonitorContactSheet, and 30d change stats in M3bActionDrawerContent.vue', () => {
    const src = readSource('src/components/calendar/M3bActionDrawerContent.vue');
    expect(src).toContain("'GROUP_PAUSE'");
    expect(src).toContain('pauseGroupTimeslots');
    expect(src).toContain('unavailableCandidates');
    expect(src).toContain('disabledReasonCode');
    expect(src).toContain('daySlots');
    expect(src).not.toContain('batchLeaveSlots');
    expect(src).toContain('teacherLeaveSubmitted');
    expect(src).toContain('<MonitorContactSheet');
    expect(src).toContain('getStudentRecentChangeStats');
    expect(src).toContain('studentRecentChangeStats');
  });

  it('wires pauseGroupTimeslots, unavailableCandidates, and 30d change stats in TodayDispatchCellSheet.vue', () => {
    const src = readSource('src/components/calendar/TodayDispatchCellSheet.vue');
    expect(src).toContain('pauseGroupTimeslots');
    expect(src).toContain('unavailableCandidates');
    expect(src).toContain('disabledReasonCode');
    expect(src).toContain('getStudentRecentChangeStats');
    expect(src).toContain('studentRecentChangeStats');
    const pauseBranchMatch = src.match(/if \(subMode\.value === 'PAUSE'[\s\S]*?return;\n  \}/);
    expect(pauseBranchMatch?.[0]).toContain('pauseGroupTimeslots');
    expect(pauseBranchMatch?.[0]).not.toContain('unscheduleTimeslot');
  });

  it('wires SCHEDULING filter, route query initialization, and navigation params in OperationRecordsView.vue', () => {
    const src = readSource('src/views/attendance/OperationRecordsView.vue');
    expect(src).toContain("value: 'SCHEDULING'");
    expect(src).toContain('useRoute');
    expect(src).toContain('route.query');
    expect(src).toContain('studentProfileId: rec.navigation.studentProfileId');
    expect(src).toContain('classId: rec.navigation.classId');
    expect(src).toContain('query.lessonDate = nav.lessonDate');
    expect(src).toContain('query.timeslotId = nav.timeslotId');
  });

  it('wires billableCount, exceptionCount, EXCEPTION server filter, student/class names, and privacy confirmation in TeachingHistoryView.vue', () => {
    const src = readSource('src/views/teacher/TeachingHistoryView.vue');
    expect(src).toContain('summaryStats.billableCount');
    expect(src).toContain('summaryStats.exceptionCount');
    expect(src).toContain('card.studentEnglishName');
    expect(src).toContain('card.className');
    expect(src).toContain('PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED');
    expect(src).toContain('confirmMatchedWords');
    expect(src).toContain('privacyConfirmVisible');
    expect(src).not.toContain("fulfillmentFilter.value === 'EXCEPTION'\n          ? undefined");
  });

  it('wraps filter pills instead of clipping them on narrow screens in DreamFilterPills.vue and TeachingHistoryView.vue', () => {
    const pillsSrc = readSource('src/components/ui/DreamFilterPills.vue');
    expect(pillsSrc).toContain('wrap?: boolean;');
    expect(pillsSrc).toContain('wrap: false,');
    expect(pillsSrc).toContain("'flex flex-wrap items-center gap-1.5 py-0.5'");
    expect(pillsSrc).toContain("'flex items-center gap-1.5 overflow-x-auto py-0.5'");

    const historySrc = readSource('src/views/teacher/TeachingHistoryView.vue');
    expect(historySrc).toContain('flex flex-wrap items-center gap-1.5');
    expect(historySrc).not.toContain('overflow-x-auto no-scrollbar');
    expect(historySrc).toMatch(/<DreamFilterPills[\s\S]*?:options="quickRangeOptions"[\s\S]*?(?::wrap="true"|wrap)[\s\S]*?\/>/);
    expect(historySrc).toMatch(/<DreamFilterPills[\s\S]*?v-model="fulfillmentFilter"[\s\S]*?(?::wrap="true"|wrap)[\s\S]*?\/>/);
  });

  it('provides zh-CN and en-US i18n translations for all new M3B keys', () => {
    const keys = [
      'm3b.operationRecordsCategoryScheduling',
      'm3b.teachingHistoryPrivacyConfirmTitle',
      'm3b.teachingHistoryPrivacyConfirmBtn',
      'm3b.drawer.subModeGroupPause',
      'm3b.drawer.groupPauseReasonRequired',
      'm3b.drawer.unavailableCandidatesTitle',
      'm3b.drawer.disabledReason.REST_SLOT',
      'm3b.drawer.disabledReason.LEAVE_OR_LOCKED',
      'm3b.drawer.disabledReason.SLOT_CONFLICT',
      'm3b.drawer.disabledReason.RESIGNED',
      'm3b.drawer.daySlotsHint',
      'm3b.drawer.daySlotStatus.AVAILABLE',
      'm3b.drawer.daySlotStatus.BOOKED',
      'm3b.drawer.batchLeaveSuccessTitle',
      'm3b.drawer.studentRecentChangeStats',
    ];

    for (const loc of ['zh-CN', 'en-US'] as const) {
      setLocale(loc);
      for (const key of keys) {
        const translated = i18n.global.t(key);
        expect(translated).not.toBe(key);
        expect(translated.length).toBeGreaterThan(0);
      }
    }
    setLocale('zh-CN');
  });
});

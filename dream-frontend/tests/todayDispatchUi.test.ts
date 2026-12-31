/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type {
  TodayDispatchCellColor,
  TodayDispatchCellDto,
  TodayDispatchDto,
  TodayDispatchTeacherColumnDto,
} from '../src/api/calendar';
import {
  buildDispatchColumns,
  findCompareSearchConflictHint,
  findConsecutiveLessons,
  findSameDayFreeSlots,
  formatTabSlashDate,
  getWeekdayLabel,
  hasLessonStarted,
  parseServerNowUtc8,
} from '../src/utils/todayDispatch';
import i18n, { setLocale } from '../src/i18n';

const SLOTS = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30'];

function makeCell(
  slotStartAt: string,
  color: TodayDispatchCellColor = 'GRAY_OFF',
  overrides: Partial<TodayDispatchCellDto> = {}
): TodayDispatchCellDto {
  const [h, m] = slotStartAt.split(':').map(Number);
  const endMin = h * 60 + m + 30;
  const slotEndAt = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;
  return {
    lessonDate: '2026-12-01',
    slotStartAt,
    slotEndAt,
    color,
    spanRows: 1,
    ...overrides,
  };
}

function makeTeacherCol(
  teacherId: string,
  displayName: string,
  opts: Partial<TodayDispatchTeacherColumnDto> = {}
): TodayDispatchTeacherColumnDto {
  const cells: Record<string, TodayDispatchCellDto> = {};
  for (const s of SLOTS) {
    cells[s] = makeCell(s, 'GREEN_OPEN');
  }
  return {
    teacherId,
    displayName,
    shortName: displayName.split(' ')[0],
    monitorProfileId: 'mon_1',
    monitorDisplayName: 'Leo',
    priceTierPoints: 18,
    weeklyBookedCount: 4,
    isManagedByActor: true,
    abnormalCount: 0,
    earliestAbnormalSlot: null,
    cells,
    ...opts,
  };
}

describe('TodayDispatch Pure Logic & UI Contract', () => {
  describe('UTC+8 clock and date helpers', () => {
    it('computes UTC+8 hm, minuteOfDay, and elapsed delta accurately', () => {
      const clock = parseServerNowUtc8('2026-12-01T10:15:00+08:00', 100_000);
      expect(clock.hm(100_000)).toBe('10:15');
      expect(clock.minuteOfDay(100_000)).toBe(10 * 60 + 15);
      // 20 minutes later
      expect(clock.hm(100_000 + 20 * 60_000)).toBe('10:35');
      expect(clock.minuteOfDay(100_000 + 20 * 60_000)).toBe(10 * 60 + 35);
    });

    it('checks hasLessonStarted strictly in UTC+8', () => {
      const nowMs = Date.parse('2026-12-01T10:00:00+08:00');
      expect(hasLessonStarted('2026-12-01', '09:30', nowMs)).toBe(true);
      expect(hasLessonStarted('2026-12-01', '10:00', nowMs)).toBe(true);
      expect(hasLessonStarted('2026-12-01', '10:30', nowMs)).toBe(false);
    });

    it('formats 5-day tab slash dates and weekday labels', () => {
      expect(formatTabSlashDate('2026-12-01', 0, -1)).toBe('11/30');
      expect(formatTabSlashDate('2026-12-01', 0, 0)).toBe('12/01');
      expect(formatTabSlashDate('2026-12-01', 0, 3)).toBe('12/04');
      expect(getWeekdayLabel('2026-11-14', 'zh-CN')).toBe('周六');
      expect(getWeekdayLabel('2026-11-14', 'en-US')).toBe('Sat');
    });
  });

  describe('buildDispatchColumns', () => {
    const t1 = makeTeacherCol('tch_1', 'Emma Stone', {
      abnormalCount: 1,
      earliestAbnormalSlot: '10:00',
      isManagedByActor: true,
      weeklyBookedCount: 6,
    });
    t1.cells['10:00'] = makeCell('10:00', 'RED_LEAVE_PENDING', {
      timeslotId: 'ts_1',
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      leaveState: 'PENDING_REASSIGN',
      originalTeacherId: 'tch_1',
      currentTeacherId: 'tch_1',
      studentProfileId: 'stu_1',
      studentNickname: 'AliceL8',
    });

    const t2 = makeTeacherCol('tch_2', 'Mia Wong', {
      isManagedByActor: true,
      weeklyBookedCount: 2,
      priceTierPoints: 18,
    });

    const t3 = makeTeacherCol('tch_3', 'David Kim', {
      isManagedByActor: false,
      abnormalCount: 1,
      earliestAbnormalSlot: '09:00',
      weeklyBookedCount: 3,
      priceTierPoints: 21,
    });
    t3.cells['10:00'] = makeCell('10:00', 'ORANGE_FIXED', {
      timeslotId: 'ts_3',
      slotKind: 'ONE_ON_ONE',
      status: 'SCHEDULED',
      originalTeacherId: 'tch_3',
      currentTeacherId: 'tch_3',
      studentProfileId: 'stu_2',
      studentNickname: 'BobM9',
    });

    const dispatch: TodayDispatchDto = {
      lessonDate: '2026-12-01',
      dayOffset: 0,
      isReadOnlyHistory: false,
      viewMode: 'TEACHER',
      serverNowUtc8: '2026-12-01T09:10:00+08:00',
      serverNowHm: '09:10',
      scope: 'ALL',
      visibleTimeSlots: SLOTS,
      teachers: [t1, t2, t3],
      students: [
        {
          studentProfileId: 'stu_1',
          nickname: 'AliceL8',
          monitorProfileId: 'mon_1',
          monitorDisplayName: 'Leo',
          abnormalCount: 1,
          earliestAbnormalSlot: '10:00',
          cells: {
            '10:00': t1.cells['10:00'],
          },
        },
      ],
      groupClasses: [
        {
          classId: 'cls_1',
          shortName: 'KET-A',
          name: 'KET Sprint A',
          monitorProfileId: 'mon_1',
          monitorDisplayName: 'Leo',
          isOwnClass: true,
          abnormalCount: 0,
          earliestAbnormalSlot: null,
          cells: {},
        },
      ],
      anomalies: [],
      items: [],
    };

    it('does not duplicate teacher name in column subtitle', () => {
      const sameNameTeacher = makeTeacherCol('tch_same', 'T-Navi', {
        shortName: 'T-Navi',
        isManagedByActor: true,
      });
      const cols = buildDispatchColumns({
        dispatch: { ...dispatch, teachers: [sameNameTeacher] },
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(cols).toHaveLength(1);
      expect(cols[0].title).toBe('T-Navi');
      expect(cols[0].subtitle).toBe('0 节');
      expect(cols[0].subtitle).not.toContain('T-Navi');

      const diffNameCols = buildDispatchColumns({
        dispatch: { ...dispatch, teachers: [t1] },
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(diffNameCols[0].subtitle).toBe('1 节');
      expect(diffNameCols[0].subtitle).not.toContain('Emma Stone');
    });

    it('filters teacher scope MANAGED vs ALL and keyword instantaneously', () => {
      const managedCols = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'MANAGED',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(managedCols.map((c) => c.key)).toEqual(['tch_1', 'tch_2']);

      const searchedAll = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: 'david',
      });
      expect(searchedAll.map((c) => c.key)).toEqual(['tch_3']);
    });

    it('sorts anomaly columns by tier then earliest slot in that tier', () => {
      const anomalyCols = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: true,
        keyword: '',
      });
      // tch_1 has PENDING_REASSIGN (tier 1) vs tch_3 fallback abnormalCount (tier 3)
      expect(anomalyCols.map((c) => c.key)).toEqual(['tch_1', 'tch_3']);
    });

    it('merges student and class columns in STUDENT_CLASS mode', () => {
      const cols = buildDispatchColumns({
        dispatch,
        viewMode: 'STUDENT_CLASS',
        scope: 'MANAGED',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(cols.map((c) => `${c.kind}:${c.key}:${c.isClass}`)).toEqual([
        'STUDENT:stu_1:false',
        'CLASS:cls_1:true',
      ]);
    });

    it('pins incident column on left and ranks free candidates in compare mode (1v1 & GROUP)', () => {
      const compareCols = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: true, // bypassed during compare mode
        keyword: '',
        compareState: {
          incidentTeacherId: 'tch_1',
          startSlot: '10:00',
          consecutiveSlots: ['10:00', '10:30'],
          isGroup: true,
          candidates: [
            {
              teacherId: 'tch_2',
              displayName: 'Mia Wong',
              priceTierPoints: 18,
              tierDelta: 0,
              hasTaughtBefore: true,
              weeklyBookedCount: 2,
              isCrossHighTier: false,
            },
          ],
        },
      });
      // tch_3 is booked at 10:00 so excluded; tch_1 pinned left; tch_2 ranked with compareMeta
      expect(compareCols.map((c) => c.key)).toEqual(['tch_1', 'tch_2']);
      expect(compareCols[0].isIncidentColumn).toBe(true);
      expect(compareCols[1].compareMeta).toEqual({
        hasTaughtBefore: true,
        tierDelta: 0,
        weeklyBookedCount: 2,
        priceTierPoints: 18,
        isCrossHighTier: false,
      });
    });

    it('detects compare search conflict hint for booked and closed teachers', () => {
      const closedTeacher = makeTeacherCol('tch_4', 'Noah Lee');
      closedTeacher.cells['10:30'] = makeCell('10:30', 'GRAY_LOCKED');

      const bookedHint = findCompareSearchConflictHint({
        teachers: [t1, t2, t3, closedTeacher],
        compareState: {
          incidentTeacherId: 'tch_1',
          startSlot: '10:00',
          consecutiveSlots: ['10:00', '10:30'],
          isGroup: true,
          candidates: [],
        },
        keyword: 'David',
      });
      expect(bookedHint).toEqual({
        teacherName: 'David',
        slotTime: '10:00',
        reasonKind: 'BOOKED',
      });

      const closedHint = findCompareSearchConflictHint({
        teachers: [t1, t2, t3, closedTeacher],
        compareState: {
          incidentTeacherId: 'tch_1',
          startSlot: '10:00',
          consecutiveSlots: ['10:00', '10:30'],
          isGroup: true,
          candidates: [],
        },
        keyword: 'Noah',
      });
      expect(closedHint).toEqual({
        teacherName: 'Noah',
        slotTime: '10:30',
        reasonKind: 'CLOSED',
      });
    });
  });

  describe('findConsecutiveLessons & findSameDayFreeSlots', () => {
    it('detects contiguous 1v1 lessons up to 4 per chunk and handles >4 natural split', () => {
      const cells: Record<string, TodayDispatchCellDto> = {};
      const sixSlots = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'];
      sixSlots.forEach((hm, idx) => {
        cells[hm] = makeCell(hm, 'ORANGE_FIXED', {
          timeslotId: `ts_${idx + 1}`,
          slotKind: 'ONE_ON_ONE',
          status: 'SCHEDULED',
          originalTeacherId: 'tch_1',
          studentProfileId: 'stu_1',
        });
      });

      const firstChunk = findConsecutiveLessons({ cells }, '09:30');
      expect(firstChunk.map((c) => c.slotStartAt)).toEqual(['09:00', '09:30', '10:00', '10:30']);

      const secondChunk = findConsecutiveLessons({ cells }, '11:30');
      expect(secondChunk.map((c) => c.slotStartAt)).toEqual(['11:00', '11:30']);
    });

    it('detects contiguous 1-hour GROUP sessions advancing by 60 minutes', () => {
      const cells: Record<string, TodayDispatchCellDto> = {
        '09:00': makeCell('09:00', 'TEAL_GROUP', {
          spanRows: 2,
          timeslotId: 'ts_g1',
          slotKind: 'GROUP',
          status: 'SCHEDULED',
          originalTeacherId: 'tch_1',
          classId: 'cls_1',
        }),
        '09:30': makeCell('09:30', 'TEAL_GROUP', { coveredByPrevSlot: true }),
        '10:00': makeCell('10:00', 'TEAL_GROUP', {
          spanRows: 2,
          timeslotId: 'ts_g2',
          slotKind: 'GROUP',
          status: 'SCHEDULED',
          originalTeacherId: 'tch_1',
          classId: 'cls_1',
        }),
        '10:30': makeCell('10:30', 'TEAL_GROUP', { coveredByPrevSlot: true }),
      };

      const groupRun = findConsecutiveLessons({ cells }, '10:00');
      expect(groupRun.map((c) => c.timeslotId)).toEqual(['ts_g1', 'ts_g2']);
    });

    it('computes same-day free slots for 1v1 and GROUP double-slots and returns empty for yesterday', () => {
      const t = makeTeacherCol('tch_1', 'Emma');
      t.cells['10:00'] = makeCell('10:00', 'ORANGE_FIXED', { timeslotId: 'ts_busy' });

      expect(
        findSameDayFreeSlots({
          teachers: [t],
          teacherId: 'tch_1',
          dayOffset: -1,
          currentUtc8Hm: '09:15',
        })
      ).toEqual([]);

      const free1v1 = findSameDayFreeSlots({
        teachers: [t],
        teacherId: 'tch_1',
        dayOffset: 0,
        currentUtc8Hm: '09:15',
        count: 2,
      });
      // 09:30 only has 1 slot before 10:00 busy, so 10:30, 11:00, 11:30, 12:00 work
      expect(free1v1).toEqual(['10:30', '11:00', '11:30', '12:00']);

      const freeGroup = findSameDayFreeSlots({
        teachers: [t],
        teacherId: 'tch_1',
        dayOffset: 0,
        currentUtc8Hm: '09:15',
        isGroup: true,
        count: 1,
      });
      expect(freeGroup).toEqual(['10:30', '11:00', '11:30', '12:00']);
    });
  });

  describe('Markup, UI audit & i18n contracts', () => {
    const viewSource = fs.readFileSync(
      path.resolve(__dirname, '../src/views/calendar/TodayDispatchView.vue'),
      'utf8'
    );
    const gridSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/calendar/TodayDispatchGrid.vue'),
      'utf8'
    );
    const cellSheetSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/calendar/TodayDispatchCellSheet.vue'),
      'utf8'
    );
    const freeSheetSource = fs.readFileSync(
      path.resolve(__dirname, '../src/components/calendar/TodayDispatchFreeSheet.vue'),
      'utf8'
    );

    it('enforces UI audit constraints across TodayDispatchView, Grid, and Sheets', () => {
      for (const src of [viewSource, gridSource, cellSheetSource, freeSheetSource]) {
        expect(src).toContain('Topee (https://topee.top)');
        expect(src).not.toContain('<style');
        expect(src).not.toContain('text-slate-400');
        expect(src).not.toContain('<select');
        expect(src).not.toContain('v-html');
      }
      expect(viewSource).not.toContain('fixed inset-0');
      expect(viewSource).toContain('pageHeaderStore.setOverride');
      expect(viewSource).toContain('pageHeaderStore.reset()');
      expect(viewSource).toContain("route.query.onlyAnomaly === 'true'");
      expect(gridSource).toContain('dream-ui-allow: group-class-teal');
      expect(cellSheetSource).toContain('dream-ui-allow: group-class-teal');
      expect(gridSource).toContain('scrollToCurrentAnchor');
      expect(cellSheetSource).toContain("v-if=\"!isGroup\"");
      expect(freeSheetSource).toContain('quickBookAndOrder');
      expect(freeSheetSource).toContain('upsertSlotOverride');
    });

    it('resolves zh-CN and en-US dispatch i18n keys without banned glossary terms', () => {
      const keys = [
        'dispatch.bannerTitle',
        'dispatch.backToOps',
        'dispatch.scopeManaged',
        'dispatch.scopeAll',
        'dispatch.emptyAnomalyToday',
        'dispatch.emptySearch',
        'dispatch.emptyNormalBrowse',
        'dispatch.compareEmpty',
        'dispatch.sheet.btnAttendanceDisabled',
        'dispatch.sheet.btnAnomalyRefund',
        'dispatch.freeSheet.quickBookBtn',
      ];
      for (const loc of ['zh-CN', 'en-US'] as const) {
        setLocale(loc);
        for (const k of keys) {
          const val = i18n.global.t(k);
          expect(val).not.toBe(k);
          expect(val.length).toBeGreaterThan(0);
          expect(val).not.toMatch(/教师|排班|课时|调课|退费单|\bM[0-5][A-E]?\b/);
        }
      }
    });
  });
});

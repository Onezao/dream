/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type {
  TodayDispatchCellColor,
  TodayDispatchCellDto,
  TodayDispatchClassColumnDto,
  TodayDispatchDto,
  TodayDispatchStudentColumnDto,
  TodayDispatchTeacherColumnDto,
} from '../src/api/calendar';
import {
  buildDispatchColumns,
  computeColumnAnomalyRank,
  shouldDisplayTeacherInNormalBrowse,
} from '../src/utils/todayDispatch';
import i18n, { setLocale } from '../src/i18n';

const LESSON_DATE = '2026-12-01';
const SERVER_NOW_UTC8 = '2026-12-01T10:00:00+08:00';
const SERVER_NOW_MS = Date.parse(SERVER_NOW_UTC8);

function makeCell(
  slotStartAt: string,
  color: TodayDispatchCellColor = 'GRAY_OFF',
  overrides: Partial<TodayDispatchCellDto> = {}
): TodayDispatchCellDto {
  const [h, m] = slotStartAt.split(':').map(Number);
  const endMin = h * 60 + m + 30;
  const slotEndAt = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}`;
  return {
    lessonDate: LESSON_DATE,
    slotStartAt,
    slotEndAt,
    color,
    spanRows: 1,
    ...overrides,
  };
}

function makeTeacher(
  teacherId: string,
  displayName: string,
  opts: Partial<TodayDispatchTeacherColumnDto> = {}
): TodayDispatchTeacherColumnDto {
  return {
    teacherId,
    displayName,
    shortName: displayName,
    monitorProfileId: 'mon_1',
    monitorDisplayName: 'Leo',
    priceTierPoints: 18,
    weeklyBookedCount: 0,
    isManagedByActor: false,
    abnormalCount: 0,
    earliestAbnormalSlot: null,
    cells: {
      '09:00': makeCell('09:00', 'GRAY_OFF'),
      '10:00': makeCell('10:00', 'GRAY_OFF'),
      '11:00': makeCell('11:00', 'GRAY_OFF'),
      '14:00': makeCell('14:00', 'GRAY_OFF'),
    },
    ...opts,
  };
}

function makeStudent(
  studentProfileId: string,
  nickname: string,
  opts: Partial<TodayDispatchStudentColumnDto> = {}
): TodayDispatchStudentColumnDto {
  return {
    studentProfileId,
    nickname,
    monitorProfileId: null,
    monitorDisplayName: null,
    abnormalCount: 0,
    earliestAbnormalSlot: null,
    cells: {},
    ...opts,
  };
}

function makeClass(
  classId: string,
  shortName: string,
  opts: Partial<TodayDispatchClassColumnDto> = {}
): TodayDispatchClassColumnDto {
  return {
    classId,
    shortName,
    name: shortName,
    monitorProfileId: null,
    monitorDisplayName: null,
    isOwnClass: false,
    abnormalCount: 0,
    earliestAbnormalSlot: null,
    cells: {},
    ...opts,
  };
}

function makeDispatch(overrides: Partial<TodayDispatchDto> = {}): TodayDispatchDto {
  return {
    lessonDate: LESSON_DATE,
    dayOffset: 0,
    isReadOnlyHistory: false,
    viewMode: 'TEACHER',
    serverNowUtc8: SERVER_NOW_UTC8,
    serverNowHm: '10:00',
    serverNowMs: SERVER_NOW_MS,
    scope: 'ALL',
    visibleTimeSlots: ['09:00', '09:30', '10:00', '10:30', '11:00', '14:00'],
    teachers: [],
    students: [],
    groupClasses: [],
    anomalies: [],
    items: [],
    ...overrides,
  };
}

describe('TodayDispatch empty-column hiding & 5-tier sorting (AC-3A-39)', () => {
  describe('shouldDisplayTeacherInNormalBrowse', () => {
    it('hides pure GRAY_OFF, GRAY_LOCKED, and expired GREEN_OPEN teachers', () => {
      const pureOff = makeTeacher('t_off', 'Off');
      const pureLocked = makeTeacher('t_lock', 'Lock', {
        cells: { '11:00': makeCell('11:00', 'GRAY_LOCKED') },
      });
      const expiredOpen = makeTeacher('t_exp', 'Expired', {
        cells: { '09:00': makeCell('09:00', 'GREEN_OPEN') },
      });

      expect(shouldDisplayTeacherInNormalBrowse(pureOff, 0, SERVER_NOW_MS)).toBe(false);
      expect(shouldDisplayTeacherInNormalBrowse(pureLocked, 0, SERVER_NOW_MS)).toBe(false);
      expect(shouldDisplayTeacherInNormalBrowse(expiredOpen, 0, SERVER_NOW_MS)).toBe(false);
    });

    it('keeps RED_LEAVE, RENEWAL_HOLD, PRE_SCHEDULE_*_HOLD, non-expired GREEN_OPEN, lessons, and anomalies', () => {
      const leave = makeTeacher('t_leave', 'Leave', {
        cells: { '09:00': makeCell('09:00', 'RED_LEAVE') },
      });
      const renewalHold = makeTeacher('t_ren', 'Renewal', {
        cells: { '11:00': makeCell('11:00', 'RENEWAL_HOLD') },
      });
      const preFixed = makeTeacher('t_pf', 'PreFixed', {
        cells: { '11:00': makeCell('11:00', 'PRE_SCHEDULE_FIXED_HOLD') },
      });
      const preTemp = makeTeacher('t_pt', 'PreTemp', {
        cells: { '11:00': makeCell('11:00', 'PRE_SCHEDULE_TEMP_HOLD') },
      });
      const futureOpen = makeTeacher('t_open', 'Open', {
        cells: { '11:00': makeCell('11:00', 'GREEN_OPEN') },
      });
      const hasLesson = makeTeacher('t_ls', 'Lesson', {
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', { timeslotId: 'ts_1' }),
        },
      });
      const hasAnomaly = makeTeacher('t_an', 'Anomaly', { abnormalCount: 1 });

      for (const t of [leave, renewalHold, preFixed, preTemp, futureOpen, hasLesson, hasAnomaly]) {
        expect(shouldDisplayTeacherInNormalBrowse(t, 0, SERVER_NOW_MS)).toBe(true);
      }
    });

    it('hides GREEN_OPEN-only teachers on yesterday (dayOffset === -1) but keeps RED_LEAVE, lessons, and anomalies', () => {
      const yesterdayMs = SERVER_NOW_MS;
      const openOnly = makeTeacher('t_open', 'Open', {
        cells: {
          '11:00': makeCell('11:00', 'GREEN_OPEN', { lessonDate: '2026-11-30' }),
        },
      });
      const leave = makeTeacher('t_leave', 'Leave', {
        cells: {
          '11:00': makeCell('11:00', 'RED_LEAVE', { lessonDate: '2026-11-30' }),
        },
      });
      const lesson = makeTeacher('t_ls', 'Lesson', {
        cells: {
          '11:00': makeCell('11:00', 'ORANGE_FIXED', {
            lessonDate: '2026-11-30',
            timeslotId: 'ts_y1',
          }),
        },
      });
      const anomaly = makeTeacher('t_an', 'Anomaly', { abnormalCount: 1 });

      expect(shouldDisplayTeacherInNormalBrowse(openOnly, -1, yesterdayMs)).toBe(false);
      expect(shouldDisplayTeacherInNormalBrowse(leave, -1, yesterdayMs)).toBe(true);
      expect(shouldDisplayTeacherInNormalBrowse(lesson, -1, yesterdayMs)).toBe(true);
      expect(shouldDisplayTeacherInNormalBrowse(anomaly, -1, yesterdayMs)).toBe(true);
    });
  });

  describe('Search & onlyAnomaly bypass', () => {
    it('returns hidden rest teacher when searched by keyword', () => {
      const resting = makeTeacher('t_rest', 'RestTeacher');
      const active = makeTeacher('t_active', 'ActiveTeacher', {
        cells: { '11:00': makeCell('11:00', 'GREEN_OPEN') },
      });
      const dispatch = makeDispatch({ teachers: [resting, active] });

      const normalCols = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(normalCols.map((c) => c.key)).toEqual(['t_active']);

      const searchedCols = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: 'Rest',
      });
      expect(searchedCols.map((c) => c.key)).toEqual(['t_rest']);
    });

    it('keeps anomaly teachers in onlyAnomaly mode even if cells are empty', () => {
      const fallbackAnomaly = makeTeacher('t_anom', 'AnomTeacher', {
        abnormalCount: 1,
        earliestAbnormalSlot: '09:30',
      });
      const cols = buildDispatchColumns({
        dispatch: makeDispatch({ teachers: [fallbackAnomaly] }),
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: true,
        keyword: '',
      });
      expect(cols.map((c) => c.key)).toEqual(['t_anom']);
      expect(cols[0].anomalyRank).toEqual({ tier: 3, earliestSlot: '09:30' });
    });
  });

  describe('computeColumnAnomalyRank & 5-tier sorting', () => {
    it('ranks tier 1 > tier 2 > tier 3 > tier 4 and ignores coveredByPrevSlot', () => {
      const t1 = makeTeacher('t1', 'Pending', {
        abnormalCount: 1,
        cells: {
          '14:00': makeCell('14:00', 'RED_LEAVE_PENDING', {
            leaveState: 'PENDING_REASSIGN',
            timeslotId: 'ts_1',
          }),
        },
      });
      const t2 = makeTeacher('t2', 'Rescue', {
        abnormalCount: 1,
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', {
            isNearUnder3h: true,
            timeslotId: 'ts_2',
          }),
        },
      });
      const t3 = makeTeacher('t3', 'Attendance', {
        abnormalCount: 1,
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', {
            attendanceMark: 'ABSENT_TEACHER',
            timeslotId: 'ts_3',
          }),
        },
      });
      const t4 = makeTeacher('t4', 'Normal', {
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', { timeslotId: 'ts_4' }),
          '09:30': makeCell('09:30', 'RED_LEAVE_PENDING', { coveredByPrevSlot: true }),
        },
      });

      expect(computeColumnAnomalyRank(t4)).toEqual({ tier: 4, earliestSlot: '99:99' });

      const cols = buildDispatchColumns({
        dispatch: makeDispatch({ teachers: [t4, t3, t2, t1] }),
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(cols.map((c) => c.key)).toEqual(['t1', 't2', 't3', 't4']);
    });

    it('breaks same-tier ties using ONLY the earliest slot of the highest tier', () => {
      const mixedLaterPending = makeTeacher('t_mixed', 'Mixed', {
        abnormalCount: 2,
        earliestAbnormalSlot: '09:00',
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', {
            attendanceMark: 'ABSENT_TEACHER',
            timeslotId: 'ts_att',
          }),
          '14:00': makeCell('14:00', 'RED_LEAVE_PENDING', {
            leaveState: 'PENDING_REASSIGN',
            timeslotId: 'ts_pend_late',
          }),
        },
      });
      const earlierPending = makeTeacher('t_early', 'Early', {
        abnormalCount: 1,
        earliestAbnormalSlot: '10:00',
        cells: {
          '10:00': makeCell('10:00', 'RED_LEAVE_PENDING', {
            anomalyType: 'PENDING_REASSIGN',
            timeslotId: 'ts_pend_early',
          }),
        },
      });

      const cols = buildDispatchColumns({
        dispatch: makeDispatch({ teachers: [mixedLaterPending, earlierPending] }),
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(cols.map((c) => c.key)).toEqual(['t_early', 't_mixed']);
    });

    it('applies ownership priority for Monitor and skips it for Admin', () => {
      const otherBusy = makeTeacher('t_other_busy', 'OtherBusy', {
        isManagedByActor: false,
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', { timeslotId: 'ts_a1' }),
          '10:00': makeCell('10:00', 'ORANGE_FIXED', { timeslotId: 'ts_a2' }),
          '11:00': makeCell('11:00', 'ORANGE_FIXED', { timeslotId: 'ts_a3' }),
        },
      });
      const mineLight = makeTeacher('t_mine_light', 'MineLight', {
        isManagedByActor: true,
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', { timeslotId: 'ts_b1' }),
        },
      });

      const dispatch = makeDispatch({ teachers: [otherBusy, mineLight] });

      const monitorCols = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
        isAdmin: false,
      });
      expect(monitorCols.map((c) => c.key)).toEqual(['t_mine_light', 't_other_busy']);

      const adminCols = buildDispatchColumns({
        dispatch,
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
        isAdmin: true,
      });
      expect(adminCols.map((c) => c.key)).toEqual(['t_other_busy', 't_mine_light']);
    });

    it('computes ownership for STUDENT and CLASS columns in STUDENT_CLASS view', () => {
      const myTeacher = makeTeacher('t_mine', 'Mine', { isManagedByActor: true });
      const otherTeacher = makeTeacher('t_other', 'Other', { isManagedByActor: false });

      const studentByMonitor = makeStudent('stu_mon', 'Zara', {
        monitorProfileId: 'mon_me',
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', {
            timeslotId: 'ts_s1',
            originalTeacherId: 't_other',
          }),
        },
      });
      const studentByTeacher = makeStudent('stu_tch', 'Ben', {
        monitorProfileId: 'mon_other',
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', {
            timeslotId: 'ts_s2',
            currentTeacherId: 't_mine',
          }),
        },
      });
      const otherStudentBusy = makeStudent('stu_other', 'Adam', {
        monitorProfileId: 'mon_other',
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', { timeslotId: 'ts_s3' }),
          '10:00': makeCell('10:00', 'ORANGE_FIXED', { timeslotId: 'ts_s4' }),
          '11:00': makeCell('11:00', 'ORANGE_FIXED', { timeslotId: 'ts_s5' }),
        },
      });
      const ownClass = makeClass('cls_own', 'Alpha', {
        isOwnClass: true,
        cells: {
          '09:00': makeCell('09:00', 'TEAL_GROUP', { spanRows: 2, timeslotId: 'ts_g1' }),
          '09:30': makeCell('09:30', 'TEAL_GROUP', { coveredByPrevSlot: true }),
        },
      });

      const dispatch = makeDispatch({
        teachers: [myTeacher, otherTeacher],
        students: [otherStudentBusy, studentByMonitor, studentByTeacher],
        groupClasses: [ownClass],
      });

      const monitorCols = buildDispatchColumns({
        dispatch,
        viewMode: 'STUDENT_CLASS',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
        isAdmin: false,
        myMonitorProfileId: 'mon_me',
      });
      // Owned columns (1 lesson each, alphabetical: Alpha, Ben, Zara) come before otherStudentBusy (3 lessons)
      expect(monitorCols.map((c) => c.key)).toEqual([
        'cls_own',
        'stu_tch',
        'stu_mon',
        'stu_other',
      ]);

      const adminCols = buildDispatchColumns({
        dispatch,
        viewMode: 'STUDENT_CLASS',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
        isAdmin: true,
        myMonitorProfileId: 'mon_me',
      });
      expect(adminCols.map((c) => c.key)).toEqual([
        'stu_other',
        'cls_own',
        'stu_tch',
        'stu_mon',
      ]);
    });

    it('counts GROUP double slot (spanRows: 2 + coveredByPrevSlot) as 1 lesson', () => {
      const groupTeacher = makeTeacher('t_grp', 'GroupT', {
        cells: {
          '09:00': makeCell('09:00', 'TEAL_GROUP', { spanRows: 2, timeslotId: 'ts_g1' }),
          '09:30': makeCell('09:30', 'TEAL_GROUP', { coveredByPrevSlot: true }),
        },
      });
      const twoLessonsTeacher = makeTeacher('t_two', 'Two1v1', {
        cells: {
          '09:00': makeCell('09:00', 'ORANGE_FIXED', { timeslotId: 'ts_1' }),
          '10:00': makeCell('10:00', 'ORANGE_FIXED', { timeslotId: 'ts_2' }),
        },
      });

      const cols = buildDispatchColumns({
        dispatch: makeDispatch({ teachers: [groupTeacher, twoLessonsTeacher] }),
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(cols.map((c) => [c.key, c.lessonCount])).toEqual([
        ['t_two', 2],
        ['t_grp', 1],
      ]);
    });

    it('places 0-lesson teachers with GREEN_OPEN / RED_LEAVE after >0-lesson teachers', () => {
      const openOnly = makeTeacher('t_open', 'A-Open', {
        isManagedByActor: true,
        cells: { '11:00': makeCell('11:00', 'GREEN_OPEN') },
      });
      const leaveOnly = makeTeacher('t_leave', 'B-Leave', {
        isManagedByActor: true,
        cells: { '11:00': makeCell('11:00', 'RED_LEAVE') },
      });
      const oneLesson = makeTeacher('t_one', 'Z-OneLesson', {
        isManagedByActor: true,
        cells: { '09:00': makeCell('09:00', 'ORANGE_FIXED', { timeslotId: 'ts_1' }) },
      });

      const cols = buildDispatchColumns({
        dispatch: makeDispatch({ teachers: [openOnly, leaveOnly, oneLesson] }),
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
      });
      expect(cols.map((c) => c.key)).toEqual(['t_one', 't_open', 't_leave']);
    });

    it('keeps Compare Mode sorting unchanged', () => {
      const incident = makeTeacher('t_inc', 'Incident', {
        cells: {
          '11:00': makeCell('11:00', 'RED_LEAVE_PENDING', {
            timeslotId: 'ts_inc',
            leaveState: 'PENDING_REASSIGN',
          }),
        },
      });
      const candHighRank = makeTeacher('t_c1', 'Cand1', {
        isManagedByActor: false,
        weeklyBookedCount: 10,
        cells: { '11:00': makeCell('11:00', 'GREEN_OPEN') },
      });
      const candLowRank = makeTeacher('t_c2', 'Cand2', {
        isManagedByActor: true,
        abnormalCount: 1,
        weeklyBookedCount: 1,
        cells: {
          '11:00': makeCell('11:00', 'GREEN_OPEN'),
          '09:00': makeCell('09:00', 'RED_LEAVE_PENDING', {
            timeslotId: 'ts_other',
            leaveState: 'PENDING_REASSIGN',
          }),
        },
      });

      const cols = buildDispatchColumns({
        dispatch: makeDispatch({ teachers: [incident, candLowRank, candHighRank] }),
        viewMode: 'TEACHER',
        scope: 'ALL',
        onlyAnomaly: false,
        keyword: '',
        compareState: {
          incidentTeacherId: 't_inc',
          startSlot: '11:00',
          consecutiveSlots: ['11:00'],
          isGroup: false,
          candidates: [
            {
              teacherId: 't_c1',
              displayName: 'Cand1',
              priceTierPoints: 18,
              tierDelta: 0,
              hasTaughtBefore: true,
              weeklyBookedCount: 10,
              isCrossHighTier: false,
            },
            {
              teacherId: 't_c2',
              displayName: 'Cand2',
              priceTierPoints: 18,
              tierDelta: 0,
              hasTaughtBefore: false,
              weeklyBookedCount: 1,
              isCrossHighTier: false,
            },
          ],
        },
      });
      // Incident pinned first; candidate order follows compareState.candidates, NOT 5-tier anomaly sort
      expect(cols.map((c) => c.key)).toEqual(['t_inc', 't_c1', 't_c2']);
    });
  });

  describe('Empty state priority & i18n contract', () => {
    it('enforces search > anomaly > normal browse order in TodayDispatchGrid.vue', () => {
      const gridSource = fs.readFileSync(
        path.resolve(__dirname, '../src/components/calendar/TodayDispatchGrid.vue'),
        'utf8'
      );
      const searchIdx = gridSource.indexOf('data-testid="dispatch-empty-search"');
      const anomalyIdx = gridSource.indexOf('data-testid="dispatch-empty-anomaly"');
      const normalIdx = gridSource.indexOf('data-testid="dispatch-empty-normal"');
      expect(searchIdx).toBeGreaterThan(-1);
      expect(anomalyIdx).toBeGreaterThan(searchIdx);
      expect(normalIdx).toBeGreaterThan(anomalyIdx);
      expect(gridSource).toContain("v-if=\"hasKeyword && columns.length === 0\"");
      expect(gridSource).toContain("v-else-if=\"onlyAnomaly && columns.length === 0\"");
    });

    it('provides balanced zh-CN and en-US emptyNormalBrowse text', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('dispatch.emptyNormalBrowse')).toBe(
        '当日暂无有课、有异常、请假或可约空闲的老师'
      );
      setLocale('en-US');
      expect(i18n.global.t('dispatch.emptyNormalBrowse')).toBe(
        'No teachers with lessons, anomalies, leave, or open slots today'
      );
    });
  });
});

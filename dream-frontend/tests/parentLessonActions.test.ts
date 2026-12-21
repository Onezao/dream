/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import { resolveParentLessonActions } from '../src/utils/parentLessonActions';

const drawerSource = fs.readFileSync(
  path.resolve(__dirname, '../src/components/calendar/M3bActionDrawerContent.vue'),
  'utf8'
);
const calendarViewSource = fs.readFileSync(
  path.resolve(__dirname, '../src/views/calendar/CalendarView.vue'),
  'utf8'
);
const parentHomeSource = fs.readFileSync(
  path.resolve(__dirname, '../src/views/workspace/ParentHomeView.vue'),
  'utf8'
);
const familyFeedSource = fs.readFileSync(
  path.resolve(__dirname, '../src/components/workspace/FamilyHomeFeedSection.vue'),
  'utf8'
);
const monitorSheetSource = fs.readFileSync(
  path.resolve(__dirname, '../src/components/workspace/MonitorContactSheet.vue'),
  'utf8'
);

describe('resolveParentLessonActions', () => {
  const base = {
    isGroup: false,
    leaveState: 'NONE' as const,
    hasPendingTicket: false,
  };

  it('allows leave and reschedule at or beyond 24h', () => {
    expect(resolveParentLessonActions({ ...base, hoursToStart: 24 })).toEqual({
      canLeave: true,
      canReschedule: true,
      canSwitchTeacher: false,
      canReturnPending: false,
      showMonitorContact: false,
      blockReasonKey: null,
    });
  });

  it('disables leave but keeps reschedule between 3h and 24h', () => {
    const state = resolveParentLessonActions({ ...base, hoursToStart: 12 });
    expect(state.canLeave).toBe(false);
    expect(state.canReschedule).toBe(true);
    expect(state.showMonitorContact).toBe(true);
    expect(state.blockReasonKey).toBe('m3b.drawer.leaveUnder24hParent');
  });

  it('keeps reschedule enabled at exactly 3h and disables it below 3h', () => {
    const atThree = resolveParentLessonActions({ ...base, hoursToStart: 3 });
    expect(atThree.canReschedule).toBe(true);
    expect(atThree.canLeave).toBe(false);

    const underThree = resolveParentLessonActions({ ...base, hoursToStart: 2.5 });
    expect(underThree.canLeave).toBe(false);
    expect(underThree.canReschedule).toBe(false);
    expect(underThree.showMonitorContact).toBe(true);
    // Leave reason takes priority when both thresholds are crossed.
    expect(underThree.blockReasonKey).toBe('m3b.drawer.leaveUnder24hParent');
  });

  it('treats unknown remaining time as allowed so the backend can enforce thresholds', () => {
    const state = resolveParentLessonActions({ ...base, hoursToStart: null });
    expect(state.canLeave).toBe(true);
    expect(state.canReschedule).toBe(true);
    expect(state.showMonitorContact).toBe(false);
    expect(state.blockReasonKey).toBeNull();
  });

  it('disables all self-service actions for group classes and surfaces monitor contact', () => {
    const state = resolveParentLessonActions({
      ...base,
      hoursToStart: 48,
      isGroup: true,
    });
    expect(state).toEqual({
      canLeave: false,
      canReschedule: false,
      canSwitchTeacher: false,
      canReturnPending: false,
      showMonitorContact: true,
      blockReasonKey: null,
    });
  });

  it('allows switching teacher and returning to pool for PENDING_REASSIGN with a ticket at >=3h', () => {
    const state = resolveParentLessonActions({
      ...base,
      hoursToStart: 6,
      leaveState: 'PENDING_REASSIGN',
      hasPendingTicket: true,
    });
    expect(state).toEqual({
      canLeave: false,
      canReschedule: false,
      canSwitchTeacher: true,
      canReturnPending: true,
      showMonitorContact: false,
      blockReasonKey: null,
    });
  });

  it('only allows return to pool plus monitor contact for PENDING_REASSIGN under 3h', () => {
    const state = resolveParentLessonActions({
      ...base,
      hoursToStart: 1,
      leaveState: 'PENDING_REASSIGN',
      hasPendingTicket: true,
    });
    expect(state).toEqual({
      canLeave: false,
      canReschedule: false,
      canSwitchTeacher: false,
      canReturnPending: true,
      showMonitorContact: true,
      blockReasonKey: 'm3b.drawer.switchUnder3hParent',
    });
  });

  it('falls back to normal thresholds when PENDING_REASSIGN has no active ticket', () => {
    const state = resolveParentLessonActions({
      ...base,
      hoursToStart: 48,
      leaveState: 'PENDING_REASSIGN',
      hasPendingTicket: false,
    });
    expect(state.canLeave).toBe(true);
    expect(state.canReschedule).toBe(true);
    expect(state.canSwitchTeacher).toBe(false);
    expect(state.canReturnPending).toBe(false);
  });
});

describe('P2.1b parent self-service UI wiring', () => {
  it('uses the shared action resolver in the drawer and calls the pending release API', () => {
    expect(drawerSource).toContain('resolveParentLessonActions');
    expect(drawerSource).toContain('releasePendingTimeslot');
    expect(drawerSource).toContain('assignSubstitutionTicket');
    expect(drawerSource).toContain('candidate.tierDelta === 0');
    expect(drawerSource).toContain(':disabled="!parentActions.canLeave"');
    expect(drawerSource).toContain(':disabled="!parentActions.canReschedule"');
    expect(drawerSource).toContain("t('m3b.drawer.monitorContact')");
    expect(drawerSource).not.toContain('<style');
    expect(drawerSource).not.toContain('fixed inset-0');
  });

  it('passes the parent cell ticket, leave state and monitor QR to the drawer from CalendarView', () => {
    expect(calendarViewSource).toContain(':leave-state="selectedCell.leaveState ?? \'NONE\'"');
    expect(calendarViewSource).toContain(':ticket-id="selectedCell.ticketId ?? null"');
    expect(calendarViewSource).toContain(
      ':monitor-profile-id="selectedCell.monitorProfileId ?? null"'
    );
    expect(calendarViewSource).toContain(
      ':monitor-wechat-qr-key="selectedCell.monitorWechatQrKey ?? null"'
    );
  });

  it('renders the monitor contact entry on the parent home course card', () => {
    expect(parentHomeSource).toContain('<FamilyHomeFeedSection');
    expect(familyFeedSource).toContain('<MonitorContactSheet');
    expect(familyFeedSource).toContain("t('m3b.drawer.monitorContact')");
    expect(familyFeedSource).toContain('monitorProfileId');
    expect(familyFeedSource).toContain('monitorWechatQrKey');
    expect(familyFeedSource).toContain('!feed.courseCard.canLeave || !feed.courseCard.canReschedule');
  });

  it('renders only the monitor contact entry for parent group lessons in the drawer', () => {
    expect(drawerSource).toContain('<template v-if="isGroup">');
    expect(drawerSource).toContain("t('m3b.drawer.groupContactHint')");
    expect(drawerSource).toContain('parentCandidatesRequestToken');
  });

  it('handles missing QR, loading and read-url failure states in MonitorContactSheet', () => {
    expect(monitorSheetSource).toContain('DreamBottomSheet');
    expect(monitorSheetSource).toContain("resourceType: 'monitor_wechat_qr'");
    expect(monitorSheetSource).toContain("t('m3b.drawer.monitorContactEmpty')");
    expect(monitorSheetSource).toContain("t('common.loading')");
    expect(monitorSheetSource).toContain("t('common.loadFailed')");
    expect(monitorSheetSource).toContain('data-testid="monitor-contact-empty"');
    expect(monitorSheetSource).toContain('data-testid="monitor-contact-error"');
    expect(monitorSheetSource).not.toContain('<style');
  });

  it('ships the new parent copy in both locales', () => {
    setLocale('zh-CN');
    expect(i18n.global.t('m3b.drawer.moveUnder3hParent')).toBe(
      '距开课不足 3 小时，暂不可自助同师挪位，请联系负责班长'
    );
    expect(i18n.global.t('m3b.drawer.pendingSwitchTeacher')).toBe('换同价位老师');
    expect(i18n.global.t('m3b.drawer.pendingReturn')).toBe('退回待排期');
    expect(i18n.global.t('m3b.drawer.monitorContact')).toBe('联系负责班长');
    expect(i18n.global.t('m3b.drawer.switchUnder3hParent')).toBe(
      '距开课不足 3 小时，暂不可自助更换老师，请联系负责班长'
    );
    expect(i18n.global.t('m3b.drawer.groupContactHint')).toBe('小班请联系主理班长');

    setLocale('en-US');
    expect(i18n.global.t('m3b.drawer.monitorContact')).toBe('Contact Monitor');
    expect(i18n.global.t('m3b.drawer.pendingSwitchTeacher')).toBe('Switch Same-Tier Teacher');
    expect(i18n.global.t('m3b.drawer.pendingReturn')).toBe('Return to Unscheduled Pool');
    expect(i18n.global.t('m3b.drawer.monitorContactEmpty')).toBe('No WeChat QR available');
    expect(i18n.global.t('m3b.drawer.groupContactHint')).toBe(
      'For group classes, please contact the class monitor.'
    );
  });
});

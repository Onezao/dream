/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type ParentLessonActionState = {
  canLeave: boolean;
  canReschedule: boolean;
  canSwitchTeacher: boolean;
  canReturnPending: boolean;
  showMonitorContact: boolean;
  blockReasonKey: string | null;
};

const LEAVE_UNDER_24H_KEY = 'm3b.drawer.leaveUnder24hParent';
const MOVE_UNDER_3H_KEY = 'm3b.drawer.moveUnder3hParent';
const SWITCH_UNDER_3H_KEY = 'm3b.drawer.switchUnder3hParent';

function emptyState(): ParentLessonActionState {
  return {
    canLeave: false,
    canReschedule: false,
    canSwitchTeacher: false,
    canReturnPending: false,
    showMonitorContact: false,
    blockReasonKey: null,
  };
}

/**
 * Resolves the parent-facing self-service actions for a lesson.
 *
 * The server remains the source of truth (`canLeave` / `canReschedule` on the home
 * card, ownership and threshold guards on the API); this helper only decides which
 * controls to render and why they are disabled.
 */
export function resolveParentLessonActions(params: {
  hoursToStart: number | null;
  isGroup: boolean;
  leaveState?: 'NONE' | 'PENDING_REASSIGN' | null;
  hasPendingTicket: boolean;
}): ParentLessonActionState {
  if (params.isGroup) {
    return {
      ...emptyState(),
      showMonitorContact: true,
    };
  }

  if (params.leaveState === 'PENDING_REASSIGN' && params.hasPendingTicket) {
    const isNearStart = params.hoursToStart !== null && params.hoursToStart < 3;
    if (isNearStart) {
      return {
        ...emptyState(),
        canReturnPending: true,
        showMonitorContact: true,
        blockReasonKey: SWITCH_UNDER_3H_KEY,
      };
    }
    return {
      ...emptyState(),
      canSwitchTeacher: true,
      canReturnPending: true,
    };
  }

  // Unknown remaining time is treated as allowed; the backend enforces thresholds.
  const canLeave = params.hoursToStart === null || params.hoursToStart >= 24;
  const canReschedule = params.hoursToStart === null || params.hoursToStart >= 3;
  const showMonitorContact = !canLeave || !canReschedule;

  let blockReasonKey: string | null = null;
  if (!canLeave) {
    blockReasonKey = LEAVE_UNDER_24H_KEY;
  } else if (!canReschedule) {
    blockReasonKey = MOVE_UNDER_3H_KEY;
  }

  return {
    canLeave,
    canReschedule,
    canSwitchTeacher: false,
    canReturnPending: false,
    showMonitorContact,
    blockReasonKey,
  };
}

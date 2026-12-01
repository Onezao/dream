/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { BusinessRole } from '../../api/auth';
import type { OpsBadgesDto, UrgentNoticeCard } from '../../api/badges';
import type { ParentHomeFeedNotificationCardDto } from '../../api/workspace';

export type WorkspaceTabKey = 'home' | 'schedule' | 'ops' | 'assets' | 'workbench' | 'profile';

export interface WorkspaceTabConfig {
  id: WorkspaceTabKey;
  labelKey: string;
  to: string;
  icon: string;
  hasRedDot: boolean;
}

export interface ResolvedParentNoticeCard {
  id: string;
  studentProfileId: string | null;
  tagCode: string;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  severity: 'urgent' | 'warning' | 'normal';
  urgentCount: number;
  createdAt: string;
}

const ROLE_HOME_PATH_MAP: Record<BusinessRole, string> = {
  admin: '/admin/home',
  monitor: '/monitor/home',
  teacher: '/teacher/home',
  parent: '/parent/home',
};

/**
 * Resolve the isolated home route for a primary role (`admin > monitor > teacher > parent`).
 */
export function resolveRoleHomePath(primaryRole: BusinessRole): string {
  return ROLE_HOME_PATH_MAP[primaryRole] ?? '/parent/home';
}

/**
 * Format notification bell count (`0` -> null/hidden, `1~99` -> exact string, `>99` -> `99+`).
 */
export function formatBellCount(unreadCount: number): string | null {
  if (!Number.isFinite(unreadCount) || unreadCount <= 0) {
    return null;
  }
  const normalized = Math.floor(unreadCount);
  if (normalized > 99) {
    return '99+';
  }
  return String(normalized);
}

/**
 * Determine whether a specific `opsBadges` 7px red dot is visible for the given role & primary-admin status.
 * Enforces permanent primary admin isolation on `adminTransferAudit` and `weeklySettlements`, and role boundaries on all keys.
 */
export function hasOpsRedDot(
  badgeKey: keyof OpsBadgesDto,
  opsBadges: OpsBadgesDto | null,
  role: BusinessRole,
  isPermanentPrimary: boolean
): boolean {
  if (!opsBadges || (role !== 'monitor' && role !== 'admin')) {
    return false;
  }

  if (badgeKey === 'adminTransferAudit' || badgeKey === 'weeklySettlements') {
    return role === 'admin' && isPermanentPrimary && Boolean(opsBadges[badgeKey]);
  }

  if (badgeKey === 'abnormalRollback') {
    return role === 'admin' && Boolean(opsBadges[badgeKey]);
  }

  if (badgeKey === 'monitorTransferSubmit') {
    return role === 'monitor' && Boolean(opsBadges.monitorTransferSubmit);
  }

  return Boolean(opsBadges[badgeKey]);
}

/**
 * Determine whether the role's workbench tab should display a 7px red dot.
 */
export function hasAnyOpsBadge(
  role: BusinessRole,
  opsBadges: OpsBadgesDto | null,
  isPermanentPrimary: boolean
): boolean {
  if (!opsBadges || (role !== 'monitor' && role !== 'admin')) {
    return false;
  }

  const keys: Array<keyof OpsBadgesDto> =
    role === 'admin'
      ? [
          'dailyDispatch',
          'courseOrders',
          'refundOrders',
          'adminTransferAudit',
          'weeklySettlements',
          'abnormalRollback',
        ]
      : ['dailyDispatch', 'courseOrders', 'refundOrders', 'monitorTransferSubmit'];

  return keys.some((key) => hasOpsRedDot(key, opsBadges, role, isPermanentPrimary));
}

/**
 * Return the fixed 4-Tab navigation items for each physically isolated role shell.
 */
export function getRoleTabItems(
  role: BusinessRole,
  opsBadges: OpsBadgesDto | null,
  isPermanentPrimary: boolean
): WorkspaceTabConfig[] {
  const showOpsDot = hasAnyOpsBadge(role, opsBadges, isPermanentPrimary);

  if (role === 'admin') {
    return [
      { id: 'home', labelKey: 'nav.home', to: '/admin/home', icon: 'home', hasRedDot: false },
      { id: 'ops', labelKey: 'nav.opsSchedule', to: '/admin/schedule', icon: 'calendar', hasRedDot: false },
      {
        id: 'workbench',
        labelKey: 'nav.opsTodos',
        to: '/admin/ops-todos',
        icon: 'view-list',
        hasRedDot: showOpsDot,
      },
      { id: 'profile', labelKey: 'nav.adminSettings', to: '/profile', icon: 'setting', hasRedDot: false },
    ];
  }

  if (role === 'monitor') {
    return [
      { id: 'home', labelKey: 'nav.home', to: '/monitor/home', icon: 'home', hasRedDot: false },
      { id: 'ops', labelKey: 'nav.opsSchedule', to: '/monitor/schedule', icon: 'calendar', hasRedDot: false },
      {
        id: 'workbench',
        labelKey: 'nav.opsTodos',
        to: '/monitor/ops-todos',
        icon: 'view-list',
        hasRedDot: showOpsDot,
      },
      { id: 'profile', labelKey: 'nav.me', to: '/profile', icon: 'user', hasRedDot: false },
    ];
  }

  if (role === 'teacher') {
    return [
      { id: 'home', labelKey: 'nav.home', to: '/teacher/home', icon: 'home', hasRedDot: false },
      { id: 'schedule', labelKey: 'nav.teacherSchedule', to: '/teacher/schedule', icon: 'calendar', hasRedDot: false },
      { id: 'workbench', labelKey: 'nav.teacherStudents', to: '/teacher/students', icon: 'usergroup', hasRedDot: false },
      { id: 'profile', labelKey: 'nav.me', to: '/profile', icon: 'user', hasRedDot: false },
    ];
  }

  return [
    { id: 'home', labelKey: 'nav.home', to: '/parent/home', icon: 'home', hasRedDot: false },
    { id: 'schedule', labelKey: 'nav.parentSchedule', to: '/parent/schedule', icon: 'calendar', hasRedDot: false },
    { id: 'assets', labelKey: 'nav.parentHall', to: '/parent/teachers', icon: 'add-circle', hasRedDot: false },
    { id: 'profile', labelKey: 'nav.me', to: '/profile', icon: 'user', hasRedDot: false },
  ];
}

/**
 * Resolve the parent home notice card:
 * - When a single child is selected (`selectedStudentProfileId` non-null), the child-scoped
 *   `feedNotification` takes priority and overrides `badgeUrgentCard` if `badgeUrgentCard`
 *   belongs to a different child.
 * - When viewing all children (`selectedStudentProfileId` is null), `feedNotification` or `badgeUrgentCard` is used.
 */
export function resolveParentNotificationCard(
  feedNotification: ParentHomeFeedNotificationCardDto | null,
  badgeUrgentCard: UrgentNoticeCard | null,
  selectedStudentProfileId: string | null
): ResolvedParentNoticeCard | null {
  if (feedNotification) {
    return feedNotification;
  }
  if (!badgeUrgentCard) {
    return null;
  }
  if (
    selectedStudentProfileId &&
    badgeUrgentCard.studentProfileId &&
    badgeUrgentCard.studentProfileId !== selectedStudentProfileId
  ) {
    return null;
  }
  return badgeUrgentCard;
}

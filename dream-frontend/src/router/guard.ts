/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { Toast } from 'tdesign-mobile-vue';
import { useAuthStore } from '../stores/auth';
import { useParentBrowseGateStore } from '../stores/parentBrowseGate';
import type { BusinessRole } from '../api/auth';
import { resolveRoleHomePath } from '../components/workspace/workspaceNav';
import { i18n } from '../i18n';

declare module 'vue-router' {
  interface RouteMeta {
    public?: boolean;
    requiresAuth?: boolean;
    allowedRoles?: BusinessRole[];
    requiresParentBrowseUnlocked?: boolean;
    requiresPermanentPrimary?: boolean;
    activeTab?: string;
    titleKey?: string;
    backTo?: string;
  }
}

function isParentTeacherPickRoute(
  to: RouteLocationNormalized,
  primaryRole: BusinessRole
): boolean {
  return (
    (to.path === '/calendar' || to.path === '/parent/schedule') &&
    typeof to.query.teacherId === 'string' &&
    to.query.teacherId.length > 0 &&
    primaryRole === 'parent'
  );
}

export async function authBeforeEach(
  to: RouteLocationNormalized,
  _from: RouteLocationNormalized,
  next: NavigationGuardNext
): Promise<void> {
  const authStore = useAuthStore();

  if (!to.meta.public && !authStore.isLoggedIn) {
    next({ name: 'login', query: { redirect: to.fullPath } });
    return;
  }

  if (
    authStore.isLoggedIn &&
    (to.name === 'login' || to.name === 'register' || to.name === 'signup')
  ) {
    next({ name: 'home' });
    return;
  }

  const requiresPermanentPrimaryCheck = Boolean(to.meta.requiresPermanentPrimary);
  const requiresBrowseCheckBeforeFetch =
    Boolean(to.meta.requiresParentBrowseUnlocked) ||
    ((to.path === '/calendar' || to.path === '/parent/schedule') &&
      typeof to.query.teacherId === 'string' &&
      to.query.teacherId.length > 0);

  if (
    authStore.isLoggedIn &&
    (!authStore.dreamContext ||
      ((requiresBrowseCheckBeforeFetch || requiresPermanentPrimaryCheck) &&
        authStore.dreamContextStatus !== 'ready'))
  ) {
    await authStore.fetchDreamContext();
  }

  if (
    to.meta.allowedRoles &&
    to.meta.allowedRoles.length > 0 &&
    !authStore.hasAnyRole(to.meta.allowedRoles)
  ) {
    next({ name: 'home' });
    return;
  }

  if (authStore.isLoggedIn && requiresPermanentPrimaryCheck) {
    if (authStore.dreamContextStatus !== 'ready' || !authStore.isPermanentPrimary) {
      const msg = i18n.global.te('errors.PERMANENT_MASTER_ADMIN_REQUIRED')
        ? i18n.global.t('errors.PERMANENT_MASTER_ADMIN_REQUIRED')
        : 'Only the permanent master admin can perform this action';
      Toast({ message: msg, theme: 'warning' });
      next({ path: resolveRoleHomePath(authStore.primaryRole), replace: true });
      return;
    }
  }

  const isProtectedBrowseRoute =
    Boolean(to.meta.requiresParentBrowseUnlocked) ||
    isParentTeacherPickRoute(to, authStore.primaryRole);

  if (authStore.isLoggedIn && isProtectedBrowseRoute) {
    if (authStore.dreamContextStatus === 'error') {
      const msg = i18n.global.te('errors.NETWORK_ERROR')
        ? i18n.global.t('errors.NETWORK_ERROR')
        : i18n.global.t('parentBrowseGate.networkRetry');
      Toast({ message: msg, theme: 'warning' });
      next({ path: resolveRoleHomePath(authStore.primaryRole), replace: true });
      return;
    }
    if (authStore.dreamContextStatus === 'ready' && !authStore.canBrowseParentHall) {
      useParentBrowseGateStore().openLockedModal();
      next({ path: resolveRoleHomePath(authStore.primaryRole), replace: true });
      return;
    }
  }

  if (to.name === 'home' && authStore.isLoggedIn) {
    next({ path: resolveRoleHomePath(authStore.primaryRole) });
    return;
  }

  next();
}

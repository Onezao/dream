/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { NavigationGuardNext, RouteLocationNormalized } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import type { BusinessRole } from '../api/auth';
import { resolveRoleHomePath } from '../components/workspace/workspaceNav';

declare module 'vue-router' {
  interface RouteMeta {
    public?: boolean;
    requiresAuth?: boolean;
    allowedRoles?: BusinessRole[];
    activeTab?: string;
    titleKey?: string;
    backTo?: string;
  }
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

  if (authStore.isLoggedIn && !authStore.dreamContext) {
    await authStore.fetchDreamContext().catch(() => {});
  }

  if (
    to.meta.allowedRoles &&
    to.meta.allowedRoles.length > 0 &&
    !authStore.hasAnyRole(to.meta.allowedRoles)
  ) {
    next({ name: 'home' });
    return;
  }

  if (to.name === 'home' && authStore.isLoggedIn) {
    next({ path: resolveRoleHomePath(authStore.primaryRole) });
    return;
  }

  next();
}

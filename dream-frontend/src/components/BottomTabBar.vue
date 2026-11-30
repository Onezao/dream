<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <DreamBottomNav
    v-if="authStore.isLoggedIn && !route.meta.public && !route.meta.backTo"
    :items="navItems"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { DreamBottomNav, type DreamNavItem } from './ui';

type TabId = 'home' | 'schedule' | 'catalog' | 'profile';

const { t } = useI18n();
const route = useRoute();
const authStore = useAuthStore();

function isTabActive(tabId: TabId): boolean {
  const path = route.path;
  if (tabId === 'profile') {
    return (
      path.startsWith('/profile') ||
      path.startsWith('/account') ||
      path.startsWith('/admin/admins')
    );
  }
  if (tabId === 'home') {
    return path === '/';
  }
  return false;
}

const navItems = computed<DreamNavItem[]>(() => {
  const role = authStore.primaryRole;
  const hasParentSchedule = role === 'parent' || authStore.effectiveRoles.includes('parent');

  const rawTabs: Array<{ id: TabId; label: string; to: string; icon: string }> =
    role === 'admin'
      ? [
          { id: 'home', label: t('nav.home'), to: '/', icon: 'home' },
          { id: 'schedule', label: t('nav.parentSchedule'), to: '/', icon: 'calendar' },
          { id: 'catalog', label: t('nav.adminClasses'), to: '/', icon: 'view-list' },
          { id: 'profile', label: t('nav.me'), to: '/profile', icon: 'user' },
        ]
      : role === 'monitor'
        ? [
            { id: 'home', label: t('nav.home'), to: '/', icon: 'home' },
            {
              id: 'schedule',
              label: hasParentSchedule ? t('nav.parentSchedule') : t('nav.monitorSchedule'),
              to: '/',
              icon: 'calendar',
            },
            { id: 'catalog', label: t('nav.teachers'), to: '/', icon: 'usergroup' },
            { id: 'profile', label: t('nav.me'), to: '/profile', icon: 'user' },
          ]
        : role === 'teacher'
          ? [
              { id: 'home', label: t('nav.home'), to: '/', icon: 'home' },
              { id: 'schedule', label: t('nav.teacherSchedule'), to: '/', icon: 'calendar' },
              { id: 'catalog', label: t('nav.teacherStudents'), to: '/', icon: 'usergroup' },
              { id: 'profile', label: t('nav.me'), to: '/profile', icon: 'user' },
            ]
          : [
              { id: 'home', label: t('nav.home'), to: '/', icon: 'home' },
              { id: 'schedule', label: t('nav.parentSchedule'), to: '/', icon: 'calendar' },
              { id: 'catalog', label: t('nav.classes'), to: '/', icon: 'app' },
              { id: 'profile', label: t('nav.me'), to: '/profile', icon: 'user' },
            ];

  return rawTabs.map((tab) => ({
    ...tab,
    active: isTabActive(tab.id),
  }));
});
</script>

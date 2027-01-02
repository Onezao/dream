/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createRouter, createWebHistory } from 'vue-router';
import HomeView from '../views/HomeView.vue';
import LoginView from '../views/LoginView.vue';
import RegisterView from '../views/RegisterView.vue';
import ForgotPasswordView from '../views/ForgotPasswordView.vue';
import ProfileView from '../views/ProfileView.vue';
import ChangePasswordView from '../views/account/ChangePasswordView.vue';
import ChangeEmailView from '../views/account/ChangeEmailView.vue';
import AccountSecurityView from '../views/account/AccountSecurityView.vue';
import AdminManagementView from '../views/admin/AdminManagementView.vue';
import AdminSettingsView from '../views/admin/AdminSettingsView.vue';
import ParentHomeView from '../views/workspace/ParentHomeView.vue';
import TeacherHomeView from '../views/workspace/TeacherHomeView.vue';
import MonitorHomeView from '../views/workspace/MonitorHomeView.vue';
import AdminHomeView from '../views/workspace/AdminHomeView.vue';
import OpsTodosView from '../views/workspace/OpsTodosView.vue';
import ParentAssetsView from '../views/workspace/ParentAssetsView.vue';
import PoliciesView from '../views/workspace/PoliciesView.vue';
import PolicyDetailView from '../views/workspace/PolicyDetailView.vue';
import WorkspaceScheduleView from '../views/workspace/WorkspaceScheduleView.vue';
import StudentListView from '../views/students/StudentListView.vue';
import StudentDetailView from '../views/students/StudentDetailView.vue';
import TeacherDirectoryView from '../views/staff/TeacherDirectoryView.vue';
import AccountInviteManagementView from '../views/staff/AccountInviteManagementView.vue';
import TeacherWeeklyAvailabilityView from '../views/staff/TeacherWeeklyAvailabilityView.vue';
import TeacherCardView from '../views/staff/TeacherCardView.vue';
import MonitorManagementView from '../views/staff/MonitorManagementView.vue';
import PriceTierSettingsView from '../views/staff/PriceTierSettingsView.vue';
import ClassManagementView from '../views/classes/ClassManagementView.vue';
import CoursewareLibraryView from '../views/courseware/CoursewareLibraryView.vue';
import NotificationsView from '../views/shared/NotificationsView.vue';
import OrdersView from '../views/orders/OrdersView.vue';
import OrderDetailView from '../views/orders/OrderDetailView.vue';
import CreditDeductionsView from '../views/orders/CreditDeductionsView.vue';
import CalendarView from '../views/calendar/CalendarView.vue';
import TodayDispatchView from '../views/calendar/TodayDispatchView.vue';
import AvailabilityBoardView from '../views/scheduling/AvailabilityBoardView.vue';
import OperationRecordsView from '../views/attendance/OperationRecordsView.vue';
import TeachingHistoryView from '../views/teacher/TeachingHistoryView.vue';
import TransferOrdersView from '../views/finance/TransferOrdersView.vue';
import TransferOrderDetailView from '../views/finance/TransferOrderDetailView.vue';
import SalaryReportsView from '../views/finance/SalaryReportsView.vue';
import SalaryReportDetailView from '../views/finance/SalaryReportDetailView.vue';
import AdminReportsView from '../views/reports/AdminReportsView.vue';
import MonitorReportsView from '../views/reports/MonitorReportsView.vue';
import TeacherReportsView from '../views/reports/TeacherReportsView.vue';
import { authBeforeEach } from './guard';

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView,
      meta: { requiresAuth: true },
    },
    {
      path: '/login',
      name: 'login',
      component: LoginView,
      meta: { public: true },
    },
    {
      path: '/register',
      name: 'register',
      component: RegisterView,
      meta: { public: true },
    },
    {
      path: '/signup',
      name: 'signup',
      component: RegisterView,
      meta: { public: true },
    },
    {
      path: '/forgot-password',
      name: 'forgot-password',
      component: ForgotPasswordView,
      meta: { public: true },
    },
    {
      path: '/profile',
      name: 'profile',
      component: ProfileView,
      meta: { requiresAuth: true, activeTab: 'profile', titleKey: 'nav.me' },
    },
    {
      path: '/account/change-password',
      name: 'account-change-password',
      component: ChangePasswordView,
      meta: {
        requiresAuth: true,
        activeTab: 'profile',
        titleKey: 'accountSecurity.changePasswordTitle',
        backTo: '/profile',
      },
    },
    {
      path: '/account/change-email',
      name: 'account-change-email',
      component: ChangeEmailView,
      meta: {
        requiresAuth: true,
        activeTab: 'profile',
        titleKey: 'accountSecurity.changeEmailTitle',
        backTo: '/profile',
      },
    },
    {
      path: '/account/security',
      name: 'account-security',
      component: AccountSecurityView,
      meta: {
        requiresAuth: true,
        activeTab: 'profile',
        titleKey: 'accountSecurity.securityCenterTitle',
        backTo: '/profile',
      },
    },
    {
      path: '/admin/admins',
      name: 'admin-admins',
      component: AdminManagementView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'profile',
        titleKey: 'adminGovernance.pageTitle',
        backTo: '/profile',
      },
    },
    {
      path: '/admin/settings',
      name: 'admin-settings',
      component: AdminSettingsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'profile',
        titleKey: 'adminSettings.pageTitle',
        backTo: '/profile',
      },
    },
    {
      path: '/parent/home',
      name: 'parent-home',
      component: ParentHomeView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'home',
        titleKey: 'workspace.parent',
        helpKey: 'workspace-home',
      },
    },
    {
      path: '/parent/schedule',
      name: 'parent-schedule',
      component: CalendarView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'schedule',
        titleKey: 'nav.parentSchedule',
        helpKey: 'calendar',
      },
    },
    {
      path: '/parent/assets',
      name: 'parent-assets',
      component: ParentAssetsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'assets',
        titleKey: 'nav.parentAssets',
        helpKey: 'orders',
      },
    },
    {
      path: '/parent/students',
      name: 'parent-students',
      component: StudentListView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'profile',
        titleKey: 'students.pageTitle',
        backTo: '/profile',
        helpKey: 'students',
      },
    },
    {
      path: '/parent/students/new',
      name: 'parent-student-create',
      component: () => import('../views/students/StudentCreateView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'profile',
        titleKey: 'students.createOfficialTitle',
        backTo: '/parent/students',
        helpKey: 'students',
      },
    },
    {
      path: '/parent/students/:id',
      name: 'parent-student-detail',
      component: StudentDetailView,
      props: (route) => ({ role: 'parent', studentId: String(route.params.id) }),
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'profile',
        titleKey: 'students.detailTitle',
        backTo: '/parent/students',
        helpKey: 'students',
      },
    },
    {
      path: '/teacher/home',
      name: 'teacher-home',
      component: TeacherHomeView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'home',
        titleKey: 'workspace.teacher',
        helpKey: 'workspace-home',
      },
    },
    {
      path: '/teacher/schedule',
      name: 'teacher-schedule',
      component: CalendarView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'schedule',
        titleKey: 'nav.teacherSchedule',
        helpKey: 'calendar',
      },
    },
    {
      path: '/teacher/classes',
      name: 'teacher-classes',
      component: WorkspaceScheduleView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'workbench',
        titleKey: 'nav.teacherClasses',
        backTo: '/teacher/home',
        helpKey: 'classes',
      },
    },
    {
      path: '/teacher/students',
      name: 'teacher-students',
      component: StudentListView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'workbench',
        titleKey: 'students.pageTitle',
        helpKey: 'students',
      },
    },
    {
      path: '/teacher/students/:id',
      name: 'teacher-student-detail',
      component: StudentDetailView,
      props: (route) => ({ role: 'teacher', studentId: String(route.params.id) }),
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'workbench',
        titleKey: 'students.detailTitle',
        backTo: '/teacher/students',
        helpKey: 'students',
      },
    },
    {
      path: '/monitor/home',
      name: 'monitor-home',
      component: MonitorHomeView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'home',
        titleKey: 'workspace.monitor',
        helpKey: 'workspace-home',
      },
    },
    {
      path: '/monitor/schedule',
      name: 'monitor-schedule',
      component: CalendarView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'ops',
        titleKey: 'nav.opsSchedule',
        helpKey: 'calendar',
      },
    },
    {
      path: '/monitor/ops-todos',
      name: 'monitor-ops-todos',
      component: OpsTodosView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'nav.opsTodos',
        helpKey: 'ops-todos',
      },
    },
    {
      path: '/monitor/students',
      name: 'monitor-students',
      component: StudentListView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'students.pageTitle',
        backTo: '/monitor/ops-todos',
        helpKey: 'students',
      },
    },
    {
      path: '/monitor/students/new',
      name: 'monitor-student-create',
      component: () => import('../views/students/StudentCreateView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'students.createTrialTitle',
        backTo: '/monitor/students',
        helpKey: 'students',
      },
    },
    {
      path: '/monitor/students/:id',
      name: 'monitor-student-detail',
      component: StudentDetailView,
      props: (route) => ({ role: 'monitor', studentId: String(route.params.id) }),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'students.detailTitle',
        backTo: '/monitor/students',
        helpKey: 'students',
      },
    },
    {
      path: '/admin/home',
      name: 'admin-home',
      component: AdminHomeView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'home',
        titleKey: 'workspace.admin',
        helpKey: 'workspace-home',
      },
    },
    {
      path: '/admin/schedule',
      name: 'admin-schedule',
      component: CalendarView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'ops',
        titleKey: 'nav.opsSchedule',
        helpKey: 'calendar',
      },
    },
    {
      path: '/admin/ops-todos',
      name: 'admin-ops-todos',
      component: OpsTodosView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'nav.opsTodos',
        helpKey: 'ops-todos',
      },
    },
    {
      path: '/admin/students',
      name: 'admin-students',
      component: StudentListView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'students.pageTitle',
        backTo: '/admin/ops-todos',
        helpKey: 'students',
      },
    },
    {
      path: '/admin/students/new',
      name: 'admin-student-create',
      component: () => import('../views/students/StudentCreateView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'students.createTrialTitle',
        backTo: '/admin/students',
        helpKey: 'students',
      },
    },
    {
      path: '/admin/students/:id',
      name: 'admin-student-detail',
      component: StudentDetailView,
      props: (route) => ({ role: 'admin', studentId: String(route.params.id) }),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'students.detailTitle',
        backTo: '/admin/students',
        helpKey: 'students',
      },
    },
    {
      path: '/admin/invites',
      name: 'admin-invites',
      component: AccountInviteManagementView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'invites.pageTitle',
        backTo: '/admin/ops-todos',
      },
    },
    {
      path: '/monitor/invites',
      name: 'monitor-invites',
      component: AccountInviteManagementView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'invites.pageTitle',
        backTo: '/monitor/ops-todos',
      },
    },
    {
      path: '/admin/teachers',
      name: 'admin-teachers',
      component: TeacherDirectoryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'staff.teacherManagementTitle',
        backTo: '/admin/ops-todos',
        helpKey: 'teachers',
      },
    },
    {
      path: '/admin/teachers/new',
      name: 'admin-teacher-create',
      component: () => import('../views/staff/TeacherFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'staff.addTeacher',
        backTo: '/admin/teachers',
        helpKey: 'teachers',
      },
    },
    {
      path: '/admin/teachers/:id/edit',
      name: 'admin-teacher-edit',
      component: () => import('../views/staff/TeacherFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'staff.editTeacher',
        backTo: '/admin/teachers',
        helpKey: 'teachers',
      },
    },
    {
      path: '/admin/monitors',
      name: 'admin-monitors',
      component: MonitorManagementView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'staff.monitorManagementTitle',
        backTo: '/profile',
        helpKey: 'monitors',
      },
    },
    {
      path: '/admin/price-tiers',
      name: 'admin-price-tiers',
      component: PriceTierSettingsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        requiresPermanentPrimary: true,
        activeTab: 'profile',
        titleKey: 'staff.priceTierTitle',
        backTo: '/profile',
        helpKey: 'teachers',
      },
    },
    {
      path: '/admin/teachers/:teacherId/availability',
      name: 'admin-teacher-availability',
      component: TeacherWeeklyAvailabilityView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'staff.weeklyTemplateTitle',
        backTo: '/admin/teachers',
        helpKey: 'scheduling-availability',
      },
    },
    {
      path: '/monitor/teachers',
      name: 'monitor-teachers',
      component: TeacherDirectoryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'staff.teacherManagementTitle',
        backTo: '/monitor/ops-todos',
        helpKey: 'teachers',
      },
    },
    {
      path: '/monitor/teachers/new',
      name: 'monitor-teacher-create',
      component: () => import('../views/staff/TeacherFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'staff.addTeacher',
        backTo: '/monitor/teachers',
        helpKey: 'teachers',
      },
    },
    {
      path: '/monitor/teachers/:id/edit',
      name: 'monitor-teacher-edit',
      component: () => import('../views/staff/TeacherFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'staff.editTeacher',
        backTo: '/monitor/teachers',
        helpKey: 'teachers',
      },
    },
    {
      path: '/monitor/teachers/:teacherId/availability',
      name: 'monitor-teacher-availability',
      component: TeacherWeeklyAvailabilityView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'staff.weeklyTemplateTitle',
        backTo: '/monitor/teachers',
        helpKey: 'scheduling-availability',
      },
    },
    {
      path: '/admin/classes',
      name: 'admin-classes',
      component: ClassManagementView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'classes.pageTitle',
        backTo: '/admin/ops-todos',
        helpKey: 'classes',
      },
    },
    {
      path: '/admin/classes/new',
      name: 'admin-class-create',
      component: () => import('../views/classes/ClassFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'classes.createBtn',
        backTo: '/admin/classes',
        helpKey: 'classes',
      },
    },
    {
      path: '/admin/classes/:id/edit',
      name: 'admin-class-edit',
      component: () => import('../views/classes/ClassFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'classes.editBtn',
        backTo: '/admin/classes',
        helpKey: 'classes',
      },
    },
    {
      path: '/admin/classes/:id',
      name: 'admin-class-detail',
      component: () => import('../views/classes/ClassDetailView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'classes.detailTitle',
        backTo: '/admin/classes',
        helpKey: 'classes',
      },
    },
    {
      path: '/monitor/classes',
      name: 'monitor-classes',
      component: ClassManagementView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'classes.pageTitle',
        backTo: '/monitor/ops-todos',
        helpKey: 'classes',
      },
    },
    {
      path: '/monitor/classes/new',
      name: 'monitor-class-create',
      component: () => import('../views/classes/ClassFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'classes.createBtn',
        backTo: '/monitor/classes',
        helpKey: 'classes',
      },
    },
    {
      path: '/monitor/classes/:id/edit',
      name: 'monitor-class-edit',
      component: () => import('../views/classes/ClassFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'classes.editBtn',
        backTo: '/monitor/classes',
        helpKey: 'classes',
      },
    },
    {
      path: '/monitor/classes/:id',
      name: 'monitor-class-detail',
      component: () => import('../views/classes/ClassDetailView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'classes.detailTitle',
        backTo: '/monitor/classes',
        helpKey: 'classes',
      },
    },
    {
      path: '/admin/coursewares',
      name: 'admin-coursewares',
      component: CoursewareLibraryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'courseware.pageTitle',
        backTo: '/admin/ops-todos',
        helpKey: 'coursewares',
      },
    },
    {
      path: '/admin/coursewares/new',
      name: 'admin-courseware-create',
      component: () => import('../views/courseware/CoursewareFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'courseware.createBtn',
        backTo: '/admin/coursewares',
        helpKey: 'coursewares',
      },
    },
    {
      path: '/admin/coursewares/:id/edit',
      name: 'admin-courseware-edit',
      component: () => import('../views/courseware/CoursewareFormView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'courseware.editBtn',
        backTo: '/admin/coursewares',
        helpKey: 'coursewares',
      },
    },
    {
      path: '/admin/coursewares/:id/levels',
      name: 'admin-courseware-levels',
      component: () => import('../views/courseware/CoursewareLevelsView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'courseware.levelsTitle',
        backTo: '/admin/coursewares',
        helpKey: 'coursewares',
      },
    },
    {
      path: '/teacher/coursewares',
      name: 'teacher-coursewares',
      component: CoursewareLibraryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'workbench',
        titleKey: 'courseware.pageTitle',
        backTo: '/teacher/home',
        helpKey: 'coursewares',
      },
    },
    {
      path: '/teacher/availability',
      name: 'teacher-availability',
      component: TeacherWeeklyAvailabilityView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'workbench',
        titleKey: 'staff.teacherAvailabilityTitle',
        backTo: '/teacher/home',
        helpKey: 'scheduling-availability',
      },
    },
    {
      path: '/teacher/card',
      name: 'teacher-card',
      component: TeacherCardView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        titleKey: 'staff.teacherCardTitle',
        backTo: '/teacher/home',
        helpKey: 'teachers',
      },
    },
    {
      path: '/parent/teachers',
      name: 'parent-teachers',
      component: TeacherDirectoryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        requiresParentBrowseUnlocked: true,
        activeTab: 'assets',
        titleKey: 'staff.teacherDirectoryTitle',
        helpKey: 'teachers',
      },
    },
    {
      path: '/notifications',
      name: 'notifications',
      component: NotificationsView,
      meta: {
        requiresAuth: true,
        titleKey: 'notificationsCenter.pageTitle',
        backTo: '/',
      },
    },
    {
      path: '/admin/orders',
      name: 'admin-orders',
      component: OrdersView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'orders.pageTitle',
        backTo: '/admin/ops-todos',
        helpKey: 'orders',
      },
    },
    {
      path: '/admin/orders/new',
      name: 'admin-order-create',
      component: () => import('../views/orders/OrderCreateView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'orders.createSheetTitle',
        backTo: '/admin/orders',
        helpKey: 'orders',
      },
    },
    {
      path: '/admin/orders/transfer',
      name: 'admin-order-transfer',
      component: () => import('../views/orders/OrderTransferView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'orders.transferSheetTitle',
        backTo: '/admin/orders',
        helpKey: 'orders',
      },
    },
    {
      path: '/admin/orders/:id/edit',
      name: 'admin-order-edit',
      component: () => import('../views/orders/OrderCreateView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'orders.editOrderTitle',
        backTo: '/admin/orders',
        helpKey: 'orders',
      },
    },
    {
      path: '/monitor/orders',
      name: 'monitor-orders',
      component: OrdersView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'orders.pageTitle',
        backTo: '/monitor/ops-todos',
        helpKey: 'orders',
      },
    },
    {
      path: '/monitor/orders/new',
      name: 'monitor-order-create',
      component: () => import('../views/orders/OrderCreateView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'orders.createSheetTitle',
        backTo: '/monitor/orders',
        helpKey: 'orders',
      },
    },
    {
      path: '/monitor/orders/transfer',
      name: 'monitor-order-transfer',
      component: () => import('../views/orders/OrderTransferView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'orders.transferSheetTitle',
        backTo: '/monitor/orders',
        helpKey: 'orders',
      },
    },
    {
      path: '/monitor/orders/:id/edit',
      name: 'monitor-order-edit',
      component: () => import('../views/orders/OrderCreateView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'orders.editOrderTitle',
        backTo: '/monitor/orders',
        helpKey: 'orders',
      },
    },
    {
      path: '/parent/orders',
      name: 'parent-orders',
      component: OrdersView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'profile',
        titleKey: 'orders.pageTitle',
        backTo: '/profile',
        helpKey: 'orders',
      },
    },
    {
      path: '/orders/:id',
      name: 'order-detail',
      component: OrderDetailView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor', 'parent'],
        activeTab: 'workbench',
        titleKey: 'orders.detailTitle',
        backTo: '/',
        helpKey: 'orders',
      },
    },
    {
      path: '/deductions/:id',
      name: 'deduction-detail',
      component: () => import('../views/orders/DeductionDetailView.vue'),
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor'],
        activeTab: 'workbench',
        titleKey: 'deductions.detailTitle',
        backTo: '/admin/deductions',
        helpKey: 'orders',
      },
    },
    {
      path: '/admin/deductions',
      name: 'admin-deductions',
      component: CreditDeductionsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'deductions.pageTitle',
        backTo: '/admin/ops-todos',
        helpKey: 'orders',
      },
    },
    {
      path: '/monitor/deductions',
      name: 'monitor-deductions',
      component: CreditDeductionsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'deductions.pageTitle',
        backTo: '/monitor/ops-todos',
        helpKey: 'orders',
      },
    },
    {
      path: '/calendar',
      name: 'calendar',
      component: CalendarView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor', 'teacher', 'parent'],
        activeTab: 'schedule',
        titleKey: 'calendar.pageTitle',
        helpKey: 'calendar',
      },
    },
    {
      path: '/dispatch/today',
      name: 'today-dispatch',
      component: TodayDispatchView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor'],
        activeTab: 'workbench',
        titleKey: 'dispatch.pageTitle',
        backTo: '/',
        helpKey: 'attendance-dispatch',
      },
    },
    {
      path: '/scheduling/availability',
      name: 'scheduling-availability',
      component: AvailabilityBoardView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor', 'parent'],
        requiresParentBrowseUnlocked: true,
        activeTab: 'workbench',
        titleKey: 'scheduling.boardTitle',
        backTo: '/',
        helpKey: 'scheduling-availability',
      },
    },
    {
      path: '/admin/operation-records',
      name: 'admin-operation-records',
      component: OperationRecordsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'm3b.operationRecordsTitle',
        backTo: '/admin/ops-todos',
        helpKey: 'attendance-dispatch',
      },
    },
    {
      path: '/monitor/operation-records',
      name: 'monitor-operation-records',
      component: OperationRecordsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'm3b.operationRecordsTitle',
        backTo: '/monitor/ops-todos',
        helpKey: 'attendance-dispatch',
      },
    },
    {
      path: '/teacher/teaching-history',
      name: 'teacher-teaching-history',
      component: TeachingHistoryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'home',
        titleKey: 'm3b.teachingHistoryTitle',
        backTo: '/teacher/home',
        helpKey: 'attendance-dispatch',
      },
    },
    {
      path: '/admin/reports',
      name: 'admin-reports',
      component: AdminReportsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'workbench',
        titleKey: 'reports.titleAdmin',
        backTo: '/admin/ops-todos',
        helpKey: 'operations-reports',
      },
    },
    {
      path: '/monitor/reports',
      name: 'monitor-reports',
      component: MonitorReportsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['monitor'],
        activeTab: 'workbench',
        titleKey: 'reports.titleAdmin',
        backTo: '/monitor/ops-todos',
        helpKey: 'operations-reports',
      },
    },
    {
      path: '/teacher/reports',
      name: 'teacher-reports',
      component: TeacherReportsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'profile',
        titleKey: 'reports.titleTeacher',
        backTo: '/profile',
        helpKey: 'operations-reports',
      },
    },
    {
      path: '/finance/transfer-orders',
      name: 'finance-transfer-orders',
      component: TransferOrdersView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor'],
        activeTab: 'workbench',
        titleKey: 'm5.transferOrdersTitle',
        backTo: '/',
        helpKey: 'transfer-orders',
      },
    },
    {
      path: '/finance/transfer-orders/:id',
      name: 'finance-transfer-order-detail',
      component: TransferOrderDetailView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor'],
        activeTab: 'workbench',
        titleKey: 'm5.transferOrderDetailTitle',
        backTo: '/finance/transfer-orders',
        helpKey: 'transfer-orders',
      },
    },
    {
      path: '/finance/salary-reports',
      name: 'finance-salary-reports',
      component: SalaryReportsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'teacher'],
        activeTab: 'workbench',
        titleKey: 'm5.salaryReportsTitle',
        backTo: '/',
        helpKey: 'salary-reports',
      },
    },
    {
      path: '/finance/salary-reports/:id',
      name: 'finance-salary-report-detail',
      component: SalaryReportDetailView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'teacher'],
        activeTab: 'workbench',
        titleKey: 'm5.salaryReportDetailTitle',
        backTo: '/finance/salary-reports',
        helpKey: 'salary-reports',
      },
    },
    {
      path: '/policies',
      name: 'policies',
      component: PoliciesView,
      meta: {
        public: true,
        titleKey: 'policies.pageTitle',
        backTo: '/',
      },
    },
    {
      path: '/policies/:key',
      name: 'policy-detail',
      component: PolicyDetailView,
      meta: {
        public: true,
        titleKey: 'policies.pageTitle',
        backTo: '/policies',
      },
    },
  ],
});

router.beforeEach(async (to, from, next) => {
  await authBeforeEach(to, from, next);
});

export default router;

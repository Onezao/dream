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
import ParentHomeView from '../views/workspace/ParentHomeView.vue';
import TeacherHomeView from '../views/workspace/TeacherHomeView.vue';
import MonitorHomeView from '../views/workspace/MonitorHomeView.vue';
import AdminHomeView from '../views/workspace/AdminHomeView.vue';
import OpsTodosView from '../views/workspace/OpsTodosView.vue';
import ParentAssetsView from '../views/workspace/ParentAssetsView.vue';
import PoliciesView from '../views/workspace/PoliciesView.vue';
import WorkspaceScheduleView from '../views/workspace/WorkspaceScheduleView.vue';
import StudentListView from '../views/students/StudentListView.vue';
import TeacherDirectoryView from '../views/staff/TeacherDirectoryView.vue';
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
      path: '/parent/home',
      name: 'parent-home',
      component: ParentHomeView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'home',
        titleKey: 'workspace.parent',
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
      },
    },
    {
      path: '/admin/price-tiers',
      name: 'admin-price-tiers',
      component: PriceTierSettingsView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin'],
        activeTab: 'profile',
        titleKey: 'staff.priceTierTitle',
        backTo: '/profile',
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
      },
    },
    {
      path: '/teacher/availability',
      name: 'teacher-availability',
      component: TeacherDirectoryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['teacher'],
        activeTab: 'workbench',
        titleKey: 'staff.teacherAvailabilityTitle',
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
      },
    },
    {
      path: '/parent/teachers',
      name: 'parent-teachers',
      component: TeacherDirectoryView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['parent'],
        activeTab: 'assets',
        titleKey: 'staff.teacherDirectoryTitle',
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
      },
    },
    {
      path: '/scheduling/availability',
      name: 'scheduling-availability',
      component: AvailabilityBoardView,
      meta: {
        requiresAuth: true,
        allowedRoles: ['admin', 'monitor', 'parent'],
        activeTab: 'workbench',
        titleKey: 'scheduling.boardTitle',
        backTo: '/',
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
  ],
});

router.beforeEach(async (to, from, next) => {
  await authBeforeEach(to, from, next);
});

export default router;

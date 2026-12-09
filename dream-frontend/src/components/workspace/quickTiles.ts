/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { OpsBadgesDto } from '../../api/badges';

export interface QuickTileItem {
  id: string;
  icon: string;
  labelKey: string;
  to: string;
  badgeKey?: keyof OpsBadgesDto;
}

export interface QuickTileRow {
  key: string;
  items: QuickTileItem[];
}

export interface PartitionedQuickTileRow extends QuickTileRow {
  partitionLabelKey: string;
  titleKey: string;
}

export type OpsQuickRole = 'admin' | 'monitor';

export function buildFamilyQuickTiles(): QuickTileItem[] {
  return [
    {
      id: 'bookTemp',
      icon: 'add-circle',
      labelKey: 'home.quick.bookTemp',
      to: '/parent/teachers',
    },
    {
      id: 'myChildren',
      icon: 'user',
      labelKey: 'home.quick.myChildren',
      to: '/parent/students',
    },
    {
      id: 'courseware',
      icon: 'book-open',
      labelKey: 'home.quick.courseware',
      // TODO: replace with the dedicated parent courseware page when it exists.
      to: '/parent/students',
    },
    {
      id: 'orders',
      icon: 'creditcard',
      labelKey: 'home.quick.orders',
      to: '/parent/orders',
    },
  ];
}

export function buildFamilyQuickRow(): PartitionedQuickTileRow {
  return {
    key: 'family-children',
    partitionLabelKey: 'home.partitions.family',
    titleKey: 'home.partitions.myChildren',
    items: buildFamilyQuickTiles(),
  };
}

export function buildOpsQuickRows(role: OpsQuickRole): QuickTileRow[] {
  if (role === 'admin') {
    return [
      {
        key: 'objects',
        items: [
          {
            id: 'allStudents',
            icon: 'user',
            labelKey: 'home.ops.allStudents',
            to: '/admin/students',
          },
          {
            id: 'allTeachers',
            icon: 'user-circle',
            labelKey: 'home.ops.allTeachers',
            to: '/admin/teachers',
          },
          {
            id: 'todayDispatch',
            icon: 'time',
            labelKey: 'home.quick.todayDispatch',
            to: '/dispatch/today',
            badgeKey: 'dailyDispatch',
          },
          {
            id: 'transferAudit',
            icon: 'wallet',
            labelKey: 'home.ops.transferAudit',
            to: '/finance/transfer-orders',
            badgeKey: 'adminTransferAudit',
          },
        ],
      },
      {
        key: 'academic',
        items: [
          {
            id: 'activeClasses',
            icon: 'usergroup',
            labelKey: 'home.ops.activeClasses',
            // TODO: pass an active-status query once the class list supports it.
            to: '/admin/classes',
          },
          {
            id: 'renewal',
            icon: 'cart',
            labelKey: 'home.quick.renewal',
            to: '/admin/orders',
            badgeKey: 'courseOrders',
          },
          {
            id: 'refunds',
            icon: 'rollback',
            labelKey: 'deductions.title',
            to: '/admin/deductions',
            badgeKey: 'refundOrders',
          },
          {
            id: 'operationRecords',
            icon: 'history',
            labelKey: 'home.quick.operationRecords',
            to: '/admin/operation-records',
          },
        ],
      },
      {
        key: 'tools',
        items: [
          {
            id: 'scheduling',
            icon: 'calendar',
            labelKey: 'home.quick.scheduling',
            to: '/scheduling/availability',
          },
          {
            id: 'platformDirect',
            icon: 'creditcard',
            labelKey: 'home.ops.platformDirect',
            // TODO: replace with a dedicated platform-direct collection view.
            to: '/admin/orders?create=1',
          },
          {
            id: 'payroll',
            icon: 'money',
            labelKey: 'home.quick.payroll',
            to: '/finance/salary-reports',
            badgeKey: 'weeklySettlements',
          },
          {
            id: 'abnormalRollback',
            icon: 'error-circle',
            labelKey: 'home.quick.abnormalRollback',
            // TODO: replace with the all-school anomaly dashboard.
            to: '/dispatch/today?onlyAnomaly=true',
            badgeKey: 'abnormalRollback',
          },
        ],
      },
    ];
  }

  return [
    {
      key: 'objects',
      items: [
        {
          id: 'managedStudents',
          icon: 'user',
          labelKey: 'home.ops.managedStudents',
          to: '/monitor/students',
        },
        {
          id: 'managedTeachers',
          icon: 'user-circle',
          labelKey: 'home.quick.teachers',
          to: '/monitor/teachers',
        },
        {
          id: 'todayDispatch',
          icon: 'time',
          labelKey: 'home.quick.todayDispatch',
          to: '/dispatch/today',
          badgeKey: 'dailyDispatch',
        },
        {
          id: 'transferBills',
          icon: 'wallet',
          labelKey: 'home.ops.transferBills',
          to: '/finance/transfer-orders',
          badgeKey: 'monitorTransferSubmit',
        },
      ],
    },
    {
      key: 'academic',
      items: [
        {
          id: 'managedClasses',
          icon: 'usergroup',
          labelKey: 'home.ops.managedClasses',
          to: '/monitor/classes',
        },
        {
          id: 'renewal',
          icon: 'cart',
          labelKey: 'home.quick.renewal',
          to: '/monitor/orders',
          badgeKey: 'courseOrders',
        },
        {
          id: 'refunds',
          icon: 'rollback',
          labelKey: 'deductions.title',
          to: '/monitor/deductions',
          badgeKey: 'refundOrders',
        },
        {
          id: 'operationRecords',
          icon: 'history',
          labelKey: 'home.quick.operationRecords',
          to: '/monitor/operation-records',
        },
      ],
    },
  ];
}

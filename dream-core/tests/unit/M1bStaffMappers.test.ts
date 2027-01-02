/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService } from '@topeetop/shared-core';
import {
  PriceTierMapper,
  TeacherPriceScheduleMapper,
  TeacherWeeklyTemplateMapper,
  StaffStatusLogMapper,
  TeacherProfileMapper,
  MonitorProfileMapper,
  TimeslotMapper,
} from '../../src/db/index.js';
import type {
  MonitorProfileRow,
  TeacherProfileRow,
  TeacherProfileWithDetailsRow,
} from '../../src/types/teacherProfile.types.js';

function createMockClient(): { client: PoolClient; queryMock: jest.Mock } {
  const queryMock = jest.fn();
  const client = {
    query: queryMock,
    release: jest.fn(),
  } as unknown as PoolClient;
  return { client, queryMock };
}

function buildTeacherRow(overrides: Partial<TeacherProfileRow> = {}): TeacherProfileRow {
  return {
    id: 'tp0000000001',
    account_id: 'accTeacher01',
    status: 'ACTIVE',
    display_name: 'Emma Johnson',
    monitor_profile_id: 'mp0000000001',
    nationality_timezone: 'America/New_York',
    current_price_tier_id: 'prtDev000018',
    intro_zh: 'Experienced ESL teacher',
    intro_en: 'Experienced ESL teacher',
    photo_key: 'dream/teachers/photos/2026/12/01/emma.webp',
    avatar_crop_key: 'dream/teachers/photos/2026/12/01/emma_crop.webp',
    avatar_crop_source_key: 'dream/teachers/photos/2026/12/01/emma.webp',
    gallery_photos: [{ key: 'dream/teachers/photos/2026/12/01/emma.webp', sortOrder: 1 }],
    video_key: null,
    classin_qr_key: null,
    resignation_date: null,
    resignation_set_by: null,
    resignation_set_at: null,
    resigned_at: null,
    reactivated_at: null,
    reactivate_count: 0,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

function buildMonitorRow(overrides: Partial<MonitorProfileRow> = {}): MonitorProfileRow {
  return {
    id: 'mp0000000001',
    account_id: 'accMonitor01',
    status: 'ACTIVE',
    display_name: 'Sarah Monitor',
    phone: '+8613800000001',
    wechat_qr_key: 'dream/monitors/qr/2026/12/01/sarah.png',
    appointed_by: 'adm000000001',
    appointed_at: '2026-12-01T00:00:00Z',
    handover_frozen_at: null,
    handover_expires_at: null,
    resigned_at: null,
    resigned_by: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

describe('M1B Staff Mappers (DI Unit Tests)', () => {
  let mockDb: jest.Mocked<DatabaseService>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = {
      executeQuery: jest.fn(),
      getOne: jest.fn(),
      executeTx: jest.fn(),
      healthCheck: jest.fn(),
      close: jest.fn(),
      getPool: jest.fn(),
    } as unknown as jest.Mocked<DatabaseService>;
  });

  // ===========================================================================
  // 1. PriceTierMapper
  // ===========================================================================
  describe('PriceTierMapper', () => {
    let mapper: PriceTierMapper;

    beforeEach(() => {
      mapper = new PriceTierMapper(mockDb);
    });

    it('listAll and listActive should query dream.price_tiers ordered by points ASC', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        {
          id: 'prtDev000016',
          points: 16,
          label_zh: '16积分',
          label_en: '16 Pts',
          status: 'ACTIVE',
          created_by: null,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          deleted_at: null,
        },
      ]);

      const all = await mapper.listAll();
      expect(all).toHaveLength(1);
      expect(all[0].points).toBe(16);
      expect(all[0].status).toBe('ACTIVE');
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('FROM dream.price_tiers');
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('ORDER BY points ASC');

      mockDb.executeQuery.mockResolvedValueOnce([]);
      await mapper.listActive();
      expect(mockDb.executeQuery.mock.calls[1][0]).toContain("status = 'ACTIVE'");
    });

    it('countActive, create, updateStatus, and softDelete should execute expected SQL', async () => {
      mockDb.getOne.mockResolvedValueOnce({ cnt: 3 });
      const cnt = await mapper.countActive();
      expect(cnt).toBe(3);

      mockDb.getOne.mockResolvedValueOnce({
        id: 'prt000000025',
        points: 25,
        icon: '🍬',
        label_zh: '25积分',
        label_en: '25 Pts',
        status: 'ACTIVE',
        created_by: 'adm000000001',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        deleted_at: null,
      });
      const created = await mapper.create({
        id: 'prt000000025',
        points: 25,
        icon: '🍬',
        labelZh: '25积分',
        labelEn: '25 Pts',
        createdBy: 'adm000000001',
      });
      expect(created.id).toBe('prt000000025');
      expect(created.points).toBe(25);
      expect(created.icon).toBe('🍬');
      expect(mockDb.getOne.mock.calls[1][0]).toContain('INSERT INTO dream.price_tiers');

      mockDb.getOne.mockResolvedValueOnce({
        id: 'prt000000025',
        points: 25,
        icon: '🍬',
        label_zh: '25积分',
        label_en: '25 Pts',
        status: 'DISABLED',
        created_by: 'adm000000001',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        deleted_at: null,
      });
      const updated = await mapper.updateStatus('prt000000025', 'DISABLED');
      expect(updated?.status).toBe('DISABLED');

      mockDb.executeQuery.mockResolvedValueOnce([{ id: 'prt000000025' }]);
      const deleted = await mapper.softDelete('prt000000025');
      expect(deleted).toBe(true);
    });
  });

  // ===========================================================================
  // 2. TeacherPriceScheduleMapper
  // ===========================================================================
  describe('TeacherPriceScheduleMapper', () => {
    let mapper: TeacherPriceScheduleMapper;

    beforeEach(() => {
      mapper = new TeacherPriceScheduleMapper(mockDb);
    });

    it('findPendingByTeacherId, createPending, cancelPending, findDuePendingSchedules, and markApplied should work', async () => {
      const scheduleRow = {
        id: 'tps000000001',
        teacher_profile_id: 'tp0000000001',
        from_price_tier_id: 'prtDev000016',
        to_price_tier_id: 'prtDev000021',
        effective_date: '2026-12-07',
        status: 'PENDING',
        created_by: 'adm000000001',
        applied_at: null,
        cancelled_at: null,
        cancelled_by: null,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
        deleted_at: null,
      };

      mockDb.getOne.mockResolvedValueOnce(scheduleRow);
      const pending = await mapper.findPendingByTeacherId('tp0000000001');
      expect(pending?.effectiveDate).toBe('2026-12-07');
      expect(mockDb.getOne.mock.calls[0][0]).toContain('FROM dream.teacher_price_schedules');
      expect(mockDb.getOne.mock.calls[0][0]).toContain("status = 'PENDING'");

      mockDb.getOne.mockResolvedValueOnce(scheduleRow);
      const created = await mapper.createPending({
        id: 'tps000000001',
        teacherProfileId: 'tp0000000001',
        fromPriceTierId: 'prtDev000016',
        toPriceTierId: 'prtDev000021',
        effectiveDate: '2026-12-07',
        createdBy: 'adm000000001',
      });
      expect(created.toPriceTierId).toBe('prtDev000021');

      mockDb.getOne.mockResolvedValueOnce({
        ...scheduleRow,
        status: 'CANCELLED_MANUAL',
        cancelled_at: '2026-12-02T00:00:00Z',
        cancelled_by: 'adm000000001',
      });
      const cancelled = await mapper.cancelPending(
        'tp0000000001',
        'CANCELLED_MANUAL',
        'adm000000001'
      );
      expect(cancelled?.status).toBe('CANCELLED_MANUAL');

      mockDb.executeQuery.mockResolvedValueOnce([scheduleRow]);
      const due = await mapper.findDuePendingSchedules('2026-12-07');
      expect(due).toHaveLength(1);
      expect(mockDb.executeQuery.mock.calls[0][0]).toContain('effective_date <= $1::date');

      mockDb.getOne.mockResolvedValueOnce({
        ...scheduleRow,
        status: 'APPLIED',
        applied_at: '2026-12-07T00:00:01Z',
      });
      const applied = await mapper.markApplied('tps000000001');
      expect(applied?.status).toBe('APPLIED');

      // node-postgres parses SQL DATE into local midnight Date; must not shift backward in UTC+8
      mockDb.getOne.mockResolvedValueOnce({
        ...scheduleRow,
        effective_date: new Date(2026, 11, 7),
      });
      const localMidnightRow = await mapper.findPendingByTeacherId('tp0000000001');
      expect(localMidnightRow?.effectiveDate).toBe('2026-12-07');

      mockDb.getOne.mockResolvedValueOnce({
        ...scheduleRow,
        effective_date: new Date('2026-12-07T00:00:00.000Z'),
      });
      const utcMidnightRow = await mapper.findPendingByTeacherId('tp0000000001');
      expect(utcMidnightRow?.effectiveDate).toBe('2026-12-07');
    });
  });

  // ===========================================================================
  // 3. TimeslotMapper fixed-price recipient query
  // ===========================================================================
  describe('TimeslotMapper (price-change recipients)', () => {
    it('lists distinct parent account IDs for fixed 1v1 lessons in [from, toExclusive)', async () => {
      const mapper = new TimeslotMapper(mockDb);
      mockDb.executeQuery.mockResolvedValueOnce([
        { account_id: 'accParent001' },
        { account_id: 'accParent002' },
      ]);

      const accountIds = await mapper.listFixedLessonParentAccountIdsByTeacher(
        'tp0000000001',
        '2026-11-30',
        '2026-12-28'
      );

      expect(accountIds).toEqual(['accParent001', 'accParent002']);
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain('SELECT DISTINCT sp.account_id');
      expect(sql).toContain('JOIN dream.student_profiles sp');
      expect(sql).toContain("ts.slot_kind = 'ONE_ON_ONE'");
      expect(sql).toContain("ts.schedule_kind = 'FIXED'");
      expect(sql).toContain("ts.status IN ('SCHEDULED', 'COMPLETED')");
      expect(sql).toContain('ts.original_teacher_id = $1 OR ts.current_teacher_id = $1');
      expect(sql).toContain('ts.lesson_date >= $2::date');
      expect(sql).toContain('ts.lesson_date < $3::date');
      expect(sql).toContain('sp.account_id IS NOT NULL');
      expect(params).toEqual(['tp0000000001', '2026-11-30', '2026-12-28']);
    });
  });

  // ===========================================================================
  // 4. TeacherWeeklyTemplateMapper
  // ===========================================================================
  describe('TeacherWeeklyTemplateMapper', () => {
    let mapper: TeacherWeeklyTemplateMapper;

    beforeEach(() => {
      mapper = new TeacherWeeklyTemplateMapper(mockDb);
    });

    it('findByTeacherId and upsertOptimistic should handle version match and conflict', async () => {
      const slots = {
        '1': ['09:00', '09:30'],
        '2': [],
        '3': ['19:00'],
        '4': [],
        '5': [],
        '6': ['10:00'],
        '7': [],
      };

      mockDb.getOne.mockResolvedValueOnce({
        id: 'twt000000001',
        teacher_profile_id: 'tp0000000001',
        slots_by_day: slots,
        version: 1,
        updated_by: 'accTeacher01',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      });

      const found = await mapper.findByTeacherId('tp0000000001');
      expect(found?.version).toBe(1);
      expect(found?.slotsByDay['1']).toEqual(['09:00', '09:30']);

      mockDb.getOne.mockResolvedValueOnce({
        id: 'twt000000001',
        teacher_profile_id: 'tp0000000001',
        slots_by_day: slots,
        version: 2,
        updated_by: 'accTeacher01',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T01:00:00Z',
      });

      const updated = await mapper.upsertOptimistic(
        'tp0000000001',
        slots,
        1,
        'accTeacher01'
      );
      expect(updated?.version).toBe(2);
      const [sql, params] = mockDb.getOne.mock.calls[1];
      expect(sql).toContain('ON CONFLICT (teacher_profile_id) DO UPDATE');
      expect(sql).toContain('WHERE dream.teacher_weekly_templates.version = $5');
      expect(params?.[4]).toBe(1);

      // Optimistic conflict returns null
      mockDb.getOne.mockResolvedValueOnce(null);
      const conflict = await mapper.upsertOptimistic(
        'tp0000000001',
        slots,
        1,
        'accTeacher01'
      );
      expect(conflict).toBeNull();
    });
  });

  // ===========================================================================
  // 4. StaffStatusLogMapper
  // ===========================================================================
  describe('StaffStatusLogMapper', () => {
    let mapper: StaffStatusLogMapper;

    beforeEach(() => {
      mapper = new StaffStatusLogMapper(mockDb);
    });

    it('append and listByEntity should write and read from dream.staff_status_logs', async () => {
      const logRow = {
        id: 'ssl000000001',
        entity_type: 'TEACHER',
        entity_id: 'tp0000000001',
        from_status: 'ACTIVE',
        to_status: 'RESIGNING',
        trigger_source: 'ADMIN_RESIGN_SCHEDULE',
        actor_account_id: 'adm000000001',
        reason: 'Personal reasons',
        metadata: { resignationDate: '2026-12-31' },
        trace_id: 'trace-123',
        created_at: '2026-12-01T00:00:00Z',
      };

      mockDb.getOne.mockResolvedValueOnce(logRow);
      const appended = await mapper.append({
        id: 'ssl000000001',
        entityType: 'TEACHER',
        entityId: 'tp0000000001',
        fromStatus: 'ACTIVE',
        toStatus: 'RESIGNING',
        triggerSource: 'ADMIN_RESIGN_SCHEDULE',
        actorAccountId: 'adm000000001',
        reason: 'Personal reasons',
        metadata: { resignationDate: '2026-12-31' },
        traceId: 'trace-123',
      });
      expect(appended.entityType).toBe('TEACHER');
      expect(appended.metadata).toEqual({ resignationDate: '2026-12-31' });
      expect(mockDb.getOne.mock.calls[0][0]).toContain('INSERT INTO dream.staff_status_logs');

      mockDb.executeQuery.mockResolvedValueOnce([logRow]);
      const logs = await mapper.listByEntity('TEACHER', 'tp0000000001');
      expect(logs).toHaveLength(1);
      const [listSql, listParams] = mockDb.executeQuery.mock.calls[0];
      expect(listSql).toContain('FROM dream.staff_status_logs');
      expect(listSql).toContain('ORDER BY created_at DESC, id DESC');
      expect(listParams).toEqual(['TEACHER', 'tp0000000001', 20]);
    });
  });

  // ===========================================================================
  // 5. TeacherProfileMapper (M1B Upgrades)
  // ===========================================================================
  describe('TeacherProfileMapper (M1B)', () => {
    let mapper: TeacherProfileMapper;

    beforeEach(() => {
      mapper = new TeacherProfileMapper(mockDb);
    });

    it('findPublicList should filter status IN (ACTIVE, RESIGNING) and never include RESIGNED or V0 columns', async () => {
      const publicRow: TeacherProfileWithDetailsRow = {
        ...buildTeacherRow({ status: 'RESIGNING', resignation_date: '2026-12-31' }),
        monitor_display_name: 'Sarah Monitor',
        price_tier_points: 18,
        price_tier_label_zh: '18积分',
        price_tier_label_en: '18 Pts',
      };
      mockDb.executeQuery.mockResolvedValueOnce([publicRow]);

      const list = await mapper.findPublicList('2026-12-14', { priceTierId: 'prtDev000018' });
      expect(list).toHaveLength(1);
      expect(list[0].status).toBe('RESIGNING');
      expect(list[0].currentPriceTierId).toBe('prtDev000018');
      expect(list[0].priceTierPoints).toBe(18);
      expect(list[0].resignationDate).toBe('2026-12-31');

      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain("tp.status IN ('ACTIVE', 'RESIGNING')");
      expect(sql).toContain(
        "NOT (tp.status = 'RESIGNING' AND tp.resignation_date IS NOT NULL AND tp.resignation_date <= $1::date)"
      );
      expect(sql).toContain('tp.current_price_tier_id = $2');
      expect(sql).not.toContain('teacher_levels');
      expect(sql).not.toContain('skill_course_type_ids');
      expect(params).toEqual(['2026-12-14', 'prtDev000018']);
    });

    it('findPublicList excludes RESIGNING teachers whose resignation date is today (UTC+8)', async () => {
      const dueTodayRow: TeacherProfileWithDetailsRow = {
        ...buildTeacherRow({ status: 'RESIGNING', resignation_date: '2026-12-14' }),
        monitor_display_name: 'Sarah Monitor',
        price_tier_points: 18,
        price_tier_label_zh: '18积分',
        price_tier_label_en: '18 Pts',
      };
      mockDb.executeQuery.mockResolvedValueOnce([dueTodayRow]);

      const list = await mapper.findPublicList('2026-12-14');
      expect(list).toHaveLength(0);
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain(
        "NOT (tp.status = 'RESIGNING' AND tp.resignation_date IS NOT NULL AND tp.resignation_date <= $1::date)"
      );
      expect(params).toEqual(['2026-12-14']);
    });

    it('findResigningDueByDate should query RESIGNING teachers with resignation_date <= todayUtc8Date', async () => {
      mockDb.executeQuery.mockResolvedValueOnce([
        buildTeacherRow({ status: 'RESIGNING', resignation_date: '2026-12-01' }),
      ]);

      const due = await mapper.findResigningDueByDate('2026-12-01');
      expect(due).toHaveLength(1);
      expect(due[0].resignationDate).toBe('2026-12-01');
      const [sql, params] = mockDb.executeQuery.mock.calls[0];
      expect(sql).toContain("WHERE status = 'RESIGNING'");
      expect(sql).toContain('resignation_date <= $1::date');
      expect(params).toEqual(['2026-12-01']);
    });

    it('findByIdForUpdate and reassignTeachersToMonitor should use client and FOR UPDATE', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [buildTeacherRow()] });

      const locked = await mapper.findByIdForUpdate('tp0000000001', client);
      expect(locked?.id).toBe('tp0000000001');
      expect(queryMock.mock.calls[0][0]).toContain('FOR UPDATE');

      queryMock.mockResolvedValueOnce({
        rows: [buildTeacherRow({ monitor_profile_id: 'mp0000000002' })],
      });
      const reassigned = await mapper.reassignTeachersToMonitor(
        'mp0000000001',
        'mp0000000002',
        client
      );
      expect(reassigned).toHaveLength(1);
      expect(reassigned[0].monitorProfileId).toBe('mp0000000002');
    });

    it('activateFromInactive and softDeleteInactive strictly guard status = INACTIVE', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [buildTeacherRow({ status: 'ACTIVE' })] });
      const activated = await mapper.activateFromInactive('tp0000000001', client);
      expect(activated?.status).toBe('ACTIVE');
      expect(queryMock.mock.calls[0][0]).toContain("status = 'ACTIVE'");
      expect(queryMock.mock.calls[0][0]).toContain("AND status = 'INACTIVE'");

      queryMock.mockResolvedValueOnce({ rows: [{ id: 'tp0000000001' }] });
      const deleted = await mapper.softDeleteInactive('tp0000000001', client);
      expect(deleted).toBe(true);
      expect(queryMock.mock.calls[1][0]).toContain('deleted_at = NOW()');
      expect(queryMock.mock.calls[1][0]).toContain("AND status = 'INACTIVE'");
    });
  });

  // ===========================================================================
  // 6. MonitorProfileMapper (M1B Upgrades)
  // ===========================================================================
  describe('MonitorProfileMapper (M1B)', () => {
    let mapper: MonitorProfileMapper;

    beforeEach(() => {
      mapper = new MonitorProfileMapper(mockDb);
    });

    it('create, findByIdForUpdate, and update should map new M1B lifecycle columns', async () => {
      mockDb.getOne.mockResolvedValueOnce(buildMonitorRow());
      const created = await mapper.create({
        id: 'mp0000000001',
        accountId: 'accMonitor01',
        displayName: 'Sarah Monitor',
        wechatQrKey: 'dream/monitors/qr/2026/12/01/sarah.png',
        appointedBy: 'adm000000001',
      });
      expect(created.wechatQrKey).toBe('dream/monitors/qr/2026/12/01/sarah.png');
      expect(created.appointedBy).toBe('adm000000001');
      expect(created.isPlatformDirect).toBe(false);
      expect(mockDb.getOne.mock.calls[0][0]).toContain('is_platform_direct');
      expect(mockDb.getOne.mock.calls[0][1]?.[8]).toBe(false);

      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({ rows: [buildMonitorRow()] });
      const locked = await mapper.findByIdForUpdate('mp0000000001', client);
      expect(locked?.id).toBe('mp0000000001');
      expect(queryMock.mock.calls[0][0]).toContain('FOR UPDATE');

      mockDb.getOne.mockResolvedValueOnce(
        buildMonitorRow({
          status: 'HANDOVER_FROZEN',
          handover_frozen_at: '2026-12-01T10:00:00Z',
          handover_expires_at: '2026-12-15T10:00:00Z',
        })
      );
      const frozen = await mapper.update('mp0000000001', {
        status: 'HANDOVER_FROZEN',
        handoverFrozenAt: '2026-12-01T10:00:00Z',
        handoverExpiresAt: '2026-12-15T10:00:00Z',
      });
      expect(frozen?.status).toBe('HANDOVER_FROZEN');
      expect(frozen?.handoverFrozenAt).toBeInstanceOf(Date);
      expect(frozen?.handoverExpiresAt).toBeInstanceOf(Date);
    });

    it('update persists re-appointment columns appointedBy and appointedAt', async () => {
      const { client, queryMock } = createMockClient();
      queryMock.mockResolvedValueOnce({
        rows: [
          buildMonitorRow({
            status: 'ACTIVE',
            display_name: 'Sarah Rehired',
            appointed_by: 'adm000000002',
            appointed_at: '2026-12-14T00:00:00Z',
            resigned_at: null,
            resigned_by: null,
          }),
        ],
      });

      const updated = await mapper.update(
        'mp0000000001',
        {
          status: 'ACTIVE',
          displayName: 'Sarah Rehired',
          appointedBy: 'adm000000002',
          appointedAt: '2026-12-14T00:00:00Z',
          resignedAt: null,
          resignedBy: null,
        },
        client
      );

      const [sql, params] = queryMock.mock.calls[0];
      expect(sql).toContain('appointed_by = $');
      expect(sql).toContain('appointed_at = $');
      expect(params).toEqual([
        'mp0000000001',
        'ACTIVE',
        'Sarah Rehired',
        'adm000000002',
        '2026-12-14T00:00:00Z',
        null,
        null,
      ]);
      expect(updated?.appointedBy).toBe('adm000000002');
      expect(updated?.appointedAt).toBeInstanceOf(Date);
      expect(updated?.displayName).toBe('Sarah Rehired');
    });

    it('findPlatformDirect filters is_platform_direct = TRUE and listAll orders platform direct first', async () => {
      mockDb.getOne.mockResolvedValueOnce(
        buildMonitorRow({ id: 'monPlat00001', is_platform_direct: true })
      );
      const platformDirect = await mapper.findPlatformDirect();
      expect(platformDirect?.id).toBe('monPlat00001');
      expect(platformDirect?.isPlatformDirect).toBe(true);
      const [platSql] = mockDb.getOne.mock.calls[0];
      expect(platSql).toContain(
        "WHERE is_platform_direct = TRUE AND status = 'ACTIVE' AND deleted_at IS NULL"
      );

      mockDb.executeQuery.mockResolvedValueOnce([
        buildMonitorRow({ id: 'monPlat00001', is_platform_direct: true }),
        buildMonitorRow({ id: 'mp0000000002' }),
      ]);
      const all = await mapper.listAll();
      expect(all.map((m) => m.isPlatformDirect)).toEqual([true, false]);
      const [listSql] = mockDb.executeQuery.mock.calls[0];
      expect(listSql).toContain('ORDER BY is_platform_direct DESC, created_at ASC');
    });
  });
});

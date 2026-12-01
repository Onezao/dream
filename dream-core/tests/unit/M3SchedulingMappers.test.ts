/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { DatabaseService } from '@topeetop/shared-core';
import type { PoolClient } from 'pg';
import {
  ScheduleBatchTaskMapper,
  SlotOverrideMapper,
  TeacherSlotOccupancyMapper,
  TimeslotMapper,
} from '../../src/db/index.js';

function createMockClient(rows: unknown[] = []) {
  return {
    query: jest.fn().mockResolvedValue({ rows }),
  } as unknown as PoolClient & { query: jest.Mock };
}

function createMockDb(rows: unknown[] = []) {
  return {
    executeQuery: jest.fn().mockResolvedValue(rows),
    getOne: jest.fn().mockResolvedValue(rows[0] ?? null),
  } as unknown as DatabaseService & { executeQuery: jest.Mock; getOne: jest.Mock };
}

describe('M3A & M3D Mappers (DI White-Box)', () => {
  it('TimeslotMapper queries dream.timeslots for teacher week, student 1v1, and group lessons', async () => {
    const mockDb = createMockDb([]);
    const mapper = new TimeslotMapper(mockDb);

    await mapper.findTeacherLessonsInRange('t1', '2026-12-01', '2026-12-07');
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('FROM dream.timeslots'),
      ['t1', '2026-12-01', '2026-12-07']
    );

    await mapper.findStudent1v1LessonsInRange('s1', '2026-12-01', '2026-12-07');
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("slot_kind = 'ONE_ON_ONE'"),
      ['s1', '2026-12-01', '2026-12-07']
    );

    const emptyGroup = await mapper.findGroupLessonsByClassIdsInRange([], '2026-12-01', '2026-12-07');
    expect(emptyGroup).toEqual([]);
  });

  it('TimeslotMapper markScheduled and unscheduleToPool update dream.timeslots atomically', async () => {
    const client = createMockClient([
      {
        id: 'ts_001',
        slot_kind: 'ONE_ON_ONE',
        status: 'SCHEDULED',
        order_id: 'ord_1',
        student_profile_id: 'stu_1',
        class_id: null,
        holder_account_id: 'mon_1',
        price_tier_points: 100,
        extra_prep_fee_points: 0,
        total_points: 100,
        schedule_kind: 'FIXED',
        cancelled_reason: null,
        lesson_date: '2026-12-02',
        slot_start_at: '09:00:00',
        slot_end_at: '09:30:00',
        lesson_start_at: '2026-12-02T01:00:00.000Z',
        lesson_end_at: '2026-12-02T01:30:00.000Z',
        original_teacher_id: 'tch_1',
        current_teacher_id: 'tch_1',
        actual_student_profile_id: 'stu_1',
        leave_state: 'NONE',
        schedule_batch_id: 'bat_1',
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);
    const mapper = new TimeslotMapper();

    const scheduled = await mapper.markScheduled(
      {
        id: 'ts_001',
        scheduleKind: 'FIXED',
        lessonDate: '2026-12-02',
        slotStartAt: '09:00',
        slotEndAt: '09:30',
        lessonStartAt: new Date('2026-12-02T01:00:00.000Z'),
        lessonEndAt: new Date('2026-12-02T01:30:00.000Z'),
        originalTeacherId: 'tch_1',
        currentTeacherId: 'tch_1',
        actualStudentProfileId: 'stu_1',
        scheduleBatchId: 'bat_1',
      },
      client
    );
    expect(scheduled?.status).toBe('SCHEDULED');
    expect(scheduled?.slotStartAt).toBe('09:00');
    expect(client.query.mock.calls[0][0]).toContain('UPDATE dream.timeslots');

    await mapper.unscheduleToPool('ts_001', client);
    expect(client.query.mock.calls[1][0]).toContain("SET status = 'UNSCHEDULED'");
  });

  it('TeacherSlotOccupancyMapper inserts 12-char IDs into dream.teacher_slot_occupancies', async () => {
    const client = createMockClient([
      {
        id: 'occ123456789',
        teacher_id: 'tch_1',
        lesson_date: '2026-12-02',
        slot_start_at: '09:00:00',
        slot_end_at: '09:30:00',
        lesson_start_at: new Date('2026-12-02T01:00:00.000Z'),
        lesson_end_at: new Date('2026-12-02T01:30:00.000Z'),
        occupancy_kind: 'LESSON_PRIMARY',
        timeslot_id: 'ts_1',
        renewal_order_id: null,
        hold_student_profile_id: null,
        hold_class_id: null,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);
    const mapper = new TeacherSlotOccupancyMapper();

    const rows = await mapper.insertOccupanciesStrict(
      [
        {
          teacherId: 'tch_1',
          lessonDate: '2026-12-02',
          slotStartAt: '09:00',
          slotEndAt: '09:30',
          lessonStartAt: new Date('2026-12-02T01:00:00.000Z'),
          lessonEndAt: new Date('2026-12-02T01:30:00.000Z'),
          occupancyKind: 'LESSON_PRIMARY',
          timeslotId: 'ts_1',
        },
      ],
      client
    );
    expect(rows).toHaveLength(1);
    expect(client.query.mock.calls[0][0]).toContain('INSERT INTO dream.teacher_slot_occupancies');
    const insertedId = client.query.mock.calls[0][1][0] as string;
    expect(insertedId).toHaveLength(12);
  });

  it('SlotOverrideMapper upserts and deletes expired overrides in dream.slot_overrides', async () => {
    const client = createMockClient([
      {
        id: 'ovr123456789',
        teacher_id: 'tch_1',
        lesson_date: '2026-12-05',
        slot_start_at: '10:00:00',
        slot_end_at: '10:30:00',
        lesson_start_at: new Date('2026-12-05T02:00:00.000Z'),
        lesson_end_at: new Date('2026-12-05T02:30:00.000Z'),
        override_type: 'TEMP_OPEN',
        source_before: null,
        reason: null,
        created_by: 'acc_1',
        created_at: new Date(),
        updated_at: new Date(),
      },
    ]);
    const mockDb = createMockDb([{ id: 'old_1' }]);
    const mapper = new SlotOverrideMapper(mockDb);

    const record = await mapper.upsertOverride(
      {
        teacherId: 'tch_1',
        lessonDate: '2026-12-05',
        slotStartAt: '10:00',
        slotEndAt: '10:30',
        lessonStartAt: new Date('2026-12-05T02:00:00.000Z'),
        lessonEndAt: new Date('2026-12-05T02:30:00.000Z'),
        overrideType: 'TEMP_OPEN',
        createdBy: 'acc_1',
      },
      client
    );
    expect(record.overrideType).toBe('TEMP_OPEN');
    expect(client.query.mock.calls[0][0]).toContain('ON CONFLICT (teacher_id, lesson_date, slot_start_at)');

    const deleted = await mapper.deleteExpiredBeforeDate('2026-09-01');
    expect(deleted).toBe(1);
    expect(mockDb.executeQuery).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM dream.slot_overrides'),
      ['2026-09-01']
    );
  });

  it('ScheduleBatchTaskMapper inserts and queries by idempotency_key in dream.schedule_batch_tasks', async () => {
    const client = createMockClient([
      {
        id: 'bat123456789',
        idempotency_key: 'idem_key_1',
        batch_mode: 'FIXED_4W',
        operator_id: 'acc_1',
        operator_role: 'MONITOR',
        teacher_id: 'tch_1',
        student_profile_id: 'stu_1',
        class_id: null,
        price_tier_points: 100,
        scheduled_count: 1,
        remaining_unscheduled_count: 3,
        replaced_renewal_order_id: null,
        slot_snapshots_json: [
          { timeslotId: 'ts_1', lessonDate: '2026-12-05', slotStartAt: '09:00', slotEndAt: '09:30' },
        ],
        created_at: new Date(),
      },
    ]);
    const mapper = new ScheduleBatchTaskMapper();

    const created = await mapper.insert(
      {
        idempotencyKey: 'idem_key_1',
        batchMode: 'FIXED_4W',
        operatorId: 'acc_1',
        operatorRole: 'MONITOR',
        teacherId: 'tch_1',
        studentProfileId: 'stu_1',
        priceTierPoints: 100,
        scheduledCount: 1,
        remainingUnscheduledCount: 3,
        slotSnapshotsJson: [
          { timeslotId: 'ts_1', lessonDate: '2026-12-05', slotStartAt: '09:00', slotEndAt: '09:30' },
        ],
      },
      client
    );
    expect(created.batchMode).toBe('FIXED_4W');
    expect(client.query.mock.calls[0][0]).toContain('INSERT INTO dream.schedule_batch_tasks');
  });
});

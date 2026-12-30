/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

process.env.NODE_ENV = 'test';

import type { PoolClient } from 'pg';
import { ApiError, type DatabaseService } from '@topeetop/shared-core';
import type {
  AttendanceNotificationEvent,
  AuditLogMapper,
  ClassMapper,
  ClassStudentMapper,
  CourseOrderService,
  CoursewareLevelMapper,
  EntityStateLogMapper,
  LearningProgressMapper,
  MonitorProfileMapper,
  NotificationCenterService,
  NotificationDispatchItem,
  PreparedDispatchHandle,
  StudentProfileMapper,
  TeacherProfileMapper,
  TimeslotMapper,
  TimeslotRecord,
} from '@topeetop/dream-core';
import { LearningProgressService } from '@topeetop/dream-core';
import { M4AttendanceNotificationAdapter } from '../src/adapters/m4AttendanceNotification.adapter.js';
import { SchedulingNotificationAdapter } from '../src/adapters/schedulingNotification.adapter.js';
import { TeacherNotesAdapter } from '../src/adapters/teacherNotes.adapter.js';
import { OrderDeductionAdapter } from '../src/adapters/orderDeduction.adapter.js';

const txClient = { query: jest.fn() } as unknown as PoolClient;

function buildDb(): { db: DatabaseService; executeTx: jest.Mock } {
  const executeTx = jest.fn(async (fn: (client: PoolClient) => Promise<unknown>) => fn(txClient));
  return { db: { executeTx } as unknown as DatabaseService, executeTx };
}

function buildHandle(ids: string[] = ['ntf_1']): PreparedDispatchHandle {
  return {
    notificationIds: ids,
    recipientAccountIds: ['acc_any'],
    emailPayloads: [],
    flushed: false,
  };
}

function buildNotificationService(handle: PreparedDispatchHandle) {
  return {
    isReady: jest.fn().mockReturnValue(true),
    enqueueInTx: jest.fn().mockResolvedValue(handle),
    flushPostCommit: jest.fn().mockResolvedValue(undefined),
  };
}

function buildTimeslot(overrides: Partial<TimeslotRecord> = {}): TimeslotRecord {
  return {
    id: 'ts_a',
    slotKind: 'ONE_ON_ONE',
    status: 'SCHEDULED',
    orderId: 'ord_1',
    studentProfileId: 'stu_1',
    classId: null,
    holderAccountId: 'acc_holder',
    priceTierPoints: 100,
    extraPrepFeePoints: 0,
    totalPoints: 100,
    scheduleKind: null,
    cancelledReason: null,
    lessonDate: '2026-12-20',
    slotStartAt: '10:00',
    slotEndAt: '11:00',
    originalTeacherId: 'tch_orig',
    currentTeacherId: 'tch_sub',
    actualStudentProfileId: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('M3 port action adapters', () => {
  describe('M4AttendanceNotificationAdapter', () => {
    function buildAdapter(
      overrides: {
        timeslots?: TimeslotRecord[];
        notificationService?: ReturnType<typeof buildNotificationService>;
      } = {}
    ) {
      const timeslots = overrides.timeslots ?? [
        buildTimeslot(),
      ];
      const notificationService =
        overrides.notificationService ?? buildNotificationService(buildHandle());
      const teacherProfileMapper = {
        findById: jest.fn(async (teacherId: string) => {
          if (teacherId === 'tch_orig') {
            return {
              id: 'tch_orig',
              accountId: 'acc_orig',
              monitorProfileId: 'mon_1',
              displayName: 'Original',
            };
          }
          return {
            id: teacherId,
            accountId: 'acc_sub',
            monitorProfileId: 'mon_2',
            displayName: 'Substitute',
          };
        }),
      };
      const monitorProfileMapper = {
        findById: jest.fn(async (monitorProfileId: string) => ({
          id: monitorProfileId,
          accountId:
            monitorProfileId === 'mon_grp' ? 'acc_mon_grp' : 'acc_mon_1',
          displayName: 'Monitor',
        })),
      };
      const studentProfileMapper = {
        findById: jest.fn(async (studentProfileId: string) => {
          const accountIds: Record<string, string> = {
            stu_1: 'acc_parent',
            stu_g1: 'acc_parent_g1',
            stu_g2: 'acc_parent_g2',
          };
          return {
            id: studentProfileId,
            accountId: accountIds[studentProfileId] ?? 'acc_parent_other',
          };
        }),
      };
      const classMapper = {
        findById: jest.fn(async (classId: string) => ({
          id: classId,
          monitorProfileId: 'mon_grp',
          name: 'Group One',
        })),
      };
      const classStudentMapper = {
        listByClassId: jest.fn(async (classId: string) => {
          if (classId !== 'cls_1') {
            return [];
          }
          return [
            { classId, studentProfileId: 'stu_g1' },
            { classId, studentProfileId: 'stu_g2' },
          ];
        }),
      };
      const { db, executeTx } = buildDb();
      const adapter = new M4AttendanceNotificationAdapter({
        notificationCenterService:
          notificationService as unknown as NotificationCenterService,
        db,
        timeslotMapper: {
          findByIds: jest.fn().mockResolvedValue(timeslots),
        } as unknown as TimeslotMapper,
        teacherProfileMapper: teacherProfileMapper as unknown as TeacherProfileMapper,
        monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,
        classMapper: classMapper as unknown as ClassMapper,
      });
      return { adapter, notificationService, executeTx, teacherProfileMapper };
    }

    function buildEvent(
      overrides: Partial<AttendanceNotificationEvent> = {}
    ): AttendanceNotificationEvent {
      return {
        eventType: 'ASSIGN_SUBSTITUTION',
        actorAccountId: 'acc_orig',
        timeslotIds: ['ts_a'],
        ...overrides,
      };
    }

    it('notifies teacher, monitor and parent while excluding the actor', async () => {
      const handle = buildHandle();
      const notificationService = buildNotificationService(handle);
      const { adapter, executeTx } = buildAdapter({ notificationService });

      await adapter.dispatchAfterCommit(buildEvent());

      expect(executeTx).toHaveBeenCalledTimes(1);
      expect(notificationService.enqueueInTx).toHaveBeenCalledTimes(1);
      const [client, items] = notificationService.enqueueInTx.mock.calls[0] as [
        PoolClient,
        NotificationDispatchItem[],
      ];
      expect(client).toBe(txClient);
      expect(items.map((item) => item.recipientAccountId).sort()).toEqual([
        'acc_mon_1',
        'acc_parent',
        'acc_sub',
      ]);
      expect(items.every((item) => item.controlledTag === 'ATTENDANCE_ALERT')).toBe(true);
      expect(items.every((item) => item.cardSurface === 'NEUTRAL')).toBe(true);
      expect(items.find((item) => item.businessView === 'TEACHER')?.sendEmail).toBe(true);
      expect(items.find((item) => item.businessView === 'MONITOR')?.sendEmail).toBe(false);
      expect(items.find((item) => item.businessView === 'PARENT')?.sendEmail).toBe(false);
      expect(items.every((item) => item.dedupKey === 'ASSIGN_SUBSTITUTION:ts_a:2026-12-20')).toBe(
        true
      );
      expect(items.map((item) => item.businessView).sort()).toEqual([
        'MONITOR',
        'PARENT',
        'TEACHER',
      ]);
      expect(notificationService.flushPostCommit).toHaveBeenCalledWith(handle);
    });

    it('does not enqueue when the notification center is not ready', async () => {
      const notificationService = buildNotificationService(buildHandle());
      notificationService.isReady.mockReturnValue(false);
      const logger = { error: jest.fn() };
      const { db } = buildDb();
      const adapter = new M4AttendanceNotificationAdapter({
        notificationCenterService:
          notificationService as unknown as NotificationCenterService,
        db,
        timeslotMapper: {
          findByIds: jest.fn().mockResolvedValue([buildTimeslot()]),
        } as unknown as TimeslotMapper,
        logger,
      });

      await adapter.dispatchAfterCommit(buildEvent());

      expect(notificationService.enqueueInTx).not.toHaveBeenCalled();
      expect(notificationService.flushPostCommit).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
    });

    it('routes group parents and monitors and maps RELEASE events to warning surface', async () => {
      const groupTimeslot = buildTimeslot({
        id: 'ts_g',
        slotKind: 'GROUP',
        classId: 'cls_1',
        studentProfileId: null,
        originalTeacherId: 'tch_orig',
        currentTeacherId: null,
        lessonStartAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
      });
      const { adapter, notificationService } = buildAdapter({ timeslots: [groupTimeslot] });

      await adapter.dispatchAfterCommit(
        buildEvent({
          eventType: 'TIMEOUT_RELEASE_PENDING_SUBSTITUTION',
          timeslotIds: ['ts_g'],
        })
      );

      const [, items] = notificationService.enqueueInTx.mock.calls[0] as [
        PoolClient,
        NotificationDispatchItem[],
      ];
      expect(items.map((item) => item.recipientAccountId).sort()).toEqual([
        'acc_mon_grp',
        'acc_parent_g1',
        'acc_parent_g2',
      ]);
      expect(items.every((item) => item.cardSurface === 'WARNING_YELLOW')).toBe(true);
      expect(items.every((item) => item.controlledTag === 'ATTENDANCE_ALERT')).toBe(true);
      expect(items.every((item) => item.dedupKey === 'TIMEOUT_RELEASE_PENDING_SUBSTITUTION:ts_g:2026-12-20')).toBe(
        true
      );
    });

    it('swallows resolution failures after commit and only logs them', async () => {
      const notificationService = buildNotificationService(buildHandle());
      const logger = { error: jest.fn() };
      const { db } = buildDb();
      const adapter = new M4AttendanceNotificationAdapter({
        notificationCenterService:
          notificationService as unknown as NotificationCenterService,
        db,
        timeslotMapper: {
          findByIds: jest.fn().mockRejectedValue(new Error('db down')),
        } as unknown as TimeslotMapper,
        logger,
      });

      await expect(adapter.dispatchAfterCommit(buildEvent())).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalled();
      expect(notificationService.enqueueInTx).not.toHaveBeenCalled();
    });
  });

  describe('SchedulingNotificationAdapter', () => {
    it('notifies the teacher and target monitor with a conflict tag for cross-group batches', async () => {
      const notificationService = buildNotificationService(buildHandle(['ntf_1', 'ntf_2']));
      const { db, executeTx } = buildDb();
      const teacherProfileMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'tch_1',
          accountId: 'acc_teacher',
          monitorProfileId: 'mon_1',
        }),
      };
      const monitorProfileMapper = {
        findById: jest.fn().mockResolvedValue({
          id: 'mon_1',
          accountId: 'acc_monitor',
        }),
      };
      const adapter = new SchedulingNotificationAdapter({
        notificationCenterService:
          notificationService as unknown as NotificationCenterService,
        db,
        teacherProfileMapper: teacherProfileMapper as unknown as TeacherProfileMapper,
        monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
      });

      await adapter.notifyBatchScheduled({
        teacherId: 'tch_1',
        batchId: 'batch_1',
        mode: 'QUICK_BOOK_ORDER',
        scheduledCount: 3,
        crossGroup: true,
        targetMonitorProfileId: 'mon_1',
      });

      const [client, items] = notificationService.enqueueInTx.mock.calls[0] as [
        PoolClient,
        NotificationDispatchItem[],
      ];
      expect(client).toBe(txClient);
      expect(executeTx).toHaveBeenCalledTimes(1);
      expect(items.map((item) => item.recipientAccountId).sort()).toEqual([
        'acc_monitor',
        'acc_teacher',
      ]);
      expect(items.every((item) => item.controlledTag === 'SCHEDULE_CONFLICT')).toBe(true);
      expect(items.every((item) => item.cardSurface === 'NEUTRAL')).toBe(true);
      expect(items.find((item) => item.businessView === 'TEACHER')?.sendEmail).toBe(true);
      expect(items.find((item) => item.businessView === 'MONITOR')?.sendEmail).toBe(false);
      expect(
        items.find((item) => item.businessView === 'TEACHER')?.dedupKey
      ).toBe('SCHEDULING_BATCH:batch_1:QUICK_BOOK_ORDER');
      expect(
        items.find((item) => item.businessView === 'MONITOR')?.dedupKey
      ).toBe('SCHEDULING_BATCH:batch_1:QUICK_BOOK_ORDER:CROSS_GROUP_NOTICE');
      expect(items.every((item) => !item.summaryZh.includes('batch_1'))).toBe(true);
      expect(items.every((item) => !item.summaryEn.includes('QUICK_BOOK_ORDER'))).toBe(true);
      expect(items.some((item) => item.bodyZh.includes('3 节'))).toBe(true);
      expect(notificationService.flushPostCommit).toHaveBeenCalledTimes(1);
    });

    it('uses LESSON_CHANGE when the batch is not cross-group and dedupes shared accounts', async () => {
      const notificationService = buildNotificationService(buildHandle());
      const { db } = buildDb();
      const adapter = new SchedulingNotificationAdapter({
        notificationCenterService:
          notificationService as unknown as NotificationCenterService,
        db,
        teacherProfileMapper: {
          findById: jest.fn().mockResolvedValue({
            id: 'tch_1',
            accountId: 'acc_same',
          }),
        } as unknown as TeacherProfileMapper,
        monitorProfileMapper: {
          findById: jest.fn().mockResolvedValue({
            id: 'mon_1',
            accountId: 'acc_same',
          }),
        } as unknown as MonitorProfileMapper,
      });

      await adapter.notifyBatchScheduled({
        teacherId: 'tch_1',
        batchId: 'batch_2',
        mode: 'TEMPLATE_BATCH',
        scheduledCount: 1,
        targetMonitorProfileId: 'mon_1',
      });

      const [, items] = notificationService.enqueueInTx.mock.calls[0] as [
        PoolClient,
        NotificationDispatchItem[],
      ];
      expect(items).toHaveLength(1);
      expect(items[0].controlledTag).toBe('LESSON_CHANGE');
    });

    it('notifyScheduleConflicts dedupes recipients, excludes the actor, and sends SCHEDULE_CONFLICT neutral cards', async () => {
      const notificationService = buildNotificationService(buildHandle(['ntf_1', 'ntf_2']));
      const { db, executeTx } = buildDb();
      const monitorProfileMapper = {
        findById: jest.fn(async (monitorProfileId: string) => {
          const byId: Record<string, { id: string; accountId: string }> = {
            mon_1: { id: 'mon_1', accountId: 'acc_actor' },
            mon_2: { id: 'mon_2', accountId: 'acc_mon_2' },
            mon_3: { id: 'mon_3', accountId: 'acc_mon_2' },
            mon_4: { id: 'mon_4', accountId: 'acc_mon_4' },
          };
          return byId[monitorProfileId] ?? null;
        }),
      };
      const adapter = new SchedulingNotificationAdapter({
        notificationCenterService:
          notificationService as unknown as NotificationCenterService,
        db,
        monitorProfileMapper: monitorProfileMapper as unknown as MonitorProfileMapper,
        studentProfileMapper: {
          findByIds: jest.fn().mockResolvedValue(new Map()),
        } as unknown as StudentProfileMapper,
      });

      await adapter.notifyScheduleConflicts({
        classId: 'cls_1',
        batchId: 'batch_1',
        actorAccountId: 'acc_actor',
        conflicts: [
          { studentProfileId: 'stu_1', conflictType: '1V1' },
          { studentProfileId: 'stu_2', conflictType: 'HOLD' },
        ],
        notifyMonitorProfileIds: ['mon_1', 'mon_2', 'mon_3', 'mon_4'],
      });

      const [client, items] = notificationService.enqueueInTx.mock.calls[0] as [
        PoolClient,
        NotificationDispatchItem[],
      ];
      expect(client).toBe(txClient);
      expect(executeTx).toHaveBeenCalledTimes(1);
      expect(items.map((item) => item.recipientAccountId).sort()).toEqual([
        'acc_mon_2',
        'acc_mon_4',
      ]);
      expect(items.every((item) => item.controlledTag === 'SCHEDULE_CONFLICT')).toBe(true);
      expect(items.every((item) => item.cardSurface === 'NEUTRAL')).toBe(true);
      expect(items.every((item) => item.sendEmail === false)).toBe(true);
      expect(items.every((item) => item.businessView === 'MONITOR')).toBe(true);
      expect(items.every((item) => item.dedupKey === 'SCHEDULE_CONFLICT:cls_1:batch_1')).toBe(
        true
      );
      expect(notificationService.flushPostCommit).toHaveBeenCalledTimes(1);
    });

    it('notifyScheduleConflicts swallows resolution failures after commit and only logs them', async () => {
      const notificationService = buildNotificationService(buildHandle());
      const logger = { error: jest.fn() };
      const { db } = buildDb();
      const adapter = new SchedulingNotificationAdapter({
        notificationCenterService:
          notificationService as unknown as NotificationCenterService,
        db,
        monitorProfileMapper: {
          findById: jest.fn().mockRejectedValue(new Error('db down')),
        } as unknown as MonitorProfileMapper,
        logger,
      });

      await expect(
        adapter.notifyScheduleConflicts({
          classId: 'cls_1',
          batchId: 'batch_1',
          actorAccountId: 'acc_actor',
          conflicts: [],
          notifyMonitorProfileIds: ['mon_1'],
        })
      ).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalled();
      expect(notificationService.enqueueInTx).not.toHaveBeenCalled();
    });
  });

  describe('TeacherNotesAdapter', () => {
    function buildNotesDeps() {
      const studentProfileMapper = {
        findByIdForUpdate: jest.fn(),
        updateNoteOptimistic: jest.fn(),
      };
      const learningProgressMapper = {
        listActiveByTarget: jest.fn(),
      };
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) };
      const classMapper = { findByIdForUpdate: jest.fn() };
      const coursewareLevelMapper = { findById: jest.fn() };
      const learningProgressService = {
        updateProgress: jest.fn().mockResolvedValue({}),
      };
      const adapter = new TeacherNotesAdapter({
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        learningProgressMapper: learningProgressMapper as unknown as LearningProgressMapper,
        coursewareLevelMapper: coursewareLevelMapper as unknown as CoursewareLevelMapper,
        entityStateLogMapper: entityStateLogMapper as unknown as EntityStateLogMapper,
        classMapper: classMapper as unknown as ClassMapper,
        learningProgressService: learningProgressService as unknown as LearningProgressService,
      });
      return {
        adapter,
        studentProfileMapper,
        learningProgressMapper,
        coursewareLevelMapper,
        entityStateLogMapper,
        classMapper,
        learningProgressService,
      };
    }

    const actor = {
      accountId: 'acc_teacher',
      role: 'TEACHER' as const,
      teacherProfileId: 'tch_1',
      monitorProfileId: 'mon_1',
    };

    it('updates student and single-binding process notes via LearningProgressService', async () => {
      const {
        adapter,
        studentProfileMapper,
        learningProgressMapper,
        learningProgressService,
        entityStateLogMapper,
      } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'old note',
        noteVersion: 4,
      });
      studentProfileMapper.updateNoteOptimistic.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'new note',
      });
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: 'lvl_current', version: 2 },
      ]);

      await adapter.updatePostLessonNotes(
        {
          timeslot: buildTimeslot(),
          studentNote: 'new note',
          processNote: 'process note',
          coursewareLevelId: 'lvl_new',
          confirmMatchedWords: ['Alice'],
          actor,
        },
        txClient
      );

      expect(studentProfileMapper.findByIdForUpdate).toHaveBeenCalledWith('stu_1', txClient);
      expect(studentProfileMapper.updateNoteOptimistic).toHaveBeenCalledWith(
        'stu_1',
        'new note',
        4,
        txClient
      );
      expect(learningProgressMapper.listActiveByTarget).toHaveBeenCalledWith(
        'STUDENT',
        'stu_1',
        txClient
      );
      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        {
          accountId: 'acc_teacher',
          role: 'teacher',
          teacherProfileId: 'tch_1',
          monitorProfileId: 'mon_1',
        },
        'lp_1',
        {
          currentLevelId: 'lvl_new',
          processNote: 'process note',
          version: 2,
          confirmMatchedWords: ['Alice'],
        },
        undefined,
        { client: txClient, trustedInternal: true }
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TIMESLOT',
          entityId: 'ts_a',
          fromStatus: 'SCHEDULED',
          toStatus: 'SCHEDULED',
          actorAccountId: 'acc_teacher',
          reason: 'POST_LESSON_NOTES_UPDATED',
          contextJson: {
            studentNoteUpdated: true,
            processNoteUpdated: true,
            learningProgressId: 'lp_1',
          },
        }),
        txClient
      );
    });

    it('skips process notes when zero active bindings exist and still appends the log', async () => {
      const { adapter, learningProgressMapper, learningProgressService, entityStateLogMapper } =
        buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([]);

      await adapter.updatePostLessonNotes(
        { timeslot: buildTimeslot(), processNote: 'process note', actor },
        txClient
      );

      expect(learningProgressService.updateProgress).not.toHaveBeenCalled();
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          contextJson: {
            studentNoteUpdated: false,
            processNoteUpdated: false,
            learningProgressId: null,
          },
        }),
        txClient
      );
    });

    it('targets the class for group slots and ignores student notes', async () => {
      const { adapter, studentProfileMapper, learningProgressMapper, learningProgressService } =
        buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_grp', coursewareId: 'cw_grp', currentLevelId: 'lvl_grp', version: 3 },
      ]);

      await adapter.updatePostLessonNotes(
        {
          timeslot: buildTimeslot({ slotKind: 'GROUP', classId: 'cls_1', studentProfileId: null }),
          studentNote: 'should be ignored',
          processNote: 'group process note',
          actor,
        },
        txClient
      );

      expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
      expect(studentProfileMapper.updateNoteOptimistic).not.toHaveBeenCalled();
      expect(learningProgressMapper.listActiveByTarget).toHaveBeenCalledWith(
        'CLASS',
        'cls_1',
        txClient
      );
      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'acc_teacher', role: 'teacher' }),
        'lp_grp',
        { processNote: 'group process note', version: 3 },
        undefined,
        { client: txClient, trustedInternal: true }
      );
    });

    it('updates the first active binding when multiple bindings exist', async () => {
      const { adapter, learningProgressMapper, learningProgressService, entityStateLogMapper } =
        buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: 'lvl_1', version: 5 },
        { id: 'lp_2', coursewareId: 'cw_2', currentLevelId: 'lvl_2', version: 7 },
      ]);

      await adapter.updatePostLessonNotes(
        { timeslot: buildTimeslot(), processNote: 'process note', actor },
        txClient
      );

      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'teacher', teacherProfileId: 'tch_1' }),
        'lp_1',
        { processNote: 'process note', version: 5 },
        undefined,
        { client: txClient, trustedInternal: true }
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          contextJson: {
            studentNoteUpdated: false,
            processNoteUpdated: true,
            learningProgressId: 'lp_1',
          },
        }),
        txClient
      );
    });

    it('selects the matching active binding when explicit progressId is provided', async () => {
      const { adapter, learningProgressMapper, learningProgressService } = buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: 'lvl_1', version: 1 },
        { id: 'lp_2', coursewareId: 'cw_2', currentLevelId: 'lvl_2', version: 8 },
      ]);

      await adapter.updatePostLessonNotes(
        { timeslot: buildTimeslot(), processNote: 'process note', progressId: 'lp_2', actor },
        txClient
      );

      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'acc_teacher' }),
        'lp_2',
        { processNote: 'process note', version: 8 },
        undefined,
        { client: txClient, trustedInternal: true }
      );
    });

    it('throws 404 LEARNING_PROGRESS_NOT_FOUND for a progressId that is not an active binding of the target', async () => {
      const { adapter, learningProgressMapper, learningProgressService } = buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: 'lvl_1', version: 1 },
      ]);

      const error = await adapter
        .updatePostLessonNotes(
          { timeslot: buildTimeslot(), processNote: 'process note', progressId: 'lp_other', actor },
          txClient
        )
        .catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(404);
      expect((error as ApiError).errorCode).toBe('LEARNING_PROGRESS_NOT_FOUND');
      expect(learningProgressService.updateProgress).not.toHaveBeenCalled();
    });

    it('throws 404 LEARNING_PROGRESS_NOT_FOUND for explicit progressId when zero bindings exist', async () => {
      const { adapter, learningProgressMapper, learningProgressService } = buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([]);

      const error = await adapter
        .updatePostLessonNotes(
          { timeslot: buildTimeslot(), processNote: 'process note', progressId: 'lp_missing', actor },
          txClient
        )
        .catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(404);
      expect((error as ApiError).errorCode).toBe('LEARNING_PROGRESS_NOT_FOUND');
      expect(learningProgressService.updateProgress).not.toHaveBeenCalled();
    });

    it('selects the active binding whose courseware matches coursewareLevelId', async () => {
      const { adapter, learningProgressMapper, coursewareLevelMapper, learningProgressService } =
        buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_a', coursewareId: 'cw_a', currentLevelId: 'lvl_a', version: 1 },
        { id: 'lp_b', coursewareId: 'cw_b', currentLevelId: 'lvl_b', version: 4 },
      ]);
      coursewareLevelMapper.findById.mockResolvedValue({ id: 'lvl_b2', coursewareId: 'cw_b' });

      await adapter.updatePostLessonNotes(
        {
          timeslot: buildTimeslot(),
          processNote: 'process note',
          coursewareLevelId: 'lvl_b2',
          actor,
        },
        txClient
      );

      expect(coursewareLevelMapper.findById).toHaveBeenCalledWith('lvl_b2', txClient);
      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'acc_teacher' }),
        'lp_b',
        { currentLevelId: 'lvl_b2', processNote: 'process note', version: 4 },
        undefined,
        { client: txClient, trustedInternal: true }
      );
    });

    it('falls back to the first active binding when coursewareLevelId matches no bound courseware', async () => {
      const { adapter, learningProgressMapper, coursewareLevelMapper, learningProgressService } =
        buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_a', coursewareId: 'cw_a', currentLevelId: 'lvl_a', version: 2 },
        { id: 'lp_b', coursewareId: 'cw_b', currentLevelId: 'lvl_b', version: 4 },
      ]);
      coursewareLevelMapper.findById.mockResolvedValue({ id: 'lvl_x', coursewareId: 'cw_x' });

      await adapter.updatePostLessonNotes(
        {
          timeslot: buildTimeslot(),
          processNote: 'process note',
          coursewareLevelId: 'lvl_x',
          actor,
        },
        txClient
      );

      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'acc_teacher' }),
        'lp_a',
        { currentLevelId: 'lvl_x', processNote: 'process note', version: 2 },
        undefined,
        { client: txClient, trustedInternal: true }
      );
    });

    it('throws 409 STALE_DATA_CONFLICT when the student note version is stale', async () => {
      const { adapter, studentProfileMapper } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'old note',
        noteVersion: 4,
      });
      studentProfileMapper.updateNoteOptimistic.mockResolvedValue(null);

      const error = await adapter
        .updatePostLessonNotes(
          { timeslot: buildTimeslot(), studentNote: 'new note', actor },
          txClient
        )
        .catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(409);
      expect((error as ApiError).errorCode).toBe('STALE_DATA_CONFLICT');
    });

    it('propagates stale conflicts raised by LearningProgressService', async () => {
      const { adapter, learningProgressMapper, learningProgressService } = buildNotesDeps();
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: 'lvl_current', version: 2 },
      ]);
      learningProgressService.updateProgress.mockRejectedValue(
        new ApiError('Learning progress was modified concurrently', 409, 'STALE_DATA_CONFLICT')
      );

      const error = await adapter
        .updatePostLessonNotes(
          { timeslot: buildTimeslot(), processNote: 'process note', actor },
          txClient
        )
        .catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(409);
      expect((error as ApiError).errorCode).toBe('STALE_DATA_CONFLICT');
    });

    it('does not update the student note when the content is unchanged', async () => {
      const { adapter, studentProfileMapper, learningProgressService } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'same note',
        noteVersion: 4,
      });

      await adapter.updatePostLessonNotes(
        { timeslot: buildTimeslot(), studentNote: 'same note', actor },
        txClient
      );

      expect(studentProfileMapper.updateNoteOptimistic).not.toHaveBeenCalled();
      expect(learningProgressService.updateProgress).not.toHaveBeenCalled();
    });

    it('maintains teacher stats, lastTeacherUpdatedAt, and primaryTeacherProfileId through the real LearningProgressService', async () => {
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) };
      const studentProfileMapper = {
        findByIdForUpdate: jest.fn(),
        updateNoteOptimistic: jest.fn(),
        findById: jest.fn().mockResolvedValue({ id: 'stu_1', status: 'ACTIVE' }),
      };
      const existingRecord = {
        id: 'lp_1',
        targetType: 'STUDENT',
        targetId: 'stu_1',
        coursewareId: 'cw_1',
        currentLevelId: null,
        processNote: 'old note',
        status: 'ACTIVE',
        sortOrder: 1,
        version: 2,
        lastUpdatedByAccountId: null,
        lastUpdatedByRole: null,
        lastUpdatedAt: null,
        lastTeacherUpdatedAt: new Date('2026-01-01T00:00:00.000Z'),
        primaryTeacherProfileId: 'tch_1',
        teacherUpdateStats: {
          tch_1: { count: 2, lastAt: '2026-06-01T00:00:00.000Z' },
          tch_2: { count: 1, lastAt: '2026-03-01T00:00:00.000Z' },
        },
        boundAt: new Date('2026-01-01T00:00:00.000Z'),
        removedAt: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([
          { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: null, version: 2 },
        ]),
        findByIdForUpdate: jest.fn().mockResolvedValue(existingRecord),
        updateProgressOptimistic: jest
          .fn()
          .mockImplementation(
            async (
              id: string,
              currentLevelId: string | null,
              processNote: string,
              expectedVersion: number,
              auditMeta: Record<string, unknown>
            ) => ({
              ...existingRecord,
              id,
              currentLevelId,
              processNote,
              version: expectedVersion + 1,
              ...auditMeta,
            })
          ),
      };
      const auditLogMapper = { append: jest.fn().mockResolvedValue({}) };
      const learningProgressService = new LearningProgressService({
        learningProgressMapper: learningProgressMapper as unknown as LearningProgressMapper,
        coursewareLevelMapper: { findById: jest.fn() } as unknown as CoursewareLevelMapper,
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        classMapper: {} as unknown as ClassMapper,
        auditLogMapper: auditLogMapper as unknown as AuditLogMapper,
        now: () => Date.parse('2026-12-14T00:00:00.000Z'),
      });
      const adapter = new TeacherNotesAdapter({
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        learningProgressMapper: learningProgressMapper as unknown as LearningProgressMapper,
        entityStateLogMapper: entityStateLogMapper as unknown as EntityStateLogMapper,
        learningProgressService,
      });

      await adapter.updatePostLessonNotes(
        {
          timeslot: buildTimeslot(),
          processNote: 'process note',
          actor: {
            accountId: 'acc_teacher',
            role: 'TEACHER',
            teacherProfileId: 'tch_2',
          },
        },
        txClient
      );

      const statsPayload = {
        tch_1: { count: 2, lastAt: '2026-06-01T00:00:00.000Z' },
        tch_2: { count: 2, lastAt: '2026-12-14T00:00:00.000Z' },
      };
      expect(learningProgressMapper.updateProgressOptimistic).toHaveBeenCalledWith(
        'lp_1',
        null,
        'process note',
        2,
        expect.objectContaining({
          lastUpdatedByAccountId: 'acc_teacher',
          lastUpdatedByRole: 'teacher',
          lastUpdatedAt: new Date('2026-12-14T00:00:00.000Z'),
          lastTeacherUpdatedAt: new Date('2026-12-14T00:00:00.000Z'),
          primaryTeacherProfileId: 'tch_2',
          teacherUpdateStats: statsPayload,
        }),
        txClient
      );
      expect(auditLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          actorAccountId: 'acc_teacher',
          action: 'UPDATE_LEARNING_PROGRESS',
          targetType: 'LEARNING_PROGRESS',
          targetId: 'lp_1',
        }),
        txClient
      );
    });

    it('applyHandoffNotes writes student and single-binding process notes via LearningProgressService', async () => {
      const {
        adapter,
        studentProfileMapper,
        learningProgressMapper,
        learningProgressService,
        entityStateLogMapper,
      } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'old note',
        noteVersion: 2,
        status: 'ACTIVE',
      });
      studentProfileMapper.updateNoteOptimistic.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'new note',
      });
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: 'lvl_1', version: 1 },
      ]);

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            {
              targetType: 'STUDENT',
              targetKey: 'stu_1',
              studentNote: 'new note',
              processNote: 'process note',
              confirmMatchedWords: ['Alice'],
            },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 1, skippedTargetKeys: [] });
      expect(studentProfileMapper.updateNoteOptimistic).toHaveBeenCalledWith(
        'stu_1',
        'new note',
        2,
        txClient
      );
      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        {
          accountId: 'acc_teacher',
          role: 'teacher',
          teacherProfileId: 'tch_1',
          monitorProfileId: 'mon_1',
        },
        'lp_1',
        { processNote: 'process note', version: 1, confirmMatchedWords: ['Alice'] },
        undefined,
        { client: txClient, trustedInternal: true }
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'STUDENT_PROFILE',
          entityId: 'stu_1',
          reason: 'HANDOFF_NOTE_UPDATED',
          contextJson: {
            processNoteUpdated: true,
            studentNoteUpdated: true,
            learningProgressId: 'lp_1',
          },
        }),
        txClient
      );
    });

    it('applyHandoffNotes updates group class process notes and ignores student notes', async () => {
      const {
        adapter,
        classMapper,
        studentProfileMapper,
        learningProgressMapper,
        learningProgressService,
        entityStateLogMapper,
      } = buildNotesDeps();
      classMapper.findByIdForUpdate.mockResolvedValue({ id: 'cls_1', status: 'ACTIVE' });
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_c', coursewareId: 'cw_c', currentLevelId: 'lvl_c', version: 3 },
      ]);

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            {
              targetType: 'CLASS',
              targetKey: 'cls_1',
              processNote: 'group process note',
              studentNote: 'ignored',
            },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 1, skippedTargetKeys: [] });
      expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
      expect(learningProgressMapper.listActiveByTarget).toHaveBeenCalledWith(
        'CLASS',
        'cls_1',
        txClient
      );
      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'acc_teacher', role: 'teacher' }),
        'lp_c',
        { processNote: 'group process note', version: 3 },
        undefined,
        { client: txClient, trustedInternal: true }
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'GROUP_CLASS',
          entityId: 'cls_1',
          reason: 'HANDOFF_NOTE_UPDATED',
          contextJson: {
            processNoteUpdated: true,
            studentNoteUpdated: false,
            learningProgressId: 'lp_c',
          },
        }),
        txClient
      );
    });

    it('applyHandoffNotes updates the first active binding when multiple bindings exist', async () => {
      const {
        adapter,
        studentProfileMapper,
        learningProgressMapper,
        learningProgressService,
        entityStateLogMapper,
      } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'old note',
        noteVersion: 1,
        status: 'ACTIVE',
      });
      studentProfileMapper.updateNoteOptimistic.mockResolvedValue({ id: 'stu_1' });
      learningProgressMapper.listActiveByTarget.mockResolvedValue([
        { id: 'lp_1', coursewareId: 'cw_1', currentLevelId: 'lvl_1', version: 1 },
        { id: 'lp_2', coursewareId: 'cw_2', currentLevelId: 'lvl_2', version: 1 },
      ]);

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            {
              targetType: 'STUDENT',
              targetKey: 'stu_1',
              studentNote: 'note',
              processNote: 'process note',
            },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 1, skippedTargetKeys: [] });
      expect(studentProfileMapper.updateNoteOptimistic).toHaveBeenCalled();
      expect(learningProgressService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'acc_teacher', role: 'teacher' }),
        'lp_1',
        { processNote: 'process note', version: 1 },
        undefined,
        { client: txClient, trustedInternal: true }
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          contextJson: {
            processNoteUpdated: true,
            studentNoteUpdated: true,
            learningProgressId: 'lp_1',
          },
        }),
        txClient
      );
    });

    it('applyHandoffNotes skips process notes with zero bindings but keeps student notes', async () => {
      const { adapter, studentProfileMapper, learningProgressMapper, learningProgressService, entityStateLogMapper } =
        buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'old note',
        noteVersion: 1,
        status: 'ACTIVE',
      });
      studentProfileMapper.updateNoteOptimistic.mockResolvedValue({ id: 'stu_1' });
      learningProgressMapper.listActiveByTarget.mockResolvedValue([]);

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            {
              targetType: 'STUDENT',
              targetKey: 'stu_1',
              studentNote: 'note',
              processNote: 'process note',
            },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 1, skippedTargetKeys: [] });
      expect(studentProfileMapper.updateNoteOptimistic).toHaveBeenCalled();
      expect(learningProgressService.updateProgress).not.toHaveBeenCalled();
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          contextJson: {
            processNoteUpdated: false,
            studentNoteUpdated: true,
            learningProgressId: null,
          },
        }),
        txClient
      );
    });

    it('applyHandoffNotes writes skip logs for archived students and dissolved classes without blocking', async () => {
      const { adapter, studentProfileMapper, classMapper, entityStateLogMapper } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_arch',
        studentNote: '',
        noteVersion: 1,
        status: 'ARCHIVED',
      });
      classMapper.findByIdForUpdate.mockResolvedValue({ id: 'cls_diss', status: 'DISSOLVED_EARLY' });

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            { targetType: 'STUDENT', targetKey: 'stu_arch', studentNote: 'x' },
            { targetType: 'CLASS', targetKey: 'cls_diss', processNote: 'y' },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 0, skippedTargetKeys: ['stu_arch', 'cls_diss'] });
      expect(studentProfileMapper.updateNoteOptimistic).not.toHaveBeenCalled();
      expect(entityStateLogMapper.append).toHaveBeenCalledTimes(2);
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'STUDENT_PROFILE',
          entityId: 'stu_arch',
          fromStatus: 'ARCHIVED',
          toStatus: 'ARCHIVED',
          reason: 'HANDOFF_NOTE_SKIPPED',
          contextJson: { skipReason: 'ARCHIVED' },
        }),
        txClient
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'GROUP_CLASS',
          entityId: 'cls_diss',
          fromStatus: 'DISSOLVED_EARLY',
          toStatus: 'DISSOLVED_EARLY',
          reason: 'HANDOFF_NOTE_SKIPPED',
          contextJson: { skipReason: 'DISSOLVED' },
        }),
        txClient
      );
    });

    it('applyHandoffNotes writes NOT_FOUND skip logs for missing targets', async () => {
      const { adapter, studentProfileMapper, classMapper, entityStateLogMapper } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue(null);
      classMapper.findByIdForUpdate.mockResolvedValue(null);

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            { targetType: 'STUDENT', targetKey: 'stu_missing', studentNote: 'x' },
            { targetType: 'CLASS', targetKey: 'cls_missing', processNote: 'y' },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 0, skippedTargetKeys: ['stu_missing', 'cls_missing'] });
      expect(entityStateLogMapper.append).toHaveBeenCalledTimes(2);
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'STUDENT_PROFILE',
          entityId: 'stu_missing',
          fromStatus: 'NOT_FOUND',
          toStatus: 'NOT_FOUND',
          reason: 'HANDOFF_NOTE_SKIPPED',
          contextJson: { skipReason: 'NOT_FOUND' },
        }),
        txClient
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'GROUP_CLASS',
          entityId: 'cls_missing',
          fromStatus: 'NOT_FOUND',
          toStatus: 'NOT_FOUND',
          reason: 'HANDOFF_NOTE_SKIPPED',
          contextJson: { skipReason: 'NOT_FOUND' },
        }),
        txClient
      );
    });

    it('applyHandoffNotes ignores empty items entirely', async () => {
      const { adapter, studentProfileMapper, classMapper, entityStateLogMapper } = buildNotesDeps();

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            { targetType: 'STUDENT', targetKey: 'stu_1' },
            { targetType: 'CLASS', targetKey: 'cls_1' },
            { targetType: 'STUDENT', targetKey: 'stu_2', studentNote: '   ' },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 0, skippedTargetKeys: [] });
      expect(studentProfileMapper.findByIdForUpdate).not.toHaveBeenCalled();
      expect(classMapper.findByIdForUpdate).not.toHaveBeenCalled();
      expect(entityStateLogMapper.append).not.toHaveBeenCalled();
    });

    it('applyHandoffNotes throws 409 STALE_DATA_CONFLICT when the student note version is stale', async () => {
      const { adapter, studentProfileMapper } = buildNotesDeps();
      studentProfileMapper.findByIdForUpdate.mockResolvedValue({
        id: 'stu_1',
        studentNote: 'old note',
        noteVersion: 4,
        status: 'ACTIVE',
      });
      studentProfileMapper.updateNoteOptimistic.mockResolvedValue(null);

      const error = await adapter
        .applyHandoffNotes(
          {
            items: [{ targetType: 'STUDENT', targetKey: 'stu_1', studentNote: 'new note' }],
            actor,
          },
          txClient
        )
        .catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(409);
      expect((error as ApiError).errorCode).toBe('STALE_DATA_CONFLICT');
    });

    it('applyHandoffNotes rejects class process notes naming a historical member without confirmation', async () => {
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) };
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'cls_1', status: 'ACTIVE' }),
        findById: jest.fn().mockResolvedValue({ id: 'cls_1', status: 'ACTIVE' }),
      };
      const studentProfileMapper = {
        findByIdForUpdate: jest.fn(),
        updateNoteOptimistic: jest.fn(),
        findById: jest.fn().mockResolvedValue({
          id: 'stu_1',
          realName: 'Zhang San',
          englishName: 'Alice',
          nickname: 'Ali',
          status: 'ACTIVE',
        }),
      };
      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([
          { id: 'lp_c', coursewareId: 'cw_c', currentLevelId: null, version: 1 },
          { id: 'lp_other', coursewareId: 'cw_other', currentLevelId: null, version: 2 },
        ]),
        findByIdForUpdate: jest.fn().mockResolvedValue({
          id: 'lp_c',
          targetType: 'CLASS',
          targetId: 'cls_1',
          coursewareId: 'cw_c',
          currentLevelId: null,
          processNote: 'old note',
          status: 'ACTIVE',
          sortOrder: 1,
          version: 1,
          lastUpdatedByAccountId: null,
          lastUpdatedByRole: null,
          lastUpdatedAt: null,
          lastTeacherUpdatedAt: null,
          primaryTeacherProfileId: null,
          teacherUpdateStats: {},
          boundAt: new Date('2026-01-01T00:00:00.000Z'),
          removedAt: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        }),
        updateProgressOptimistic: jest.fn(),
      };
      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([
          { studentProfileId: 'stu_1', status: 'REMOVED' },
        ]),
      };
      const auditLogMapper = { append: jest.fn().mockResolvedValue({}) };
      const learningProgressService = new LearningProgressService({
        learningProgressMapper: learningProgressMapper as unknown as LearningProgressMapper,
        coursewareLevelMapper: { findById: jest.fn() } as unknown as CoursewareLevelMapper,
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        classMapper: classMapper as unknown as ClassMapper,
        classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,
        auditLogMapper: auditLogMapper as unknown as AuditLogMapper,
        now: () => Date.parse('2026-12-14T00:00:00.000Z'),
      });
      const adapter = new TeacherNotesAdapter({
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        learningProgressMapper: learningProgressMapper as unknown as LearningProgressMapper,
        entityStateLogMapper: entityStateLogMapper as unknown as EntityStateLogMapper,
        classMapper: classMapper as unknown as ClassMapper,
        learningProgressService,
      });

      const error = await adapter
        .applyHandoffNotes(
          {
            items: [
              {
                targetType: 'CLASS',
                targetKey: 'cls_1',
                processNote: 'Alice did great today',
              },
            ],
            actor,
          },
          txClient
        )
        .catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).statusCode).toBe(409);
      expect((error as ApiError).errorCode).toBe('PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED');
      expect(learningProgressMapper.updateProgressOptimistic).not.toHaveBeenCalled();
      expect(entityStateLogMapper.append).not.toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'HANDOFF_NOTE_UPDATED' }),
        txClient
      );
    });

    it('applyHandoffNotes applies confirmed class process notes to the first active binding', async () => {
      const entityStateLogMapper = { append: jest.fn().mockResolvedValue({}) };
      const classMapper = {
        findByIdForUpdate: jest.fn().mockResolvedValue({ id: 'cls_1', status: 'ACTIVE' }),
        findById: jest.fn().mockResolvedValue({ id: 'cls_1', status: 'ACTIVE' }),
      };
      const studentProfileMapper = {
        findByIdForUpdate: jest.fn(),
        updateNoteOptimistic: jest.fn(),
        findById: jest.fn().mockResolvedValue({
          id: 'stu_1',
          realName: 'Zhang San',
          englishName: 'Alice',
          nickname: 'Ali',
          status: 'ACTIVE',
        }),
      };
      const existingRecord = {
        id: 'lp_c',
        targetType: 'CLASS',
        targetId: 'cls_1',
        coursewareId: 'cw_c',
        currentLevelId: null,
        processNote: 'old note',
        status: 'ACTIVE',
        sortOrder: 1,
        version: 1,
        lastUpdatedByAccountId: null,
        lastUpdatedByRole: null,
        lastUpdatedAt: null,
        lastTeacherUpdatedAt: null,
        primaryTeacherProfileId: null,
        teacherUpdateStats: {},
        boundAt: new Date('2026-01-01T00:00:00.000Z'),
        removedAt: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      const learningProgressMapper = {
        listActiveByTarget: jest.fn().mockResolvedValue([
          { id: 'lp_c', coursewareId: 'cw_c', currentLevelId: null, version: 1 },
          { id: 'lp_other', coursewareId: 'cw_other', currentLevelId: null, version: 2 },
        ]),
        findByIdForUpdate: jest.fn().mockResolvedValue(existingRecord),
        updateProgressOptimistic: jest
          .fn()
          .mockImplementation(
            async (
              id: string,
              currentLevelId: string | null,
              processNote: string,
              expectedVersion: number,
              auditMeta: Record<string, unknown>
            ) => ({
              ...existingRecord,
              id,
              currentLevelId,
              processNote,
              version: expectedVersion + 1,
              ...auditMeta,
            })
          ),
      };
      const classStudentMapper = {
        listByClassId: jest.fn().mockResolvedValue([
          { studentProfileId: 'stu_1', status: 'REMOVED' },
        ]),
      };
      const auditLogMapper = { append: jest.fn().mockResolvedValue({}) };
      const learningProgressService = new LearningProgressService({
        learningProgressMapper: learningProgressMapper as unknown as LearningProgressMapper,
        coursewareLevelMapper: { findById: jest.fn() } as unknown as CoursewareLevelMapper,
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        classMapper: classMapper as unknown as ClassMapper,
        classStudentMapper: classStudentMapper as unknown as ClassStudentMapper,
        auditLogMapper: auditLogMapper as unknown as AuditLogMapper,
        now: () => Date.parse('2026-12-14T00:00:00.000Z'),
      });
      const adapter = new TeacherNotesAdapter({
        studentProfileMapper: studentProfileMapper as unknown as StudentProfileMapper,
        learningProgressMapper: learningProgressMapper as unknown as LearningProgressMapper,
        entityStateLogMapper: entityStateLogMapper as unknown as EntityStateLogMapper,
        classMapper: classMapper as unknown as ClassMapper,
        learningProgressService,
      });

      const res = await adapter.applyHandoffNotes(
        {
          items: [
            {
              targetType: 'CLASS',
              targetKey: 'cls_1',
              processNote: 'Alice did great today',
              confirmMatchedWords: ['Alice'],
            },
          ],
          actor,
        },
        txClient
      );

      expect(res).toEqual({ applied: 1, skippedTargetKeys: [] });
      expect(learningProgressMapper.updateProgressOptimistic).toHaveBeenCalledWith(
        'lp_c',
        null,
        'Alice did great today',
        1,
        expect.objectContaining({
          lastUpdatedByAccountId: 'acc_teacher',
          lastUpdatedByRole: 'teacher',
          lastUpdatedAt: new Date('2026-12-14T00:00:00.000Z'),
        }),
        txClient
      );
      expect(entityStateLogMapper.append).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'GROUP_CLASS',
          entityId: 'cls_1',
          reason: 'HANDOFF_NOTE_UPDATED',
          contextJson: {
            processNoteUpdated: true,
            studentNoteUpdated: false,
            learningProgressId: 'lp_c',
          },
        }),
        txClient
      );
    });
  });

  describe('OrderDeductionAdapter', () => {
    it('delegates all three transactional methods without rewriting arguments', async () => {
      const checkResult = { pendingOrderIds: ['ord_1'], hasProofPendingOrder: true };
      const cancelledOrder = { id: 'ord_1', status: 'CANCELLED' };
      const createdResult = {
        orderId: 'ord_9',
        timeslotIds: ['ts_1', 'ts_2'],
        priceTierPoints: 120,
      };
      const courseOrderService = {
        checkActiveAutoRenewalOrders: jest.fn().mockResolvedValue(checkResult),
        cancelOrderWithClient: jest.fn().mockResolvedValue(cancelledOrder),
        createPaidTempOrderAndMintTimeslots: jest.fn().mockResolvedValue(createdResult),
      };
      const adapter = new OrderDeductionAdapter({
        courseOrderService: courseOrderService as unknown as CourseOrderService,
      });

      await expect(
        adapter.checkActiveAutoRenewalOrders(txClient, 'stu_1')
      ).resolves.toBe(checkResult);
      await expect(
        adapter.cancelOrderWithClient(txClient, 'ord_1', 'acc_1', 'order expired', 'trace_1')
      ).resolves.toBe(cancelledOrder);
      const params = {
        studentProfileId: 'stu_1',
        teacherProfileId: 'tch_1',
        slotCount: 2,
        lessonDateUtc8: '2026-12-20',
        actorAccountId: 'acc_1',
        actorRole: 'MONITOR' as const,
        proofKeys: ['proof_1'],
        traceId: 'trace_2',
      };
      await expect(
        adapter.createPaidTempOrderAndMintTimeslots(txClient, params)
      ).resolves.toBe(createdResult);

      expect(courseOrderService.checkActiveAutoRenewalOrders).toHaveBeenCalledWith(
        txClient,
        'stu_1'
      );
      expect(courseOrderService.cancelOrderWithClient).toHaveBeenCalledWith(
        txClient,
        'ord_1',
        'acc_1',
        'order expired',
        'trace_1'
      );
      expect(courseOrderService.createPaidTempOrderAndMintTimeslots).toHaveBeenCalledWith(
        txClient,
        params
      );
    });

    it('propagates service errors unchanged', async () => {
      const failure = new ApiError('Order cannot be cancelled', 409, 'ORDER_STATE_CHANGED');
      const courseOrderService = {
        cancelOrderWithClient: jest.fn().mockRejectedValue(failure),
      };
      const adapter = new OrderDeductionAdapter({
        courseOrderService: courseOrderService as unknown as CourseOrderService,
      });

      const error = await adapter
        .cancelOrderWithClient(txClient, 'ord_1', 'acc_1', 'reason')
        .catch((err) => err);

      expect(error).toBe(failure);
    });
  });
});

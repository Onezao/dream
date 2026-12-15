/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type { APIRequestContext } from '@playwright/test';

export interface RunApis {
  adminApi: APIRequestContext;
  monitorApi: APIRequestContext;
  parentApi: APIRequestContext;
}

export interface TestStudent {
  id: string;
  nickname: string;
  englishName: string;
  surnameInitial: string;
}

export interface AvailableSlot {
  teacherId: string;
  teacherDisplayName: string;
  priceTierPoints: number;
  lessonDate: string;
  slotStartAt: string;
}

export interface PaidOneOnOneOrder {
  orderId: string;
  holderAccountId: string;
  priceTierPoints: number;
  receivedPoints: number;
  lessonCount: number;
}

export interface TeacherLeaveRecord {
  teacherId: string;
  lessonDate: string;
  slotStartAt: string;
}

function unwrapData<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function randomLowerLetters(len: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function formatIsoDateOffset(daysFromToday: number): string {
  const date = new Date(Date.now() + daysFromToday * 86_400_000);
  return date.toISOString().slice(0, 10);
}

export interface RunContext {
  runId: string;
  createTestStudent: () => Promise<TestStudent>;
  uploadOrderProof: (roleApi?: APIRequestContext) => Promise<string>;
  findAvailableSlot: (options: {
    teacherDisplayName?: string;
    teacherId?: string;
    studentProfileId?: string;
    classId?: string;
    mode?: 'TEMP' | 'GROUP' | 'FIXED';
    minDaysAhead?: number;
  }) => Promise<AvailableSlot>;
  findFourWeekFixedSlots: (options: {
    teacherDisplayName: string;
    studentProfileId?: string;
  }) => Promise<{
    teacherId: string;
    priceTierPoints: number;
    slots: Array<{ lessonDate: string; slotStartAt: string }>;
    extraTempSlot: AvailableSlot;
  }>;
  findTwoSlotsForTeacher: (options: {
    teacherDisplayName: string;
    studentProfileId?: string;
    minDaysAhead?: number;
  }) => Promise<[AvailableSlot, AvailableSlot]>;
  findOverlappingSlot: (options: {
    primaryTeacherName: string;
    substituteTeacherName: string;
    studentProfileId?: string;
    minDaysAhead?: number;
  }) => Promise<{ primary: AvailableSlot; substituteTeacherId: string; substitutePriceTierPoints: number }>;
  createPaidOneOnOneOrder: (options: {
    studentProfileId: string;
    teacherId: string;
    priceTierPoints: number;
    lessonCount: number;
  }) => Promise<PaidOneOnOneOrder>;
  scheduleOneOnOneSlot: (options: {
    studentProfileId: string;
    slot: AvailableSlot;
    tag?: string;
  }) => Promise<string>;
  trackStudent: (student: TestStudent) => void;
  trackOrder: (orderId: string) => void;
  trackTimeslot: (timeslotId: string) => void;
  trackTeacherLeave: (leave: TeacherLeaveRecord) => void;
  trackSubstitutionTicket: (ticketId: string) => void;
  trackGroupClass: (classId: string) => void;
  cleanup: () => Promise<string[]>;
}

/**
 * Create an isolated test-data factory with reverse-order teardown for live E2E journeys.
 */
export function createRunContext(apis: RunApis): RunContext {
  const suffix = randomLowerLetters(2);
  const runId = `E2E_${Date.now().toString(36)}_${suffix}`;

  const createdStudents: TestStudent[] = [];
  const trackedOrderIds: string[] = [];
  const trackedTimeslotIds: string[] = [];
  const trackedTeacherLeaves: TeacherLeaveRecord[] = [];
  const trackedTicketIds: string[] = [];
  const trackedClassIds: string[] = [];

  async function fetchBoard(
    studentProfileId?: string,
    minDaysAhead = 2,
    mode: 'TEMP' | 'GROUP' | 'FIXED' = 'TEMP',
    classId?: string
  ) {
    const dateFrom = formatIsoDateOffset(minDaysAhead);
    const dateTo = formatIsoDateOffset(minDaysAhead + 12);
    const params = new URLSearchParams({
      mode,
      dateFrom,
      dateTo,
    });
    if (studentProfileId) {
      params.set('studentProfileId', studentProfileId);
    }
    if (classId) {
      params.set('classId', classId);
    }
    const res = await apis.monitorApi.get(
      `/api/dream/v1/scheduling/availability-board?${params.toString()}`
    );
    if (!res.ok()) {
      throw new Error(`Failed to query availability-board (${res.status()}): ${await res.text()}`);
    }
    const board = unwrapData<{
      teachers: Array<{
        teacherId: string;
        displayName: string;
        priceTierPoints: number;
        availableByDate: Record<string, string[]>;
      }>;
    }>(await res.json());
    return { board, dateFrom, dateTo };
  }

  return {
    runId,

    async createTestStudent(): Promise<TestStudent> {
      const englishName = `Ete${randomLowerLetters(6)}`;
      const nicknameSuffix = randomLowerLetters(2);
      const age = 8 + (Date.now() % 8);
      const res = await apis.parentApi.post('/api/dream/v1/parent/student-profiles', {
        data: {
          realName: runId.slice(0, 32),
          englishName,
          surnameInitial: 'E',
          nicknameSuffix,
          age,
          gender: 'undisclosed',
          contactInfo: `e2e-${runId.slice(-10)}`,
        },
      });
      if (!res.ok()) {
        throw new Error(`Failed to create test student (${res.status()}): ${await res.text()}`);
      }
      const student = unwrapData<TestStudent>(await res.json());
      createdStudents.push(student);
      return student;
    },

    async uploadOrderProof(roleApi: APIRequestContext = apis.monitorApi): Promise<string> {
      const filePath = path.resolve(process.cwd(), 'e2e-live/assets/test-proof.png');
      const fileBuffer = fs.readFileSync(filePath);

      const urlRes = await roleApi.post('/api/dream/v1/files/upload-url', {
        data: {
          bizType: 'order_payment_proof',
          contentType: 'image/png',
          fileSizeBytes: fileBuffer.byteLength,
          fileName: `${runId}-proof.png`,
        },
      });
      if (!urlRes.ok()) {
        throw new Error(`Failed to request upload-url (${urlRes.status()}): ${await urlRes.text()}`);
      }
      const { uploadUrl, key } = unwrapData<{ uploadUrl: string; key: string }>(await urlRes.json());

      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/png',
        },
        body: fileBuffer,
      });
      if (!putRes.ok) {
        throw new Error(`Failed to PUT proof file to object storage (${putRes.status})`);
      }

      return key;
    },

    async findAvailableSlot(options): Promise<AvailableSlot> {
      const minDaysAhead = options.minDaysAhead ?? 2;
      const { board, dateFrom, dateTo } = await fetchBoard(
        options.studentProfileId,
        minDaysAhead,
        options.mode ?? 'TEMP',
        options.classId
      );

      const teacher = board.teachers.find((item) => {
        if (options.teacherId && item.teacherId === options.teacherId) {
          return true;
        }
        if (options.teacherDisplayName && item.displayName === options.teacherDisplayName) {
          return true;
        }
        return !options.teacherId && !options.teacherDisplayName;
      });

      if (!teacher) {
        throw new Error(
          `Target teacher not found in availability-board (${options.teacherDisplayName ?? options.teacherId ?? 'any'})`
        );
      }

      const sortedDates = Object.keys(teacher.availableByDate).sort();
      for (const lessonDate of sortedDates) {
        const slots = teacher.availableByDate[lessonDate] ?? [];
        if (slots.length > 0) {
          return {
            teacherId: teacher.teacherId,
            teacherDisplayName: teacher.displayName,
            priceTierPoints: teacher.priceTierPoints,
            lessonDate,
            slotStartAt: slots[0],
          };
        }
      }

      throw new Error(
        `No open slots found for teacher ${teacher.displayName} between ${dateFrom} and ${dateTo}`
      );
    },

    async findFourWeekFixedSlots(options) {
      const { board } = await fetchBoard(options.studentProfileId, 1, 'FIXED');
      const teacher = board.teachers.find((t) => t.displayName === options.teacherDisplayName);
      if (!teacher) {
        throw new Error(`Teacher not found on FIXED board: ${options.teacherDisplayName}`);
      }

      const todayIso = formatIsoDateOffset(0);
      const sortedDates = Object.keys(teacher.availableByDate)
        .filter((d) => d > todayIso)
        .sort();

      let baseDate: string | null = null;
      let baseSlot: string | null = null;
      for (const d of sortedDates) {
        const list = teacher.availableByDate[d] ?? [];
        if (list.length > 0) {
          baseDate = d;
          baseSlot = list[0];
          break;
        }
      }
      if (!baseDate || !baseSlot) {
        throw new Error(`No future FIXED slot found for ${options.teacherDisplayName}`);
      }

      const addDays = (iso: string, days: number): string => {
        const dt = new Date(`${iso}T00:00:00Z`);
        dt.setUTCDate(dt.getUTCDate() + days);
        return dt.toISOString().slice(0, 10);
      };

      const slots = [0, 7, 14, 21].map((offset) => ({
        lessonDate: addDays(baseDate!, offset),
        slotStartAt: baseSlot!,
      }));

      // Find another distinct slot for quick-book-and-order
      let extraTempSlot: AvailableSlot | null = null;
      for (const d of sortedDates) {
        for (const s of teacher.availableByDate[d] ?? []) {
          if (d !== baseDate || s !== baseSlot) {
            extraTempSlot = {
              teacherId: teacher.teacherId,
              teacherDisplayName: teacher.displayName,
              priceTierPoints: teacher.priceTierPoints,
              lessonDate: d,
              slotStartAt: s,
            };
            break;
          }
        }
        if (extraTempSlot) {
          break;
        }
      }
      if (!extraTempSlot) {
        throw new Error(`No extra slot available for quick-book-and-order`);
      }

      return {
        teacherId: teacher.teacherId,
        priceTierPoints: teacher.priceTierPoints,
        slots,
        extraTempSlot,
      };
    },

    async findTwoSlotsForTeacher(options): Promise<[AvailableSlot, AvailableSlot]> {
      const { board, dateFrom, dateTo } = await fetchBoard(
        options.studentProfileId,
        options.minDaysAhead ?? 2
      );
      const teacher = board.teachers.find((t) => t.displayName === options.teacherDisplayName);
      if (!teacher) {
        throw new Error(`Teacher not found: ${options.teacherDisplayName}`);
      }
      const found: AvailableSlot[] = [];
      for (const lessonDate of Object.keys(teacher.availableByDate).sort()) {
        for (const slotStartAt of teacher.availableByDate[lessonDate] ?? []) {
          found.push({
            teacherId: teacher.teacherId,
            teacherDisplayName: teacher.displayName,
            priceTierPoints: teacher.priceTierPoints,
            lessonDate,
            slotStartAt,
          });
          if (found.length === 2) {
            return [found[0], found[1]];
          }
        }
      }
      throw new Error(
        `Less than 2 open slots found for ${options.teacherDisplayName} between ${dateFrom} and ${dateTo}`
      );
    },

    async findOverlappingSlot(options) {
      const { board, dateFrom, dateTo } = await fetchBoard(
        options.studentProfileId,
        options.minDaysAhead ?? 2
      );
      const primary = board.teachers.find((t) => t.displayName === options.primaryTeacherName);
      const sub = board.teachers.find((t) => t.displayName === options.substituteTeacherName);
      if (!primary || !sub) {
        throw new Error(
          `Teachers not found on board: ${options.primaryTeacherName} / ${options.substituteTeacherName}`
        );
      }
      for (const lessonDate of Object.keys(primary.availableByDate).sort()) {
        const subSet = new Set(sub.availableByDate[lessonDate] ?? []);
        for (const slotStartAt of primary.availableByDate[lessonDate] ?? []) {
          if (subSet.has(slotStartAt)) {
            return {
              primary: {
                teacherId: primary.teacherId,
                teacherDisplayName: primary.displayName,
                priceTierPoints: primary.priceTierPoints,
                lessonDate,
                slotStartAt,
              },
              substituteTeacherId: sub.teacherId,
              substitutePriceTierPoints: sub.priceTierPoints,
            };
          }
        }
      }
      throw new Error(
        `No overlapping slot between ${options.primaryTeacherName} and ${options.substituteTeacherName} (${dateFrom}..${dateTo})`
      );
    },

    async createPaidOneOnOneOrder(options): Promise<PaidOneOnOneOrder> {
      const priceTiersRes = await apis.adminApi.get('/api/dream/v1/admin/price-tiers');
      if (!priceTiersRes.ok()) {
        throw new Error(`Failed to fetch price tiers (${priceTiersRes.status()})`);
      }
      const priceTiers = unwrapData<Array<{ id: string; points: number; status: string }>>(
        await priceTiersRes.json()
      );
      const tier = priceTiers.find(
        (t) => t.points === options.priceTierPoints && t.status === 'ACTIVE'
      );
      if (!tier) {
        throw new Error(`No active price tier for ${options.priceTierPoints} points`);
      }

      const proofKey = await this.uploadOrderProof(apis.monitorApi);
      const receivedPoints = options.priceTierPoints * options.lessonCount;

      const createRes = await apis.monitorApi.post('/api/dream/v1/orders', {
        data: {
          studentProfileId: options.studentProfileId,
          intendedTeacherProfileId: options.teacherId,
          hasExtraPrepFee: false,
          items: [{ priceTierId: tier.id, lessonCount: options.lessonCount }],
          receivedPoints,
          forceSubmit: false,
          proofKeys: [proofKey],
        },
      });
      if (!createRes.ok()) {
        throw new Error(`Create 1v1 order failed (${createRes.status()}): ${await createRes.text()}`);
      }
      const created = unwrapData<{ id: string; holderAccountId: string; editVersion: number }>(
        await createRes.json()
      );
      this.trackOrder(created.id);

      const confirmRes = await apis.monitorApi.post(
        `/api/dream/v1/orders/${created.id}/confirm-payment`,
        { data: { expectedEditVersion: created.editVersion } }
      );
      if (!confirmRes.ok()) {
        throw new Error(`Confirm payment failed (${confirmRes.status()}): ${await confirmRes.text()}`);
      }

      return {
        orderId: created.id,
        holderAccountId: created.holderAccountId,
        priceTierPoints: options.priceTierPoints,
        receivedPoints,
        lessonCount: options.lessonCount,
      };
    },

    async scheduleOneOnOneSlot(options): Promise<string> {
      const res = await apis.monitorApi.post('/api/dream/v1/scheduling/batches', {
        data: {
          mode: 'TEMP_1V1',
          teacherId: options.slot.teacherId,
          studentProfileId: options.studentProfileId,
          priceTierPoints: options.slot.priceTierPoints,
          slots: [
            {
              lessonDate: options.slot.lessonDate,
              slotStartAt: options.slot.slotStartAt,
            },
          ],
          idempotencyKey: `${runId}_${options.tag ?? 'sched'}_${Date.now().toString(36)}`,
        },
      });
      if (!res.ok()) {
        throw new Error(`Schedule slot failed (${res.status()}): ${await res.text()}`);
      }
      const body = unwrapData<{ slotIds?: string[] }>(await res.json());
      const slotId = body.slotIds?.[0];
      if (!slotId) {
        throw new Error('Schedule slot returned empty slotIds');
      }
      this.trackTimeslot(slotId);
      return slotId;
    },

    trackStudent(student: TestStudent): void {
      if (!createdStudents.some((s) => s.id === student.id)) {
        createdStudents.push(student);
      }
    },

    trackOrder(orderId: string): void {
      if (!trackedOrderIds.includes(orderId)) {
        trackedOrderIds.push(orderId);
      }
    },

    trackTimeslot(timeslotId: string): void {
      if (!trackedTimeslotIds.includes(timeslotId)) {
        trackedTimeslotIds.push(timeslotId);
      }
    },

    trackTeacherLeave(leave: TeacherLeaveRecord): void {
      trackedTeacherLeaves.push(leave);
    },

    trackSubstitutionTicket(ticketId: string): void {
      if (!trackedTicketIds.includes(ticketId)) {
        trackedTicketIds.push(ticketId);
      }
    },

    trackGroupClass(classId: string): void {
      if (!trackedClassIds.includes(classId)) {
        trackedClassIds.push(classId);
      }
    },

    async cleanup(): Promise<string[]> {
      const warnings: string[] = [];

      // 0. Revoke substitution tickets & resume teacher leaves so teacher availability is restored
      for (const ticketId of [...trackedTicketIds].reverse()) {
        try {
          await apis.monitorApi.post(`/api/dream/v1/substitution/tickets/${ticketId}/revoke`, {
            data: { reason: `E2E cleanup ${runId}` },
          });
        } catch {
          // ignore if already revoked/released
        }
      }

      for (const timeslotId of [...trackedTimeslotIds].reverse()) {
        try {
          await apis.monitorApi.post('/api/dream/v1/attendance/pending-release', {
            data: { timeslotId, reason: `E2E cleanup ${runId}` },
          });
        } catch {
          // ignore if not in PENDING_REASSIGN
        }
      }

      for (const leave of [...trackedTeacherLeaves].reverse()) {
        try {
          await apis.monitorApi.post('/api/dream/v1/attendance/teacher-leave/resume', {
            data: {
              teacherId: leave.teacherId,
              lessonDate: leave.lessonDate,
              slotStartAts: [leave.slotStartAt],
            },
          });
        } catch (err) {
          warnings.push(
            `resume teacher leave ${leave.lessonDate} ${leave.slotStartAt}: ${(err as Error).message}`
          );
        }
      }

      // 1. Release tracked scheduled timeslots
      for (const timeslotId of [...trackedTimeslotIds].reverse()) {
        try {
          await apis.monitorApi.post(`/api/dream/v1/scheduling/timeslots/${timeslotId}/unschedule`);
        } catch (err) {
          warnings.push(`unschedule ${timeslotId}: ${(err as Error).message}`);
        }
      }

      // 1b. Dissolve any still-active test group classes before archiving students
      for (const classId of [...trackedClassIds].reverse()) {
        try {
          const dissolveRes = await apis.monitorApi.post(
            `/api/dream/v1/classes/${classId}/dissolve`,
            {
              data: {
                dissolveReason: 'OTHER_OBJECTIVE_REASON',
                dissolveDisposition: 'REFUND_CLOSE',
                dissolveRemark: `E2E cleanup ${runId}`,
              },
            }
          );
          // 409 means already dissolved or archived; ignore
          if (!dissolveRes.ok() && dissolveRes.status() !== 409) {
            warnings.push(
              `dissolve class ${classId} (${dissolveRes.status()}): ${await dissolveRes.text()}`
            );
          }
        } catch (err) {
          warnings.push(`dissolve class ${classId}: ${(err as Error).message}`);
        }
      }

      // 2. Cancel any still-pending orders
      for (const orderId of [...trackedOrderIds].reverse()) {
        try {
          const detailRes = await apis.adminApi.get(`/api/dream/v1/orders/${orderId}`);
          if (!detailRes.ok()) {
            continue;
          }
          const detail = unwrapData<{ status: string; editVersion: number }>(await detailRes.json());
          if (detail.status === 'PENDING_CONFIRM') {
            await apis.adminApi.post(`/api/dream/v1/orders/${orderId}/cancel`, {
              data: {
                reason: `E2E cleanup ${runId}`,
                expectedEditVersion: detail.editVersion,
              },
            });
          }
        } catch (err) {
          warnings.push(`cancel order ${orderId}: ${(err as Error).message}`);
        }
      }

      // 3. Zero out any remaining paid credits via deduction, then delete or archive test student
      for (const student of [...createdStudents].reverse()) {
        try {
          const previewRes = await apis.monitorApi.post('/api/dream/v1/orders/deductions/preview', {
            data: { studentProfileId: student.id },
          });
          if (previewRes.ok()) {
            let preview = unwrapData<{
              studentCanonicalName?: string;
              blockingFutureSlots?: Array<{ timeslotId?: string; id?: string }>;
              groups?: Array<{
                priceTierPoints: number;
                extraPrepFeePoints: 0 | 10;
                holderAccountId: string;
                lessonCount: number;
              }>;
            }>(await previewRes.json());

            for (const slot of preview.blockingFutureSlots ?? []) {
              const slotId = slot.timeslotId || slot.id;
              if (slotId) {
                await apis.monitorApi.post(
                  `/api/dream/v1/scheduling/timeslots/${slotId}/unschedule`
                );
              }
            }

            if ((preview.blockingFutureSlots ?? []).length > 0) {
              const refreshedRes = await apis.monitorApi.post(
                '/api/dream/v1/orders/deductions/preview',
                { data: { studentProfileId: student.id } }
              );
              if (refreshedRes.ok()) {
                preview = unwrapData(await refreshedRes.json());
              }
            }

            const groups = (preview.groups ?? [])
              .filter((g) => g.lessonCount > 0)
              .map((g) => ({
                priceTierPoints: g.priceTierPoints,
                extraPrepFeePoints: g.extraPrepFeePoints,
                holderId: g.holderAccountId,
                lessonCount: g.lessonCount,
              }));

            const totalLessons = groups.reduce((acc, g) => acc + g.lessonCount, 0);
            if (totalLessons > 0) {
              const deductRes = await apis.monitorApi.post('/api/dream/v1/orders/deductions', {
                data: {
                  studentProfileId: student.id,
                  groups,
                  financeRemark: `E2E cleanup ${runId}`,
                  confirmNickname: preview.studentCanonicalName || student.nickname,
                  confirmTotalLessons: totalLessons,
                  proofKeys: [],
                },
              });
              if (!deductRes.ok()) {
                warnings.push(
                  `deduct ${student.id} (${deductRes.status()}): ${await deductRes.text()}`
                );
              }
            }
          }
        } catch (err) {
          warnings.push(`deduct preview ${student.id}: ${(err as Error).message}`);
        }

        try {
          const delRes = await apis.parentApi.delete(
            `/api/dream/v1/parent/student-profiles/${student.id}`
          );
          if (!delRes.ok()) {
            const archRes = await apis.parentApi.post(
              `/api/dream/v1/parent/student-profiles/${student.id}/archive`
            );
            if (!archRes.ok()) {
              warnings.push(
                `archive student ${student.id} (${archRes.status()}): ${await archRes.text()}`
              );
            }
          }
        } catch (err) {
          warnings.push(`remove student ${student.id}: ${(err as Error).message}`);
        }
      }

      return warnings;
    },
  };
}

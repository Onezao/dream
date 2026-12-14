/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  ClassMapper,
  CourseOrderMapper,
  CourseOrderProofMapper,
  CreditDeductionMapper,
  CreditDeductionOrderSliceMapper,
  CreditDeductionProofMapper,
  FileAccessGuardInput,
  FileAccessGuardPort,
  IdentityContextService,
  MonitorProfileMapper,
  StudentProfileMapper,
  TeacherProfileMapper,
  TeacherSalaryReportMapper,
  TimeslotMapper,
  TransferOrderMapper,
} from '@topeetop/dream-core';
import { getIdentityContextService } from '../middlewares/auth.middleware.js';

/**
 * TEMPORARY: private file read access is allowed for every authenticated account for non-QR
 * resource types until their module-specific FileAccessGuardPort ownership policies are wired.
 */
export const authenticatedUserFileGuard: FileAccessGuardPort = {
  async assertCanRead(): Promise<void> {
    return undefined;
  },
};

export interface DreamFileAccessGuardDeps {
  identityService?: IdentityContextService;
  studentProfileMapper?: StudentProfileMapper;
  monitorProfileMapper?: MonitorProfileMapper;
  teacherProfileMapper?: TeacherProfileMapper;
  courseOrderMapper?: CourseOrderMapper;
  courseOrderProofMapper?: CourseOrderProofMapper;
  timeslotMapper?: TimeslotMapper;
  transferOrderMapper?: TransferOrderMapper;
  creditDeductionMapper?: CreditDeductionMapper;
  creditDeductionSliceMapper?: CreditDeductionOrderSliceMapper;
  creditDeductionProofMapper?: CreditDeductionProofMapper;
  classMapper?: ClassMapper;
  teacherSalaryReportMapper?: TeacherSalaryReportMapper;
  fallbackGuard?: FileAccessGuardPort;
}

function forbiddenError(): ApiError {
  return new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN');
}

function forbiddenFileAccessError(): ApiError {
  return new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN_FILE_ACCESS');
}

/**
 * Creates the production FileAccessGuardPort enforcing role & ownership checks for
 * `student_classin_qr`, `teacher_classin_qr`, `monitor_wechat_qr`, `course_order`
 * (order proofs), `credit_deduction` (refund proofs), `transfer_order`
 * (`transfer_proof`), and `salary_report` (`salary_payout_proof`) private files while
 * delegating other resource types to `fallbackGuard`.
 */
export function createDreamFileAccessGuard(
  deps: DreamFileAccessGuardDeps = {}
): FileAccessGuardPort {
  const studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper();
  const monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper();
  const teacherProfileMapper = deps.teacherProfileMapper ?? new TeacherProfileMapper();
  const courseOrderMapper = deps.courseOrderMapper ?? new CourseOrderMapper();
  const courseOrderProofMapper = deps.courseOrderProofMapper ?? new CourseOrderProofMapper();
  const timeslotMapper = deps.timeslotMapper ?? new TimeslotMapper();
  const transferOrderMapper = deps.transferOrderMapper ?? new TransferOrderMapper();
  const creditDeductionMapper = deps.creditDeductionMapper ?? new CreditDeductionMapper();
  const creditDeductionSliceMapper =
    deps.creditDeductionSliceMapper ?? new CreditDeductionOrderSliceMapper();
  const creditDeductionProofMapper =
    deps.creditDeductionProofMapper ?? new CreditDeductionProofMapper();
  const classMapper = deps.classMapper ?? new ClassMapper();
  const teacherSalaryReportMapper =
    deps.teacherSalaryReportMapper ?? new TeacherSalaryReportMapper();
  const fallbackGuard = deps.fallbackGuard ?? authenticatedUserFileGuard;

  const assertStudentQrAccess = async (input: FileAccessGuardInput): Promise<void> => {
    if (!input.actorAccountId || !input.resourceId) {
      throw forbiddenError();
    }

    const profile = await studentProfileMapper.findById(input.resourceId);
    if (
      !profile ||
      !profile.classinQrKey ||
      !input.key.startsWith('private/dream/students/qr/') ||
      profile.classinQrKey !== input.key
    ) {
      throw forbiddenError();
    }

    const identityService = deps.identityService ?? getIdentityContextService();
    const snapshot = await identityService.resolveRolesFromCache(input.actorAccountId);
    const effectiveRoles = snapshot?.effectiveRoles ?? [];

    if (effectiveRoles.includes('admin')) {
      return undefined;
    }

    if (effectiveRoles.includes('monitor') && snapshot?.monitorProfile?.id) {
      const monitorProfileId = snapshot.monitorProfile.id;
      if (profile.status === 'UNBOUND' && profile.trialOwnerMonitorId === monitorProfileId) {
        return undefined;
      }
      if (profile.status === 'ACTIVE') {
        const monitorProfile = await monitorProfileMapper.findById(monitorProfileId);
        if (
          monitorProfile &&
          monitorProfile.status !== 'RESIGNED' &&
          (await studentProfileMapper.hasMonitorDynamicAccess(
            monitorProfileId,
            monitorProfile.accountId,
            profile.id
          ))
        ) {
          return undefined;
        }
      }
    }

    if (
      effectiveRoles.includes('parent') &&
      profile.accountId !== null &&
      profile.accountId === input.actorAccountId
    ) {
      return undefined;
    }

    throw forbiddenError();
  };

  const assertTeacherQrAccess = async (input: FileAccessGuardInput): Promise<void> => {
    if (!input.actorAccountId || !input.resourceId) {
      throw forbiddenError();
    }

    const profile = await teacherProfileMapper.findById(input.resourceId);
    if (
      !profile ||
      !profile.classinQrKey ||
      !input.key.startsWith('private/dream/teachers/qr/') ||
      profile.classinQrKey !== input.key
    ) {
      throw forbiddenError();
    }

    const identityService = deps.identityService ?? getIdentityContextService();
    const snapshot = await identityService.resolveRolesFromCache(input.actorAccountId);
    const effectiveRoles = snapshot?.effectiveRoles ?? [];

    if (effectiveRoles.includes('admin')) {
      return undefined;
    }

    if (effectiveRoles.includes('monitor') && snapshot?.monitorProfile?.id) {
      const monitorProfile = await monitorProfileMapper.findById(snapshot.monitorProfile.id);
      if (monitorProfile && monitorProfile.status !== 'RESIGNED') {
        return undefined;
      }
    }

    if (effectiveRoles.includes('teacher') && snapshot?.teacherProfile?.id === profile.id) {
      return undefined;
    }

    if (effectiveRoles.includes('parent')) {
      const paidOrders = await courseOrderMapper.listByFilter({
        parentAccountId: input.actorAccountId,
        status: 'PAID',
        orderKind: 'ONE_ON_ONE',
        limit: 1,
      });
      if (paidOrders.length > 0) {
        return undefined;
      }
    }

    throw forbiddenError();
  };

  const assertMonitorQrAccess = async (input: FileAccessGuardInput): Promise<void> => {
    if (!input.actorAccountId || !input.resourceId) {
      throw forbiddenError();
    }

    const monitor = await monitorProfileMapper.findById(input.resourceId);
    if (
      !monitor ||
      !monitor.wechatQrKey ||
      !input.key.startsWith('private/dream/monitors/qr/') ||
      monitor.wechatQrKey !== input.key
    ) {
      throw forbiddenError();
    }

    const identityService = deps.identityService ?? getIdentityContextService();
    const snapshot = await identityService.resolveRolesFromCache(input.actorAccountId);
    const effectiveRoles = snapshot?.effectiveRoles ?? [];

    if (effectiveRoles.includes('admin')) {
      return undefined;
    }

    if (effectiveRoles.includes('monitor') && snapshot?.monitorProfile?.id === monitor.id) {
      return undefined;
    }

    if (effectiveRoles.includes('teacher') && snapshot?.teacherProfile?.id) {
      const teacher = await teacherProfileMapper.findById(snapshot.teacherProfile.id);
      if (teacher && teacher.status !== 'RESIGNED' && teacher.monitorProfileId === monitor.id) {
        return undefined;
      }
    }

    if (effectiveRoles.includes('parent') && monitor.status !== 'RESIGNED') {
      return undefined;
    }

    throw forbiddenError();
  };

  const assertCourseOrderProofAccess = async (
    input: FileAccessGuardInput
  ): Promise<void> => {
    if (!input.actorAccountId || !input.resourceId) {
      throw forbiddenFileAccessError();
    }

    if (!input.key.startsWith('private/dream/orders/proofs/')) {
      throw forbiddenFileAccessError();
    }

    const order = await courseOrderMapper.findById(input.resourceId);
    if (!order) {
      throw forbiddenFileAccessError();
    }

    const proofs = await courseOrderProofMapper.listByOrderId(input.resourceId);
    if (!proofs.some((proof) => proof.objectKey === input.key)) {
      throw forbiddenFileAccessError();
    }

    const identityService = deps.identityService ?? getIdentityContextService();
    const snapshot = await identityService.resolveRolesFromCache(input.actorAccountId);
    const effectiveRoles = snapshot?.effectiveRoles ?? [];

    if (effectiveRoles.includes('admin')) {
      return undefined;
    }

    if (
      order.orderKind === 'ONE_ON_ONE' &&
      order.parentAccountId === input.actorAccountId
    ) {
      return undefined;
    }

    if (
      effectiveRoles.includes('monitor') &&
      order.holderAccountId === input.actorAccountId
    ) {
      return undefined;
    }

    const actorMonitorId = snapshot?.monitorProfile?.id ?? null;
    if (effectiveRoles.includes('monitor') && actorMonitorId) {
      const teacher = order.intendedTeacherProfileId
        ? await teacherProfileMapper.findById(order.intendedTeacherProfileId)
        : null;
      const isIntendedTeacherMonitor = teacher?.monitorProfileId === actorMonitorId;
      if (isIntendedTeacherMonitor) {
        return undefined;
      }

      if (order.orderKind === 'ONE_ON_ONE' && order.studentProfileId) {
        const hasActiveTimeslotTeacher = await timeslotMapper.hasActiveTeacherUnderMonitor(
          order.studentProfileId,
          actorMonitorId
        );
        if (hasActiveTimeslotTeacher) {
          return undefined;
        }
      }
    }

    throw forbiddenFileAccessError();
  };

  const assertTransferProofAccess = async (input: FileAccessGuardInput): Promise<void> => {
    if (!input.actorAccountId || !input.resourceId) {
      throw forbiddenFileAccessError();
    }

    if (!input.key.startsWith('private/dream/transfers/proofs/')) {
      throw forbiddenFileAccessError();
    }

    const order = await transferOrderMapper.findById(input.resourceId);
    if (!order || !order.proofFileKeys.includes(input.key)) {
      throw forbiddenFileAccessError();
    }

    const identityService = deps.identityService ?? getIdentityContextService();
    const snapshot = await identityService.resolveRolesFromCache(input.actorAccountId);
    const effectiveRoles = snapshot?.effectiveRoles ?? [];

    if (effectiveRoles.includes('admin')) {
      return undefined;
    }

    if (
      effectiveRoles.includes('monitor') &&
      order.holderAccountId === input.actorAccountId
    ) {
      return undefined;
    }

    throw forbiddenFileAccessError();
  };

  /**
   * Credit-deduction proof files live under `private/dream/refunds/proofs/`. Access is
   * allowed only to admins, the owning 1v1 parent, the deduction operator, a slice holder,
   * or the monitor who currently owns the dissolved class. Everything else fails closed.
   */
  const assertCreditDeductionProofAccess = async (
    input: FileAccessGuardInput
  ): Promise<void> => {
    if (!input.actorAccountId || !input.resourceId) {
      throw forbiddenFileAccessError();
    }

    if (!input.key.startsWith('private/dream/refunds/proofs/')) {
      throw forbiddenFileAccessError();
    }

    const deduction = await creditDeductionMapper.findById(input.resourceId);
    if (!deduction) {
      throw forbiddenFileAccessError();
    }

    const proofs = await creditDeductionProofMapper.listByDeductionId(input.resourceId);
    if (!proofs.some((proof) => proof.objectKey === input.key)) {
      throw forbiddenFileAccessError();
    }

    const identityService = deps.identityService ?? getIdentityContextService();
    const snapshot = await identityService.resolveRolesFromCache(input.actorAccountId);
    const effectiveRoles = snapshot?.effectiveRoles ?? [];

    if (effectiveRoles.includes('admin')) {
      return undefined;
    }

    if (deduction.deductionKind === 'ONE_ON_ONE_MANUAL' && deduction.studentProfileId) {
      const student = await studentProfileMapper.findById(deduction.studentProfileId);
      if (student?.accountId === input.actorAccountId) {
        return undefined;
      }
    }

    if (deduction.operatorAccountId === input.actorAccountId) {
      return undefined;
    }

    const slices = await creditDeductionSliceMapper.listByDeductionId(input.resourceId);
    if (slices.some((slice) => slice.holderAccountId === input.actorAccountId)) {
      return undefined;
    }

    const actorMonitorId = snapshot?.monitorProfile?.id ?? null;
    if (actorMonitorId && deduction.classId) {
      const groupClass = await classMapper.findById(deduction.classId);
      if (groupClass?.monitorProfileId === actorMonitorId) {
        return undefined;
      }
    }

    throw forbiddenFileAccessError();
  };

  /**
   * Salary payout proofs live under `private/dream/salaries/proofs/`. Only the permanent
   * primary administrator may read the proof bound to a salary report; every other actor
   * fails closed so `salary_report` never reaches the any-authenticated fallback.
   */
  const assertSalaryReportProofAccess = async (
    input: FileAccessGuardInput
  ): Promise<void> => {
    if (!input.actorAccountId || !input.resourceId) {
      throw forbiddenFileAccessError();
    }

    if (!input.key.startsWith('private/dream/salaries/proofs/')) {
      throw forbiddenFileAccessError();
    }

    const report = await teacherSalaryReportMapper.findById(input.resourceId);
    if (!report || !report.proofFileKey || report.proofFileKey !== input.key) {
      throw forbiddenFileAccessError();
    }

    const identityService = deps.identityService ?? getIdentityContextService();
    const snapshot = await identityService.resolveRolesFromCache(input.actorAccountId);
    const effectiveRoles = snapshot?.effectiveRoles ?? [];

    if (
      effectiveRoles.includes('admin') &&
      snapshot?.adminAccount?.isPermanentPrimary === true
    ) {
      return undefined;
    }

    throw forbiddenFileAccessError();
  };

  return {
    async assertCanRead(input: FileAccessGuardInput): Promise<void> {
      if (input.resourceType === 'student_classin_qr') {
        return assertStudentQrAccess(input);
      }
      if (input.resourceType === 'teacher_classin_qr') {
        return assertTeacherQrAccess(input);
      }
      if (input.resourceType === 'monitor_wechat_qr') {
        return assertMonitorQrAccess(input);
      }
      if (input.resourceType === 'course_order') {
        return assertCourseOrderProofAccess(input);
      }
      if (input.resourceType === 'transfer_order') {
        return assertTransferProofAccess(input);
      }
      if (input.resourceType === 'credit_deduction') {
        return assertCreditDeductionProofAccess(input);
      }
      if (input.resourceType === 'salary_report') {
        return assertSalaryReportProofAccess(input);
      }
      return fallbackGuard.assertCanRead(input);
    },
  };
}

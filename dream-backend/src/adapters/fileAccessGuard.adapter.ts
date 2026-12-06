/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { ApiError } from '@topeetop/shared-core';
import {
  FileAccessGuardInput,
  FileAccessGuardPort,
  IdentityContextService,
  MonitorProfileMapper,
  StudentProfileMapper,
} from '@topeetop/dream-core';
import { getIdentityContextService } from '../middlewares/auth.middleware.js';

/**
 * TEMPORARY: private file read access is allowed for every authenticated account for non-student-QR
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
  fallbackGuard?: FileAccessGuardPort;
}

/**
 * Creates the production FileAccessGuardPort enforcing role & ownership checks for
 * `student_classin_qr` private files while delegating other resource types to `fallbackGuard`.
 */
export function createDreamFileAccessGuard(
  deps: DreamFileAccessGuardDeps = {}
): FileAccessGuardPort {
  const studentProfileMapper = deps.studentProfileMapper ?? new StudentProfileMapper();
  const monitorProfileMapper = deps.monitorProfileMapper ?? new MonitorProfileMapper();
  const fallbackGuard = deps.fallbackGuard ?? authenticatedUserFileGuard;

  return {
    async assertCanRead(input: FileAccessGuardInput): Promise<void> {
      if (input.resourceType !== 'student_classin_qr') {
        return fallbackGuard.assertCanRead(input);
      }

      if (!input.actorAccountId || !input.resourceId) {
        throw new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN');
      }

      const profile = await studentProfileMapper.findById(input.resourceId);
      if (
        !profile ||
        !profile.classinQrKey ||
        !input.key.startsWith('private/dream/students/qr/') ||
        profile.classinQrKey !== input.key
      ) {
        throw new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN');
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

      throw new ApiError('Access to private file is forbidden', 403, 'FORBIDDEN');
    },
  };
}

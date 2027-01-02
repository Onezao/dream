/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import { telemetryContext } from '@topeetop/telemetry-core';
import {
  BindClassStudentInput,
  ClassDissolveWorkflow,
  ClassLifecycleGuardPort,
  ClassService,
  ClassStudentService,
  ClassStudentStatus,
  CoursewareService,
  CoursewareStatus,
  CoursewareUsagePort,
  CreateCoursewareInput,
  CreateCoursewareLevelInput,
  CreateGroupClassInput,
  DissolveGroupClassInput,
  GroupClassRecord,
  GroupClassStatus,
  LearningProgressActor,
  LearningProgressActorRole,
  LearningProgressAuthPort,
  LearningProgressService,
  LearningProgressTargetType,
  ParentOpenClassService,
  SaveLearningProgressConfigInput,
  SystemConfigService,
  UpdateCoursewareInput,
  UpdateCoursewareLevelInput,
  UpdateGroupClassInput,
  UpdateLearningProgressNoteInput,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface ClassCoursewareControllerDeps {
  classService?: ClassService;
  classStudentService?: ClassStudentService;
  coursewareService?: CoursewareService;
  learningProgressService?: LearningProgressService;
  classDissolveWorkflow?: ClassDissolveWorkflow;
  classLifecycleGuardPort?: ClassLifecycleGuardPort;
  coursewareUsagePort?: CoursewareUsagePort;
  learningProgressAuthPort?: LearningProgressAuthPort;
  systemConfigService?: SystemConfigService;
  parentOpenClassService?: ParentOpenClassService;
}

export class ClassCoursewareController {
  private readonly classService: ClassService;
  private readonly classStudentService: ClassStudentService;
  private readonly coursewareService: CoursewareService;
  private readonly learningProgressService: LearningProgressService;
  private readonly classDissolveWorkflow: ClassDissolveWorkflow;
  private readonly systemConfigService?: SystemConfigService;
  private readonly parentOpenClassService: ParentOpenClassService;

  constructor(deps: ClassCoursewareControllerDeps = {}) {
    this.classService =
      deps.classService ??
      new ClassService({
        classLifecycleGuardPort: deps.classLifecycleGuardPort,
      });

    this.classStudentService = deps.classStudentService ?? new ClassStudentService();

    this.coursewareService =
      deps.coursewareService ??
      new CoursewareService({
        coursewareUsagePort: deps.coursewareUsagePort,
      });

    this.learningProgressService =
      deps.learningProgressService ??
      new LearningProgressService({
        learningProgressAuthPort: deps.learningProgressAuthPort,
      });

    this.classDissolveWorkflow =
      deps.classDissolveWorkflow ??
      new ClassDissolveWorkflow({
        classLifecycleGuardPort: deps.classLifecycleGuardPort,
      });

    this.systemConfigService = deps.systemConfigService;
    this.parentOpenClassService = deps.parentOpenClassService ?? new ParentOpenClassService();
  }

  private getAuthenticatedUser(request: FastifyRequest): AuthUser {
    const user = request.user as AuthUser | undefined;
    if (!user?.id) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return user;
  }

  private resolveTraceId(request: FastifyRequest): string | undefined {
    const fromContext = telemetryContext.getTraceId();
    if (fromContext) {
      return fromContext;
    }
    const header = request.headers['x-trace-id'];
    return typeof header === 'string' && header ? header : request.id;
  }

  private isAdmin(request: FastifyRequest): boolean {
    const roles = request.identity?.effectiveRoles ?? (request.user as AuthUser | undefined)?.roles ?? [];
    return roles.includes('admin');
  }

  private buildLearningProgressActor(request: FastifyRequest): LearningProgressActor {
    const user = this.getAuthenticatedUser(request);
    const identity = request.identity;
    const primaryRole = this.isAdmin(request)
      ? 'admin'
      : identity?.primaryRole ?? user.roles[0] ?? 'parent';
    const role: LearningProgressActorRole =
      primaryRole === 'admin' || primaryRole === 'monitor' || primaryRole === 'teacher'
        ? primaryRole
        : 'parent';

    return {
      accountId: user.id,
      role,
      teacherProfileId: identity?.teacherProfile?.id,
      monitorProfileId: identity?.monitorProfile?.id,
    };
  }

  private requireMonitorProfileId(request: FastifyRequest): string {
    const monitorProfileId = request.identity?.monitorProfile?.id;
    if (!monitorProfileId) {
      throw new ApiError('Monitor profile is required', 403, 'FORBIDDEN');
    }
    return monitorProfileId;
  }

  /**
   * Loads the class and enforces monitor ownership for non-admin callers.
   * A missing class always yields 404 before any ownership information is exposed.
   */
  private async assertClassAccess(
    request: FastifyRequest,
    classId: string
  ): Promise<GroupClassRecord> {
    const found = await this.classService.getClassById(classId);
    if (
      !this.isAdmin(request) &&
      found.monitorProfileId !== this.requireMonitorProfileId(request)
    ) {
      throw new ApiError('Forbidden to access this class', 403, 'FORBIDDEN');
    }
    return found;
  }

  // ==========================================
  // Parent Open Group Classes (M1C)
  // ==========================================

  listParentOpenClasses = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const data = await this.parentOpenClassService.listOpenClassesForParent(user.id);
    return reply.status(200).send({ data });
  };

  getParentOpenClassContact = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const data = await this.parentOpenClassService.getOpenClassContactForParent(user.id, id);
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Group Classes (M1C)
  // ==========================================

  listClasses = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = (request.query ?? {}) as {
      status?: GroupClassStatus;
      monitorProfileId?: string;
      teacherProfileId?: string;
      unassignedOnly?: boolean;
    };

    // Monitors can only ever see their own classes; admins may filter freely.
    const monitorProfileId = this.isAdmin(request)
      ? query.monitorProfileId
      : this.requireMonitorProfileId(request);

    const data = await this.classService.listClasses({
      status: query.status,
      monitorProfileId,
      teacherProfileId: query.teacherProfileId,
      unassignedOnly: query.unassignedOnly,
    });
    return reply.status(200).send({ data });
  };

  getClassById = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const { id } = request.params as { id: string };
    await this.assertClassAccess(request, id);
    const data = await this.classService.getClassDetailById(id);
    return reply.status(200).send({ data });
  };

  createClass = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const body = request.body as CreateGroupClassInput;
    // Monitors may never create a class under another monitor's ownership.
    const input: CreateGroupClassInput = this.isAdmin(request)
      ? body
      : { ...body, monitorProfileId: this.requireMonitorProfileId(request) };
    const data = await this.classService.createClass(
      user.id,
      input,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  updateClass = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    await this.assertClassAccess(request, id);
    const body = request.body as UpdateGroupClassInput;
    const data = await this.classService.updateClass(
      user.id,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  archiveClass = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    await this.assertClassAccess(request, id);
    const data = await this.classService.archiveClass(
      user.id,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  dissolveClass = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    await this.assertClassAccess(request, id);
    const body = request.body as DissolveGroupClassInput;
    const data = await this.classDissolveWorkflow.dissolveEarly(
      user.id,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  searchClassStudentCandidates = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const query = request.query as { q: string };
    const data = await this.classStudentService.searchBindableStudents(query.q);
    return reply.status(200).send({ data });
  };

  listClassStudents = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const { id } = request.params as { id: string };
    await this.assertClassAccess(request, id);
    const query = (request.query ?? {}) as { status?: ClassStudentStatus };
    const statuses = query.status ? [query.status] : undefined;
    const data = await this.classStudentService.listMembers(id, statuses);
    return reply.status(200).send({ data });
  };

  bindClassStudent = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    await this.assertClassAccess(request, id);
    const body = request.body as BindClassStudentInput;
    const data = await this.classStudentService.bindStudent(
      user.id,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  removeClassStudent = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id, studentId } = request.params as { id: string; studentId: string };
    await this.assertClassAccess(request, id);
    const data = await this.classStudentService.removeStudent(
      user.id,
      id,
      studentId,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  // ==========================================
  // Coursewares & Levels (M1E)
  // ==========================================

  listCoursewares = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const query = (request.query ?? {}) as { status?: CoursewareStatus };
    const statusFilter: CoursewareStatus | null = this.isAdmin(request)
      ? query.status ?? null
      : 'ACTIVE';
    const data = await this.coursewareService.listCoursewares(statusFilter);
    return reply.status(200).send({ data });
  };

  getCoursewareById = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const { id } = request.params as { id: string };
    const data = await this.coursewareService.getCoursewareById(id);
    return reply.status(200).send({ data });
  };

  createCourseware = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const body = request.body as CreateCoursewareInput;
    const data = await this.coursewareService.createCourseware(
      user.id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  updateCourseware = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as UpdateCoursewareInput;
    const data = await this.coursewareService.updateCourseware(
      user.id,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  toggleCoursewareStatus = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as { status: CoursewareStatus };
    const data = await this.coursewareService.toggleStatus(
      user.id,
      id,
      body.status,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  deleteCourseware = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    await this.coursewareService.deleteCourseware(
      user.id,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data: { deleted: true } });
  };

  listCoursewareLevels = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const { id } = request.params as { id: string };
    const query = (request.query ?? {}) as { activeOnly?: boolean };
    const activeOnly = this.isAdmin(request) ? Boolean(query.activeOnly) : true;
    const data = await this.coursewareService.listLevels(id, activeOnly);
    return reply.status(200).send({ data });
  };

  createCoursewareLevel = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { id } = request.params as { id: string };
    const body = request.body as CreateCoursewareLevelInput;
    const data = await this.coursewareService.createLevel(
      user.id,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  updateCoursewareLevel = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { levelId } = request.params as { id: string; levelId: string };
    const body = request.body as UpdateCoursewareLevelInput;
    const data = await this.coursewareService.updateLevel(
      user.id,
      levelId,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  deleteCoursewareLevel = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const user = this.getAuthenticatedUser(request);
    const { levelId } = request.params as { id: string; levelId: string };
    await this.coursewareService.deleteLevel(
      user.id,
      levelId,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data: { deleted: true } });
  };

  // ==========================================
  // Learning Progress & 3000-char Process Note
  // ==========================================

  listLearningProgress = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildLearningProgressActor(request);
    const { targetType, targetId } = request.params as {
      targetType: LearningProgressTargetType;
      targetId: string;
    };
    const data = await this.learningProgressService.listTargetProgress(
      actor,
      targetType,
      targetId,
      this.systemConfigService
    );
    return reply.status(200).send({ data });
  };

  bindLearningProgress = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildLearningProgressActor(request);
    const { targetType, targetId } = request.params as {
      targetType: LearningProgressTargetType;
      targetId: string;
    };
    const body = request.body as SaveLearningProgressConfigInput;
    const data = await this.learningProgressService.bindCourseware(
      actor,
      targetType,
      targetId,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(201).send({ data });
  };

  updateLearningProgress = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildLearningProgressActor(request);
    const { id } = request.params as { id: string };
    const body = request.body as UpdateLearningProgressNoteInput;
    const data = await this.learningProgressService.updateProgress(
      actor,
      id,
      body,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };

  removeLearningProgress = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const actor = this.buildLearningProgressActor(request);
    const { id } = request.params as { id: string };
    const data = await this.learningProgressService.removeProgress(
      actor,
      id,
      this.resolveTraceId(request)
    );
    return reply.status(200).send({ data });
  };
}

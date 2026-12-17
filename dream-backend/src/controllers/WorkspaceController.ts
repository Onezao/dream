/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiError } from '@topeetop/shared-core';
import {
  type AdminOpsTodosQueryInput,
  EntityDisplayCacheService,
  type MonitorOpsTodosQueryInput,
  type OpsCapsulePort,
  OpsTodoAggregateAdapter,
  type OpsTodoAggregatePort,
  type ParentAssetsQueryInput,
  type ParentHomeFeedPort,
  type ParentHomeFeedQueryInput,
  ProductionParentHomeFeedAdapter,
  ProductionTeacherDashboardAdapter,
  type RoleResolutionSnapshot,
  type SystemConfigService,
  type TeacherDashboardPort,
  type TeacherDashboardQueryInput,
  WaveAOpsCapsuleAdapter,
  WorkspaceHomeService,
} from '@topeetop/dream-core';
import type { AuthUser } from '../middlewares/auth.middleware.js';

export interface WorkspaceControllerDeps {
  workspaceHomeService?: WorkspaceHomeService;
  systemConfigService?: SystemConfigService;
  parentHomeFeedPort?: ParentHomeFeedPort;
  teacherDashboardPort?: TeacherDashboardPort;
  opsCapsulePort?: OpsCapsulePort;
  opsTodoAggregatePort?: OpsTodoAggregatePort;
  entityDisplayCacheService?: EntityDisplayCacheService;
}

export class WorkspaceController {
  private readonly workspaceHomeService: WorkspaceHomeService;

  constructor(deps: WorkspaceControllerDeps = {}) {
    this.workspaceHomeService =
      deps.workspaceHomeService ??
      new WorkspaceHomeService({
        systemConfigService: deps.systemConfigService,
        parentHomeFeedPort:
          deps.parentHomeFeedPort ??
          new ProductionParentHomeFeedAdapter({
            systemConfigService: deps.systemConfigService,
            entityDisplayCacheService: deps.entityDisplayCacheService,
          }),
        teacherDashboardPort:
          deps.teacherDashboardPort ??
          new ProductionTeacherDashboardAdapter({
            systemConfigService: deps.systemConfigService,
            entityDisplayCacheService: deps.entityDisplayCacheService,
          }),
        opsCapsulePort: deps.opsCapsulePort ?? new WaveAOpsCapsuleAdapter(),
        opsTodoAggregatePort:
          deps.opsTodoAggregatePort ??
          new OpsTodoAggregateAdapter({
            entityDisplayCacheService: deps.entityDisplayCacheService,
          }),
      });
  }

  private requireIdentity(request: FastifyRequest): RoleResolutionSnapshot {
    const user = request.user as AuthUser | undefined;
    if (!user?.id || !request.identity) {
      throw new ApiError('Authentication token is required', 401, 'UNAUTHORIZED');
    }
    return request.identity;
  }

  /**
   * 公开接口：返回关于我们 / 用户协议 / 隐私保护当前版本号与生效日期
   */
  getCurrentPolicies = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const data = await this.workspaceHomeService.getCurrentPolicies();
    return reply.status(200).send({ data });
  };

  /**
   * 获取当前 4 周教学轮次与下一轮起止日期（仅 admin 附带 anchorMonday）
   */
  getTeachingCycle = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const identity = this.requireIdentity(request);
    const data = await this.workspaceHomeService.getTeachingCycle(identity);
    return reply.status(200).send({ data });
  };

  /**
   * 家长工作台首页 4 卡聚合（支持按 studentProfileId 筛选）
   */
  getParentHomeFeed = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const identity = this.requireIdentity(request);
    const query = (request.query ?? {}) as ParentHomeFeedQueryInput;
    const data = await this.workspaceHomeService.getParentHomeFeed(identity, query);
    return reply.status(200).send({ data });
  };

  /**
   * 家长端课次资产、已约 TS、订单与变动明细聚合
   */
  getParentAssetsAndBills = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const identity = this.requireIdentity(request);
    const query = (request.query ?? {}) as ParentAssetsQueryInput;
    const data = await this.workspaceHomeService.getParentAssetsAndBills(identity, query);
    return reply.status(200).send({ data });
  };

  /**
   * 老师首页周战报与前后 7 天连课合并卡片聚合
   */
  getTeacherHomeDashboard = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> => {
    const identity = this.requireIdentity(request);
    const query = (request.query ?? {}) as TeacherDashboardQueryInput;
    const data = await this.workspaceHomeService.getTeacherHomeDashboard(identity, query);
    return reply.status(200).send({ data });
  };

  /**
   * 班长首页 36px 概览微胶囊
   */
  getMonitorHomeCapsule = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const identity = this.requireIdentity(request);
    const data = await this.workspaceHomeService.getOpsCapsule(identity, 'monitor');
    return reply.status(200).send({ data });
  };

  /**
   * 管理员首页 36px 全校概览微胶囊
   */
  getAdminHomeCapsule = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const identity = this.requireIdentity(request);
    const data = await this.workspaceHomeService.getOpsCapsule(identity, 'admin');
    return reply.status(200).send({ data });
  };

  /**
   * 班长 Tab 3 全局待办聚合（本人全部 ∪ 他组 <3h 紧急驰援）
   */
  getMonitorOpsTodos = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const identity = this.requireIdentity(request);
    const query = (request.query ?? {}) as MonitorOpsTodosQueryInput;
    const data = await this.workspaceHomeService.getMonitorOpsTodos(identity, query);
    return reply.status(200).send({ data });
  };

  /**
   * 管理员 Tab 3 全校待办聚合
   */
  getAdminOpsTodos = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const identity = this.requireIdentity(request);
    const query = (request.query ?? {}) as AdminOpsTodosQueryInput;
    const data = await this.workspaceHomeService.getAdminOpsTodos(identity, query);
    return reply.status(200).send({ data });
  };
}

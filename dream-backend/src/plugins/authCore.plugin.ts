/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FastifyInstance } from 'fastify';
import {
  CacheServiceFactory,
  JwtAuthHook,
  LoggerFactory,
  executeQuery,
  setSharedConfig,
} from '@topeetop/shared-core';
import { CaptchaProvider, JwtTokenProvider, type JwtConfig } from '@topeetop/security-core';
import { EnvSecureConf } from '@topeetop/env-secure-conf';
import { DeliveryClient } from '@topeetop/delivery-client';
import { SseManager, createSseManager } from '@topeetop/sse-core';
import {
  AuthController,
  AuthService,
  PolicyController,
  StorageService,
  SystemConfigService,
  VerificationCodeController,
  VerificationCodeService,
  createAuthFastifyPlugin,
  createJwksFastifyPlugin,
} from '@topeetop/auth-core';
import {
  RegistrationInviteLinkMapper,
  type AuthSignupInput,
  type AuthSignupPort,
  type AuthSignupResult,
} from '@topeetop/dream-core';
import type { AppConfig } from '../config/env.config.js';
import { AuthAccountAdapter } from '../adapters/authAccount.adapter.js';
import { DreamValidationService } from './dreamValidation.service.js';
import { createAuthBodyPolicyHook } from './authBodyPolicy.js';
import { dreamEmailTemplateRenderer } from './emailTemplates.js';
import crypto from 'crypto';

function normalizePem(value: string): string {
  let pem = value.replace(/\\n/g, '\n').trim();
  if (pem.includes('-----BEGIN RSA PUBLIC KEY-----')) {
    try {
      pem = crypto.createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString().trim();
    } catch {
      // Keep original
    }
  }
  return pem;
}

function decryptSecretIfNeeded(rawValue?: string): string | undefined {
  if (!rawValue) {
    return undefined;
  }
  const trimmed = rawValue.trim();
  if (trimmed.startsWith('-----BEGIN')) {
    return normalizePem(trimmed);
  }
  const masterKey = process.env.SECRET_MASTER_KEY;
  if (!masterKey) {
    return normalizePem(trimmed);
  }
  return normalizePem(EnvSecureConf.decrypt(trimmed, masterKey));
}

/**
 * 构建仅保留 SSE 消息写入/清理能力的 SseManager 生产者实例（推送网关由独立 sse-server 承担）
 */
export function createSseProducer(): SseManager {
  const logger = LoggerFactory.create('sse-core');
  return createSseManager(
    (sql: string, params?: unknown[]) => executeQuery(sql, params as any[]),
    logger
  );
}

/**
 * 从环境变量构建 JwtTokenProvider（支持 two-slot 密钥轮换与密文私钥解密）
 */
export function createJwtProviderFromConfig(config: AppConfig): JwtTokenProvider | null {
  if (!config.JWT_CURRENT_PUBLIC_KEY) {
    return null;
  }

  const currentPublicKey = normalizePem(config.JWT_CURRENT_PUBLIC_KEY);
  const currentPrivateKey =
    config.JWT_CURRENT_PRIVATE_KEY ||
    decryptSecretIfNeeded(process.env.JWT_CURRENT_PRIVATE_KEY_CIPHER || process.env.JWT_PRIVATE_KEY);
  const previousPublicKey = (config.JWT_PREVIOUS_PUBLIC_KEY || process.env.JWT_PREVIOUS_PUBLIC_KEY)
    ? normalizePem(config.JWT_PREVIOUS_PUBLIC_KEY || process.env.JWT_PREVIOUS_PUBLIC_KEY!)
    : undefined;

  const jwtConfig: JwtConfig = {
    mode: 'two-slot',
    current: {
      version: config.JWT_CURRENT_VERSION,
      publicKey: currentPublicKey,
      ...(currentPrivateKey ? { privateKey: currentPrivateKey } : {}),
    },
    ...(previousPublicKey
      ? {
          previous: {
            version: config.JWT_PREVIOUS_VERSION || process.env.JWT_PREVIOUS_VERSION || 'v0',
            publicKey: previousPublicKey,
          },
        }
      : {}),
  };

  setSharedConfig({
    dbUrl: config.DB_URL,
    jwt: {
      publicKey: currentPublicKey,
      privateKey: currentPrivateKey,
      kid: config.JWT_CURRENT_VERSION,
    },
    useSsl: config.DB_USE_SSL,
  });

  return new JwtTokenProvider(jwtConfig);
}

/**
 * 在 Fastify 实例上挂载 container.tokenProvider，供 @topeetop/shared-core JwtAuthHook 读取
 */
export function decorateJwtContainer(app: FastifyInstance, jwtProvider: JwtTokenProvider): void {
  if (app.hasDecorator('container')) {
    const existing = ((app as any).container ?? {}) as Record<string, unknown>;
    existing.tokenProvider = jwtProvider;
    existing.jwt = jwtProvider;
    return;
  }
  app.decorate('container', {
    tokenProvider: jwtProvider,
    jwt: jwtProvider,
  });
}

/**
 * 初始化并挂载 @topeetop/auth-core 认证与 JWKS 插件
 */
export async function registerAuthCorePlugin(
  app: FastifyInstance,
  config: AppConfig
): Promise<void> {
  const jwtProvider = createJwtProviderFromConfig(config);
  if (!jwtProvider) {
    throw new Error(
      'JWT_CURRENT_PUBLIC_KEY is required when MOUNT_AUTH_PLUGIN is enabled'
    );
  }

  decorateJwtContainer(app, jwtProvider);

  const logger = LoggerFactory.create('auth-core');
  const dbAdapter = {
    executeQuery: (query: unknown, params?: unknown[]) =>
      executeQuery(query as any, params as any[]),
  };

  const cache = CacheServiceFactory.create({
    driver: process.env.CACHE_DRIVER === 'redis' ? 'redis' : 'memory',
    redisUrl: process.env.REDIS_URL,
  });

  const captchaProvider = new CaptchaProvider();
  const systemConfigService = new SystemConfigService({ db: dbAdapter });
  const validationService = new DreamValidationService({ systemConfig: systemConfigService });
  const storageService = new StorageService({
    bucket: config.S3_PUB_BUCKET || 'dream-avatars',
    publicDomain: config.S3_PUB_PUBLIC_DOMAIN || '',
    region: config.S3_PUB_REGION || 'auto',
    endpoint: config.S3_PUB_ENDPOINT || 'https://s3.placeholder.local',
    accessKeyId: config.S3_PUB_ACCESS_KEY_ID || 'placeholder',
    secretAccessKey: config.S3_PUB_SECRET_ACCESS_KEY || 'placeholder',
  });

  const deliveryEndpoint = config.DELIVERY_ENDPOINT?.trim();
  const deliveryPsk = config.DELIVERY_PSK?.trim();
  const deliveryClient =
    deliveryEndpoint && deliveryPsk ? new DeliveryClient(deliveryEndpoint, deliveryPsk) : null;

  const verificationCodeService = new VerificationCodeService({
    db: dbAdapter,
    cache,
    delivery: deliveryClient ?? undefined,
    systemConfig: systemConfigService,
    emailTemplateRenderer: dreamEmailTemplateRenderer,
    logger,
  });

  const authService = new AuthService({
    db: dbAdapter,
    cache,
    jwt: jwtProvider,
    captcha: captchaProvider,
    delivery: deliveryClient ?? undefined,
    verificationCode: verificationCodeService,
    systemConfig: systemConfigService,
    validation: validationService,
    storage: storageService,
    emailTemplateRenderer: dreamEmailTemplateRenderer,
    logger,
  });

  // Dedicated invite-only AuthService instance that overrides global.allow_register
  // to 'true' without modifying @topeetop/auth-core internals.
  const inviteSystemConfigProxy = Object.create(systemConfigService) as SystemConfigService;
  inviteSystemConfigProxy.getConfigs = async () => {
    const configs = await systemConfigService.getConfigs();
    return { ...configs, 'global.allow_register': 'true' };
  };

  const inviteAuthService = new AuthService({
    db: dbAdapter,
    cache,
    jwt: jwtProvider,
    captcha: captchaProvider,
    delivery: deliveryClient ?? undefined,
    verificationCode: verificationCodeService,
    systemConfig: inviteSystemConfigProxy,
    validation: validationService,
    storage: storageService,
    emailTemplateRenderer: dreamEmailTemplateRenderer,
    logger,
  });

  const inviteAuthSignupPort: AuthSignupPort = {
    async signup(input: AuthSignupInput): Promise<AuthSignupResult> {
      const result = await inviteAuthService.signup(
        input.email,
        undefined,
        input.password,
        { nickname: input.nickname },
        '0.0.0.0',
        undefined,
        undefined,
        input.verificationCode,
        undefined,
        input.gender,
        input.agreements
      );
      return {
        accountId: result.userId,
        email: result.email ?? input.email,
        nickname: input.nickname,
      };
    },
  };

  if (!app.hasDecorator('inviteAuthSignupPort')) {
    app.decorate('inviteAuthSignupPort', inviteAuthSignupPort);
  }

  const authAccountAdapter = new AuthAccountAdapter();
  const inviteLinkMapper = new RegistrationInviteLinkMapper();
  const authBodyPolicyHook = createAuthBodyPolicyHook({
    captchaProvider,
    cache,
    systemConfigService,
    authAccountPort: authAccountAdapter,
    inviteLinkMapper,
  });

  const authController = new AuthController(authService);
  // dream 协议正文由前端本地 Markdown 与 /api/dream/v1/policies/current 提供，
  // 不再依赖 cms.documents；此处仅以零 DB 空实现满足 auth-core 插件签名。
  const policyController = new PolicyController({
    getByFilename: async () => null,
  });
  const verificationCodeController = new VerificationCodeController(
    verificationCodeService,
    authService
  );

  await app.register(
    async (authScope) => {
      authScope.addHook('preValidation', authBodyPolicyHook);
      authScope.setValidatorCompiler(({ schema }) => {
        return (data) => {
          const result = (schema as any).safeParse(data);
          if (result.success) {
            return { value: result.data };
          }
          const issues = result.error?.issues ?? result.error?.errors ?? [];
          const validationError: any = new Error('Validation failed');
          validationError.validation = issues;
          return { error: validationError };
        };
      });

      await authScope.register(
        createAuthFastifyPlugin({
          authController,
          policyController,
          verificationCodeController,
          authHook: JwtAuthHook,
        })
      );
    },
    { prefix: '/api/auth/v1' }
  );

  await app.register(createJwksFastifyPlugin(jwtProvider), {
    prefix: '/api/auth/.well-known',
  });
}

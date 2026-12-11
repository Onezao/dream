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
import {
  DbPollerManager,
  SseManager,
  SseHub,
  createSseFastifyPlugin,
  createSseManager,
} from '@topeetop/sse-core';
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
import type { AppConfig } from '../config/env.config.js';
import { authenticateAndResolveProfile } from '../middlewares/auth.middleware.js';
import { DreamValidationService } from './dreamValidation.service.js';
import { authBodyPolicyHook } from './authBodyPolicy.js';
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

export interface NotificationInfrastructure {
  sseManager: SseManager;
  pollerManager: DbPollerManager;
  sseHub: SseHub;
}

/**
 * 构建仅保留 SSE / cleanup 能力的 SseManager 及 SSE 基础设施
 */
export function createNotificationInfrastructure(
  jwtProvider: JwtTokenProvider
): NotificationInfrastructure {
  const logger = LoggerFactory.create('sse-core');

  const sseManager = createSseManager(
    (sql: string, params?: unknown[]) => executeQuery(sql, params as any[]),
    logger
  );

  const pollerManager = new DbPollerManager();
  const sseHub = new SseHub(pollerManager, jwtProvider);

  return {
    sseManager,
    pollerManager,
    sseHub,
  };
}

/**
 * 注册 /api/notification/v1 SSE 推送与 Ticket 签发路由（POST /ticket 走 JwtAuthHook，GET /events 走 ticket 查询参数验签）
 */
export async function registerNotificationPlugin(
  app: FastifyInstance,
  config: AppConfig,
  jwtProvider: JwtTokenProvider,
  options?: { skipPollerInit?: boolean }
): Promise<NotificationInfrastructure> {
  const infra = createNotificationInfrastructure(jwtProvider);

  if (!options?.skipPollerInit && config.NODE_ENV !== 'test') {
    infra.pollerManager.init(
      (sql: string, params?: unknown[]) => executeQuery(sql, params as any[]),
      { pollIntervalMs: 3000 }
    );
    app.addHook('onClose', async () => {
      infra.pollerManager.stopPolling();
    });
  }

  await app.register(
    async (notificationScope) => {
      notificationScope.addHook('preHandler', async (request, reply) => {
        if (request.method === 'POST' && request.url.includes('/ticket')) {
          await authenticateAndResolveProfile(request, reply);
          const userObj = request.user as Record<string, unknown> | undefined;
          const accountId =
            (typeof userObj?.id === 'string' && userObj.id) ||
            (typeof userObj?.userId === 'string' && userObj.userId) ||
            request.identity?.accountId;
          if (accountId) {
            request.user = {
              ...(userObj ?? {}),
              id: accountId,
              userId: accountId,
              role: 'user',
            };
          }
          return;
        }

        if (request.method === 'GET' && request.url.includes('/events')) {
          reply.header('X-Accel-Buffering', 'no');
          reply.header('Cache-Control', 'no-cache, no-transform');
          reply.raw.setHeader('X-Accel-Buffering', 'no');
          reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');

          const origWriteHead = reply.raw.writeHead.bind(reply.raw);
          reply.raw.writeHead = ((statusCode: number, ...args: unknown[]) => {
            const headerBag = args.find(
              (arg): arg is Record<string, unknown> => typeof arg === 'object' && arg !== null
            );
            if (headerBag) {
              headerBag['X-Accel-Buffering'] = 'no';
              headerBag['Cache-Control'] = 'no-cache, no-transform';
            }
            return (origWriteHead as (...params: unknown[]) => unknown)(statusCode, ...args);
          }) as typeof reply.raw.writeHead;

          const softCloseDelayMs = 50_000 + Math.floor(Math.random() * 10_000);
          const softCloseTimer = setTimeout(() => {
            if (!reply.raw.writableEnded) {
              reply.raw.end();
            }
          }, softCloseDelayMs);
          softCloseTimer.unref?.();

          const clearSoftClose = () => {
            clearTimeout(softCloseTimer);
          };
          request.raw.on('close', clearSoftClose);
          reply.raw.on('close', clearSoftClose);
        }
      });

      await notificationScope.register(
        createSseFastifyPlugin({
          sseHub: infra.sseHub,
          jwtProvider,
          ticketExpiresIn: '10s',
        })
      );
    },
    { prefix: '/api/notification/v1' }
  );

  return infra;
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
  config: AppConfig,
  sseManager?: SseManager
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

  const notificationAdapter = {
    sendEmail: async (to: string, subject: string, html: string, text?: string) => {
      if (!deliveryClient) {
        if (config.NODE_ENV === 'production') {
          throw new Error(
            'DELIVERY_ENDPOINT and DELIVERY_PSK are required for production email delivery'
          );
        }
        logger.info(`[DEV EMAIL] to=${to} subject=${subject}`);
        return { mocked: true };
      }
      return deliveryClient.sendEmail(to, subject, html, text);
    },
    sendSmsVerificationCode: async (to: string, _code: string, _validMins?: number) => {
      if (config.NODE_ENV === 'production') {
        throw new Error('SMS login/verification is disabled in Dream');
      }
      logger.info(`[DEV SMS] to=${to}`);
      return { mocked: true };
    },
  };

  const verificationCodeService = new VerificationCodeService({
    db: dbAdapter,
    cache,
    delivery: deliveryClient ?? undefined,
    notification: notificationAdapter,
    systemConfig: systemConfigService,
    logger,
  });

  const authService = new AuthService({
    db: dbAdapter,
    cache,
    jwt: jwtProvider,
    captcha: captchaProvider,
    delivery: deliveryClient ?? undefined,
    notification: notificationAdapter,
    verificationCode: verificationCodeService,
    systemConfig: systemConfigService,
    validation: validationService,
    storage: storageService,
    logger,
  });

  const authController = new AuthController(authService);
  const policyController = new PolicyController({
    getByFilename: async (filename: string) => {
      const rows = await executeQuery<{
        id: string;
        filename: string;
        version: number;
        title_zh_cn: string;
        content_zh_cn: string;
        title_en_us: string;
        content_en_us: string;
        updated_at: string;
      }>(
        `SELECT id, filename, version, title_zh_cn, content_zh_cn, title_en_us, content_en_us, updated_at 
         FROM cms.documents 
         WHERE filename = $1 AND status = 'published' 
         ORDER BY version DESC 
         LIMIT 1`,
        [filename]
      );
      return rows[0] || null;
    },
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

/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

declare module '@topeetop/auth-core' {
  import type { FastifyPluginAsync } from 'fastify';
  import type { ICacheStore, ILogger } from '@topeetop/shared-core';
  import type { JwtTokenProvider, CaptchaProvider } from '@topeetop/security-core';
  import type { DeliveryClient } from '@topeetop/delivery-client';

  export interface AuthDbAdapter {
    executeQuery: (query: unknown, params?: unknown[]) => Promise<any[]>;
  }

  export class UserProvider {
    constructor(deps: { executeQuery: (query: string, params?: unknown[]) => Promise<any[]> });
    findUserById(id: string): Promise<any[]>;
    findUserByEmailOrPhone(params: { email?: string; phone?: string }): Promise<any[]>;
    softDeleteUser(id: string): Promise<any[]>;
  }

  export class SessionProvider {
    constructor(deps: { executeQuery: (query: string, params?: unknown[]) => Promise<any[]> });
    deleteSessionsByUserId(userId: string): Promise<any[]>;
  }

  export class SystemConfigService {
    constructor(deps: { db: AuthDbAdapter });
    getInt(key: string, fallback?: number): Promise<number>;
    getConfigs(): Promise<Record<string, string | undefined>>;
  }

  export class ValidationService {
    constructor(deps: { systemConfig: SystemConfigService });
  }

  export interface StorageConfig {
    bucket: string;
    publicDomain: string;
    region?: string;
    endpoint: string;
    accessKeyId: string;
    secretAccessKey: string;
  }

  export class StorageService {
    constructor(config: StorageConfig);
  }

  export type EmailTemplateContext =
    | {
        kind: 'verification_code';
        locale: string;
        appName: string;
        receiver: string;
        scenario: string;
        code: string;
        validitySeconds: number;
      }
    | {
        kind: 'email_verification';
        locale: string;
        appName: string;
        receiver: string;
        action: 'signup' | 'email_change';
        verificationLink: string;
      }
    | {
        kind: 'password_recovery';
        locale: string;
        appName: string;
        receiver: string;
        recoveryLink: string;
        validityMinutes: number;
      };

  export interface RenderedEmail {
    subject: string;
    html: string;
    text?: string;
  }

  export type EmailTemplateRenderer = (
    context: EmailTemplateContext
  ) => Promise<RenderedEmail | null | undefined> | RenderedEmail | null | undefined;

  export function escapeHtml(value: string): string;

  export class VerificationCodeService {
    constructor(deps: {
      db: AuthDbAdapter;
      cache: ICacheStore;
      delivery?: DeliveryClient;
      systemConfig: SystemConfigService;
      emailTemplateRenderer?: EmailTemplateRenderer;
      logger?: ILogger;
    });
  }

  export class AuthService {
    constructor(deps: {
      db: AuthDbAdapter;
      cache: ICacheStore;
      jwt: JwtTokenProvider;
      captcha: CaptchaProvider;
      delivery?: DeliveryClient;
      verificationCode: VerificationCodeService;
      systemConfig: SystemConfigService;
      validation: ValidationService;
      storage: StorageService;
      emailTemplateRenderer?: EmailTemplateRenderer;
      logger: ILogger;
    });
    signup(
      email?: string,
      phone?: string,
      password?: string,
      data?: Record<string, unknown>,
      ip?: string,
      captchaId?: string,
      captchaText?: string,
      verificationCode?: string,
      username?: string,
      gender?: string,
      agreements?: Array<{ key: string; version: number }>,
      userAgent?: string,
      locale?: string
    ): Promise<{ userId: string; email?: string; phone?: string }>;
  }

  export class AuthController {
    constructor(authService: AuthService);
  }

  export class PolicyController {
    constructor(documentService: { getByFilename: (key: string) => Promise<any> });
  }

  export class VerificationCodeController {
    constructor(
      verificationCodeService: VerificationCodeService,
      authService: AuthService
    );
  }

  export function createAuthFastifyPlugin(deps: {
    authController: AuthController;
    policyController: PolicyController;
    verificationCodeController: VerificationCodeController;
    authHook?: any;
  }): FastifyPluginAsync;

  export function createJwksFastifyPlugin(jwtProvider: JwtTokenProvider): FastifyPluginAsync;
}

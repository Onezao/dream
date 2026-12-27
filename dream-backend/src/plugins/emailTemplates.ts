/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  escapeHtml,
  type EmailTemplateContext,
  type EmailTemplateRenderer,
  type RenderedEmail,
} from '@topeetop/auth-core';

const BRAND_NAME = 'DreamVip';
const MAX_SUBJECT_LENGTH = 200;

const FONT_FAMILY =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

function sanitizeSubject(subject: string): string {
  return subject.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_SUBJECT_LENGTH);
}

function wrapCard(innerHtml: string): string {
  return [
    `<div style="font-family:${FONT_FAMILY};max-width:480px;margin:0 auto;padding:24px;color:#0f172a;background:#ffffff;">`,
    `<h2 style="margin:0 0 12px;font-size:20px;font-weight:700;color:#4c1d95;">${BRAND_NAME}</h2>`,
    innerHtml,
    `</div>`,
  ].join('');
}

function renderVerificationCode(
  isZh: boolean,
  code: string,
  validitySeconds: number
): RenderedEmail {
  const cleanCode = code.replace(/[\r\n]+/g, '').trim();
  const safeCode = escapeHtml(cleanCode);
  const minutes = Math.max(1, Math.ceil(validitySeconds / 60));

  const subject = sanitizeSubject(
    isZh
      ? `[${BRAND_NAME}] ${cleanCode} 是您的验证码`
      : `[${BRAND_NAME}] ${cleanCode} is your verification code`
  );

  const html = wrapCard(
    [
      `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${
        isZh ? '您好，您的验证码为：' : 'Hello, your verification code is:'
      }</p>`,
      `<div style="margin:20px 0;padding:18px 20px;background:#f5f3ff;border:1px solid #ddd6fe;border-radius:12px;text-align:center;">`,
      `<span style="font-size:36px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#4c1d95;">${safeCode}</span>`,
      `</div>`,
      `<p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#334155;">${
        isZh
          ? `该验证码将在 <strong>${minutes} 分钟</strong>后失效，请勿向他人泄露。`
          : `This code expires in <strong>${minutes} minutes</strong>. Do not share it with anyone.`
      }</p>`,
      `<p style="margin:16px 0 0;font-size:12px;color:#64748b;">${
        isZh ? '如非本人操作，请忽略此邮件。' : 'If you did not request this code, please ignore this email.'
      }</p>`,
    ].join('')
  );

  const text = isZh
    ? `[${BRAND_NAME}] 您的验证码是 ${cleanCode}，${minutes} 分钟内有效。请勿向他人泄露此验证码。`
    : `[${BRAND_NAME}] Your verification code is ${cleanCode}. It expires in ${minutes} minutes. Do not share it with anyone.`;

  return { subject, html, text };
}

function renderEmailVerification(isZh: boolean, verificationLink: string): RenderedEmail {
  const safeLink = escapeHtml(verificationLink);

  const subject = sanitizeSubject(
    isZh ? `[${BRAND_NAME}] 验证您的邮箱` : `[${BRAND_NAME}] Verify your email`
  );

  const html = wrapCard(
    [
      `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;">${
        isZh ? '请点击下方按钮完成邮箱验证：' : 'Please click the button below to verify your email:'
      }</p>`,
      `<p style="margin:24px 0;text-align:center;">`,
      `<a href="${safeLink}" style="display:inline-block;padding:12px 24px;background:#6d28d9;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">${
        isZh ? '验证邮箱' : 'Verify Email'
      }</a>`,
      `</p>`,
      `<p style="margin:16px 0 0;font-size:12px;color:#64748b;">${
        isZh ? '如非本人操作，请忽略此邮件。' : 'If you did not request this, please ignore this email.'
      }</p>`,
    ].join('')
  );

  return { subject, html };
}

function renderPasswordRecovery(
  isZh: boolean,
  recoveryLink: string,
  validityMinutes: number
): RenderedEmail {
  const safeLink = escapeHtml(recoveryLink);
  const minutes = Math.max(1, Math.round(validityMinutes));

  const subject = sanitizeSubject(
    isZh ? `[${BRAND_NAME}] 重置您的密码` : `[${BRAND_NAME}] Reset your password`
  );

  const html = wrapCard(
    [
      `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;">${
        isZh
          ? `请在 <strong>${minutes} 分钟</strong>内点击下方按钮重置您的密码：`
          : `Please click the button below within <strong>${minutes} minutes</strong> to reset your password:`
      }</p>`,
      `<p style="margin:24px 0;text-align:center;">`,
      `<a href="${safeLink}" style="display:inline-block;padding:12px 24px;background:#6d28d9;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">${
        isZh ? '重置密码' : 'Reset Password'
      }</a>`,
      `</p>`,
      `<p style="margin:16px 0 0;font-size:12px;color:#64748b;">${
        isZh ? '如非本人操作，请忽略此邮件。' : 'If you did not request this, please ignore this email.'
      }</p>`,
    ].join('')
  );

  return { subject, html };
}

/**
 * DreamVip 自定义认证邮件渲染器（零 CMS / 零 DB 依赖，零敏感日志输出）。
 */
export const dreamEmailTemplateRenderer: EmailTemplateRenderer = async (
  context: EmailTemplateContext
): Promise<RenderedEmail> => {
  const isZh = context.locale.toLowerCase().startsWith('zh');

  if (context.kind === 'verification_code') {
    return renderVerificationCode(isZh, context.code, context.validitySeconds);
  }

  if (context.kind === 'email_verification') {
    return renderEmailVerification(isZh, context.verificationLink);
  }

  return renderPasswordRecovery(isZh, context.recoveryLink, context.validityMinutes);
};

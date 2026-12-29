/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { i18n } from '../i18n';

const TRIAL_LIMIT_ERROR_CODES = new Set([
  'TRIAL_ORDER_LESSON_LIMIT',
  'TRIAL_LESSON_LIMIT_EXCEEDED',
]);

/**
 * 解析 API 响应错误并依托 vue-i18n 自动翻译为当前语言
 * 对齐 @topeetop/auth-core 标准错误码规范
 */
export function resolveApiErrorMessage(
  data: any,
  fallbackStatus?: number,
  defaultMessage = 'Request failed'
): string {
  const code = data?.code || data?.errorCode;
  if (code) {
    const key = `errors.${code}`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const globalI18n = i18n.global as any;
    if (TRIAL_LIMIT_ERROR_CODES.has(String(code))) {
      const maxLessons = data?.details?.maxLessons;
      if (typeof maxLessons === 'number' && Number.isFinite(maxLessons) && maxLessons > 0) {
        if (globalI18n.te(key)) {
          return globalI18n.t(key, { maxLessons });
        }
      }
      const fallbackKey = `${key}_FALLBACK`;
      if (globalI18n.te(fallbackKey)) {
        return globalI18n.t(fallbackKey);
      }
    } else if (globalI18n.te(key)) {
      const details = data?.details;
      if (details !== null && typeof details === 'object' && !Array.isArray(details)) {
        return globalI18n.t(key, details);
      }
      return globalI18n.t(key);
    }
  }

  return (
    data?.error ||
    data?.message ||
    (fallbackStatus ? `Request failed with ${fallbackStatus}` : defaultMessage)
  );
}

/**
 * 从异常对象中提取标准化错误码
 */
export function extractApiErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const errObj = error as {
    response?: {
      data?: {
        code?: string;
        errorCode?: string;
        error?: string;
      };
    };
    code?: string;
    message?: string;
  };
  const data = errObj.response?.data;
  if (data?.code) return data.code;
  if (data?.errorCode) return data.errorCode;
  if (errObj.code) return errObj.code;
  if (errObj.message === 'CAPTCHA_REQUIRED') return 'CAPTCHA_REQUIRED';
  return undefined;
}

export const M4_NOTIFICATION_ERROR_CODES = [
  'NOTIFICATION_NOT_FOUND',
  'URGENT_RED_CONFIRM_REQUIRED',
  'INVALID_CONTROLLED_TAG',
  'NOTIFICATION_FORBIDDEN_ROLE',
  'INVALID_DEDUP_KEY',
  'INVALID_NOTIFICATION_BODY',
] as const;

export const M3_SCHEDULING_ERROR_CODES = [
  'OUTSIDE_BOOKING_WINDOW',
  'CROSS_PRICE_CYCLE_FORBIDDEN',
  'TEACHER_RESIGNATION_BLOCKED',
  'PRICE_TIER_MISMATCH',
  'RENEWAL_PROOF_PENDING_REVIEW',
  'SLOT_CONFLICT_DETECTED',
  'INSUFFICIENT_UNSCHEDULED_TS',
  'FORBIDDEN_CROSS_MONITOR_FIXED',
  'GUARD_NOT_READY',
  'SLOT_EXPIRED',
  'POST_START_CONFIRM_REQUIRED',
] as const;

export const M3B_ERROR_CODES = [
  'PARENT_LEAVE_UNDER_24H',
  'PARENT_MOVE_UNDER_3H',
  'PARENT_BATCH_MOVE_FORBIDDEN',
  'INVALID_BATCH_MOVE_SELECTION',
  'FORBIDDEN_CROSS_MONITOR_ACTION',
  'HANDLED_BY_OTHER_MONITOR',
  'CROSS_FAMILY_NOTE_REQUIRED',
  'ATTENDANCE_BEFORE_LESSON_START',
  'TEACHER_SELF_ANOMALY_FORBIDDEN',
  'SETTLEMENT_ALREADY_FROZEN',
  'SETTLEMENT_GUARD_NOT_READY',
  'TEACHER_LEAVE_CONFLICT',
  'SUBSTITUTE_TEACHER_NOT_AVAILABLE',
  'CANDIDATE_POOL_NOT_READY',
] as const;

export const M5_ERROR_CODES = [
  'PERMANENT_SUPER_ADMIN_ONLY',
  'TIMESLOT_ALREADY_REFUNDED_OR_NOT_COMPLETED',
  'SETTLEMENT_ALREADY_FROZEN',
  'TRANSFER_ORDER_PENDING_CONFIRM_LOCKED',
  'PLATFORM_FAULT_ADMIN_ONLY',
  'TRANSFER_PROOF_REQUIRED',
  'RESIGNATION_PENDING_ORDER_EXISTS',
  'TRANSFER_ORDER_NOT_FOUND',
  'SALARY_REPORT_NOT_FOUND',
  'INVALID_TRANSFER_ORDER_STATE',
] as const;

export function extractUrgentRedCountFromError(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const errObj = error as {
    response?: { data?: { details?: { urgentRedCount?: unknown } } };
    details?: { urgentRedCount?: unknown };
  };
  const count = errObj.response?.data?.details?.urgentRedCount ?? errObj.details?.urgentRedCount;
  return typeof count === 'number' && Number.isFinite(count) ? count : undefined;
}

export interface ParsedApiFormError {
  summary: string;
  fieldErrors: Record<string, string>;
  code?: string;
  matchedWords?: string[];
}

interface RawValidationItem {
  field?: string;
  instancePath?: string;
  path?: unknown[];
  code?: string;
  keyword?: string;
  message?: string;
  params?: Record<string, unknown>;
  minimum?: number;
  maximum?: number;
  type?: string;
  validation?: string;
  expected?: string;
  received?: string;
}

function isChineseLocale(): boolean {
  const localeObj = i18n.global.locale as unknown as string | { value?: string };
  const localeVal = typeof localeObj === 'string' ? localeObj : localeObj?.value ?? 'zh-CN';
  return String(localeVal).toLowerCase().startsWith('zh');
}

function extractValidationField(item: RawValidationItem): string {
  if (typeof item.field === 'string' && item.field.trim()) {
    return item.field.trim();
  }
  if (typeof item.instancePath === 'string' && item.instancePath.trim()) {
    return item.instancePath.replace(/^\//, '').replace(/\//g, '.').trim();
  }
  if (Array.isArray(item.path) && item.path.length > 0) {
    return item.path.map(String).join('.');
  }
  const missingProp = item.params?.missingProperty;
  if (typeof missingProp === 'string' && missingProp.trim()) {
    return missingProp.trim();
  }
  return '';
}

function formatValidationMessage(
  item: RawValidationItem,
  field: string,
  fieldLabels: Record<string, string> | undefined,
  isZh: boolean
): string {
  const label = (field && fieldLabels?.[field]) || field;
  const params = item.params && typeof item.params === 'object' ? item.params : {};
  const issue =
    params.issue && typeof params.issue === 'object'
      ? (params.issue as Record<string, unknown>)
      : {};
  const merged: Record<string, unknown> = { ...item, ...params, ...issue };
  const issueCode = String(item.code || item.keyword || merged.code || 'invalid');

  if (
    issueCode === 'required' ||
    (issueCode === 'invalid_type' &&
      (merged.received === 'undefined' || item.message === 'Required'))
  ) {
    return isZh
      ? label
        ? `${label}不能为空`
        : '必填项不能为空'
      : label
        ? `${label} is required`
        : 'This field is required';
  }

  if (issueCode === 'too_small' || issueCode === 'minLength' || issueCode === 'minimum') {
    const min = merged.minimum ?? merged.min ?? merged.limit;
    const valType = merged.type;
    if (min !== undefined) {
      if (
        Number(min) === 1 &&
        (valType === 'string' ||
          item.message?.toLowerCase().includes('empty') ||
          item.message?.toLowerCase().includes('at least 1 character'))
      ) {
        return isZh
          ? label
            ? `${label}不能为空`
            : '不能为空'
          : label
            ? `${label} cannot be empty`
            : 'Cannot be empty';
      }
      if (valType === 'string') {
        return isZh
          ? label
            ? `${label}至少需要 ${min} 个字符`
            : `至少需要 ${min} 个字符`
          : label
            ? `${label} must be at least ${min} characters`
            : `Must be at least ${min} characters`;
      }
      if (valType === 'array') {
        return isZh
          ? label
            ? `${label}至少需要选择 ${min} 项`
            : `至少需要选择 ${min} 项`
          : label
            ? `${label} must have at least ${min} items`
            : `Must have at least ${min} items`;
      }
      return isZh
        ? label
          ? `${label}不能小于 ${min}`
          : `不能小于 ${min}`
        : label
          ? `${label} must be at least ${min}`
          : `Must be at least ${min}`;
    }
    return isZh
      ? label
        ? `${label}长度或数值过小`
        : '输入过小'
      : label
        ? `${label} is too small`
        : 'Value is too small';
  }

  if (issueCode === 'too_big' || issueCode === 'maxLength' || issueCode === 'maximum') {
    const max = merged.maximum ?? merged.max ?? merged.limit;
    const valType = merged.type;
    if (max !== undefined) {
      if (valType === 'string') {
        return isZh
          ? label
            ? `${label}不能超过 ${max} 个字符`
            : `不能超过 ${max} 个字符`
          : label
            ? `${label} must be at most ${max} characters`
            : `Must be at most ${max} characters`;
      }
      if (valType === 'array') {
        return isZh
          ? label
            ? `${label}最多只能选择 ${max} 项`
            : `最多只能选择 ${max} 项`
          : label
            ? `${label} must have at most ${max} items`
            : `Must have at most ${max} items`;
      }
      return isZh
        ? label
          ? `${label}不能大于 ${max}`
          : `不能大于 ${max}`
        : label
          ? `${label} must be at most ${max}`
          : `Must be at most ${max}`;
    }
    return isZh
      ? label
        ? `${label}长度或数值过大`
        : '输入过大'
      : label
        ? `${label} is too large`
        : 'Value is too large';
  }

  if (issueCode === 'invalid_type') {
    return isZh
      ? label
        ? `${label}格式类型不正确`
        : '格式类型不正确'
      : label
        ? `${label} has an invalid type`
        : 'Invalid type';
  }

  if (issueCode === 'invalid_string') {
    const validation = merged.validation;
    if (validation === 'email') {
      return isZh
        ? label
          ? `${label}邮箱格式不正确`
          : '邮箱格式不正确'
        : label
          ? `${label} must be a valid email`
          : 'Must be a valid email';
    }
    if (validation === 'url') {
      return isZh
        ? label
          ? `${label}链接格式不正确`
          : '链接格式不正确'
        : label
          ? `${label} must be a valid URL`
          : 'Must be a valid URL';
    }
    return isZh
      ? label
        ? `${label}格式不正确`
        : '格式不正确'
      : label
        ? `${label} format is invalid`
        : 'Invalid format';
  }

  if (issueCode === 'invalid_enum_value' || issueCode === 'enum') {
    return isZh
      ? label
        ? `${label}选项无效`
        : '选项无效'
      : label
        ? `${label} has an invalid option`
        : 'Invalid option';
  }

  const rawMessage = typeof item.message === 'string' ? item.message.trim() : '';
  if (rawMessage && rawMessage !== 'Invalid input' && rawMessage !== 'Invalid value') {
    if (label && !rawMessage.includes(label)) {
      return isZh ? `${label}：${rawMessage}` : `${label}: ${rawMessage}`;
    }
    return rawMessage;
  }

  return isZh
    ? label
      ? `${label}输入无效`
      : '输入无效'
    : label
      ? `${label} is invalid`
      : 'Invalid value';
}

/**
 * 解析 API 表单错误，返回摘要文案、字段级错误映射、错误码及敏感词列表
 */
export function parseApiFormError(
  error: unknown,
  fieldLabels?: Record<string, string>
): ParsedApiFormError {
  const errObj =
    error && typeof error === 'object'
      ? (error as {
          response?: { data?: Record<string, unknown>; status?: number };
          status?: number;
          statusCode?: number;
          message?: string;
        } & Record<string, unknown>)
      : undefined;

  const data = errObj?.response?.data ?? errObj;
  const status = errObj?.response?.status ?? errObj?.status ?? errObj?.statusCode;
  const code =
    (typeof data?.code === 'string' ? data.code : undefined) ??
    (typeof data?.errorCode === 'string' ? data.errorCode : undefined) ??
    extractApiErrorCode(error);

  const rawMatched =
    data?.matchedWords ??
    (data?.details && typeof data.details === 'object'
      ? (data.details as Record<string, unknown>).matchedWords
      : undefined);
  const matchedWords = Array.isArray(rawMatched)
    ? rawMatched.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
    : undefined;

  const isZh = isChineseLocale();
  const fieldErrors: Record<string, string> = {};

  if (
    code === 'VALIDATION_ERROR' &&
    data &&
    (Array.isArray(data.fieldErrors) || Array.isArray(data.details))
  ) {
    const rawItems = (
      Array.isArray(data.fieldErrors) && data.fieldErrors.length > 0
        ? data.fieldErrors
        : data.details
    ) as RawValidationItem[];

    const messages: string[] = [];
    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      const field = extractValidationField(item);
      const friendly = formatValidationMessage(item, field, fieldLabels, isZh);
      if (field && !fieldErrors[field]) {
        fieldErrors[field] = friendly;
      }
      if (friendly) {
        messages.push(friendly);
      }
    }

    if (messages.length > 0) {
      return {
        summary: messages.join(isZh ? '；' : '; '),
        fieldErrors,
        code,
        ...(matchedWords && matchedWords.length > 0 ? { matchedWords } : {}),
      };
    }
  }

  let summary = resolveApiErrorMessage(data, status);
  if (matchedWords && matchedWords.length > 0) {
    const wordsText = isZh
      ? `包含敏感词：${matchedWords.join('、')}`
      : `Restricted words: ${matchedWords.join(', ')}`;
    if (!summary || summary === 'Request failed') {
      summary = wordsText;
    } else if (!matchedWords.every((w) => summary.includes(w))) {
      summary = isZh ? `${summary}（${wordsText}）` : `${summary} (${wordsText})`;
    }
  }

  return {
    summary,
    fieldErrors,
    ...(code ? { code } : {}),
    ...(matchedWords && matchedWords.length > 0 ? { matchedWords } : {}),
  };
}

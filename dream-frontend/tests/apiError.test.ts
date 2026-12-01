/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import {
  extractApiErrorCode,
  parseApiFormError,
  resolveApiErrorMessage,
} from '../src/utils/apiError';
import { setLocale } from '../src/i18n';

describe('resolveApiErrorMessage Unit Tests', () => {
  beforeEach(() => {
    setLocale('zh-CN');
  });

  it('should translate known errorCode in Chinese locale', () => {
    setLocale('zh-CN');
    const msg = resolveApiErrorMessage({
      code: 'CLASS_FULL',
      error: 'Class is already full',
    });
    expect(msg).toBe('班级名额已满，无法加塞');
  });

  it('should translate known errorCode in English locale', () => {
    setLocale('en-US');
    const msg = resolveApiErrorMessage({
      code: 'CLASS_FULL',
      error: 'Class is already full',
    });
    expect(msg).toBe('Class is already full');
  });

  it('should fallback to error message if code is unknown', () => {
    const msg = resolveApiErrorMessage({
      code: 'UNKNOWN_NEW_ERROR',
      error: 'Some specific server error',
    });
    expect(msg).toBe('Some specific server error');
  });

  it('should fallback to status code if no error string is present', () => {
    const msg = resolveApiErrorMessage({}, 502);
    expect(msg).toBe('Request failed with 502');
  });
});

describe('parseApiFormError Unit Tests', () => {
  const fieldLabels = {
    name: '班级名称',
    maxStudents: '最大学生数',
    email: '联系邮箱',
    note: '备注',
  };

  beforeEach(() => {
    setLocale('zh-CN');
  });

  it('should parse VALIDATION_ERROR fieldErrors with too_small and too_big in Chinese', () => {
    const error = {
      response: {
        status: 400,
        data: {
          code: 'VALIDATION_ERROR',
          error: 'Validation failed',
          fieldErrors: [
            {
              field: 'name',
              code: 'too_small',
              message: 'String must contain at least 1 character(s)',
              params: { minimum: 1, type: 'string' },
            },
            {
              field: 'maxStudents',
              code: 'too_small',
              message: 'Number must be greater than or equal to 2',
              params: { minimum: 2, type: 'number' },
            },
          ],
        },
      },
    };

    const parsed = parseApiFormError(error, fieldLabels);
    expect(parsed.code).toBe('VALIDATION_ERROR');
    expect(parsed.fieldErrors).toEqual({
      name: '班级名称不能为空',
      maxStudents: '最大学生数不能小于 2',
    });
    expect(parsed.summary).toBe('班级名称不能为空；最大学生数不能小于 2');
  });

  it('should parse too_big, required, invalid_string, and custom validation items', () => {
    const error = {
      code: 'VALIDATION_ERROR',
      fieldErrors: [
        {
          field: 'maxStudents',
          code: 'too_big',
          message: 'Number must be less than or equal to 20',
          params: { maximum: 20, type: 'number' },
        },
        {
          field: 'email',
          code: 'invalid_string',
          message: 'Invalid email',
          params: { validation: 'email' },
        },
        {
          field: 'note',
          code: 'custom',
          message: '不能与已有名称重复',
        },
      ],
    };

    const parsed = parseApiFormError(error, fieldLabels);
    expect(parsed.fieldErrors).toEqual({
      maxStudents: '最大学生数不能大于 20',
      email: '联系邮箱邮箱格式不正确',
      note: '备注：不能与已有名称重复',
    });
  });

  it('should fallback to details when fieldErrors is absent and support English locale', () => {
    setLocale('en-US');
    const error = {
      response: {
        status: 400,
        data: {
          code: 'VALIDATION_ERROR',
          details: [
            {
              instancePath: '/name',
              keyword: 'required',
              message: 'Required',
            },
            {
              instancePath: '/maxStudents',
              keyword: 'too_big',
              params: { maximum: 20, type: 'number' },
            },
          ],
        },
      },
    };

    const parsed = parseApiFormError(error, {
      name: 'Class Name',
      maxStudents: 'Max Students',
    });
    expect(parsed.fieldErrors).toEqual({
      name: 'Class Name is required',
      maxStudents: 'Max Students must be at most 20',
    });
    expect(parsed.summary).toBe(
      'Class Name is required; Max Students must be at most 20'
    );
  });

  it('should include matchedWords in summary when present', () => {
    const error = {
      response: {
        status: 400,
        data: {
          code: 'CONTENT_MODERATION_BLOCKED',
          error: 'Content contains restricted words',
          matchedWords: ['违禁词A', '违禁词B'],
        },
      },
    };

    const parsed = parseApiFormError(error);
    expect(parsed.code).toBe('CONTENT_MODERATION_BLOCKED');
    expect(parsed.matchedWords).toEqual(['违禁词A', '违禁词B']);
    expect(parsed.summary).toContain('包含敏感词：违禁词A、违禁词B');
  });

  it('should preserve extractApiErrorCode compatibility', () => {
    expect(
      extractApiErrorCode({ response: { data: { code: 'CLASS_FULL' } } })
    ).toBe('CLASS_FULL');
    expect(extractApiErrorCode({ message: 'CAPTCHA_REQUIRED' })).toBe(
      'CAPTCHA_REQUIRED'
    );
  });
});

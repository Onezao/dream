/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import i18n, { setLocale } from '../src/i18n';
import {
  getButtonClasses,
  getCardClasses,
  getFilterPillClasses,
  getRoleBannerGradient,
  type DreamButtonTone,
  type DreamCardVariant,
  type WorkspaceRole,
} from '../src/components/ui/uiTokens';

describe('Dream UI Primitives Tokens & Contracts', () => {
  describe('getRoleBannerGradient', () => {
    const expectedGradients: Record<WorkspaceRole, string> = {
      parent: 'from-slate-800 via-blue-900 to-slate-700',
      teacher: 'from-slate-800 via-emerald-900 to-slate-700',
      monitor: 'from-slate-900 via-fuchsia-950 to-slate-800',
      admin: 'from-slate-900 via-violet-950 to-slate-800',
    };

    it.each(Object.entries(expectedGradients))(
      'returns exact dark gradient for role %s',
      (role, expected) => {
        expect(getRoleBannerGradient(role as WorkspaceRole)).toBe(expected);
      }
    );
  });

  describe('getCardClasses', () => {
    const allVariants: DreamCardVariant[] = [
      'neutral',
      'amber',
      'rose',
      'archived',
      'form-section',
      'indigo-info',
    ];

    it.each(allVariants)(
      'enforces box-border, w-full, rounded-2xl, shadow-none and no elevation shadows for %s',
      (variant) => {
        const cls = getCardClasses(variant);
        const tokens = cls.split(/\s+/);
        expect(tokens).toContain('box-border');
        expect(tokens).toContain('w-full');
        expect(tokens).toContain('rounded-2xl');
        expect(tokens).toContain('shadow-none');
        expect(tokens).not.toContain('shadow');
        expect(tokens).not.toContain('shadow-sm');
        expect(tokens).not.toContain('shadow-md');
        expect(tokens).not.toContain('shadow-lg');
        expect(tokens).not.toContain('shadow-xl');
        expect(tokens).not.toContain('shadow-2xl');
        expect(cls).not.toContain('text-slate-400');
      }
    );

    it('gives neutral card slate-50/70 surface and slate-300 border', () => {
      const cls = getCardClasses('neutral');
      expect(cls).toContain('bg-slate-50/70');
      expect(cls).toContain('border-slate-300');
    });

    it('gives rose card left accent border-l-4 border-l-rose-600', () => {
      const cls = getCardClasses('rose');
      expect(cls).toContain('border-l-4');
      expect(cls).toContain('border-l-rose-600');
      expect(cls).toContain('border-rose-200');
      expect(cls).toContain('bg-rose-50/80');
    });

    it('gives amber card amber-300 border and amber-50/50 surface', () => {
      const cls = getCardClasses('amber');
      expect(cls).toContain('border-amber-300');
      expect(cls).toContain('bg-amber-50/50');
    });

    it('gives archived card dashed border and reduced opacity', () => {
      const cls = getCardClasses('archived');
      expect(cls).toContain('border-dashed');
      expect(cls).toContain('border-slate-400');
      expect(cls).toContain('opacity-60');
    });
  });

  describe('getButtonClasses', () => {
    it('gives primary button Indigo CTA styling with zero teal', () => {
      const cls = getButtonClasses('primary');
      expect(cls).toContain('bg-indigo-600');
      expect(cls).toContain('hover:bg-indigo-700');
      expect(cls).toContain('h-11');
      expect(cls).toContain('text-[16px]');
      expect(cls).not.toContain('teal');
    });

    it('gives secondary button crisp white surface and slate-300 border', () => {
      const cls = getButtonClasses('secondary');
      expect(cls).toContain('border-slate-300');
      expect(cls).toContain('bg-white');
      expect(cls).toContain('text-slate-800');
      expect(cls).toContain('h-11');
      expect(cls).toContain('text-[14px]');
    });

    it('gives danger button rose alert styling', () => {
      const cls = getButtonClasses('danger');
      expect(cls).toContain('border-rose-200');
      expect(cls).toContain('bg-rose-50');
      expect(cls).toContain('text-rose-700');
      expect(cls).toContain('h-11');
    });

    it.each<DreamButtonTone>(['neutral', 'amber', 'rose', 'indigo'])(
      'renders compact-pill tone %s with h-7 rounded-lg and zero teal',
      (tone) => {
        const cls = getButtonClasses('compact-pill', tone);
        expect(cls).toContain('h-7');
        expect(cls).toContain('rounded-lg');
        expect(cls).toContain('text-[12px]');
        expect(cls).not.toContain('teal');
      }
    );

    it('gives text-link Indigo text styling', () => {
      const cls = getButtonClasses('text-link');
      expect(cls).toContain('text-indigo-600');
      expect(cls).toContain('text-[12px]');
    });
  });

  describe('getFilterPillClasses', () => {
    it('uses bg-slate-900 rounded-full for active pills (never indigo)', () => {
      const mdActive = getFilterPillClasses(true, 'md');
      expect(mdActive).toContain('bg-slate-900');
      expect(mdActive).toContain('text-white');
      expect(mdActive).toContain('rounded-full');
      expect(mdActive).toContain('h-8');
      expect(mdActive).toContain('text-[12px]');
      expect(mdActive).not.toContain('indigo');
    });

    it('uses bg-slate-100 text-slate-600 for inactive pills', () => {
      const smInactive = getFilterPillClasses(false, 'sm');
      expect(smInactive).toContain('bg-slate-100');
      expect(smInactive).toContain('text-slate-600');
      expect(smInactive).toContain('rounded-full');
      expect(smInactive).toContain('h-6');
      expect(smInactive).toContain('text-[11px]');
      expect(smInactive).not.toContain('text-slate-400');
    });
  });

  describe('UI i18n keys', () => {
    it('defines ui.searchPlaceholder, ui.resetSelection, and ui.noMatchingOptions in both locales', () => {
      setLocale('zh-CN');
      expect(i18n.global.t('ui.searchPlaceholder')).toBe('搜索选项...');
      expect(i18n.global.t('ui.resetSelection')).toBe('重置选择');
      expect(i18n.global.t('ui.noMatchingOptions')).toBe('暂无匹配项');

      setLocale('en-US');
      expect(i18n.global.t('ui.searchPlaceholder')).toBe('Search options...');
      expect(i18n.global.t('ui.resetSelection')).toBe('Reset Selection');
      expect(i18n.global.t('ui.noMatchingOptions')).toBe('No matching options');
    });
  });

  describe('UI component files hygiene', () => {
    const uiDir = path.resolve(__dirname, '../src/components/ui');
    const files = fs.readdirSync(uiDir).filter((file) => file.endsWith('.vue') || file.endsWith('.ts'));

    it('contains all 11 expected primitive files', () => {
      expect(files.length).toBeGreaterThanOrEqual(11);
    });

    it.each(files)(
      '%s complies with copyright header, zero <style>, zero text-slate-400, zero v-html, zero any',
      (fileName) => {
        const content = fs.readFileSync(path.join(uiDir, fileName), 'utf8');
        const firstLine = content.split('\n')[0];
        expect(firstLine).toContain('(c) 2024-2026 Topee (https://topee.top). All rights reserved.');
        expect(content).not.toMatch(/<style[\s>]/i);
        expect(content).not.toContain('text-slate-400');
        expect(content).not.toContain('v-html');
        expect(content).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>/);
      }
    );
  });
});

/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type WorkspaceRole = 'parent' | 'teacher' | 'monitor' | 'admin';

export type DreamCardVariant =
  | 'neutral'
  | 'amber'
  | 'rose'
  | 'archived'
  | 'form-section'
  | 'indigo-info';

export type DreamButtonVariant =
  | 'primary'
  | 'secondary'
  | 'danger'
  | 'compact-pill'
  | 'text-link';

export type DreamButtonTone = 'neutral' | 'amber' | 'rose' | 'indigo';

export type DreamFilterSize = 'md' | 'sm';

export interface DreamNavItem {
  id: string;
  label: string;
  to: string;
  icon: string;
  active: boolean;
}

export interface DreamFilterOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface DreamSelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

const ROLE_BANNER_GRADIENT_MAP: Record<WorkspaceRole, string> = {
  parent: 'from-slate-800 via-blue-900 to-slate-700',
  teacher: 'from-slate-800 via-emerald-900 to-slate-700',
  monitor: 'from-slate-900 via-fuchsia-950 to-slate-800',
  admin: 'from-slate-900 via-violet-950 to-slate-800',
};

const CARD_VARIANT_CLASS_MAP: Record<DreamCardVariant, string> = {
  neutral: 'box-border w-full rounded-2xl border border-slate-300 bg-slate-50/70 shadow-none',
  amber: 'box-border w-full rounded-2xl border border-amber-300 bg-amber-50/50 shadow-none',
  rose: 'box-border w-full rounded-2xl border border-rose-200 border-l-4 border-l-rose-600 bg-rose-50/80 shadow-none',
  archived:
    'box-border w-full rounded-2xl border border-dashed border-slate-400 bg-slate-50/60 opacity-60 shadow-none',
  'form-section': 'box-border w-full rounded-2xl border border-slate-200/80 bg-white shadow-none',
  'indigo-info': 'box-border w-full rounded-2xl border border-indigo-200 bg-indigo-50/60 shadow-none',
};

const COMPACT_PILL_BASE =
  'h-7 rounded-lg px-2.5 text-[12px] font-bold whitespace-nowrap transition inline-flex items-center justify-center gap-1';

const COMPACT_PILL_TONE_MAP: Record<DreamButtonTone, string> = {
  rose: 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50',
  amber: 'border border-amber-300 bg-white text-amber-900 hover:bg-amber-50',
  indigo: 'border border-indigo-200 bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100/70',
  neutral: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100',
};

const BUTTON_VARIANT_CLASS_MAP: Record<Exclude<DreamButtonVariant, 'compact-pill'>, string> = {
  primary:
    'bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl h-10 px-4 font-semibold text-[14px] whitespace-nowrap shrink-0 shadow-sm active:scale-[0.98] transition-all inline-flex items-center justify-center gap-1.5 disabled:bg-slate-300 disabled:text-white disabled:cursor-not-allowed',
  secondary:
    'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 rounded-xl h-9 px-3.5 font-medium text-[14px] whitespace-nowrap shrink-0 active:bg-slate-100 transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed',
  danger:
    'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 rounded-xl h-9 px-3.5 font-semibold text-[14px] whitespace-nowrap shrink-0 transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed',
  'text-link':
    'inline-flex items-center gap-0.5 text-[12px] font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap hover:underline',
};

const FILTER_PILL_BASE =
  'border-0 shrink-0 rounded-full whitespace-nowrap transition inline-flex items-center justify-center';

const FILTER_PILL_SIZE_MAP: Record<DreamFilterSize, string> = {
  md: 'h-8 px-3 text-[12px]',
  sm: 'h-6 px-2.5 text-[11px]',
};

/** Resolve role-specific dark gradient token classes for the sticky top banner. */
export function getRoleBannerGradient(role: WorkspaceRole): string {
  return ROLE_BANNER_GRADIENT_MAP[role];
}

/** Resolve card surface and border classes without elevation shadows. */
export function getCardClasses(variant: DreamCardVariant): string {
  return CARD_VARIANT_CLASS_MAP[variant];
}

/** Resolve button classes aligned to DESIGN.md §8.1.1 button hierarchy. */
export function getButtonClasses(
  variant: DreamButtonVariant,
  tone: DreamButtonTone = 'neutral'
): string {
  if (variant === 'compact-pill') {
    return `${COMPACT_PILL_BASE} ${COMPACT_PILL_TONE_MAP[tone]}`;
  }
  return BUTTON_VARIANT_CLASS_MAP[variant];
}

/** Resolve segmented filter pill classes aligned to DESIGN.md §8.1.2. */
export function getFilterPillClasses(
  active: boolean,
  size: DreamFilterSize = 'md',
  disabled = false
): string {
  const stateClasses = active
    ? 'bg-slate-900 text-white font-semibold'
    : 'bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-medium';
  const disabledClasses = disabled ? 'cursor-not-allowed opacity-40' : '';
  return `${FILTER_PILL_BASE} ${FILTER_PILL_SIZE_MAP[size]} ${stateClasses} ${disabledClasses}`.trim();
}

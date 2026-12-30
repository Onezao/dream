/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import {
  areSlotsByDayEqual,
  cloneSlotsByDay,
  copyDaySlotsToTargets,
  createEmptySlotsByDay,
  toggleWeeklySlot,
  WEEKLY_DAYS,
  WEEKLY_WORKDAYS,
} from '../src/utils/weeklyAvailability';

const readSource = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');

describe('weeklyAvailability snapshot & reset logic', () => {
  it('deep-clones slotsByDay so edits do not mutate the original snapshot', () => {
    const initial = createEmptySlotsByDay();
    initial['1'] = ['18:00', '18:30'];

    const original = cloneSlotsByDay(initial);
    const edited = toggleWeeklySlot(initial, '1', '19:00');

    expect(areSlotsByDayEqual(original, initial)).toBe(true);
    expect(areSlotsByDayEqual(original, edited)).toBe(false);
    expect(original['1']).toEqual(['18:00', '18:30']);
    expect(edited['1']).toEqual(['18:00', '18:30', '19:00']);

    const reset = cloneSlotsByDay(original);
    expect(areSlotsByDayEqual(original, reset)).toBe(true);
  });

  it('copies source day slots to weekdays and full week cleanly', () => {
    const base = createEmptySlotsByDay();
    base['1'] = ['19:00', '19:30'];

    const workdays = copyDaySlotsToTargets(base, '1', WEEKLY_WORKDAYS);
    expect(workdays['5']).toEqual(['19:00', '19:30']);
    expect(workdays['6']).toEqual([]);

    const fullWeek = copyDaySlotsToTargets(base, '1', WEEKLY_DAYS);
    expect(fullWeek['7']).toEqual(['19:00', '19:30']);
  });
});

describe('TeacherWeeklyAvailabilityView wiring & routes', () => {
  it('registers all 3 symmetric standalone routes in router', () => {
    const router = readSource('src/router/index.ts');
    expect(router).toContain("path: '/teacher/availability'");
    expect(router).toContain("path: '/monitor/teachers/:teacherId/availability'");
    expect(router).toContain("path: '/admin/teachers/:teacherId/availability'");
    expect(router).toContain('component: TeacherWeeklyAvailabilityView');
  });

  it('renders checkmark SVG, reset button, resigned readonly guard, and unsaved-changes modal', () => {
    const view = readSource('src/views/staff/TeacherWeeklyAvailabilityView.vue');
    expect(view).toContain('bg-emerald-500 text-white hover:bg-emerald-600');
    expect(view).toContain('<svg');
    expect(view).toContain('data-testid="availability-reset-btn"');
    expect(view).toContain('data-testid="availability-resigned-banner"');
    expect(view).toContain('onBeforeRouteLeave');
    expect(view).toContain('data-testid="availability-leave-confirm-modal"');
    expect(view).not.toContain('<style');
  });

  it('extracts inline template editor out of TeacherDirectoryView', () => {
    const dirView = readSource('src/views/staff/TeacherDirectoryView.vue');
    expect(dirView).not.toContain('showTemplateEditor');
    expect(dirView).toContain('/availability');
  });

  it('prevents back-button ping-pong between TeacherDirectoryView and TeacherWeeklyAvailabilityView', () => {
    const dirView = readSource('src/views/staff/TeacherDirectoryView.vue');
    expect(dirView).toContain("if (viewMode.value === 'admin' || viewMode.value === 'monitor')");
    expect(dirView).toContain("activeTab: 'workbench'");
    expect(dirView).toContain(
      "void router.push(viewMode.value === 'admin' ? '/admin/ops-todos' : '/monitor/ops-todos')"
    );
    expect(dirView).toMatch(/onBeforeUnmount\(\(\) => \{\s*pageHeaderStore\.reset\(\);/);

    const availabilityView = readSource('src/views/staff/TeacherWeeklyAvailabilityView.vue');
    const handleBackSection = availabilityView.slice(
      availabilityView.indexOf('function handleBackClick'),
      availabilityView.indexOf('function cancelLeave')
    );
    expect(handleBackSection).toContain('router.replace(backTarget.value)');
    expect(handleBackSection).not.toContain('router.push(');

    const confirmLeaveSection = availabilityView.slice(
      availabilityView.indexOf('function confirmLeave'),
      availabilityView.indexOf('onBeforeRouteLeave(')
    );
    expect(confirmLeaveSection).toContain('if (target === backTarget.value)');
    expect(confirmLeaveSection).toContain('router.replace(target)');
    expect(confirmLeaveSection).toContain('router.push(target)');
  });
});

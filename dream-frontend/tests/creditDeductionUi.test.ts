/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import type { UnscheduledTimeslotGroupDto } from '../src/api/orders';
import {
  canOperateDeductionGroup,
  deductionGroupKey,
  fillPermittedGroupCounts,
  resetAllGroupCounts,
} from '../src/utils/creditDeduction';

describe('M2B CreditDeductionsView [ 全部清零 ] & reset logic', () => {
  const groups: UnscheduledTimeslotGroupDto[] = [
    {
      priceTierPoints: 200,
      extraPrepFeePoints: 0,
      holderAccountId: 'mon_self',
      holderDisplayName: 'Monitor Self',
      isOwnedByActor: true,
      requiresAdminFallbackProof: false,
      lessonCount: 6,
      totalPoints: 1200,
    },
    {
      priceTierPoints: 240,
      extraPrepFeePoints: 10,
      holderAccountId: 'mon_other',
      holderDisplayName: 'Monitor Other',
      isOwnedByActor: false,
      requiresAdminFallbackProof: false,
      lessonCount: 4,
      totalPoints: 1000,
    },
  ];

  it('fills all groups with g.lessonCount for admin on [ 全部清零 ]', () => {
    const next = fillPermittedGroupCounts(groups, {}, { isAdmin: true, currentAccountId: 'adm_1' });
    expect(next[deductionGroupKey(groups[0])]).toBe(6);
    expect(next[deductionGroupKey(groups[1])]).toBe(4);
  });

  it('fills only monitor-permitted holder groups with g.lessonCount and leaves others at 0', () => {
    const next = fillPermittedGroupCounts(
      groups,
      {},
      { isAdmin: false, currentAccountId: 'mon_self' }
    );
    expect(next[deductionGroupKey(groups[0])]).toBe(6);
    expect(next[deductionGroupKey(groups[1])]).toBe(0);
    expect(
      canOperateDeductionGroup(groups[0], { isAdmin: false, currentAccountId: 'mon_self' })
    ).toBe(true);
    expect(
      canOperateDeductionGroup(groups[1], { isAdmin: false, currentAccountId: 'mon_self' })
    ).toBe(false);
  });

  it('resetAllGroupCounts resets all group inputs back to 0', () => {
    const filled = fillPermittedGroupCounts(groups, {}, { isAdmin: true });
    const reset = resetAllGroupCounts(groups);
    expect(filled[deductionGroupKey(groups[0])]).toBe(6);
    expect(reset[deductionGroupKey(groups[0])]).toBe(0);
    expect(reset[deductionGroupKey(groups[1])]).toBe(0);
  });

  it('wires fillPermittedGroupCounts and resetInputsBtn into CreditDeductionsView.vue', () => {
    const content = fs.readFileSync(
      path.resolve(__dirname, '..', 'src/views/orders/CreditDeductionsView.vue'),
      'utf-8'
    );
    expect(content).toContain('fillPermittedGroupCounts');
    expect(content).toContain('resetAllGroupCounts');
    expect(content).toContain("t('deductions.clearAllBtn')");
    expect(content).toContain("t('deductions.resetInputsBtn')");
    expect(content).toContain('canOperateGroup(g)');
  });
});

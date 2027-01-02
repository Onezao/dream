/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import * as authApi from '../src/api/auth';
import * as staffApi from '../src/api/staff';

jest.mock('../src/api/auth', () => {
  const actual = jest.requireActual('../src/api/auth');
  return {
    ...actual,
    request: jest.fn(),
  };
});

describe('M2A OrderCreateView Price Tiers Loading (Admin vs Monitor Regression)', () => {
  const orderCreateViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/orders/OrderCreateView.vue'),
    'utf8'
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches price tiers from the read-only catalog endpoint for admin and monitor roles', async () => {
    const reqMock = authApi.request as jest.MockedFunction<typeof authApi.request>;
    const activeTier = {
      id: 'tier_18',
      points: 18,
      status: 'ACTIVE' as const,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    reqMock.mockImplementation(async (url: string) => {
      if (url === '/api/dream/v1/admin/price-tiers') {
        throw new authApi.ApiRequestError('Insufficient permissions', 403, 'FORBIDDEN');
      }
      if (url === '/api/dream/v1/price-tiers/catalog') {
        return { data: [activeTier] };
      }
      return { data: [] };
    });

    const monitorTiers = await staffApi.listStaffPriceTiers({ isAdmin: false, isMonitor: true });
    expect(monitorTiers).toEqual([activeTier]);
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/price-tiers/catalog');
    expect(reqMock).not.toHaveBeenCalledWith('/api/dream/v1/admin/price-tiers');

    reqMock.mockResolvedValueOnce({ data: [activeTier] });
    const adminTiers = await staffApi.listStaffPriceTiers({ isAdmin: true, isMonitor: false });
    expect(adminTiers).toEqual([activeTier]);
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/price-tiers/catalog');

    const parentTiers = await staffApi.listStaffPriceTiers({ isAdmin: false, isMonitor: false });
    expect(parentTiers).toEqual([]);
  });

  it('wires OrderCreateView loadReferenceData through priceTierStore catalog instead of listAdminPriceTiers', () => {
    expect(orderCreateViewSrc).toContain('priceTierStore.ensureLoaded()');
    expect(orderCreateViewSrc).not.toContain('listAdminPriceTiers');
  });

  it('keeps GROUP order kind switchable and receivedPoints editable when default 1v1 student is a trial student', () => {
    expect(orderCreateViewSrc).not.toContain(':disabled="kind === \'GROUP\' && isTrialStudent"');
    expect(orderCreateViewSrc).not.toMatch(/:\s*disabled="isTrialStudent"/);

    const watchExpectedBlock = orderCreateViewSrc.match(
      /watch\(\s*\[expectedPointsPreview,\s*isTrialStudent\][\s\S]*?\n\);/
    );
    expect(watchExpectedBlock).not.toBeNull();
    expect(watchExpectedBlock![0]).toContain("createKind.value === 'ONE_ON_ONE' && trial");
    expect(watchExpectedBlock![0]).not.toContain("createKind.value = 'ONE_ON_ONE'");

    const watchTrialBlock = orderCreateViewSrc.match(
      /watch\(\s*isTrialStudent,\s*\(trial\)\s*=>\s*\{[\s\S]*?\n\}\);/
    );
    expect(watchTrialBlock).not.toBeNull();
    expect(watchTrialBlock![0]).toContain("createKind.value === 'ONE_ON_ONE'");
  });
});

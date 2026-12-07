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

describe('M2A OrdersView Price Tiers Loading (Admin vs Monitor Regression)', () => {
  const ordersViewSrc = fs.readFileSync(
    path.resolve(__dirname, '../src/views/orders/OrdersView.vue'),
    'utf8'
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fetches monitor price tiers for monitor role and admin price tiers for admin role', async () => {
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
      if (url === '/api/dream/v1/monitor/price-tiers') {
        return { data: [activeTier] };
      }
      return { data: [] };
    });

    const monitorTiers = await staffApi.listStaffPriceTiers({ isAdmin: false, isMonitor: true });
    expect(monitorTiers).toEqual([activeTier]);
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/monitor/price-tiers');
    expect(reqMock).not.toHaveBeenCalledWith('/api/dream/v1/admin/price-tiers');

    reqMock.mockResolvedValueOnce({ data: [activeTier] });
    const adminTiers = await staffApi.listStaffPriceTiers({ isAdmin: true, isMonitor: false });
    expect(adminTiers).toEqual([activeTier]);
    expect(reqMock).toHaveBeenCalledWith('/api/dream/v1/admin/price-tiers');

    const parentTiers = await staffApi.listStaffPriceTiers({ isAdmin: false, isMonitor: false });
    expect(parentTiers).toEqual([]);
  });

  it('wires OrdersView fetchReferenceData through role-aware listStaffPriceTiers instead of listAdminPriceTiers', () => {
    expect(ordersViewSrc).toContain(
      'listStaffPriceTiers({ isAdmin: isAdmin.value, isMonitor: isMonitor.value })'
    );
    expect(ordersViewSrc).not.toContain('listAdminPriceTiers');
  });
});

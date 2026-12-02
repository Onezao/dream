/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

declare module '@topeetop/auth-core' {
  export class UserProvider {
    constructor(deps: { executeQuery: (query: string, params?: unknown[]) => Promise<unknown[]> });
    findUserById(id: string): Promise<unknown[]>;
  }
}

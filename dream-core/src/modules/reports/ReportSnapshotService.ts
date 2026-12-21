/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { PoolClient } from 'pg';
import { DatabaseService, generateShortUuid } from '@topeetop/shared-core';
import { ReportMetricFactMapper } from '../../db/ReportMetricFactMapper.js';
import { ReportPeriodMapper } from '../../db/ReportPeriodMapper.js';
import { ReportSourceMapper } from '../../db/ReportSourceMapper.js';
import { buildSnapshotFacts, type TeacherOpenSlotsBand } from './ReportCalculators.js';
import { REPORT_DICT_VERSION } from './ReportMetricCatalog.js';

export interface ReportTeacherAvailabilityPort {
  computeOpenSlotsBands(snapshotDate: string): Promise<TeacherOpenSlotsBand[]>;
}

/**
 * Default SQL-backed adapter for computing teacher open slots from
 * weekly templates, slot overrides, and occupancies via `ReportSourceMapper`.
 */
export function createSqlAvailabilityPort(
  sourceMapper: ReportSourceMapper
): ReportTeacherAvailabilityPort {
  return {
    async computeOpenSlotsBands(snapshotDate: string): Promise<TeacherOpenSlotsBand[]> {
      return sourceMapper.findTeacherOpenSlotsForSnapshot(snapshotDate);
    },
  };
}

export interface RunDailySnapshotResult {
  periodKey: string;
  runId: string;
  rowsWritten: number;
  asOfSnapshotAt: Date;
}

/**
 * Builds and atomically publishes the daily 00:02 point-in-time SNAPSHOT report period.
 */
export class ReportSnapshotService {
  constructor(
    private readonly sourceMapper: ReportSourceMapper,
    private readonly periodMapper: ReportPeriodMapper,
    private readonly factMapper: ReportMetricFactMapper,
    private readonly availabilityPort?: ReportTeacherAvailabilityPort,
    private readonly db?: DatabaseService
  ) {}

  async runDailySnapshot(
    snapshotDate: string,
    runId?: string,
    runStartedAt: Date = new Date()
  ): Promise<RunDailySnapshotResult> {
    const resolvedRunId = runId || generateShortUuid();
    const asOfSnapshotAt = new Date(runStartedAt.getTime());

    const snapshotData = await this.sourceMapper.findDailySnapshotData(snapshotDate);
    let openSlots: TeacherOpenSlotsBand[] | undefined;
    if (this.availabilityPort) {
      openSlots = await this.availabilityPort.computeOpenSlotsBands(snapshotDate);
    }

    const slices = buildSnapshotFacts(snapshotData, asOfSnapshotAt, openSlots);

    const writeInsideClient = async (client: PoolClient): Promise<number> => {
      await this.sourceMapper.setStatementTimeouts(client);
      await this.periodMapper.upsertPending(
        {
          periodType: 'SNAPSHOT',
          periodKey: snapshotDate,
          periodStart: snapshotDate,
          periodEnd: snapshotDate,
          dictVersion: REPORT_DICT_VERSION,
        },
        client
      );

      let written = 0;
      for (const slice of slices) {
        written += await this.factMapper.replaceDomainFacts(
          {
            periodType: 'SNAPSHOT',
            periodKey: snapshotDate,
            runId: resolvedRunId,
            domain: slice.domain,
            facts: slice.facts,
          },
          client
        );
      }

      await this.periodMapper.publishRunMonotonic(
        {
          periodType: 'SNAPSHOT',
          periodKey: snapshotDate,
          runId: resolvedRunId,
          runStartedAt,
          dictVersion: REPORT_DICT_VERSION,
          asOfSnapshotAt,
        },
        client
      );

      return written;
    };

    const rowsWritten = this.db
      ? await this.db.executeTx((client) => writeInsideClient(client as PoolClient))
      : await writeInsideClient({ query: async () => ({ rows: [] }) } as unknown as PoolClient);

    return {
      periodKey: snapshotDate,
      runId: resolvedRunId,
      rowsWritten,
      asOfSnapshotAt,
    };
  }
}

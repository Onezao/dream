/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { createJobRegistry } from '../src/scheduler.js';

interface CronJobHttpRequestConfig {
  url: string;
  httpMethod: string;
  headers: Record<string, string>;
  body: string;
}

interface CronJobConfigEntry {
  name: string;
  cronExpression: string;
  timezone: string;
  queue: string;
  enabled: boolean;
  httpRequest: CronJobHttpRequestConfig;
}

const CRON_JOBS_CONFIG_PATH = path.resolve(
  __dirname,
  '../../deploy/cron-scheduler/cron-jobs.json'
);

function loadCronJobsConfig(): { jobs: CronJobConfigEntry[] } {
  return JSON.parse(fs.readFileSync(CRON_JOBS_CONFIG_PATH, 'utf8')) as {
    jobs: CronJobConfigEntry[];
  };
}

describe('deploy/cron-scheduler/cron-jobs.json', () => {
  it('declares 13 cron jobs matching the worker registry order and names', () => {
    const config = loadCronJobsConfig();
    const registryJobs = createJobRegistry().listJobs();

    expect(config.jobs).toHaveLength(13);
    expect(registryJobs).toHaveLength(13);
    expect(config.jobs.some((job) => job.name === 'dream:m2b-deduction-sync')).toBe(false);
    expect(config.jobs.map((job) => job.name)).toEqual(
      registryJobs.map((job) => job.cronName)
    );
    expect(config.jobs.map((job) => job.cronExpression)).toEqual(
      registryJobs.map((job) => job.expression)
    );
    expect(config.jobs.map((job) => job.timezone)).toEqual(
      registryJobs.map((job) => job.timezone)
    );
  });

  it('targets the worker internal job endpoint with a 5-field cron and inbound token', () => {
    const config = loadCronJobsConfig();
    const registryJobs = createJobRegistry().listJobs();

    config.jobs.forEach((job, index) => {
      const jobKey = registryJobs[index]?.jobKey;
      expect(jobKey).toBeDefined();
      expect(job.cronExpression.split(/\s+/)).toHaveLength(5);
      expect(job.queue).toBe('dream-cron-jobs');
      expect(job.enabled).toBe(true);
      expect(job.httpRequest.httpMethod).toBe('POST');
      expect(job.httpRequest.url).toMatch(
        new RegExp(`/internal/jobs/${jobKey}$`)
      );
      expect(job.httpRequest.headers['Content-Type']).toBe('application/json');
      expect(job.httpRequest.headers['x-task-relay-token']).toBeTruthy();
      expect(JSON.parse(job.httpRequest.body)).toEqual({ job: jobKey });
    });
  });
});

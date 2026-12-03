import fs from 'node:fs';
import { companyPath } from './paths.js';

export interface CompanyConfig {
  company: { name: string; timezone: string };
  server: { host: string; port: number };
  runtime: {
    provider: 'claude-agent-sdk';
    defaultModel: string;
    maxConcurrentAgents: number;
    maxTurnsPerRun: number;
    maxBudgetUsdPerRun: number;
    retryBackoffSeconds: number;
    autoStart: boolean;
  };
  schedules: { id: string; cron: string; employee: string; title: string; description: string; enabled: boolean }[];
}

export const DEFAULT_CONFIG: CompanyConfig = {
  company: { name: 'AI Company', timezone: 'UTC' },
  server: { host: '127.0.0.1', port: 4870 },
  runtime: {
    provider: 'claude-agent-sdk',
    defaultModel: 'claude-sonnet-5-5',
    maxConcurrentAgents: 3,
    maxTurnsPerRun: 40,
    maxBudgetUsdPerRun: 2,
    retryBackoffSeconds: 30,
    autoStart: true,
  },
  schedules: [],
};

export function loadConfig(): CompanyConfig {
  const f = companyPath('company.config.json');
  if (!fs.existsSync(f)) return DEFAULT_CONFIG;
  const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  return {
    company: { ...DEFAULT_CONFIG.company, ...raw.company },
    server: { ...DEFAULT_CONFIG.server, ...raw.server },
    runtime: { ...DEFAULT_CONFIG.runtime, ...raw.runtime },
    schedules: raw.schedules ?? [],
  };
}

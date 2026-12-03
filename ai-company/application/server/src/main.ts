import { buildApi } from './api.js';
import { Company } from './company.js';

const company = new Company();
const { host, port } = company.config.server;
const app = await buildApi(company);

if (company.config.runtime.autoStart) company.runtime.start();
await app.listen({ host, port });

console.log(`AI Company OS — ${company.config.company.name}`);
console.log(`  API:        http://${host}:${port}/api`);
console.log(`  Office:     http://${host}:${port}/  (if application/web has been built)`);
console.log(`  Employees:  ${company.registry.active().length} active in ${company.registry.departments.size} departments`);
console.log(`  Runtime:    ${company.runtime.isHalted() ? 'HALTED (POST /api/resume to continue)' : 'running'} · provider claude-agent-sdk · model ${company.config.runtime.defaultModel}`);
console.log(`  CEO token:  stored in database/ceo-token (send as "Authorization: Bearer <token>")`);

const shutdown = async () => {
  company.close();
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

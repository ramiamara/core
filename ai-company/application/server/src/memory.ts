import fs from 'node:fs';
import path from 'node:path';
import { companyPath } from './paths.js';
import { redact } from './events.js';

/** Persistent memory scoped to one employee: employees/<id>/memory/<topic>.md. */
export class EmployeeMemory {
  constructor(private employeeId: string) {}

  private dir() {
    return companyPath('employees', this.employeeId, 'memory');
  }

  private file(name: string) {
    const slug = name.toLowerCase().replace(/\.md$/, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    if (!slug) throw new Error('Memory name must contain letters or digits');
    return path.join(this.dir(), `${slug}.md`);
  }

  list(): { name: string; firstLine: string; bytes: number }[] {
    if (!fs.existsSync(this.dir())) return [];
    return fs
      .readdirSync(this.dir())
      .filter((f) => f.endsWith('.md') && f !== 'README.md')
      .map((f) => {
        const content = fs.readFileSync(path.join(this.dir(), f), 'utf8');
        return { name: f.replace(/\.md$/, ''), firstLine: content.split('\n').find((l) => l.trim())?.slice(0, 120) ?? '', bytes: content.length };
      });
  }

  read(name: string): string | null {
    const f = this.file(name);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  }

  write(name: string, content: string, mode: 'replace' | 'append' = 'replace'): string {
    if (content.length > 20_000) throw new Error('Memory entries are limited to 20,000 characters; split the topic.');
    fs.mkdirSync(this.dir(), { recursive: true });
    const f = this.file(name);
    const safe = redact(content);
    if (mode === 'append' && fs.existsSync(f)) fs.appendFileSync(f, '\n' + safe);
    else fs.writeFileSync(f, safe);
    return path.basename(f, '.md');
  }

  /** Short index injected into the system prompt so the agent knows what it remembers. */
  index(): string {
    const items = this.list();
    return items.length ? items.map((i) => `- ${i.name}: ${i.firstLine}`).join('\n') : '(no memories yet)';
  }
}

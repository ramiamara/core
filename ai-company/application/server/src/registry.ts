import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { companyPath } from './paths.js';
import type { Employee, EmployeePermissions, EmployeeProfile } from './types.js';

export interface DepartmentDef {
  id: string;
  name: string;
  manager: string | null;
  description: string;
  zone: string;
}

const ID_RE = /^[a-z][a-z0-9-]{1,40}$/;

export function isValidId(id: string): boolean {
  return ID_RE.test(id);
}

function parseFrontmatter(src: string): { meta: Record<string, unknown>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src.replace(/\r\n/g, '\n'));
  if (!m) return { meta: {}, body: src };
  return { meta: (YAML.parse(m[1]) ?? {}) as Record<string, unknown>, body: m[2].trim() };
}

/** Everything needed to create an employee's workspace. */
export interface EmployeeSpec {
  profile: Omit<EmployeeProfile, 'description'> & { description: string };
  responsibilities: string[];
  systemPrompt: string;
  permissions: EmployeePermissions;
}

/**
 * Writes an employee's workspace. Used by the initial seed and by approved HR recruitment.
 * Refuses to overwrite an existing employee unless `overwrite` is set.
 */
export function writeEmployee(spec: EmployeeSpec, opts: { overwrite?: boolean } = {}): string {
  const p = spec.profile;
  if (!isValidId(p.id)) throw new Error(`Invalid employee id "${p.id}"`);
  const dir = companyPath('employees', p.id);
  if (fs.existsSync(path.join(dir, 'employee.md')) && !opts.overwrite) throw new Error(`Employee "${p.id}" already exists`);
  for (const sub of ['skills', 'memory', 'tasks', 'history']) fs.mkdirSync(path.join(dir, sub), { recursive: true });

  const { description, ...meta } = p;
  fs.writeFileSync(path.join(dir, 'employee.md'), `---\n${YAML.stringify(meta).trim()}\n---\n\n${description.trim()}\n`);
  fs.writeFileSync(
    path.join(dir, 'responsibilities.md'),
    `# Responsibilities — ${p.title}\n\n${spec.responsibilities.map((r) => `- ${r}`).join('\n')}\n`,
  );
  fs.writeFileSync(path.join(dir, 'system-prompt.md'), spec.systemPrompt.trim() + '\n');
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify(spec.permissions, null, 2) + '\n');
  const keep = (f: string) => !fs.existsSync(f) && fs.writeFileSync(f, '');
  keep(path.join(dir, 'skills', '.gitkeep'));
  keep(path.join(dir, 'tasks', '.gitkeep'));
  keep(path.join(dir, 'history', '.gitkeep'));
  const memIndex = path.join(dir, 'memory', 'README.md');
  if (!fs.existsSync(memIndex)) {
    fs.writeFileSync(memIndex, `# Memory of ${p.name}\n\nPrivate, persistent notes written by ${p.name} through the memory tools. One topic per file.\n`);
  }
  return dir;
}

export function updatePermissions(id: string, permissions: EmployeePermissions): void {
  fs.writeFileSync(companyPath('employees', id, 'permissions.json'), JSON.stringify(permissions, null, 2) + '\n');
}

export function loadEmployee(id: string): Employee {
  const dir = companyPath('employees', id);
  const { meta, body } = parseFrontmatter(fs.readFileSync(path.join(dir, 'employee.md'), 'utf8'));
  const permissions = JSON.parse(fs.readFileSync(path.join(dir, 'permissions.json'), 'utf8')) as EmployeePermissions;
  const read = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : '');
  const profile = meta as unknown as EmployeeProfile;
  if (profile.id !== id) throw new Error(`employees/${id}/employee.md declares id "${String(profile.id)}"`);
  return {
    ...profile,
    kpis: profile.kpis ?? [],
    skills: profile.skills ?? [],
    status: profile.status ?? 'active',
    description: body,
    permissions,
    systemPrompt: read('system-prompt.md'),
    responsibilities: read('responsibilities.md'),
  };
}

export function loadDepartments(): DepartmentDef[] {
  const root = companyPath('departments');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((d) => fs.existsSync(path.join(root, d, 'department.json')))
    .map((d) => JSON.parse(fs.readFileSync(path.join(root, d, 'department.json'), 'utf8')) as DepartmentDef);
}

export function writeDepartment(def: DepartmentDef): void {
  if (!isValidId(def.id)) throw new Error(`Invalid department id "${def.id}"`);
  const dir = companyPath('departments', def.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'department.json'), JSON.stringify(def, null, 2) + '\n');
  const readme = path.join(dir, 'README.md');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, `# ${def.name}\n\n${def.description}\n\nShared working area for this department. Department members can read it; write access follows each employee's permissions.json.\n`);
}

/** In-memory view of the organisation, reloaded from disk on demand. */
export class Registry {
  employees = new Map<string, Employee>();
  departments = new Map<string, DepartmentDef>();

  reload(): void {
    this.employees.clear();
    this.departments.clear();
    for (const d of loadDepartments()) this.departments.set(d.id, d);
    const root = companyPath('employees');
    if (!fs.existsSync(root)) return;
    for (const id of fs.readdirSync(root)) {
      if (!fs.existsSync(path.join(root, id, 'employee.md'))) continue;
      this.employees.set(id, loadEmployee(id));
    }
  }

  get(id: string): Employee | undefined {
    return this.employees.get(id);
  }

  require(id: string): Employee {
    const e = this.employees.get(id);
    if (!e) throw new Error(`Unknown employee "${id}"`);
    return e;
  }

  active(): Employee[] {
    return [...this.employees.values()].filter((e) => e.status === 'active');
  }

  directReports(id: string): Employee[] {
    return this.active().filter((e) => e.manager === id);
  }

  /** True when `target` sits below `managerId` in the hierarchy. */
  isInSubtree(managerId: string, target: string): boolean {
    let cur = this.employees.get(target);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.manager === managerId) return true;
      cur = this.employees.get(cur.manager);
    }
    return false;
  }

  /** Can `from` delegate work to `to`, under `from`'s delegation permission? */
  canDelegate(from: string, to: string): boolean {
    if (from === 'ceo') return this.employees.has(to);
    const e = this.employees.get(from);
    if (!e || from === to) return false;
    switch (e.permissions.delegation) {
      case 'direct-reports':
        return this.employees.get(to)?.manager === from;
      case 'subtree':
        return this.isInSubtree(from, to);
      case 'department-managers': {
        const target = this.employees.get(to);
        return !!target && (target.manager === from || [...this.departments.values()].some((d) => d.manager === to));
      }
      default:
        return false;
    }
  }

  orgChart() {
    const node = (e: Employee): any => ({
      id: e.id,
      name: e.name,
      title: e.title,
      department: e.department,
      reports: this.directReports(e.id).map(node),
    });
    return {
      ceo: { id: 'ceo', name: 'CEO', title: 'Chief Executive Officer' },
      departments: [...this.departments.values()],
      tree: this.directReports('ceo').map(node),
    };
  }

  /** Writes company/organizational-chart.json (a generated export; employee.md files are the source of truth). */
  exportOrgChart(): void {
    const out = { _generated: 'Generated from employees/*/employee.md — do not edit by hand.', ...this.orgChart() };
    fs.writeFileSync(companyPath('company', 'organizational-chart.json'), JSON.stringify(out, null, 2) + '\n');
  }
}

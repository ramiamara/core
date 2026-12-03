import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Root of the company workspace (the `ai-company/` folder).
 * Override with AICO_ROOT, e.g. for tests or a second company.
 */
export function companyRoot(): string {
  return path.resolve(process.env.AICO_ROOT ?? path.join(here, '..', '..', '..'));
}

export function companyPath(...parts: string[]): string {
  return path.join(companyRoot(), ...parts);
}

/** Path relative to the company root, always with forward slashes. */
export function relToCompany(abs: string): string {
  return path.relative(companyRoot(), abs).split(path.sep).join('/');
}

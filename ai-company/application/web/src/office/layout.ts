import type { Department, EmployeeSummary } from '../api';

/** World coordinates on the floor: x grows to the right of the screen, z grows toward the bottom. */
export type V2 = [number, number];

export interface Seat {
  pos: V2;
  /** Y rotation the avatar faces when seated/standing here (0 = facing +z, toward the bottom of the screen). */
  facing: number;
}

export type ZoneKind = 'department' | 'meeting' | 'cafeteria' | 'lounge' | 'executive' | 'playground';

export interface Zone {
  id: string;
  kind: ZoneKind;
  name: string;
  x0: number;
  z0: number;
  w: number;
  d: number;
  color: string;
  departmentId?: string;
}

export interface Workstation {
  employeeId: string;
  zoneId: string;
  desk: V2;
  seat: Seat;
}

export type BreakActivity = 'coffee' | 'chat' | 'rest' | 'pingpong';
export interface BreakSpot extends Seat {
  id: string;
  seated: boolean;
  activity: BreakActivity;
}

/** Axis-aligned rectangle on the floor. */
export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Wall {
  from: V2;
  to: V2;
  kind: 'solid' | 'glass' | 'window';
}

export interface OfficeLayout {
  zones: Zone[];
  workstations: Map<string, Workstation>;
  meetingSeats: Seat[];
  breakSpots: BreakSpot[];
  walls: Wall[];
  obstacles: Rect[];
  width: number;
  depth: number;
  /** x of the wall that separates the work floor from the common areas. */
  divideX: number;
  center: V2;
  /** Named camera views (the room tabs). */
  views: Record<ViewId, { target: V2; w: number; d: number }>;
  nav: NavGrid;
}

export type ViewId = 'floor' | 'work' | 'meeting' | 'cafeteria' | 'lounge' | 'playground';

/** Bright colours for UI chips (department badge in the profile). */
export const DEPT_COLORS: Record<string, string> = {
  management: '#f59e0b', hr: '#14b8a6', operations: '#8b5cf6', research: '#0ea5e9',
  security: '#ef4444', finance: '#22c55e', marketing: '#f97316', technology: '#06b6d4',
};
/** Muted rug colours for the floor, in the spirit of the reference (terracotta, teal, blue, brown…). */
const RUG_COLORS: Record<string, string> = {
  management: '#b4573d', hr: '#9a7656', operations: '#7d6aa8', research: '#4a87a6',
  security: '#a24a58', finance: '#6f9757', marketing: '#2f8f84', technology: '#3a63a6',
};
const FALLBACK = ['#b0687a', '#7b9a4a', '#a07a3a', '#4d7f9e', '#8a6aa0', '#5e8c7a'];

export function deptColor(id: string, i = 0): string {
  return DEPT_COLORS[id] ?? FALLBACK[i % FALLBACK.length];
}
function rugColor(id: string, i: number) {
  return RUG_COLORS[id] ?? FALLBACK[i % FALLBACK.length];
}

const DESK_SP = 2.4; // desk pitch inside a department
const DESKS_PER_ROW = 4;
const ROW_D = 3.1;
const ZW = DESKS_PER_ROW * DESK_SP + 0.8; // department zone width
const ZONE_GAP = 1.7; // aisle between department zones
const MARGIN = 1.3;
const WALL_T = 0.3;
const RIGHT_W = 23;

export function buildLayout(departments: Department[], employees: EmployeeSummary[]): OfficeLayout {
  const zones: Zone[] = [];
  const workstations = new Map<string, Workstation>();
  const obstacles: Rect[] = [];
  const walls: Wall[] = [];

  const members = (d: Department) =>
    employees
      .filter((e) => e.department === d.id)
      .sort((a, b) => Number(b.id === d.manager) - Number(a.id === d.manager) || a.name.localeCompare(b.name));

  // ── Work floor: one rug per department, two columns, balanced by height, spread over the floor ──
  const depts = [...departments].sort((a, b) => members(b).length - members(a).length || a.name.localeCompare(b.name));
  const zoneD = (rows: number) => 4.2 + (rows - 1) * ROW_D;
  const cols: { d: Department; rows: number }[][] = [[], []];
  const heights = [0, 0];
  for (const d of depts) {
    const rows = Math.max(1, Math.ceil(members(d).length / DESKS_PER_ROW));
    const col = heights[0] <= heights[1] ? 0 : 1;
    cols[col].push({ d, rows });
    heights[col] += zoneD(rows) + ZONE_GAP;
  }
  const workDepth = Math.max(...heights) - ZONE_GAP + 2 * MARGIN + 0.4;
  const depth = Math.max(workDepth, 32);
  let di = 0;
  cols.forEach((list, col) => {
    const used = list.reduce((sum, z) => sum + zoneD(z.rows), 0);
    const gap = list.length > 1 ? Math.min(4.5, (depth - 2 * MARGIN - 0.4 - used) / (list.length - 1)) : 0;
    let z0 = MARGIN + 0.4;
    for (const { d, rows } of list) {
      const x0 = MARGIN + col * (ZW + ZONE_GAP);
      const zone: Zone = { id: `dept-${d.id}`, kind: 'department', name: d.name, x0, z0, w: ZW, d: zoneD(rows), color: rugColor(d.id, di++), departmentId: d.id };
      zones.push(zone);
      members(d).forEach((e, k) => {
        const deskX = x0 + 0.4 + DESK_SP / 2 + (k % DESKS_PER_ROW) * DESK_SP;
        const deskZ = z0 + 1.35 + Math.floor(k / DESKS_PER_ROW) * ROW_D;
        workstations.set(e.id, { employeeId: e.id, zoneId: zone.id, desk: [deskX, deskZ], seat: { pos: [deskX, deskZ + 0.85], facing: Math.PI } });
        obstacles.push({ x0: deskX - 0.85, z0: deskZ - 0.43, x1: deskX + 0.85, z1: deskZ + 0.43 });
      });
      z0 += zoneD(rows) + gap;
    }
  });

  const divideX = MARGIN * 2 + ZW * 2 + ZONE_GAP;
  const R0 = divideX + WALL_T;
  const R1 = R0 + RIGHT_W;
  const width = R1;

  // ── Common areas (right) ──
  const meeting: Zone = { id: 'meeting', kind: 'meeting', name: 'Meeting room', x0: R0, z0: 0, w: 11, d: 10, color: '#c9b79c' };
  const cafeteria: Zone = { id: 'cafeteria', kind: 'cafeteria', name: 'Cafeteria', x0: R0 + 11 + WALL_T, z0: 0, w: RIGHT_W - 11 - WALL_T, d: 10, color: '#d8c3a0' };
  const executive: Zone = { id: 'executive', kind: 'executive', name: 'Executive office', x0: R0 + 0.6, z0: 12.2, w: 9, d: 8, color: '#a88a5f' };
  const lounge: Zone = { id: 'lounge', kind: 'lounge', name: 'Lounge', x0: R0 + 11, z0: 12.2, w: RIGHT_W - 11.6, d: 8, color: '#8f7fa8' };
  const playground: Zone = { id: 'playground', kind: 'playground', name: 'Playground', x0: R0 + 0.6, z0: 22.4, w: RIGHT_W - 1.2, d: depth - 22.4 - 1, color: '#3f9b8c' };
  zones.push(meeting, cafeteria, executive, lounge, playground);

  // Exterior walls: windows along the top, solid elsewhere.
  walls.push({ from: [0, 0], to: [width, 0], kind: 'window' });
  walls.push({ from: [0, 0], to: [0, depth], kind: 'solid' });
  walls.push({ from: [width, 0], to: [width, depth], kind: 'solid' });
  walls.push({ from: [0, depth], to: [width, depth], kind: 'solid' });
  // Divider between work floor and common areas, with two doorways.
  const doors = [11.1, 21.3];
  const dw = 1.4;
  walls.push({ from: [divideX + WALL_T / 2, 0], to: [divideX + WALL_T / 2, doors[0] - dw], kind: 'solid' });
  walls.push({ from: [divideX + WALL_T / 2, doors[0] + dw], to: [divideX + WALL_T / 2, doors[1] - dw], kind: 'solid' });
  walls.push({ from: [divideX + WALL_T / 2, doors[1] + dw], to: [divideX + WALL_T / 2, depth], kind: 'solid' });
  // Meeting room: wall to the cafeteria, bottom wall with a door.
  const mx1 = meeting.x0 + meeting.w;
  walls.push({ from: [mx1 + WALL_T / 2, 0], to: [mx1 + WALL_T / 2, meeting.d], kind: 'solid' });
  walls.push({ from: [R0, meeting.d], to: [R0 + 3.6, meeting.d], kind: 'glass' });
  walls.push({ from: [R0 + 6.4, meeting.d], to: [mx1 + WALL_T, meeting.d], kind: 'glass' });
  // Executive office: glass with a door at the bottom.
  const ex = executive;
  walls.push({ from: [ex.x0, ex.z0], to: [ex.x0 + ex.w, ex.z0], kind: 'glass' });
  walls.push({ from: [ex.x0 + ex.w, ex.z0], to: [ex.x0 + ex.w, ex.z0 + ex.d], kind: 'glass' });
  walls.push({ from: [ex.x0, ex.z0], to: [ex.x0, ex.z0 + ex.d], kind: 'glass' });
  walls.push({ from: [ex.x0, ex.z0 + ex.d], to: [ex.x0 + 3.2, ex.z0 + ex.d], kind: 'glass' });
  walls.push({ from: [ex.x0 + 5.6, ex.z0 + ex.d], to: [ex.x0 + ex.w, ex.z0 + ex.d], kind: 'glass' });
  for (const w of walls) {
    const t = WALL_T / 2 + 0.02;
    obstacles.push({ x0: Math.min(w.from[0], w.to[0]) - t, z0: Math.min(w.from[1], w.to[1]) - t, x1: Math.max(w.from[0], w.to[0]) + t, z1: Math.max(w.from[1], w.to[1]) + t });
  }

  // Meeting table and seats.
  const mcx = meeting.x0 + meeting.w / 2 + 0.3;
  const mcz = 4.8;
  obstacles.push({ x0: mcx - 3.1, z0: mcz - 0.8, x1: mcx + 3.1, z1: mcz + 0.8 });
  const meetingSeats: Seat[] = [];
  for (let i = 0; i < 5; i++) {
    const sx = mcx - 2.4 + i * 1.2;
    meetingSeats.push({ pos: [sx, mcz - 1.3], facing: 0 }, { pos: [sx, mcz + 1.3], facing: Math.PI });
  }
  meetingSeats.push({ pos: [mcx - 3.75, mcz], facing: Math.PI / 2 }, { pos: [mcx + 3.75, mcz], facing: -Math.PI / 2 });

  // Cafeteria: counter with the coffee machine along the window, two round tables.
  const cf = cafeteria;
  obstacles.push({ x0: cf.x0 + cf.w - 6.2, z0: 0, x1: cf.x0 + cf.w - 0.2, z1: 1.1 });
  const cafeTables: V2[] = [[cf.x0 + 3, 5.2], [cf.x0 + 7.6, 6.4]];
  for (const [x, z] of cafeTables) obstacles.push({ x0: x - 0.6, z0: z - 0.6, x1: x + 0.6, z1: z + 0.6 });
  const breakSpots: BreakSpot[] = [];
  breakSpots.push(
    { id: 'coffee-1', pos: [cf.x0 + cf.w - 1.6, 1.75], facing: Math.PI, seated: false, activity: 'coffee' },
    { id: 'coffee-2', pos: [cf.x0 + cf.w - 3.1, 1.9], facing: Math.PI * 0.85, seated: false, activity: 'coffee' },
  );
  cafeTables.forEach(([x, z], ti) => {
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + ti;
      const pos: V2 = [x + Math.sin(a) * 1.0, z + Math.cos(a) * 1.0];
      breakSpots.push({ id: `cafe-${ti}-${k}`, pos, facing: Math.atan2(x - pos[0], z - pos[1]), seated: true, activity: 'chat' });
    }
  });

  // Executive office furniture.
  obstacles.push({ x0: ex.x0 + ex.w / 2 - 1.1, z0: ex.z0 + 2.4, x1: ex.x0 + ex.w / 2 + 1.1, z1: ex.z0 + 3.5 });
  obstacles.push({ x0: ex.x0 + 0.3, z0: ex.z0 + 4.6, x1: ex.x0 + 1.3, z1: ex.z0 + 7.0 });

  // Lounge: two sofas facing each other around a low table.
  const lx = lounge.x0 + lounge.w / 2;
  const lz = lounge.z0 + lounge.d / 2;
  obstacles.push({ x0: lx - 1.15, z0: lz - 2.6, x1: lx + 1.15, z1: lz - 1.7 }, { x0: lx - 1.15, z0: lz + 1.7, x1: lx + 1.15, z1: lz + 2.6 }, { x0: lx - 0.6, z0: lz - 0.6, x1: lx + 0.6, z1: lz + 0.6 });
  breakSpots.push(
    { id: 'lounge-1', pos: [lx - 0.55, lz - 1.85], facing: 0, seated: true, activity: 'rest' },
    { id: 'lounge-2', pos: [lx + 0.55, lz - 1.85], facing: 0, seated: true, activity: 'rest' },
    { id: 'lounge-3', pos: [lx - 0.55, lz + 1.85], facing: Math.PI, seated: true, activity: 'rest' },
    { id: 'lounge-4', pos: [lx + 0.55, lz + 1.85], facing: Math.PI, seated: true, activity: 'rest' },
  );

  // Playground: ping-pong table on a rug, a sofa corner.
  const pg = playground;
  const px = pg.x0 + pg.w * 0.36;
  const pz = pg.z0 + pg.d / 2;
  obstacles.push({ x0: px - 1.4, z0: pz - 0.78, x1: px + 1.4, z1: pz + 0.78 });
  breakSpots.push(
    { id: 'pingpong-1', pos: [px - 2.1, pz], facing: Math.PI / 2, seated: false, activity: 'pingpong' },
    { id: 'pingpong-2', pos: [px + 2.1, pz], facing: -Math.PI / 2, seated: false, activity: 'pingpong' },
  );
  const sx = pg.x0 + pg.w - 3.2;
  const sz = pg.z0 + pg.d - 1.6;
  obstacles.push({ x0: sx - 1.15, z0: sz - 0.1, x1: sx + 1.15, z1: sz + 0.5 });
  breakSpots.push({ id: 'pg-sofa-1', pos: [sx - 0.5, sz - 0.25], facing: Math.PI, seated: true, activity: 'rest' }, { id: 'pg-sofa-2', pos: [sx + 0.5, sz - 0.25], facing: Math.PI, seated: true, activity: 'rest' });

  const views: OfficeLayout['views'] = {
    floor: { target: [width / 2, depth / 2], w: width + 2, d: depth + 2 },
    work: { target: [divideX / 2, depth / 2], w: divideX + 1, d: depth + 1 },
    meeting: { target: [meeting.x0 + meeting.w / 2, meeting.d / 2], w: meeting.w + 2, d: meeting.d + 2 },
    cafeteria: { target: [cf.x0 + cf.w / 2, cf.d / 2], w: cf.w + 2, d: cf.d + 2 },
    lounge: { target: [lounge.x0 + lounge.w / 2, lounge.z0 + lounge.d / 2], w: lounge.w + 3, d: lounge.d + 3 },
    playground: { target: [pg.x0 + pg.w / 2, pg.z0 + pg.d / 2], w: pg.w + 2, d: pg.d + 2 },
  };

  return {
    zones, workstations, meetingSeats, breakSpots, walls, obstacles, width, depth, divideX,
    center: [width / 2, depth / 2], views, nav: new NavGrid(width, depth, obstacles),
  };
}

export function zoneAt(layout: OfficeLayout, p: V2): Zone | undefined {
  return layout.zones.find((z) => p[0] >= z.x0 && p[0] <= z.x0 + z.w && p[1] >= z.z0 && p[1] <= z.z0 + z.d);
}

/** Walking path from a to b that goes around furniture and through doorways. */
export function route(layout: OfficeLayout, a: V2, b: V2): V2[] {
  return layout.nav.path(a, b);
}

// ── Navigation: A* on a grid of walkable cells, then line-of-sight smoothing ──

const CELL = 0.35;
const BODY = 0.28; // keep this far from obstacles

export class NavGrid {
  readonly cols: number;
  readonly rows: number;
  private blocked: Uint8Array;

  constructor(width: number, depth: number, obstacles: Rect[]) {
    this.cols = Math.ceil(width / CELL) + 1;
    this.rows = Math.ceil(depth / CELL) + 1;
    this.blocked = new Uint8Array(this.cols * this.rows);
    for (let c = 0; c < this.cols; c++)
      for (let r = 0; r < this.rows; r++) {
        const x = c * CELL;
        const z = r * CELL;
        if (x < BODY || z < BODY || x > width - BODY || z > depth - BODY) this.blocked[r * this.cols + c] = 1;
      }
    for (const o of obstacles) {
      const c0 = Math.max(0, Math.floor((o.x0 - BODY) / CELL));
      const c1 = Math.min(this.cols - 1, Math.ceil((o.x1 + BODY) / CELL));
      const r0 = Math.max(0, Math.floor((o.z0 - BODY) / CELL));
      const r1 = Math.min(this.rows - 1, Math.ceil((o.z1 + BODY) / CELL));
      for (let c = c0; c <= c1; c++)
        for (let r = r0; r <= r1; r++) {
          const x = c * CELL;
          const z = r * CELL;
          if (x > o.x0 - BODY && x < o.x1 + BODY && z > o.z0 - BODY && z < o.z1 + BODY) this.blocked[r * this.cols + c] = 1;
        }
    }
  }

  private cell(p: V2): number {
    const c = Math.min(this.cols - 1, Math.max(0, Math.round(p[0] / CELL)));
    const r = Math.min(this.rows - 1, Math.max(0, Math.round(p[1] / CELL)));
    return r * this.cols + c;
  }
  private pos(i: number): V2 {
    return [(i % this.cols) * CELL, Math.floor(i / this.cols) * CELL];
  }
  private free(i: number) {
    return this.blocked[i] === 0;
  }

  /** Nearest walkable cell (breadth-first), for seats that sit inside a piece of furniture's margin. */
  private nearestFree(i: number): number {
    if (this.free(i)) return i;
    const seen = new Set([i]);
    let frontier = [i];
    while (frontier.length) {
      const next: number[] = [];
      for (const f of frontier) {
        const c = f % this.cols;
        for (const n of [f - 1, f + 1, f - this.cols, f + this.cols]) {
          if (n < 0 || n >= this.blocked.length || seen.has(n)) continue;
          if (Math.abs((n % this.cols) - c) > 1) continue;
          if (this.free(n)) return n;
          seen.add(n);
          next.push(n);
        }
      }
      frontier = next;
    }
    return i;
  }

  private lineFree(a: V2, b: V2): boolean {
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.ceil(dist / (CELL * 0.5));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      if (!this.free(this.cell([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]))) return false;
    }
    return true;
  }

  path(a: V2, b: V2): V2[] {
    const start = this.nearestFree(this.cell(a));
    const goal = this.nearestFree(this.cell(b));
    const cols = this.cols;
    const g = new Float32Array(this.blocked.length).fill(Infinity);
    const came = new Int32Array(this.blocked.length).fill(-1);
    const closed = new Uint8Array(this.blocked.length);
    const heap = new MinHeap();
    const gx = goal % cols;
    const gz = Math.floor(goal / cols);
    const h = (i: number) => {
      const dx = Math.abs((i % cols) - gx);
      const dz = Math.abs(Math.floor(i / cols) - gz);
      return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
    };
    g[start] = 0;
    heap.push(start, h(start));
    let found = false;
    while (heap.size) {
      const cur = heap.pop();
      if (cur === goal) { found = true; break; }
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cc = cur % cols;
      const cr = Math.floor(cur / cols);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nc = cc + dx;
          const nr = cr + dz;
          if (nc < 0 || nr < 0 || nc >= cols || nr >= this.rows) continue;
          const n = nr * cols + nc;
          if (!this.free(n) || closed[n]) continue;
          if (dx && dz && (!this.free(cr * cols + nc) || !this.free(nr * cols + cc))) continue; // no corner cutting
          const cost = g[cur] + (dx && dz ? Math.SQRT2 : 1);
          if (cost < g[n]) {
            g[n] = cost;
            came[n] = cur;
            heap.push(n, cost + h(n));
          }
        }
    }
    if (!found) return [b];
    const cells: V2[] = [];
    for (let i = goal; i !== -1; i = came[i]) cells.push(this.pos(i));
    cells.reverse();
    // String-pulling: keep only the turns needed to stay clear of obstacles.
    const pts: V2[] = [a];
    let anchor = 0;
    while (anchor < cells.length - 1) {
      let far = anchor + 1;
      for (let j = cells.length - 1; j > anchor + 1; j--) {
        if (this.lineFree(anchor === 0 ? a : cells[anchor], cells[j])) { far = j; break; }
      }
      pts.push(cells[far]);
      anchor = far;
    }
    pts.push(b);
    return pts.slice(1).filter((p, i, arr) => i === arr.length - 1 || Math.hypot(p[0] - arr[i + 1][0], p[1] - arr[i + 1][1]) > 0.05);
  }
}

class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];
  get size() { return this.items.length; }
  push(item: number, key: number) {
    const it = this.items;
    const k = this.keys;
    it.push(item);
    k.push(key);
    let i = it.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [it[p], it[i]] = [it[i], it[p]];
      [k[p], k[i]] = [k[i], k[p]];
      i = p;
    }
  }
  pop(): number {
    const it = this.items;
    const k = this.keys;
    const top = it[0];
    const lastI = it.pop()!;
    const lastK = k.pop()!;
    if (it.length) {
      it[0] = lastI;
      k[0] = lastK;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < it.length && k[l] < k[m]) m = l;
        if (r < it.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [it[m], it[i]] = [it[i], it[m]];
        [k[m], k[i]] = [k[i], k[m]];
        i = m;
      }
    }
    return top;
  }
}

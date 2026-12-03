import type { Department, EmployeeSummary } from '../api';

export type V2 = [number, number]; // [x, z]

export interface Seat {
  pos: V2;
  /** Y rotation the avatar should face when seated/standing here. */
  facing: number;
}

export interface Zone {
  id: string;
  kind: 'department' | 'reception' | 'lounge' | 'meeting' | 'presentation' | 'collaboration' | 'executive';
  name: string;
  x0: number;
  z0: number;
  w: number;
  d: number;
  color: string;
  /** Point on the corridor in front of the zone's opening. */
  exit: V2;
  /** Horizontal corridor the exit sits on. */
  corridorZ: number;
  departmentId?: string;
}

export interface Workstation {
  employeeId: string;
  zoneId: string;
  desk: V2;
  seat: Seat;
}

export interface OfficeLayout {
  zones: Zone[];
  workstations: Map<string, Workstation>;
  meetingSeats: Seat[];
  presentationSeats: Seat[];
  loungeSpots: Seat[];
  collabSpots: Seat[];
  width: number;
  depth: number;
  verticalCorridors: number[];
  center: V2;
}

export const DEPT_COLORS: Record<string, string> = {
  management: '#f59e0b',
  hr: '#14b8a6',
  operations: '#8b5cf6',
  research: '#0ea5e9',
  security: '#ef4444',
  finance: '#22c55e',
  marketing: '#f97316',
  technology: '#06b6d4',
};
const FALLBACK = ['#e879f9', '#a3e635', '#fb7185', '#38bdf8', '#facc15', '#c084fc'];

export function deptColor(id: string, i = 0): string {
  return DEPT_COLORS[id] ?? FALLBACK[i % FALLBACK.length];
}

const ZONE_W = 11;
const GAP = 2.6; // vertical corridor width
const CORRIDOR = 3.2; // horizontal corridor depth
const STRIP_D = 8; // depth of the common-rooms strip
const DESKS_PER_ROW = 3;
const DESK_ROW_D = 3.3;

/** Procedural office: common rooms in front, one zone per department behind, corridors between. */
export function buildLayout(departments: Department[], employees: EmployeeSummary[]): OfficeLayout {
  const depts = [...departments].sort((a, b) => (a.id === 'management' ? -1 : b.id === 'management' ? 1 : a.name.localeCompare(b.name)));
  const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(depts.length))));
  const gridW = cols * ZONE_W + (cols - 1) * GAP;
  const zones: Zone[] = [];
  const workstations = new Map<string, Workstation>();
  const members = (d: string) => employees.filter((e) => e.department === d).sort((a, b) => (a.id === depts.find((x) => x.id === d)?.manager ? -1 : 1) - (b.id === depts.find((x) => x.id === d)?.manager ? -1 : 1) || a.name.localeCompare(b.name));

  // Front strip: shared rooms. z ∈ [0, STRIP_D]; openings face +z (the main corridor).
  const mainCorridorZ = STRIP_D + CORRIDOR / 2;
  const rooms: { kind: Zone['kind']; name: string; weight: number; color: string }[] = [
    { kind: 'reception', name: 'Reception', weight: 0.8, color: '#94a3b8' },
    { kind: 'lounge', name: 'Lounge', weight: 1, color: '#a78bfa' },
    { kind: 'meeting', name: 'Meeting Room', weight: 1.15, color: '#6366f1' },
    { kind: 'presentation', name: 'Presentation Room', weight: 1.1, color: '#3b82f6' },
    { kind: 'collaboration', name: 'Collaboration Hub', weight: 0.95, color: '#2dd4bf' },
    { kind: 'executive', name: 'Executive Office', weight: 1, color: '#eab308' },
  ];
  const totalWeight = rooms.reduce((s, r) => s + r.weight, 0);
  const roomGap = 0.8;
  const usable = gridW - roomGap * (rooms.length - 1);
  let x = 0;
  for (const r of rooms) {
    const w = (usable * r.weight) / totalWeight;
    zones.push({ id: r.kind, kind: r.kind, name: r.name, x0: x, z0: 0, w, d: STRIP_D, color: r.color, exit: [x + w / 2, mainCorridorZ], corridorZ: mainCorridorZ });
    x += w + roomGap;
  }

  // Department grid. Each zone opens toward -z, onto the corridor in front of its row.
  let rowZ = STRIP_D + CORRIDOR;
  for (let r = 0; r * cols < depts.length; r++) {
    const row = depts.slice(r * cols, r * cols + cols);
    const depth = Math.max(7.5, ...row.map((d) => 2.6 + Math.ceil(Math.max(1, members(d.id).length) / DESKS_PER_ROW) * DESK_ROW_D));
    row.forEach((d, c) => {
      const x0 = c * (ZONE_W + GAP);
      const corridorZ = rowZ - CORRIDOR / 2;
      const zone: Zone = { id: `dept-${d.id}`, kind: 'department', name: d.name, x0, z0: rowZ, w: ZONE_W, d: depth, color: deptColor(d.id, r * cols + c), exit: [x0 + ZONE_W / 2, corridorZ], corridorZ, departmentId: d.id };
      zones.push(zone);
      members(d.id).forEach((e, i) => {
        const col = i % DESKS_PER_ROW;
        const line = Math.floor(i / DESKS_PER_ROW);
        const deskX = x0 + 2 + col * ((ZONE_W - 4) / (DESKS_PER_ROW - 1));
        const deskZ = rowZ + 2.4 + line * DESK_ROW_D;
        workstations.set(e.id, { employeeId: e.id, zoneId: zone.id, desk: [deskX, deskZ], seat: { pos: [deskX, deskZ + 0.85], facing: Math.PI } });
      });
    });
    rowZ += depth + CORRIDOR;
  }
  const depth = rowZ - CORRIDOR;

  const zoneOf = (k: Zone['kind']) => zones.find((z) => z.kind === k)!;
  const meeting = zoneOf('meeting');
  const meetingSeats: Seat[] = [];
  const mcx = meeting.x0 + meeting.w / 2;
  const mcz = meeting.z0 + meeting.d / 2 - 0.3;
  for (let i = 0; i < 5; i++) {
    const sx = mcx - 2.4 + i * 1.2;
    meetingSeats.push({ pos: [sx, mcz - 1.15], facing: 0 }, { pos: [sx, mcz + 1.15], facing: Math.PI });
  }
  meetingSeats.push({ pos: [mcx - 3.5, mcz], facing: Math.PI / 2 }, { pos: [mcx + 3.5, mcz], facing: -Math.PI / 2 });

  const pres = zoneOf('presentation');
  const presentationSeats: Seat[] = [];
  for (let rowI = 0; rowI < 3; rowI++) for (let i = 0; i < 5; i++) presentationSeats.push({ pos: [pres.x0 + 1.6 + i * ((pres.w - 3.2) / 4), pres.z0 + 3.2 + rowI * 1.5], facing: Math.PI });

  const lounge = zoneOf('lounge');
  const loungeSpots: Seat[] = [];
  for (let i = 0; i < 12; i++) loungeSpots.push({ pos: [lounge.x0 + 1.5 + (i % 4) * ((lounge.w - 3) / 3), lounge.z0 + 2.2 + Math.floor(i / 4) * 1.9], facing: Math.PI * (i % 2 ? 0.8 : 1.2) });

  const collab = zoneOf('collaboration');
  const collabSpots: Seat[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    collabSpots.push({ pos: [collab.x0 + collab.w / 2 + Math.cos(a) * 1.9, collab.z0 + collab.d / 2 + Math.sin(a) * 1.9], facing: -a - Math.PI / 2 });
  }

  const verticalCorridors = [-GAP / 2];
  for (let c = 1; c < cols; c++) verticalCorridors.push(c * (ZONE_W + GAP) - GAP / 2);
  verticalCorridors.push(gridW + GAP / 2);

  return { zones, workstations, meetingSeats, presentationSeats, loungeSpots, collabSpots, width: gridW, depth, verticalCorridors, center: [gridW / 2, depth / 2] };
}

export function zoneAt(layout: OfficeLayout, p: V2): Zone | undefined {
  return layout.zones.find((z) => p[0] >= z.x0 - 0.01 && p[0] <= z.x0 + z.w + 0.01 && p[1] >= z.z0 - 0.01 && p[1] <= z.z0 + z.d + 0.01);
}

/** Waypoints from a to b along corridors, so people walk through doors instead of walls. */
export function route(layout: OfficeLayout, a: V2, b: V2): V2[] {
  const za = zoneAt(layout, a);
  const zb = zoneAt(layout, b);
  if (za && zb && za.id === zb.id) return [b];
  const pts: V2[] = [];
  let cur: V2 = a;
  let corridorZ = cur[1];
  if (za) {
    pts.push([za.exit[0], za.exit[1]]);
    cur = za.exit;
    corridorZ = za.corridorZ;
  }
  const targetExit = zb?.exit ?? b;
  const targetCorridor = zb?.corridorZ ?? b[1];
  if (Math.abs(corridorZ - targetCorridor) > 0.01) {
    const vx = layout.verticalCorridors.reduce((best, v) => (Math.abs(v - (cur[0] + targetExit[0]) / 2) < Math.abs(best - (cur[0] + targetExit[0]) / 2) ? v : best), layout.verticalCorridors[0]);
    pts.push([vx, corridorZ], [vx, targetCorridor]);
  }
  if (zb) pts.push([targetExit[0], targetCorridor]);
  pts.push(b);
  return pts;
}

import { Html, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { EmployeeState } from '../api';
import { useCompany } from '../store';
import { Avatar, type AvatarTarget } from './Avatar';
import { Bookshelf, Chair, CoffeeCounter, CoffeeTable, Desk, MeetingTable, PingPongTable, Plant, RoundTable, Rug, Screen, ShellChair, Sofa, WallSegment } from './Furniture';
import { buildLayout, type BreakSpot, type OfficeLayout, type Zone } from './layout';

const FOV = 32;
const PANEL_PX = 372; // right side panel width + margin
const TOP_PX = 84; // top bar
const BOTTOM_PX = 56; // room tabs
const BREAK_AFTER_MS = 45_000; // idle this long before a break is shown
const BREAK_SLOT_MS = 3 * 60_000; // who is on break changes every few minutes
const BREAK_SHARE = 35; // % of eligible idle employees on break in a slot

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return Math.abs(h);
}

export function Office() {
  const employees = useCompany((s) => s.employees);
  const departments = useCompany((s) => s.departments);
  const states = useCompany((s) => s.states);
  const collab = useCompany((s) => s.collaboratingWith);
  const idleSince = useCompany((s) => s.idleSince);
  const breaks = useCompany((s) => s.breaks);
  const pulses = useCompany((s) => s.pulses);
  const selected = useCompany((s) => s.selected);
  const select = useCompany((s) => s.select);
  const layout = useMemo(() => buildLayout(departments, employees), [departments, employees]);

  // Time-bound targets (collaboration windows, break slots) are re-evaluated every 2 s.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);

  /**
   * Where each employee should be. Work positions come only from backend state/events:
   * desk (working), meeting room (in_meeting), beside a colleague (real delegation, message,
   * revision or hand-off within the last seconds). Breaks are shown only for people who are
   * really idle, and end the moment a real event gives them work.
   */
  const targets = useMemo(() => {
    const now = Date.now();
    const out: Record<string, AvatarTarget> = {};
    const inMeeting = employees.filter((e) => states[e.id]?.state === 'in_meeting').map((e) => e.id).sort();

    const slot = Math.floor(now / BREAK_SLOT_MS);
    const onBreak = breaks
      ? employees
          .filter((e) => (states[e.id]?.state ?? 'idle') === 'idle' && idleSince[e.id] !== undefined && now - idleSince[e.id] >= BREAK_AFTER_MS && !(collab[e.id]?.until > now))
          .filter((e) => hash(`${e.id}:${slot}`) % 100 < BREAK_SHARE)
          .sort((a, b) => hash(`${a.id}:${slot}`) - hash(`${b.id}:${slot}`))
      : [];
    const spots = [...layout.breakSpots].sort((a, b) => hash(`${a.id}:${slot}`) - hash(`${b.id}:${slot}`));
    const breakOf: Record<string, BreakSpot> = {};
    const taken = new Set<string>();
    for (const e of onBreak) {
      const spot = spots.find((s) => !taken.has(s.id));
      if (!spot) break;
      taken.add(spot.id);
      breakOf[e.id] = spot;
    }
    // Ping-pong needs two players; a lone player goes to a free seat instead.
    const players = Object.entries(breakOf).filter(([, s]) => s.activity === 'pingpong');
    if (players.length === 1) {
      const alt = spots.find((s) => !taken.has(s.id) && s.activity !== 'pingpong');
      if (alt) breakOf[players[0][0]] = alt;
      else delete breakOf[players[0][0]];
    }

    for (const e of employees) {
      const ws = layout.workstations.get(e.id);
      if (!ws) continue;
      const st = (states[e.id]?.state ?? 'idle') as EmployeeState;
      if (st === 'in_meeting') {
        const i = inMeeting.indexOf(e.id);
        out[e.id] = { seat: layout.meetingSeats[i % layout.meetingSeats.length], seated: true, key: `meet-${i}` };
        continue;
      }
      const c = collab[e.id];
      if (c && c.until > now && c.target !== e.id) {
        const tws = layout.workstations.get(c.target);
        if (tws) {
          const pos: [number, number] = [tws.seat.pos[0] + 0.75, tws.seat.pos[1] + 0.2];
          out[e.id] = { seat: { pos, facing: Math.atan2(tws.seat.pos[0] - pos[0], tws.seat.pos[1] - pos[1]) }, seated: false, key: `with-${c.target}` };
          continue;
        }
      }
      const b = breakOf[e.id];
      if (b) {
        out[e.id] = { seat: b, seated: b.seated, key: `break-${b.id}`, activity: b.activity };
        continue;
      }
      out[e.id] = { seat: ws.seat, seated: true, key: 'desk' };
    }
    return out;
  }, [employees, states, collab, idleSince, breaks, layout, tick]);

  return (
    <Canvas shadows dpr={[1, 2]} camera={{ position: [layout.center[0], 60, layout.center[1] + 12], fov: FOV, near: 0.5, far: 500 }} onPointerMissed={() => select(null)} gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping }}>
      <color attach="background" args={['#efe8dc']} />
      <hemisphereLight args={['#fff8ee', '#cdb89a', 1.25]} />
      <directionalLight
        position={[layout.center[0] - 18, 45, layout.center[1] - 14]}
        intensity={2.1}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-40}
        shadow-camera-right={40}
        shadow-camera-top={40}
        shadow-camera-bottom={-40}
        shadow-camera-far={160}
        shadow-bias={-0.0004}
        target-position={[layout.center[0], 0, layout.center[1]]}
      />
      <ambientLight intensity={0.25} />

      <Floor layout={layout} />
      {layout.walls.map((w, i) => (
        <WallSegment key={i} from={w.from} to={w.to} kind={w.kind} />
      ))}
      {layout.zones.map((z) => (
        <ZoneView key={z.id} zone={z} layout={layout} states={states} />
      ))}
      {employees.map((e) =>
        targets[e.id] ? (
          <Avatar
            key={e.id}
            employee={e}
            state={(states[e.id]?.state ?? 'idle') as EmployeeState}
            target={targets[e.id]}
            layout={layout}
            selected={selected === e.id}
            pulses={pulses}
            onSelect={select}
          />
        ) : null,
      )}
      <OrbitControls makeDefault enableDamping minPolarAngle={0} maxPolarAngle={1.05} minDistance={8} maxDistance={140} screenSpacePanning mouseButtons={{ LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }} />
      <CameraRig layout={layout} />
    </Canvas>
  );
}

/** Moves the camera to the view chosen in the room tabs, then hands control back to the user. */
function CameraRig({ layout }: { layout: OfficeLayout }) {
  const view = useCompany((s) => s.view);
  const controls = useThree((s) => s.controls) as unknown as OrbitControlsImpl | null;
  const { camera, size } = useThree();
  const goal = useRef<{ target: THREE.Vector3; pos: THREE.Vector3 } | null>(null);

  useEffect(() => {
    const v = layout.views[view.id];
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const aspect = size.width / size.height;
    const usable = Math.max(0.4, 1 - PANEL_PX / size.width);
    const usableV = Math.max(0.5, 1 - (TOP_PX + BOTTOM_PX) / size.height);
    // Height so the view fits in the part of the screen not covered by the side panel, top bar and tabs.
    const h = Math.max(v.d / (2 * tan * usableV), v.w / (2 * tan * aspect * usable)) * 1.03;
    const visibleH = 2 * h * tan;
    const visibleW = visibleH * aspect;
    const shiftX = (visibleW * (PANEL_PX / 2)) / size.width; // keep the view centred in the free area
    const shiftZ = -(visibleH * ((TOP_PX - BOTTOM_PX) / 2)) / size.height;
    const target = new THREE.Vector3(v.target[0] + shiftX, 0, v.target[1] + shiftZ);
    goal.current = { target, pos: new THREE.Vector3(target.x, h, target.z + h * 0.2) };
  }, [view, layout, size.width, size.height]);

  useFrame((_, dt) => {
    const g = goal.current;
    if (!g || !controls) return;
    const k = 1 - Math.exp(-dt * 5);
    controls.target.lerp(g.target, k);
    camera.position.lerp(g.pos, k);
    controls.update();
    if (camera.position.distanceTo(g.pos) < 0.05 && controls.target.distanceTo(g.target) < 0.05) goal.current = null;
  });
  return null;
}

function Floor({ layout }: { layout: OfficeLayout }) {
  const tex = useMemo(() => parquetTexture(layout.width, layout.depth), [layout.width, layout.depth]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[layout.width / 2, 0, layout.depth / 2]} receiveShadow>
        <planeGeometry args={[layout.width, layout.depth]} />
        <meshStandardMaterial map={tex} roughness={0.7} />
      </mesh>
      {/* the building's footprint shadow on the page */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[layout.width / 2 + 0.4, -0.02, layout.depth / 2 + 0.6]}>
        <planeGeometry args={[layout.width + 1.2, layout.depth + 1.2]} />
        <meshBasicMaterial color="#d9cfbf" />
      </mesh>
    </group>
  );
}

/** Herringbone oak parquet, drawn once on a canvas and tiled. */
function parquetTexture(w: number, d: number) {
  const U = 32; // px per unit (a plank is 2×1 units)
  const T = 16; // tile size in units
  const c = document.createElement('canvas');
  c.width = c.height = U * T;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b97f48';
  g.fillRect(0, 0, c.width, c.height);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const plank = (x: number, y: number, pw: number, ph: number) => {
    const tone = 0.88 + rnd() * 0.22;
    const base = [205, 145, 88].map((v) => Math.min(255, Math.round(v * tone)));
    for (const ox of [-T, 0, T])
      for (const oy of [-T, 0, T]) {
        const px = (x + ox) * U;
        const py = (y + oy) * U;
        if (px > c.width || py > c.height || px + pw * U < 0 || py + ph * U < 0) continue;
        g.fillStyle = `rgb(${base.join(',')})`;
        g.fillRect(px, py, pw * U, ph * U);
        g.strokeStyle = 'rgba(120,72,32,0.18)';
        g.lineWidth = 1;
        for (let k = 1; k < 4; k++) {
          g.beginPath();
          if (pw > ph) { g.moveTo(px + 2, py + (k * ph * U) / 4 + rnd() * 2); g.lineTo(px + pw * U - 2, py + (k * ph * U) / 4 + rnd() * 2); }
          else { g.moveTo(px + (k * pw * U) / 4 + rnd() * 2, py + 2); g.lineTo(px + (k * pw * U) / 4 + rnd() * 2, py + ph * U - 2); }
          g.stroke();
        }
        g.strokeStyle = 'rgba(92,55,24,0.55)';
        g.lineWidth = 1.5;
        g.strokeRect(px + 0.75, py + 0.75, pw * U - 1.5, ph * U - 1.5);
      }
  };
  // Staircase herringbone: strips of (horizontal, vertical) 2×1 planks, repeating every 4 units.
  for (let s = -1; s < T / 4 + 1; s++)
    for (let k = 0; k < T; k++) {
      plank((((k + 4 * s) % T) + T) % T, k, 2, 1);
      plank((((k + 4 * s) % T) + T) % T, (k + 1) % T, 1, 2);
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const tileWorld = 4.2; // metres per tile → planks about 0.5 m long
  t.repeat.set(w / tileWorld, d / tileWorld);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function ZoneLabel({ x, z, text, sub, size = 12 }: { x: number; z: number; text: string; sub?: string; size?: number }) {
  return (
    <Html position={[x, 0.05, z]} zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
      <div className="whitespace-nowrap font-semibold tracking-wide text-white/85 [text-shadow:0_1px_2px_rgba(0,0,0,0.35)]" style={{ fontSize: size }}>
        {text}
        {sub && <span className="ml-1.5 font-normal opacity-75">{sub}</span>}
      </div>
    </Html>
  );
}

function ZoneView({ zone, layout, states }: { zone: Zone; layout: OfficeLayout; states: Record<string, { state: EmployeeState }> }) {
  const { x0, z0, w, d } = zone;
  const x1 = x0 + w;
  const z1 = z0 + d;
  const cx = x0 + w / 2;
  const cz = z0 + d / 2;

  switch (zone.kind) {
    case 'department': {
      const desks = [...layout.workstations.values()].filter((ws) => ws.zoneId === zone.id);
      return (
        <group>
          <Rug x0={x0} z0={z0} w={w} d={d} color={zone.color} />
          <ZoneLabel x={x0 + 0.35} z={z1 - 0.55} text={zone.name} sub={`${desks.length}`} />
          {desks.map((ws) => (
            <group key={ws.employeeId}>
              <Desk position={[ws.desk[0], 0, ws.desk[1]]} state={states[ws.employeeId]?.state} />
              <Chair position={[ws.seat.pos[0], 0, ws.seat.pos[1] + 0.1]} rotation={0} />
            </group>
          ))}
        </group>
      );
    }
    case 'meeting': {
      const tx = cx + 0.3;
      return (
        <group>
          <Rug x0={x0 + 0.5} z0={z0 + 0.9} w={w - 1} d={d - 1.6} color="#a5886a" opacity={0.5} />
          <ZoneLabel x={x0 + 0.6} z={z1 - 0.7} text="Meeting room" />
          <MeetingTable position={[tx, 0, 4.8]} />
          {layout.meetingSeats.map((s, i) => (
            <Chair key={i} position={[s.pos[0] - Math.sin(s.facing) * 0.1, 0, s.pos[1] - Math.cos(s.facing) * 0.1]} rotation={s.facing + Math.PI} />
          ))}
          <Screen position={[x0 + 0.35, 0, 4.8]} rotation={Math.PI / 2} width={2.6} glow="#1e3a8a" />
          <Plant position={[x1 - 0.8, 0, 0.9]} />
        </group>
      );
    }
    case 'cafeteria': {
      const tables: [number, number][] = [[x0 + 3, 5.2], [x0 + 7.6, 6.4]];
      return (
        <group>
          <ZoneLabel x={x0 + 0.6} z={z1 - 0.7} text="Cafeteria" />
          <CoffeeCounter position={[x1 - 3.2, 0, 0.55]} length={6} />
          {tables.map(([x, z], i) => (
            <group key={i}>
              <RoundTable position={[x, 0, z]} />
              {layout.breakSpots.filter((s) => s.id.startsWith(`cafe-${i}-`)).map((s) => (
                <ShellChair key={s.id} position={[s.pos[0], 0, s.pos[1]]} rotation={s.facing} />
              ))}
            </group>
          ))}
          <Plant position={[x0 + 0.8, 0, 0.9]} scale={1.1} />
          <Plant position={[x1 - 0.8, 0, z1 - 0.8]} />
        </group>
      );
    }
    case 'executive':
      return (
        <group>
          <Rug x0={x0} z0={z0} w={w} d={d} color={zone.color} opacity={0.55} />
          <ZoneLabel x={x0 + 0.4} z={z1 - 0.65} text="Executive office" sub="CEO" />
          <group position={[cx, 0, z0 + 2.95]} scale={1.25}>
            <Desk position={[0, 0, 0]} />
          </group>
          <Chair position={[cx, 0, z0 + 4.1]} color="#3f2a1a" />
          <Sofa position={[x0 + 0.8, 0, z0 + 5.8]} rotation={-Math.PI / 2} color="#5b4636" />
          <Bookshelf position={[x1 - 1.3, 0, z0 + 0.35]} />
          <Plant position={[x1 - 0.6, 0, z1 - 0.6]} scale={1.1} />
        </group>
      );
    case 'lounge':
      return (
        <group>
          <Rug x0={cx - 2.6} z0={cz - 3.2} w={5.2} d={6.4} color={zone.color} opacity={0.55} />
          <ZoneLabel x={x0 + 0.3} z={z1 - 0.6} text="Lounge" />
          <Sofa position={[cx, 0, cz - 2.15]} rotation={Math.PI} color="#3f3f46" />
          <Sofa position={[cx, 0, cz + 2.15]} color="#3f3f46" />
          <CoffeeTable position={[cx, 0, cz]} />
          <Plant position={[x1 - 0.7, 0, z0 + 0.7]} scale={1.2} />
        </group>
      );
    case 'playground': {
      const px = x0 + w * 0.36;
      const sx = x0 + w - 3.2;
      const sz = z1 - 1.6;
      return (
        <group>
          <Rug x0={px - 4.2} z0={z0 + 0.3} w={8.4} d={d - 0.6} color={zone.color} />
          <Rug x0={sx - 2.4} z0={sz - 2.6} w={4.8} d={3.6} color="#c58b4e" />
          <ZoneLabel x={px - 4} z={z1 - 0.9} text="Playground" />
          <PingPongTable position={[px, 0, cz]} />
          <Sofa position={[sx, 0, sz + 0.2]} color="#26262b" />
          <Plant position={[x1 - 0.6, 0, z0 + 0.6]} scale={1.1} />
          <Plant position={[x0 + 0.6, 0, z1 - 0.6]} />
        </group>
      );
    }
  }
  return null;
}

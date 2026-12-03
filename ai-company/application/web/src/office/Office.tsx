import { Html, OrbitControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import type { EmployeeState } from '../api';
import { useCompany } from '../store';
import { Avatar, type AvatarTarget } from './Avatar';
import { Bookshelf, Chair, CoffeeTable, Desk, MeetingTable, Partition, Plant, ReceptionDesk, Screen, Sofa, Whiteboard } from './Furniture';
import { buildLayout, type OfficeLayout, type Zone } from './layout';

export function Office() {
  const employees = useCompany((s) => s.employees);
  const departments = useCompany((s) => s.departments);
  const states = useCompany((s) => s.states);
  const collab = useCompany((s) => s.collaboratingWith);
  const pulses = useCompany((s) => s.pulses);
  const selected = useCompany((s) => s.selected);
  const select = useCompany((s) => s.select);
  const layout = useMemo(() => buildLayout(departments, employees), [departments, employees]);

  // Re-evaluate time-bound collaboration targets.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);

  /** Where each employee should be, derived only from backend state. */
  const targets = useMemo(() => {
    const out: Record<string, AvatarTarget> = {};
    const inMeeting = employees.filter((e) => states[e.id]?.state === 'in_meeting').map((e) => e.id).sort();
    for (const e of employees) {
      const ws = layout.workstations.get(e.id);
      if (!ws) continue;
      const st = (states[e.id]?.state ?? 'idle') as EmployeeState;
      if (st === 'in_meeting') {
        const seat = layout.meetingSeats[inMeeting.indexOf(e.id) % layout.meetingSeats.length];
        out[e.id] = { seat, seated: true, key: `meet-${inMeeting.indexOf(e.id)}` };
        continue;
      }
      const c = collab[e.id];
      if (st === 'collaborating' && c && c.until > Date.now() && c.target !== e.id) {
        const tws = layout.workstations.get(c.target);
        if (tws) {
          // stand beside the colleague's desk, facing them
          const pos: [number, number] = [tws.seat.pos[0] + 0.85, tws.seat.pos[1] + 0.35];
          out[e.id] = { seat: { pos, facing: Math.atan2(tws.seat.pos[0] - pos[0], tws.seat.pos[1] - pos[1]) }, seated: false, key: `with-${c.target}` };
          continue;
        }
      }
      out[e.id] = { seat: ws.seat, seated: true, key: 'desk' };
    }
    return out;
  }, [employees, states, collab, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  // Frame the whole floor; the target is nudged toward screen-right (world -x) so the
  // office sits in the area left of the side panel.
  const [cx0, cz] = layout.center;
  const cx = cx0 - 4;
  const span = Math.max(layout.width, layout.depth + 8);
  return (
    <Canvas shadows dpr={[1, 2]} camera={{ position: [cx, span * 0.95, cz - span * 1.05], fov: 38, near: 0.5, far: 400 }} onPointerMissed={() => select(null)} gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping }}>
      <color attach="background" args={['#0b1120']} />
      <fog attach="fog" args={['#0b1120', 90, 200]} />
      <hemisphereLight args={['#e0f2fe', '#1e293b', 0.9]} />
      <directionalLight
        position={[cx - 20, 40, -25]}
        intensity={2.2}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-45}
        shadow-camera-right={45}
        shadow-camera-top={45}
        shadow-camera-bottom={-45}
        shadow-camera-far={150}
        shadow-bias={-0.0004}
        target-position={[cx, 0, cz]}
      />
      <pointLight position={[cx, 8, cz]} intensity={60} distance={60} color="#fde68a" />

      <Floor layout={layout} />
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
      <OrbitControls
        target={[cx, 0, cz]}
        makeDefault
        enableDamping
        minPolarAngle={0.35}
        maxPolarAngle={1.2}
        minDistance={10}
        maxDistance={130}
        screenSpacePanning={false}
      />
    </Canvas>
  );
}

function Floor({ layout }: { layout: OfficeLayout }) {
  const w = layout.width + 8;
  const d = layout.depth + 8;
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    g.fillStyle = '#cbd5e1';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#b6c2d1';
    g.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
      g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(w / 2.5, d / 2.5);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [w, d]);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[layout.width / 2, 0, layout.depth / 2]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial map={tex} roughness={0.85} />
      </mesh>
      {/* outer walls (back and sides only, so the camera side stays open) */}
      {[
        { p: [layout.width / 2, 1.5, layout.depth + 4] as const, s: [w, 3, 0.3] as const },
        { p: [-4, 1.5, layout.depth / 2] as const, s: [0.3, 3, d] as const },
        { p: [layout.width + 4, 1.5, layout.depth / 2] as const, s: [0.3, 3, d] as const },
      ].map((wall, i) => (
        <mesh key={i} position={wall.p as any} receiveShadow castShadow>
          <boxGeometry args={wall.s as any} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

function ZoneLabel({ zone, sub }: { zone: Zone; sub?: string }) {
  const front = zone.kind === 'department' ? zone.z0 + 0.25 : zone.z0 + zone.d - 0.25;
  return (
    <Html position={[zone.x0 + zone.w / 2, 0.05, front]} center distanceFactor={44} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
      <div className={`whitespace-nowrap rounded-md px-2 py-0.5 font-bold uppercase tracking-wider text-white shadow ${zone.kind === 'department' ? 'text-[13px]' : 'text-[9px]'}`} style={{ background: zone.color + 'dd' }}>
        {zone.name}
        {sub && <span className="ml-1 font-medium normal-case tracking-normal opacity-80">{sub}</span>}
      </div>
    </Html>
  );
}

function Rug({ zone, opacity = 0.22 }: { zone: Zone; opacity?: number }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[zone.x0 + zone.w / 2, 0.01, zone.z0 + zone.d / 2]} receiveShadow>
      <planeGeometry args={[zone.w, zone.d]} />
      <meshStandardMaterial color={zone.color} transparent opacity={opacity} roughness={1} />
    </mesh>
  );
}

function ZoneView({ zone, layout, states }: { zone: Zone; layout: OfficeLayout; states: Record<string, { state: EmployeeState }> }) {
  const { x0, z0, w, d } = zone;
  const x1 = x0 + w;
  const z1 = z0 + d;
  const doorHalf = 1.4;

  if (zone.kind === 'department') {
    const desks = [...layout.workstations.values()].filter((ws) => ws.zoneId === zone.id);
    return (
      <group>
        <Rug zone={zone} />
        <ZoneLabel zone={zone} sub={`${desks.length}`} />
        {/* open front (−z) with a door gap, glass on the sides and back */}
        <Partition from={[x0, z0]} to={[x0 + w / 2 - doorHalf, z0]} height={0.9} />
        <Partition from={[x0 + w / 2 + doorHalf, z0]} to={[x1, z0]} height={0.9} />
        <Partition from={[x0, z0]} to={[x0, z1]} />
        <Partition from={[x1, z0]} to={[x1, z1]} />
        <Partition from={[x0, z1]} to={[x1, z1]} />
        {desks.map((ws) => (
          <group key={ws.employeeId}>
            <Desk position={[ws.desk[0], 0, ws.desk[1]]} state={states[ws.employeeId]?.state} />
            <Chair position={[ws.seat.pos[0], 0, ws.seat.pos[1] + 0.1]} rotation={0} color={zone.color} />
          </group>
        ))}
        <Plant position={[x1 - 0.6, 0, z1 - 0.6]} />
        <Plant position={[x0 + 0.6, 0, z1 - 0.6]} scale={0.8} />
        {['research', 'hr', 'finance', 'security'].includes(zone.departmentId ?? '') && <Bookshelf position={[x0 + w / 2, 0, z1 - 0.35]} rotation={Math.PI} />}
        {['technology', 'marketing', 'operations', 'management'].includes(zone.departmentId ?? '') && <Whiteboard position={[x0 + w / 2, 0, z1 - 0.3]} rotation={Math.PI} />}
      </group>
    );
  }

  // Shared rooms in the front strip open toward +z.
  const walls = (
    <>
      <Partition from={[x0, z0]} to={[x1, z0]} height={1} />
      <Partition from={[x0, z0]} to={[x0, z1]} />
      <Partition from={[x1, z0]} to={[x1, z1]} />
      <Partition from={[x0, z1]} to={[x0 + w / 2 - doorHalf, z1]} />
      <Partition from={[x0 + w / 2 + doorHalf, z1]} to={[x1, z1]} />
    </>
  );
  const cx = x0 + w / 2;
  const cz = z0 + d / 2;

  switch (zone.kind) {
    case 'reception':
      return (
        <group>
          <Rug zone={zone} opacity={0.15} />
          <ZoneLabel zone={zone} />
          <ReceptionDesk position={[cx, 0, cz - 0.6]} />
          <Plant position={[x0 + 0.8, 0, z0 + 0.8]} scale={1.3} />
          <Plant position={[x1 - 0.8, 0, z0 + 0.8]} scale={1.3} />
          <Sofa position={[cx, 0, z0 + 1.2]} rotation={0} color="#64748b" />
        </group>
      );
    case 'lounge':
      return (
        <group>
          <Rug zone={zone} />
          <ZoneLabel zone={zone} />
          {walls}
          <Sofa position={[cx - 1.6, 0, z0 + 1.3]} color="#7c3aed" />
          <Sofa position={[cx + 1.6, 0, z0 + 1.3]} color="#7c3aed" />
          <Sofa position={[x0 + 1.1, 0, cz + 0.5]} rotation={Math.PI / 2} color="#6d28d9" />
          <CoffeeTable position={[cx - 1.6, 0, z0 + 2.7]} />
          <CoffeeTable position={[cx + 1.6, 0, z0 + 2.7]} />
          <Plant position={[x1 - 0.7, 0, z0 + 0.7]} scale={1.2} />
          <mesh position={[x1 - 1, 0.5, cz + 1.2]} castShadow>
            <boxGeometry args={[1.4, 1, 0.6]} />
            <meshStandardMaterial color="#1f2937" />
          </mesh>
        </group>
      );
    case 'meeting':
      return (
        <group>
          <Rug zone={zone} />
          <ZoneLabel zone={zone} />
          {walls}
          <MeetingTable position={[cx, 0, cz - 0.3]} />
          {layout.meetingSeats.map((s, i) => (
            <Chair key={i} position={[s.pos[0] - Math.sin(s.facing) * 0.1, 0, s.pos[1] - Math.cos(s.facing) * 0.1]} rotation={s.facing + Math.PI} color="#4f46e5" />
          ))}
          <Screen position={[cx, 0, z0 + 0.25]} width={2.6} glow="#4338ca" />
        </group>
      );
    case 'presentation':
      return (
        <group>
          <Rug zone={zone} />
          <ZoneLabel zone={zone} />
          {walls}
          <Screen position={[cx, 0.2, z0 + 0.3]} width={4} glow="#2563eb" />
          <mesh position={[cx, 0.1, z0 + 1.5]} receiveShadow castShadow>
            <boxGeometry args={[4.5, 0.2, 1.2]} />
            <meshStandardMaterial color="#1e293b" />
          </mesh>
          {layout.presentationSeats.map((s, i) => (
            <Chair key={i} position={[s.pos[0], 0, s.pos[1] + 0.1]} color="#1d4ed8" />
          ))}
        </group>
      );
    case 'collaboration':
      return (
        <group>
          <Rug zone={zone} />
          <ZoneLabel zone={zone} />
          {walls}
          <mesh position={[cx, 0.52, cz]} castShadow receiveShadow>
            <cylinderGeometry args={[1.2, 1.2, 0.06, 32]} />
            <meshStandardMaterial color="#f8fafc" />
          </mesh>
          <mesh position={[cx, 0.26, cz]}>
            <cylinderGeometry args={[0.1, 0.1, 0.5]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} />
          </mesh>
          <Whiteboard position={[cx, 0, z0 + 0.4]} />
          <Plant position={[x1 - 0.7, 0, z1 - 0.9]} />
        </group>
      );
    case 'executive':
      return (
        <group>
          <Rug zone={zone} opacity={0.3} />
          <ZoneLabel zone={zone} sub="CEO" />
          {walls}
          <group position={[cx, 0, cz - 0.5]} scale={1.25}>
            <Desk position={[0, 0, 0]} />
          </group>
          <Chair position={[cx, 0, cz + 0.6]} color="#a16207" />
          <Sofa position={[x0 + 1.1, 0, cz + 0.8]} rotation={Math.PI / 2} color="#78350f" />
          <Bookshelf position={[cx, 0, z0 + 0.3]} />
          <Plant position={[x1 - 0.7, 0, z0 + 0.7]} scale={1.2} />
        </group>
      );
  }
  return null;
}

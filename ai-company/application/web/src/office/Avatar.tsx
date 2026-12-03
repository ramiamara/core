import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { EmployeeState, EmployeeSummary } from '../api';
import type { Pulse } from '../store';
import { route, type BreakActivity, type OfficeLayout, type Seat, type V2 } from './layout';

export const STATE_META: Record<EmployeeState, { label: string; icon: string; color: string }> = {
  idle: { label: 'Idle', icon: '', color: '#64748b' },
  thinking: { label: 'Thinking', icon: '💭', color: '#a78bfa' },
  working: { label: 'Working', icon: '⚙️', color: '#60a5fa' },
  researching: { label: 'Researching', icon: '🔎', color: '#22d3ee' },
  writing: { label: 'Writing', icon: '✍️', color: '#fbbf24' },
  coding: { label: 'Coding', icon: '💻', color: '#22c55e' },
  in_meeting: { label: 'In a meeting', icon: '👥', color: '#818cf8' },
  collaborating: { label: 'Collaborating', icon: '🤝', color: '#2dd4bf' },
  waiting_approval: { label: 'Waiting for approval', icon: '⏳', color: '#f59e0b' },
  blocked: { label: 'Blocked', icon: '⛔', color: '#ef4444' },
  offline: { label: 'Offline', icon: '•', color: '#475569' },
};

const PULSE_META: Record<Pulse['kind'], { icon: string; color: string }> = {
  done: { icon: '✅', color: '#22c55e' },
  review: { icon: '📨', color: '#38bdf8' },
  failed: { icon: '❌', color: '#ef4444' },
  approval: { icon: '⏳', color: '#f59e0b' },
  denied: { icon: '🛡️', color: '#f43f5e' },
};

const BREAK_ICON: Record<BreakActivity, string> = { coffee: '☕', chat: '🍪', rest: '🛋️', pingpong: '🏓' };

const SKIN = ['#f5d0b5', '#e8b896', '#d09a74', '#a8714f', '#7d5238', '#5c3a26'];
const HAIR = ['#1f1611', '#3b2416', '#6b4423', '#a0522d', '#d4a373', '#111827', '#4b5563'];

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return Math.abs(h);
}

export interface AvatarTarget {
  seat: Seat;
  seated: boolean;
  key: string;
  /** Set only when an idle employee is shown on a break. */
  activity?: BreakActivity;
}

const SPEED = 2.4;
const tmp = new THREE.Vector3();

export function Avatar({ employee, state, target, layout, selected, pulses, onSelect }: {
  employee: EmployeeSummary;
  state: EmployeeState;
  target: AvatarTarget;
  layout: OfficeLayout;
  selected: boolean;
  pulses: Pulse[];
  onSelect: (id: string) => void;
}) {
  const h = hash(employee.id);
  const traits = employee.appearance.traits ?? [];
  const mats = useMemo(() => {
    const m = (color: string, rough = 0.7) => new THREE.MeshStandardMaterial({ color, roughness: rough });
    return {
      skin: m(SKIN[h % SKIN.length], 0.6),
      outfit: m(employee.appearance.color),
      accent: m(employee.appearance.accent),
      pants: m(['#1e293b', '#334155', '#3f3f46', '#1c1917'][h % 4]),
      hair: m(HAIR[(h >> 3) % HAIR.length], 0.9),
      shoes: m('#0f172a'),
      dark: m('#0b1020', 0.3),
    };
  }, [employee.appearance.color, employee.appearance.accent, h]);

  const root = useRef<THREE.Group>(null!);
  const body = useRef<THREE.Group>(null!);
  const head = useRef<THREE.Group>(null!);
  const legs = [useRef<THREE.Group>(null!), useRef<THREE.Group>(null!)];
  const knees = [useRef<THREE.Group>(null!), useRef<THREE.Group>(null!)];
  const arms = [useRef<THREE.Group>(null!), useRef<THREE.Group>(null!)];
  const elbows = [useRef<THREE.Group>(null!), useRef<THREE.Group>(null!)];
  const ring = useRef<THREE.Mesh>(null!);

  const path = useRef<V2[]>([]);
  const sit = useRef(target.seated ? 1 : 0);
  const initialised = useRef(false);
  const [hovered, setHovered] = useState(false);
  // Show the role under the name only when the camera is close enough for it to be readable.
  const [near, setNear] = useState(false);
  const nearRef = useRef(false);
  const phase = useMemo(() => (h % 1000) / 160, [h]);

  // New destination → walk there along corridors.
  useEffect(() => {
    if (!initialised.current) return;
    const cur: V2 = [root.current.position.x, root.current.position.z];
    path.current = route(layout, cur, target.seat.pos);
  }, [target.key, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((s, dt) => {
    const g = root.current;
    const isNear = s.camera.position.distanceTo(g.position) < 30;
    if (isNear !== nearRef.current) { nearRef.current = isNear; setNear(isNear); }
    if (!initialised.current) {
      g.position.set(target.seat.pos[0], 0, target.seat.pos[1]);
      g.rotation.y = target.seat.facing;
      initialised.current = true;
    }
    const t = s.clock.elapsedTime + phase;
    dt = Math.min(dt, 0.25); // keep real walking speed even at low frame rates

    // locomotion
    let walking = false;
    const next = path.current[0];
    if (next) {
      tmp.set(next[0] - g.position.x, 0, next[1] - g.position.z);
      const dist = tmp.length();
      if (dist < 0.05) path.current.shift();
      else {
        walking = true;
        const step = Math.min(dist, SPEED * dt * Math.min(1, sit.current < 0.05 ? 1 : 0));
        tmp.normalize();
        g.position.addScaledVector(tmp, step);
        const want = Math.atan2(tmp.x, tmp.z);
        g.rotation.y = lerpAngle(g.rotation.y, want, Math.min(1, dt * 10));
      }
    }
    const arrived = path.current.length === 0;
    if (arrived) g.rotation.y = lerpAngle(g.rotation.y, target.seat.facing, Math.min(1, dt * 6));
    const wantSit = arrived && target.seated ? 1 : 0;
    // stand up before walking, sit after arriving
    sit.current = THREE.MathUtils.damp(sit.current, walking || !arrived ? 0 : wantSit, 8, dt);
    const sv = sit.current;

    // posture
    body.current.position.y = THREE.MathUtils.lerp(0.92, 0.52, sv) + (walking ? Math.abs(Math.sin(t * 9)) * 0.03 : Math.sin(t * 1.6) * 0.004);
    const swing = walking ? Math.sin(t * 9) * 0.6 : 0;
    legs[0].current.rotation.x = THREE.MathUtils.lerp(swing, -Math.PI / 2, sv);
    legs[1].current.rotation.x = THREE.MathUtils.lerp(-swing, -Math.PI / 2, sv);
    knees[0].current.rotation.x = THREE.MathUtils.lerp(walking ? Math.max(0, -swing) * 0.8 : 0, Math.PI / 2, sv);
    knees[1].current.rotation.x = THREE.MathUtils.lerp(walking ? Math.max(0, swing) * 0.8 : 0, Math.PI / 2, sv);

    // arms and head by activity (only when at the destination)
    let la = { s: walking ? -swing * 0.7 : 0.05, e: walking ? -0.25 : -0.1, z: 0.08 };
    let ra = { s: walking ? swing * 0.7 : 0.05, e: walking ? -0.25 : -0.1, z: -0.08 };
    let headY = 0;
    let headX = 0;
    let lean = 0;
    if (arrived) {
      switch (state) {
        case 'coding':
        case 'writing':
        case 'working': {
          const speed = state === 'coding' ? 18 : state === 'writing' ? 11 : 8;
          la = { s: -0.55, e: -1.05 + Math.sin(t * speed) * 0.1, z: 0.12 };
          ra = { s: -0.55, e: -1.05 + Math.sin(t * speed + 1.7) * 0.1, z: -0.12 };
          headX = 0.12;
          lean = 0.08;
          break;
        }
        case 'researching':
          la = { s: -0.5, e: -1.0, z: 0.12 };
          ra = { s: -0.65, e: -0.9 + Math.sin(t * 3) * 0.05, z: -0.2 };
          headY = Math.sin(t * 0.9) * 0.35;
          headX = 0.05;
          lean = 0.1;
          break;
        case 'thinking':
          la = { s: -0.35, e: -0.6, z: 0.15 };
          ra = { s: -1.0, e: -2.2, z: 0.35 }; // hand to chin
          headX = -0.12 + Math.sin(t * 0.8) * 0.04;
          headY = 0.15;
          lean = -0.05;
          break;
        case 'collaborating':
          if (!target.seated) {
            la = { s: -0.4 + Math.sin(t * 3) * 0.25, e: -0.9, z: 0.15 };
            ra = { s: -0.6 + Math.sin(t * 2.3 + 1) * 0.3, e: -0.8, z: -0.15 };
            headY = Math.sin(t * 1.3) * 0.15;
          } else {
            la = { s: -0.55, e: -1.05, z: 0.12 };
            ra = { s: -0.55, e: -1.05, z: -0.12 };
          }
          break;
        case 'waiting_approval':
          la = { s: 0, e: -0.4, z: 0.1 };
          ra = { s: -0.8, e: -1.6 + Math.sin(t * 2) * 0.15, z: -0.4 }; // checking the watch
          headX = 0.15;
          lean = -0.12;
          break;
        case 'blocked':
          la = { s: -2.6, e: -2.3, z: 0.25 }; // hands on head
          ra = { s: -2.6, e: -2.3, z: -0.25 };
          headX = 0.1;
          break;
        case 'in_meeting':
          la = { s: -0.45, e: -0.9, z: 0.1 };
          ra = { s: -0.45 + Math.sin(t * 1.5) * 0.08, e: -0.9, z: -0.1 };
          headY = Math.sin(t * 0.6) * 0.4;
          break;
        default: // idle: relaxed, leaning back; on a break, the break's activity
          la = { s: 0.1, e: -0.5, z: 0.18 };
          ra = { s: 0.1, e: -0.5, z: -0.18 };
          lean = -0.15 * sv;
          headY = Math.sin(t * 0.3) * 0.2;
          if (target.activity === 'coffee') {
            const sip = (Math.sin(t * 0.7) + 1) / 2; // cup to the mouth now and then
            ra = { s: -0.4 - sip * 0.7, e: -1.4 - sip * 0.6, z: -0.15 };
            la = { s: 0, e: -0.2, z: 0.1 };
          } else if (target.activity === 'pingpong') {
            const hit = Math.sin(t * 4.2);
            ra = { s: -0.6 + hit * 0.5, e: -0.9, z: -0.5 + hit * 0.3 };
            la = { s: -0.3, e: -0.8, z: 0.2 };
            headY = hit * 0.25;
            lean = 0.12;
          } else if (target.activity === 'chat') {
            ra = { s: -0.5 + Math.sin(t * 2.1) * 0.2, e: -1.0, z: -0.2 };
            headY = Math.sin(t * 0.8) * 0.35;
          }
      }
    }
    const k = Math.min(1, dt * 8);
    arms[0].current.rotation.x = THREE.MathUtils.lerp(arms[0].current.rotation.x, la.s, k);
    arms[1].current.rotation.x = THREE.MathUtils.lerp(arms[1].current.rotation.x, ra.s, k);
    arms[0].current.rotation.z = THREE.MathUtils.lerp(arms[0].current.rotation.z, la.z, k);
    arms[1].current.rotation.z = THREE.MathUtils.lerp(arms[1].current.rotation.z, ra.z, k);
    elbows[0].current.rotation.x = THREE.MathUtils.lerp(elbows[0].current.rotation.x, la.e, k);
    elbows[1].current.rotation.x = THREE.MathUtils.lerp(elbows[1].current.rotation.x, ra.e, k);
    head.current.rotation.y = THREE.MathUtils.lerp(head.current.rotation.y, headY, k);
    head.current.rotation.x = THREE.MathUtils.lerp(head.current.rotation.x, headX, k);
    body.current.rotation.x = THREE.MathUtils.lerp(body.current.rotation.x, lean, k);

    if (ring.current) {
      const m = ring.current.material as THREE.MeshBasicMaterial;
      m.opacity = selected ? 0.75 + Math.sin(t * 4) * 0.2 : hovered ? 0.5 : 0;
    }
  });

  const meta = STATE_META[state];
  const firstName = employee.name.split(' ')[0];
  const recentPulse = pulses.filter((p) => p.employeeId === employee.id && Date.now() - p.at < 4500).slice(-1)[0];

  return (
    <group
      ref={root}
      onClick={(e) => { e.stopPropagation(); onSelect(employee.id); }}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { setHovered(false); document.body.style.cursor = ''; }}
    >
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.42, 0.52, 32]} />
        <meshBasicMaterial color={meta.color === '#64748b' ? '#e2e8f0' : meta.color} transparent opacity={0} depthWrite={false} />
      </mesh>
      {recentPulse && <PulseRing key={recentPulse.id} color={PULSE_META[recentPulse.kind].color} />}

      <group ref={body}>
        {/* legs */}
        {[-0.1, 0.1].map((x, i) => (
          <group key={x} ref={legs[i]} position={[x, 0, 0]}>
            <mesh material={mats.pants} position={[0, -0.21, 0]} castShadow>
              <capsuleGeometry args={[0.075, 0.3, 4, 10]} />
            </mesh>
            <group ref={knees[i]} position={[0, -0.43, 0]}>
              <mesh material={mats.pants} position={[0, -0.2, 0]} castShadow>
                <capsuleGeometry args={[0.065, 0.3, 4, 10]} />
              </mesh>
              <mesh material={mats.shoes} position={[0, -0.42, 0.05]} castShadow>
                <boxGeometry args={[0.12, 0.08, 0.24]} />
              </mesh>
            </group>
          </group>
        ))}
        {/* torso */}
        <mesh material={mats.outfit} position={[0, 0.3, 0]} castShadow>
          <capsuleGeometry args={[0.19, 0.32, 6, 14]} />
        </mesh>
        <mesh material={mats.accent} position={[0, 0.5, 0.13]}>
          <boxGeometry args={[0.12, 0.14, 0.06]} />
        </mesh>
        {traits.includes('blazer') && (
          <mesh material={mats.dark} position={[0, 0.33, 0.17]}>
            <boxGeometry args={[0.05, 0.4, 0.02]} />
          </mesh>
        )}
        {traits.includes('hoodie') && (
          <mesh material={mats.outfit} position={[0, 0.62, -0.1]}>
            <sphereGeometry args={[0.15, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
          </mesh>
        )}
        {/* arms */}
        {[-0.25, 0.25].map((x, i) => (
          <group key={x} ref={arms[i]} position={[x, 0.55, 0]}>
            <mesh material={mats.outfit} position={[0, -0.15, 0]} castShadow>
              <capsuleGeometry args={[0.06, 0.22, 4, 10]} />
            </mesh>
            <group ref={elbows[i]} position={[0, -0.3, 0]}>
              <mesh material={mats.outfit} position={[0, -0.12, 0]} castShadow>
                <capsuleGeometry args={[0.055, 0.18, 4, 10]} />
              </mesh>
              <mesh material={mats.skin} position={[0, -0.27, 0]}>
                <sphereGeometry args={[0.06, 10, 8]} />
              </mesh>
            </group>
          </group>
        ))}
        {/* head */}
        <group ref={head} position={[0, 0.72, 0]}>
          <mesh material={mats.skin} position={[0, -0.06, 0]}>
            <cylinderGeometry args={[0.06, 0.07, 0.1, 10]} />
          </mesh>
          <mesh material={mats.skin} position={[0, 0.1, 0]} castShadow>
            <sphereGeometry args={[0.15, 20, 16]} />
          </mesh>
          {[-0.05, 0.05].map((x) => (
            <mesh key={x} material={mats.dark} position={[x, 0.12, 0.138]}>
              <sphereGeometry args={[0.018, 8, 6]} />
            </mesh>
          ))}
          <Hair traits={traits} mats={mats} />
          {traits.includes('glasses') && (
            <group position={[0, 0.12, 0.145]}>
              {[-0.055, 0.055].map((x) => (
                <mesh key={x} material={mats.dark} position={[x, 0, 0]}>
                  <torusGeometry args={[0.035, 0.007, 6, 16]} />
                </mesh>
              ))}
            </group>
          )}
          {traits.includes('beard') && (
            <mesh material={mats.hair} position={[0, 0.03, 0.05]}>
              <sphereGeometry args={[0.13, 14, 10, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45]} />
            </mesh>
          )}
          {traits.includes('headphones') && (
            <mesh material={mats.dark} position={[0, 0.13, 0]} rotation={[0, 0, 0]}>
              <torusGeometry args={[0.165, 0.018, 8, 24, Math.PI]} />
            </mesh>
          )}
          {traits.includes('cap') && (
            <group position={[0, 0.2, 0]}>
              <mesh material={mats.accent}>
                <sphereGeometry args={[0.155, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
              </mesh>
              <mesh material={mats.accent} position={[0, 0, 0.14]}>
                <boxGeometry args={[0.22, 0.02, 0.14]} />
              </mesh>
            </group>
          )}
        </group>
      </group>

      <Html position={[0, target.key === 'desk' ? 2.05 : 2.05 + (h % 3) * 0.55, 0]} center zIndexRange={[20, 0]}>
        <div
          onClick={() => onSelect(employee.id)}
          className="flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-[2px] text-[10.5px] shadow-md"
          style={{
            background: selected ? 'rgba(12,10,9,0.95)' : 'rgba(28,25,23,0.82)',
            outline: state !== 'idle' || selected ? `1.5px solid ${meta.color}` : undefined,
            color: '#fafaf9',
            animation: state === 'waiting_approval' || state === 'blocked' ? 'pulse 1.6s infinite' : undefined,
          }}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: state === 'idle' ? '#a8a29e' : meta.color }} />
          {state !== 'idle' ? meta.icon && <span>{meta.icon}</span> : target.activity && <span>{BREAK_ICON[target.activity]}</span>}
          <span className="font-semibold">{firstName}</span>
          {(near || hovered || selected) && <span className="text-stone-400">{employee.title}</span>}
          {(hovered || selected) && <span className="text-stone-300">· {state === 'idle' && target.activity ? 'Idle (break)' : meta.label}</span>}
        </div>
      </Html>
      {recentPulse && (
        <Html position={[0, 2.6, 0]} center style={{ pointerEvents: 'none' }}>
          <div className="text-2xl" style={{ animation: 'floatUp 4.5s ease-out forwards' }}>{PULSE_META[recentPulse.kind].icon}</div>
        </Html>
      )}
    </group>
  );
}

function Hair({ traits, mats }: { traits: string[]; mats: Record<string, THREE.Material> }) {
  const cap = (
    <mesh material={mats.hair} position={[0, 0.13, -0.005]}>
      <sphereGeometry args={[0.158, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
    </mesh>
  );
  if (traits.includes('cap')) return null;
  if (traits.includes('long-hair'))
    return (
      <>
        {cap}
        <mesh material={mats.hair} position={[0, -0.02, -0.08]}>
          <boxGeometry args={[0.3, 0.38, 0.12]} />
        </mesh>
      </>
    );
  if (traits.includes('ponytail'))
    return (
      <>
        {cap}
        <mesh material={mats.hair} position={[0, 0.08, -0.2]} rotation={[0.5, 0, 0]}>
          <capsuleGeometry args={[0.045, 0.18, 4, 8]} />
        </mesh>
      </>
    );
  if (traits.includes('bun'))
    return (
      <>
        {cap}
        <mesh material={mats.hair} position={[0, 0.27, -0.08]}>
          <sphereGeometry args={[0.075, 12, 10]} />
        </mesh>
      </>
    );
  if (traits.includes('bob'))
    return (
      <>
        {cap}
        <mesh material={mats.hair} position={[0, 0.06, -0.03]}>
          <cylinderGeometry args={[0.165, 0.17, 0.16, 18, 1, true]} />
        </mesh>
      </>
    );
  if (traits.includes('curly-hair'))
    return (
      <>
        {[...Array(9)].map((_, i) => {
          const a = (i / 9) * Math.PI * 2;
          return (
            <mesh key={i} material={mats.hair} position={[Math.cos(a) * 0.12, 0.2 + (i % 2) * 0.04, Math.sin(a) * 0.1 - 0.02]}>
              <sphereGeometry args={[0.07, 10, 8]} />
            </mesh>
          );
        })}
      </>
    );
  return cap;
}

function PulseRing({ color }: { color: string }) {
  const ref = useRef<THREE.Mesh>(null!);
  const start = useRef<number | null>(null);
  useFrame((s) => {
    if (start.current === null) start.current = s.clock.elapsedTime;
    const p = (s.clock.elapsedTime - start.current) / 1.6;
    const k = p % 1;
    ref.current.scale.setScalar(0.6 + k * 2.4);
    (ref.current.material as THREE.MeshBasicMaterial).opacity = p < 3 ? (1 - k) * 0.8 : 0;
  });
  return (
    <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
      <ringGeometry args={[0.4, 0.5, 40]} />
      <meshBasicMaterial color={color} transparent depthWrite={false} />
    </mesh>
  );
}

function lerpAngle(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

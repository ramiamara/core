import { useMemo } from 'react';
import * as THREE from 'three';
import type { EmployeeState } from '../api';

const wood = new THREE.MeshStandardMaterial({ color: '#c8a27a', roughness: 0.55 });
const darkWood = new THREE.MeshStandardMaterial({ color: '#6b4f3a', roughness: 0.6 });
const white = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.4 });
const metal = new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.3, metalness: 0.7 });
const black = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5 });
const fabric = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.9 });
const glass = new THREE.MeshPhysicalMaterial({ color: '#cbd5e1', roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.18, depthWrite: false });
const leaf = new THREE.MeshStandardMaterial({ color: '#16a34a', roughness: 0.8 });
const pot = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.6 });
const deskWhite = new THREE.MeshStandardMaterial({ color: '#f5f4f0', roughness: 0.45 });
const keyGrey = new THREE.MeshStandardMaterial({ color: '#d4d4d8', roughness: 0.5 });
const orange = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.5 });
const paper = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
const wallMat = new THREE.MeshStandardMaterial({ color: '#e7dccb', roughness: 0.95 });
const wallTop = new THREE.MeshStandardMaterial({ color: '#cbbfae', roughness: 0.9 });
const frame = new THREE.MeshStandardMaterial({ color: '#2b2b2e', roughness: 0.4, metalness: 0.4 });
const windowGlass = new THREE.MeshStandardMaterial({ color: '#9ec5e6', roughness: 0.05, metalness: 0.1, emissive: '#bcdcf5', emissiveIntensity: 0.35 });

/** Monitor glow reflects the real state of the person at the desk. */
const SCREEN_GLOW: Partial<Record<EmployeeState, string>> = {
  coding: '#22c55e', writing: '#fbbf24', researching: '#22d3ee', thinking: '#a78bfa', working: '#60a5fa',
  collaborating: '#2dd4bf', waiting_approval: '#f59e0b', blocked: '#ef4444',
};

export function Desk({ position, state }: { position: [number, number, number]; state?: EmployeeState }) {
  const glow = state ? SCREEN_GLOW[state] : undefined;
  const screen = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#0b1220', emissive: glow ?? '#1e293b', emissiveIntensity: glow ? 1.4 : 0.25, roughness: 0.2 }),
    [glow],
  );
  // A soft pool of light on the desk top, visible from above, in the colour of the real state.
  const spill = useMemo(() => new THREE.MeshBasicMaterial({ color: glow ?? '#000000', transparent: true, opacity: glow ? 0.55 : 0, depthWrite: false }), [glow]);
  return (
    <group position={position}>
      <mesh material={deskWhite} position={[0, 0.74, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.7, 0.06, 0.86]} />
      </mesh>
      {[-0.8, 0.8].map((x) => (
        <mesh key={x} material={deskWhite} position={[x, 0.36, 0]} castShadow>
          <boxGeometry args={[0.06, 0.72, 0.8]} />
        </mesh>
      ))}
      <mesh material={spill} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.775, -0.05]}>
        <planeGeometry args={[0.95, 0.42]} />
      </mesh>
      {/* monitor faces the chair (+z) */}
      <group position={[0, 0.77, -0.25]}>
        <mesh material={black} position={[0, 0.03, 0]}>
          <boxGeometry args={[0.28, 0.02, 0.18]} />
        </mesh>
        <mesh material={black} position={[0, 0.18, 0]}>
          <boxGeometry args={[0.04, 0.3, 0.04]} />
        </mesh>
        <mesh material={black} position={[0, 0.38, 0.01]} castShadow>
          <boxGeometry args={[0.78, 0.46, 0.035]} />
        </mesh>
        <mesh material={screen} position={[0, 0.38, 0.03]}>
          <planeGeometry args={[0.72, 0.4]} />
        </mesh>
      </group>
      <mesh material={keyGrey} position={[0, 0.785, 0.15]}>
        <boxGeometry args={[0.5, 0.02, 0.16]} />
      </mesh>
      <mesh material={keyGrey} position={[0.36, 0.785, 0.16]}>
        <boxGeometry args={[0.07, 0.02, 0.11]} />
      </mesh>
      {/* orange mug */}
      <mesh material={orange} position={[0.66, 0.83, 0.18]} castShadow>
        <cylinderGeometry args={[0.05, 0.045, 0.1, 12]} />
      </mesh>
      {/* papers */}
      <mesh material={paper} position={[-0.55, 0.78, 0.12]} rotation={[0, 0.25, 0]}>
        <boxGeometry args={[0.24, 0.01, 0.32]} />
      </mesh>
    </group>
  );
}

export function Chair({ position, rotation = 0, color = '#1c1c1e' }: { position: [number, number, number]; rotation?: number; color?: string }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color, roughness: 0.8 }), [color]);
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh material={mat} position={[0, 0.47, 0]} castShadow>
        <boxGeometry args={[0.5, 0.08, 0.5]} />
      </mesh>
      <mesh material={mat} position={[0, 0.82, 0.23]} castShadow>
        <boxGeometry args={[0.48, 0.6, 0.07]} />
      </mesh>
      <mesh material={metal} position={[0, 0.24, 0]}>
        <cylinderGeometry args={[0.03, 0.03, 0.42]} />
      </mesh>
      <mesh material={metal} position={[0, 0.04, 0]}>
        <cylinderGeometry args={[0.28, 0.28, 0.04, 12]} />
      </mesh>
    </group>
  );
}

export function Plant({ position, scale = 1 }: { position: [number, number, number]; scale?: number }) {
  return (
    <group position={position} scale={scale}>
      <mesh material={pot} position={[0, 0.22, 0]} castShadow>
        <cylinderGeometry args={[0.2, 0.15, 0.44, 14]} />
      </mesh>
      <mesh material={leaf} position={[0, 0.75, 0]} castShadow>
        <icosahedronGeometry args={[0.38, 1]} />
      </mesh>
      <mesh material={leaf} position={[0.12, 1.05, 0.05]} castShadow>
        <icosahedronGeometry args={[0.24, 1]} />
      </mesh>
    </group>
  );
}

export function Sofa({ position, rotation = 0, color = '#475569' }: { position: [number, number, number]; rotation?: number; color?: string }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color, roughness: 0.95 }), [color]);
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh material={mat} position={[0, 0.25, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.2, 0.4, 0.9]} />
      </mesh>
      <mesh material={mat} position={[0, 0.62, 0.38]} castShadow>
        <boxGeometry args={[2.2, 0.55, 0.18]} />
      </mesh>
      {[-1.05, 1.05].map((x) => (
        <mesh key={x} material={mat} position={[x, 0.45, 0]} castShadow>
          <boxGeometry args={[0.16, 0.45, 0.9]} />
        </mesh>
      ))}
    </group>
  );
}

export function CoffeeTable({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh material={darkWood} position={[0, 0.38, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.55, 0.55, 0.05, 24]} />
      </mesh>
      <mesh material={metal} position={[0, 0.19, 0]}>
        <cylinderGeometry args={[0.04, 0.04, 0.36]} />
      </mesh>
    </group>
  );
}

export function MeetingTable({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh material={darkWood} position={[0, 0.74, 0]} castShadow receiveShadow>
        <boxGeometry args={[6.2, 0.07, 1.6]} />
      </mesh>
      {[-2.6, 2.6].map((x) => (
        <mesh key={x} material={metal} position={[x, 0.36, 0]}>
          <boxGeometry args={[0.1, 0.72, 1.1]} />
        </mesh>
      ))}
    </group>
  );
}

export function Screen({ position, rotation = 0, width = 3.2, glow = '#1d4ed8' }: { position: [number, number, number]; rotation?: number; width?: number; glow?: string }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#0b1220', emissive: glow, emissiveIntensity: 0.5 }), [glow]);
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh material={black} position={[0, 1.6, 0]} castShadow>
        <boxGeometry args={[width + 0.12, width * 0.58 + 0.12, 0.08]} />
      </mesh>
      <mesh material={mat} position={[0, 1.6, 0.045]}>
        <planeGeometry args={[width, width * 0.58]} />
      </mesh>
    </group>
  );
}

export function Bookshelf({ position, rotation = 0 }: { position: [number, number, number]; rotation?: number }) {
  const colors = ['#ef4444', '#3b82f6', '#eab308', '#10b981', '#8b5cf6', '#f97316'];
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh material={darkWood} position={[0, 1, 0]} castShadow>
        <boxGeometry args={[1.6, 2, 0.4]} />
      </mesh>
      {[0.45, 0.95, 1.45].map((y, r) =>
        [...Array(7)].map((_, i) => (
          <mesh key={`${r}-${i}`} position={[-0.6 + i * 0.2, y, 0.12]}>
            <boxGeometry args={[0.13, 0.36, 0.22]} />
            <meshStandardMaterial color={colors[(i + r * 2) % colors.length]} roughness={0.8} />
          </mesh>
        )),
      )}
    </group>
  );
}

/** Low glass partition with a top rail. */
export function Partition({ from, to, height = 1.25 }: { from: [number, number]; to: [number, number]; height?: number }) {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const len = Math.hypot(dx, dz);
  const angle = Math.atan2(dz, dx);
  return (
    <group position={[(from[0] + to[0]) / 2, 0, (from[1] + to[1]) / 2]} rotation={[0, -angle, 0]}>
      <mesh material={glass} position={[0, height / 2, 0]}>
        <boxGeometry args={[len, height, 0.04]} />
      </mesh>
      <mesh material={metal} position={[0, height, 0]}>
        <boxGeometry args={[len, 0.05, 0.07]} />
      </mesh>
      <mesh material={metal} position={[0, 0.03, 0]}>
        <boxGeometry args={[len, 0.06, 0.07]} />
      </mesh>
    </group>
  );
}

export function ReceptionDesk({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      <mesh material={white} position={[0, 0.55, 0]} castShadow receiveShadow>
        <boxGeometry args={[3, 1.1, 0.7]} />
      </mesh>
      <mesh material={wood} position={[0, 1.12, 0]} castShadow>
        <boxGeometry args={[3.2, 0.05, 0.9]} />
      </mesh>
      <mesh position={[0, 0.6, -0.36]}>
        <planeGeometry args={[1.6, 0.35]} />
        <meshStandardMaterial color="#0f172a" emissive="#f59e0b" emissiveIntensity={0.6} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

export function Whiteboard({ position, rotation = 0 }: { position: [number, number, number]; rotation?: number }) {
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh material={white} position={[0, 1.4, 0]} castShadow>
        <boxGeometry args={[2.2, 1.2, 0.05]} />
      </mesh>
      {[-0.9, 0.9].map((x) => (
        <mesh key={x} material={metal} position={[x, 0.7, 0]}>
          <boxGeometry args={[0.05, 1.4, 0.05]} />
        </mesh>
      ))}
    </group>
  );
}

/** Solid interior/exterior wall, glass partition, or the window wall along the top of the floor. */
export function WallSegment({ from, to, kind }: { from: [number, number]; to: [number, number]; kind: 'solid' | 'glass' | 'window' }) {
  if (kind === 'glass') return <Partition from={from} to={to} height={1.2} />;
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const len = Math.hypot(dx, dz);
  const angle = Math.atan2(dz, dx);
  const h = kind === 'window' ? 1.3 : 2.2;
  return (
    <group position={[(from[0] + to[0]) / 2, 0, (from[1] + to[1]) / 2]} rotation={[0, -angle, 0]}>
      {kind === 'solid' ? (
        <>
          <mesh material={wallMat} position={[0, h / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[len, h, 0.3]} />
          </mesh>
          <mesh material={wallTop} position={[0, h + 0.01, 0]}>
            <boxGeometry args={[len, 0.02, 0.3]} />
          </mesh>
        </>
      ) : (
        <>
          <mesh material={windowGlass} position={[0, h / 2, 0]}>
            <boxGeometry args={[len, h, 0.12]} />
          </mesh>
          {[...Array(Math.max(2, Math.round(len / 2.4)) + 1)].map((_, i, arr) => (
            <mesh key={i} material={frame} position={[-len / 2 + (i * len) / (arr.length - 1), h / 2, 0]} castShadow>
              <boxGeometry args={[0.14, h, 0.32]} />
            </mesh>
          ))}
          <mesh material={frame} position={[0, h, 0]}>
            <boxGeometry args={[len, 0.12, 0.34]} />
          </mesh>
        </>
      )}
    </group>
  );
}

export function RoundTable({ position, radius = 0.6 }: { position: [number, number, number]; radius?: number }) {
  return (
    <group position={position}>
      <mesh material={deskWhite} position={[0, 0.74, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[radius, radius, 0.05, 32]} />
      </mesh>
      <mesh material={metal} position={[0, 0.37, 0]}>
        <cylinderGeometry args={[0.05, 0.05, 0.72, 10]} />
      </mesh>
      <mesh material={metal} position={[0, 0.02, 0]}>
        <cylinderGeometry args={[0.3, 0.3, 0.04, 20]} />
      </mesh>
    </group>
  );
}

/** White moulded shell chair (cafeteria). Faces +z at rotation 0. */
export function ShellChair({ position, rotation = 0 }: { position: [number, number, number]; rotation?: number }) {
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh material={deskWhite} position={[0, 0.46, 0]} castShadow>
        <cylinderGeometry args={[0.24, 0.22, 0.07, 18]} />
      </mesh>
      <mesh material={deskWhite} position={[0, 0.72, -0.2]} rotation={[-0.2, 0, 0]} castShadow>
        <boxGeometry args={[0.46, 0.42, 0.05]} />
      </mesh>
      {[[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]].map(([x, z], i) => (
        <mesh key={i} material={darkWood} position={[x, 0.22, z]}>
          <cylinderGeometry args={[0.018, 0.018, 0.44, 6]} />
        </mesh>
      ))}
    </group>
  );
}

/** Kitchen counter with an espresso machine, cups and a fridge. */
export function CoffeeCounter({ position, length = 6 }: { position: [number, number, number]; length?: number }) {
  return (
    <group position={position}>
      <mesh material={deskWhite} position={[0, 0.45, 0]} castShadow receiveShadow>
        <boxGeometry args={[length, 0.9, 1.0]} />
      </mesh>
      <mesh material={wood} position={[0, 0.92, 0]} castShadow receiveShadow>
        <boxGeometry args={[length + 0.05, 0.05, 1.05]} />
      </mesh>
      <group position={[length / 2 - 1.3, 0.95, 0]}>
        <mesh material={metal} position={[0, 0.25, -0.1]} castShadow>
          <boxGeometry args={[0.6, 0.5, 0.45]} />
        </mesh>
        <mesh material={black} position={[0, 0.18, 0.15]}>
          <boxGeometry args={[0.4, 0.08, 0.1]} />
        </mesh>
        <mesh position={[0.2, 0.42, 0.13]}>
          <sphereGeometry args={[0.03, 8, 6]} />
          <meshStandardMaterial color="#ef4444" emissive="#ef4444" emissiveIntensity={1.2} />
        </mesh>
        {[-0.45, -0.32, -0.19].map((x) => (
          <mesh key={x} material={paper} position={[x, 0.05, 0.25]}>
            <cylinderGeometry args={[0.045, 0.04, 0.09, 10]} />
          </mesh>
        ))}
      </group>
      <mesh material={metal} position={[-length / 2 + 0.5, 0.95, 0]} castShadow>
        <boxGeometry args={[0.8, 1.9, 0.9]} />
      </mesh>
      <mesh material={orange} position={[0.3, 1.0, 0.1]}>
        <boxGeometry args={[0.5, 0.1, 0.35]} />
      </mesh>
    </group>
  );
}

export function PingPongTable({ position }: { position: [number, number, number] }) {
  const top = useMemo(() => new THREE.MeshStandardMaterial({ color: '#4f8fd6', roughness: 0.45 }), []);
  return (
    <group position={position}>
      <mesh material={top} position={[0, 0.76, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.74, 0.04, 1.52]} />
      </mesh>
      <mesh material={paper} position={[0, 0.785, 0]}>
        <boxGeometry args={[2.74, 0.005, 0.03]} />
      </mesh>
      {[-1.35, 1.35].map((x) => (
        <mesh key={x} material={paper} position={[x, 0.785, 0]}>
          <boxGeometry args={[0.03, 0.005, 1.52]} />
        </mesh>
      ))}
      {[-0.745, 0.745].map((z) => (
        <mesh key={z} material={paper} position={[0, 0.785, z]}>
          <boxGeometry args={[2.74, 0.005, 0.03]} />
        </mesh>
      ))}
      <mesh material={paper} position={[0, 0.86, 0]}>
        <boxGeometry args={[0.02, 0.15, 1.6]} />
      </mesh>
      {[[-1.1, -0.6], [1.1, -0.6], [-1.1, 0.6], [1.1, 0.6]].map(([x, z], i) => (
        <mesh key={i} material={black} position={[x, 0.37, z]}>
          <boxGeometry args={[0.06, 0.74, 0.06]} />
        </mesh>
      ))}
    </group>
  );
}

/** Flat rug / coloured floor area. */
export function Rug({ x0, z0, w, d, color, opacity = 0.92 }: { x0: number; z0: number; w: number; d: number; color: string; opacity?: number }) {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[x0 + w / 2, 0.012, z0 + d / 2]} receiveShadow>
      <planeGeometry args={[w, d]} />
      <meshStandardMaterial color={color} transparent opacity={opacity} roughness={1} />
    </mesh>
  );
}

import type { Programs } from './programs';

type Point = { x: number; y: number; at: number };
type Disturbance = Point & { force: number; wayX: number; wayY: number };

function smooth(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}
export function createPointerField({ gl, touchUniforms }: Programs) {
  let taps: Disturbance[] = [];
  let wakes: Disturbance[] = [];
  let latest: Point | null = null;
  let anchor: Point | null = null;
  let velocity = 0;
  let tapNumber = 0;
  const tapData = new Float32Array(24);
  const wakeData = new Float32Array(192);
  const wayData = new Float32Array(192);
  const prepare = (time: number) => {
    taps = taps.filter((tap) => time - tap.at < 3.6);
    wakes = wakes.filter((wake) => time - wake.at < 2.4);
    taps.forEach((tap, index) => tapData.set([tap.x, tap.y, tap.at, tap.force], index * 4));
    let wakeCount = 0;
    const vacant = 48 - wakes.length;
    wakes.forEach((wake, index) => {
      const age = Math.max(0, time - wake.at);
      const heat =
        wake.force *
        Math.min(1, (index + 1 + vacant) / 8) *
        (1 - Math.exp(-age / 0.05)) *
        Math.exp(-age / 0.65);
      if (heat < 0.002) return;
      const radius = 50 + 40 * age;
      const length = Math.hypot(wake.wayX, wake.wayY);
      wakeData.set([wake.x, wake.y, heat, 1 / (radius * radius)], wakeCount * 4);
      wayData.set([wake.wayX / (length || 1), wake.wayY / (length || 1), length, 0], wakeCount * 4);
      wakeCount += 1;
    });
    const setTouch = (index: number) => {
      const locations = touchUniforms[index]!;
      gl.uniform1f(locations.now, time);
      gl.uniform1i(locations.tapCount, taps.length);
      gl.uniform1i(locations.wakeCount, wakeCount);
      if (taps.length) gl.uniform4fv(locations.taps, tapData);
      if (wakeCount && locations.wakes) {
        gl.uniform4fv(locations.wakes, wakeData);
        gl.uniform4fv(locations.ways, wayData);
      }
    };
    return setTouch;
  };
  return {
    prepare,
    pointerMove(x: number, y: number, time: number) {
      if (!latest || !anchor || time - latest.at > 0.25) {
        latest = { x, y, at: time };
        anchor = latest;
        velocity = 0;
        return;
      }
      const delta = Math.max(time - latest.at, 1 / 240);
      const distance = Math.hypot(x - latest.x, y - latest.y);
      velocity += (distance / delta - velocity) * Math.min(1, delta / 0.08);
      latest = { x, y, at: time };
      const length = Math.hypot(x - anchor.x, y - anchor.y);
      if (length < 18 || time - anchor.at < 0.035) return;
      const force = smooth((velocity - 60) / (800 - 60));
      const previous = anchor;
      anchor = latest;
      if (force < 0.04) return;
      wakes = [
        ...wakes.slice(-47),
        {
          x: (x + previous.x) / 2,
          y: (y + previous.y) / 2,
          at: time,
          force: (force * length) / (length + 90),
          wayX: (x - previous.x) / 2,
          wayY: (y - previous.y) / 2,
        },
      ];
    },
    pointerLeave() {
      latest = null;
      anchor = null;
      velocity = 0;
    },
    pointerDown(x: number, y: number, time: number) {
      tapNumber += 1;
      taps = [
        ...taps.slice(-5),
        { x, y, at: time, force: tapNumber % 3 === 0 ? -1.15 : 1, wayX: 0, wayY: 0 },
      ];
    },
  };
}

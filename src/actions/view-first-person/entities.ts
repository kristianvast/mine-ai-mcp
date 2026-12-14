export type Vector = readonly [x: number, y: number, z: number];
type Camera = {
  readonly forward: Vector;
  readonly right: Vector;
  readonly up: Vector;
  readonly focal: number;
};
export type EntityBox = {
  // Bounds are relative to the camera eye.
  readonly min: Vector;
  readonly max: Vector;
  readonly color: Vector;
};
type Span = EntityBox & { readonly left: number; readonly right: number };
type Frame = { readonly width: number; readonly height: number };

function dot([x, y, z]: Vector, [a, b, c]: Vector): number {
  return x * a + y * b + z * c;
}

export function cameraBasis(yaw: number, pitch: number, width: number): Camera {
  const s = Math.sin(yaw), c = Math.cos(yaw), p = Math.sin(pitch), q = Math.cos(pitch);
  return {
    forward: [-s * q, p, -c * q],
    right: [c, 0, -s],
    up: [s * p, q, c * p],
    focal: width / (2 * Math.tan(35 * Math.PI / 180)),
  };
}

/** Project conservative screen bounds so only rays within a box's silhouette test its geometry. */
export function entitySpans(boxes: readonly EntityBox[], camera: Camera, { width, height }: Frame): readonly (readonly Span[])[] {
  const rows: Span[][] = Array.from({ length: height }, () => []);
  for (const box of boxes) {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    let behind = false;
    for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) {
      const corner: Vector = [x, y, z];
      const depth = dot(corner, camera.forward);
      if (depth <= 0) { behind = true; continue; }
      const u = width / 2 + dot(corner, camera.right) * camera.focal / depth;
      const v = height / 2 - dot(corner, camera.up) * camera.focal / depth;
      left = Math.min(left, u); right = Math.max(right, u);
      top = Math.min(top, v); bottom = Math.max(bottom, v);
    }
    if (left === Infinity) continue;
    // For a box crossing the camera plane, projecting only the front corners can undercount its silhouette.
    const span = { ...box, left: behind ? 0 : Math.floor(left), right: behind ? width : Math.ceil(right) };
    if (span.right < 0 || span.left >= width) continue;
    const start = behind ? 0 : Math.max(0, Math.floor(top));
    const end = behind ? height : Math.min(height, Math.ceil(bottom));
    for (let row = start; row < end; row++) rows[row].push(span);
  }
  return rows;
}

export function entityHit(spans: readonly Span[], column: number, direction: Vector) {
  let depth = Infinity, color: Vector | undefined;
  for (const span of spans) {
    if (column < span.left || column >= span.right) continue;
    let near = 0, far = depth;
    for (const axis of [0, 1, 2] as const) {
      const d = direction[axis], a = span.min[axis], b = span.max[axis];
      if (d === 0) {
        if (a > 0 || b < 0) { far = -Infinity; break; }
      } else {
        near = Math.max(near, (d > 0 ? a : b) / d);
        far = Math.min(far, (d > 0 ? b : a) / d);
      }
    }
    if (near < far) { depth = near; color = span.color; }
  }
  return color ? { depth, color } : undefined;
}

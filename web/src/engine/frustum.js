// View-frustum culling helpers. Matrices are column-major (WebGL).
export function extractPlanes(m) {
  const row = r => [m[r], m[4 + r], m[8 + r], m[12 + r]], r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3), planes = [];
  const add = (a, s) => {
    const q = [r3[0] + s * a[0], r3[1] + s * a[1], r3[2] + s * a[2], r3[3] + s * a[3]], l = Math.hypot(q[0], q[1], q[2]) || 1;
    planes.push([q[0] / l, q[1] / l, q[2] / l, q[3] / l]);
  };
  add(r0, 1); add(r0, -1); add(r1, 1); add(r1, -1); add(r2, 1); add(r2, -1);
  return planes;
}
export function aabbVisible(planes, min, max) {
  for (const q of planes) {
    const x = q[0] >= 0 ? max[0] : min[0], y = q[1] >= 0 ? max[1] : min[1], z = q[2] >= 0 ? max[2] : min[2];
    if (q[0] * x + q[1] * y + q[2] * z + q[3] < 0) return false;
  }
  return true;
}
export function sphereVisible(planes, c, r) {
  for (const q of planes) if (q[0] * c[0] + q[1] * c[1] + q[2] * c[2] + q[3] < -r) return false;
  return true;
}

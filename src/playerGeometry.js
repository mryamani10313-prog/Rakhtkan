import * as THREE from 'three';

export const TAU = Math.PI * 2;

export function surface(color, options = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.64, ...options });
}

export function addMesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

export function ellipsoid(parent, material, position, radii, segments = 18) {
  const mesh = addMesh(parent, new THREE.SphereGeometry(1, segments, 12), material, ...position);
  mesh.scale.set(...radii);
  return mesh;
}

export function pathMesh(parent, material, points, radius, options = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)), options.closed);
  const geometry = new THREE.TubeGeometry(curve, options.segments ?? 18, radius, options.sides ?? 6, options.closed);
  return addMesh(parent, geometry, material);
}

export function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function cssHex(color) {
  return '#' + color.toString(16).padStart(6, '0');
}

export function mixColor(a, b, amount) {
  return new THREE.Color(a).lerp(new THREE.Color(b), amount).getHex();
}

export function profileAt(rings, y) {
  let index = 1;
  while (index < rings.length - 1 && rings[index][0] < y) index++;
  const a = rings[index - 1];
  const b = rings[index];
  const t = THREE.MathUtils.clamp((y - a[0]) / (b[0] - a[0]), 0, 1);
  const before = rings[Math.max(0, index - 2)];
  const after = rings[Math.min(rings.length - 1, index + 1)];
  return [1, 2, 3].map((axis) => {
    const start = a[axis];
    const end = b[axis];
    const m0 = ((end - before[axis]) / (b[0] - before[0])) * (b[0] - a[0]);
    const m1 = ((after[axis] - start) / (after[0] - a[0])) * (b[0] - a[0]);
    const smooth = start + t * (m0 + t * (3 * (end - start) - 2 * m0 - m1 + t * (2 * (start - end) + m0 + m1)));
    return axis === 3 ? smooth : Math.max(0.001, smooth);
  });
}

export function profilePoint(section, y, angle, power = 1) {
  const [width, depth, center] = section;
  const forward = Math.cos(angle);
  return [width * Math.sin(angle), y, center + depth * Math.sign(forward) * Math.abs(forward) ** power];
}

// Generates a smooth mesh from rows of points with the UV seam at the back.
export function ringGeometry(rows, columns, sample) {
  const vertices = [];
  const colors = [];
  const uv = [];
  const triangles = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= columns; col++) {
      const u = col / columns;
      const v = row / rows;
      const { point, color } = sample(v, u * TAU - Math.PI);
      vertices.push(...point);
      if (color) colors.push(color.r, color.g, color.b);
      uv.push(u, v);

      if (row < rows && col < columns) {
        const first = row * (columns + 1) + col;
        const above = first + columns + 1;
        triangles.push(first, first + 1, above, above, first + 1, above + 1);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (colors.length) geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  // Both sides of the texture seam meet at the same point.
  const normals = geometry.attributes.normal;
  const joined = new THREE.Vector3();
  const other = new THREE.Vector3();
  for (let row = 0; row <= rows; row++) {
    const first = row * (columns + 1);
    const last = first + columns;
    joined.fromBufferAttribute(normals, first).add(other.fromBufferAttribute(normals, last)).normalize();
    normals.setXYZ(first, joined.x, joined.y, joined.z);
    normals.setXYZ(last, joined.x, joined.y, joined.z);
  }
  return geometry;
}

export function profileGeometry(rings, { rows = 28, columns = 36, power = 1, tint } = {}) {
  const min = rings[0][0];
  const max = rings[rings.length - 1][0];
  let lastY;
  let section;
  return ringGeometry(rows, columns, (v, angle) => {
    const y = min + (max - min) * v;
    if (y !== lastY) {
      section = profileAt(rings, y);
      lastY = y;
    }
    const point = profilePoint(section, y, angle, power);
    return { point, color: tint?.(v, angle, point) };
  });
}

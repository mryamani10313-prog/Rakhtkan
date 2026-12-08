import * as THREE from 'three';
import { addMesh, mixColor, surface } from './playerGeometry.js';

const CLASSIC = { base: 0xf8f4e9, spot: 0x263441, pattern: 'classic' };

function panels() {
  const ico = new THREE.IcosahedronGeometry(1, 0);
  const positions = ico.attributes.position;
  const vertices = [];
  const keys = new Map();
  const faces = [];
  const edges = [];
  for (let i = 0; i < positions.count; i += 3) {
    const face = [];
    for (let j = 0; j < 3; j++) {
      const vertex = new THREE.Vector3().fromBufferAttribute(positions, i + j);
      const key = vertex.toArray().map((value) => value.toFixed(5)).join(',');
      if (!keys.has(key)) {
        keys.set(key, vertices.length);
        vertices.push(vertex);
        edges.push(new Set());
      }
      face.push(keys.get(key));
    }
    const [a, b, c] = face;
    edges[a].add(b).add(c);
    edges[b].add(c).add(a);
    edges[c].add(a).add(b);
    faces.push(face);
  }
  ico.dispose();

  const cut = (a, b) => vertices[a].clone().lerp(vertices[b], 1 / 3);
  const hexagons = faces.map(([a, b, c]) => [cut(a, b), cut(b, a), cut(b, c), cut(c, b), cut(c, a), cut(a, c)]);
  const pentagons = vertices.map((vertex, i) => {
    const cuts = Array.from(edges[i], (j) => cut(i, j));
    const right = cuts[0].clone().sub(vertex).projectOnPlane(vertex).normalize();
    const up = vertex.clone().cross(right);
    const angle = (point) => Math.atan2(point.dot(up), point.dot(right));
    return cuts.sort((a, b) => angle(a) - angle(b));
  });
  return [...pentagons, ...hexagons].map((outline) => ({
    outline,
    center: outline.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / outline.length)
  }));
}

function ballGeometry(polygons, star = false) {
  const positions = [];
  const normals = [];
  const lighting = [];
  const spans = [];
  const divisions = star ? 3 : 5;
  const point = new THREE.Vector3();

  for (const panel of polygons) {
    const { center, outline } = panel;
    if (star && outline.length !== 5) continue;
    const contour = outline.map((vertex) => vertex.clone().lerp(center, star ? 0.29 : 0.022));
    if (star) {
      for (let i = contour.length - 1; i >= 0; i--) {
        const between = contour[i].clone().lerp(contour[(i + 1) % 5], 0.5).lerp(center, 0.59);
        contour.splice(i + 1, 0, between);
      }
    }

    const start = lighting.length;
    for (let edge = 0; edge < contour.length; edge++) {
      const a = contour[edge];
      const b = contour[(edge + 1) % contour.length];
      const write = (i, j) => {
        const u = i / divisions;
        const v = j / divisions;
        const bevel = Math.min(1, (1 - u - v) * 9);
        point.copy(center).multiplyScalar(1 - u - v).addScaledVector(a, u).addScaledVector(b, v).normalize();
        normals.push(point.x, point.y, point.z);
        point.multiplyScalar(star ? 1.0045 : 0.995 + bevel * 0.005);
        positions.push(point.x, point.y, point.z);
        lighting.push(star ? 1 : 0.70 + 0.30 * bevel);
      };
      for (let row = 0; row < divisions; row++) {
        for (let col = 0; col < divisions - row; col++) {
          write(row, col);
          write(row + 1, col);
          write(row, col + 1);
          if (col < divisions - row - 1) {
            write(row + 1, col);
            write(row + 1, col + 1);
            write(row, col + 1);
          }
        }
      }
    }
    spans.push({ panel, start, end: lighting.length });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(positions.length), 3));
  return { geometry, lighting, spans };
}

const PANELS = panels();

export function createFootball(radius, design = CLASSIC) {
  const root = new THREE.Group();
  root.scale.setScalar(radius);
  const seam = surface(0x616666, { roughness: 0.87 });
  addMesh(root, new THREE.SphereGeometry(0.988, 36, 26), seam);
  const panels = ballGeometry(PANELS);
  const stars = ballGeometry(PANELS, true);
  const shell = surface(0xffffff, { vertexColors: true, roughness: 0.47 });
  addMesh(root, panels.geometry, shell);
  const stamps = addMesh(root, stars.geometry, shell);
  const base = new THREE.Color();
  const detail = new THREE.Color();
  const tone = new THREE.Color();
  const bandDirection = new THREE.Vector3(0.52, 0.66, 0.32).normalize();

  function setDesign(next) {
    base.setHex(next.base);
    detail.setHex(next.spot);
    const { pattern } = next;
    stamps.visible = pattern === 'stars';
    seam.color.setHex(mixColor(next.base, 0x2e3340, 0.72));

    for (const { geometry, lighting, spans } of [panels, stars]) {
      const stamp = geometry === stars.geometry;
      const colors = geometry.attributes.color;
      spans.forEach(({ panel, start, end }, index) => {
        const pentagon = panel.outline.length === 5;
        const band = Math.abs(panel.center.dot(bandDirection));
        const decorated = pattern === 'bands'
          ? band > 0.41 && band < 0.66
          : pattern === 'stars' ? stamp : pentagon || (pattern === 'spots' && index % 7 === 2);
        tone.copy(decorated ? detail : base);
        if (!decorated && pattern === 'stars' && pentagon) tone.lerp(detail, 0.12);
        if (!decorated && index % 3 === 0) tone.multiplyScalar(0.94);
        for (let i = start; i < end; i++) {
          const shade = lighting[i];
          colors.setXYZ(i, tone.r * shade, tone.g * shade, tone.b * shade);
        }
      });
      colors.needsUpdate = true;
    }
  }

  setDesign(design);
  return { root, setDesign };
}

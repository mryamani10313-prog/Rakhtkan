import * as THREE from 'three';
import {
  TAU, addMesh, canvasTexture, cssHex, ellipsoid, mixColor,
  profileAt, profileGeometry, profilePoint, ringGeometry, surface
} from './playerGeometry.js';

const FEATURES = {
  ronaldo: { jaw: 0.46, cheek: 0.59, temple: 0.59, eyeX: 0.242, eyeY: 0.709, eyeTilt: -0.085,
    brow: 0.051, nose: [0.107, 0.102, 0.116], mouth: 0.51, smile: 0.18, ear: 0.122 },
  messi: { jaw: 0.40, cheek: 0.57, temple: 0.59, eyeX: 0.231, eyeY: 0.704, eyeTilt: 0.035,
    brow: 0.060, nose: [0.120, 0.103, 0.108], mouth: 0.48, smile: 0.10, ear: 0.112 },
  dinho: { jaw: 0.40, cheek: 0.64, temple: 0.585, eyeX: 0.249, eyeY: 0.711, eyeTilt: -0.12,
    brow: 0.049, nose: [0.137, 0.105, 0.101], mouth: 0.64, smile: 0.32, ear: 0.124 }
};

const FRONT_CURVE = 0.75;

function headRings({ jaw, cheek, temple }) {
  return [
    [-0.038, 0.015, 0.019, 0.104],
    [0.026, 0.226, 0.24, 0.09],
    [0.118, jaw - 0.043, 0.346, 0.055],
    [0.255, jaw + 0.03, 0.438, 0.031],
    [0.464, cheek - 0.035, 0.485, 0.014],
    [0.635, cheek, 0.501, -0.008],
    [0.843, temple, 0.507, -0.031],
    [1.021, temple - 0.009, 0.481, -0.049],
    [1.184, temple - 0.087, 0.42, -0.063],
    [1.314, 0.338, 0.294, -0.074],
    [1.382, 0.151, 0.135, -0.075],
    [1.401, 0.001, 0.001, -0.074]
  ];
}

function decal(parent, depth, x, y, width, height, texture, offset, order) {
  const geometry = new THREE.PlaneGeometry(width, height, 16, 12);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const px = x + positions.getX(i);
    const py = y + positions.getY(i);
    positions.setZ(i, depth(px, py) + offset);
  }
  geometry.computeVertexNormals();
  const mesh = addMesh(parent, geometry, surface(0xffffff, {
    map: texture, transparent: true, depthWrite: false, roughness: 0.91
  }), x, y);
  mesh.renderOrder = order;
  return mesh;
}

function eyeTexture(look, features, side, closed) {
  return canvasTexture(192, 120, (ctx, width, height) => {
    ctx.scale(width, height);
    ctx.translate(0.5, 0.51);
    ctx.rotate(features.eyeTilt * side);
    const lash = cssHex(mixColor(look.skin, 0x2b1816, 0.85));
    ctx.lineCap = 'round';
    if (closed) {
      ctx.beginPath();
      ctx.moveTo(-0.42, 0.035);
      ctx.bezierCurveTo(-0.22, 0.18, 0.17, 0.20, 0.42, -0.01);
      ctx.strokeStyle = lash;
      ctx.lineWidth = 0.028;
      ctx.stroke();
      return;
    }

    const squint = look.identity === 'dinho' ? 0.82 : 1;
    ctx.scale(1, squint);
    const outline = new Path2D();
    outline.moveTo(-0.43, 0.02);
    outline.bezierCurveTo(-0.30, -0.30, 0.19, -0.39, 0.43, -0.025);
    outline.bezierCurveTo(0.25, 0.22, -0.14, 0.34, -0.43, 0.02);
    const sclera = ctx.createLinearGradient(0, -0.29, 0, 0.29);
    sclera.addColorStop(0, '#a49586');
    sclera.addColorStop(0.48, '#fff7e9');
    sclera.addColorStop(1, '#e5dbcc');
    ctx.fillStyle = sclera;
    ctx.fill(outline);

    ctx.save();
    ctx.clip(outline);
    ctx.scale(1, 1.6);
    const iris = ctx.createRadialGradient(-0.038, -0.04, 0.012, 0, 0.018, 0.183);
    iris.addColorStop(0, '#291a17');
    iris.addColorStop(0.71, cssHex(look.eye));
    iris.addColorStop(0.88, cssHex(mixColor(look.eye, 0xefc990, 0.26)));
    iris.addColorStop(1, '#2b201c');
    ctx.beginPath();
    ctx.arc(0.015 * side, -0.012, 0.180, 0, TAU);
    ctx.fillStyle = iris;
    ctx.fill();
    ctx.lineWidth = 0.006;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      const x = 0.015 * side;
      const y = -0.012;
      ctx.beginPath();
      ctx.moveTo(x + 0.101 * Math.cos(a), y + 0.101 * Math.sin(a));
      ctx.lineTo(x + 0.160 * Math.cos(a + 0.04), y + 0.160 * Math.sin(a + 0.04));
      ctx.strokeStyle = i % 2 === 0 ? '#e3b17150' : '#241c1760';
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0.015 * side, -0.014, 0.082, 0, TAU);
    ctx.fillStyle = '#181313';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-0.042, -0.078, 0.038, 0.033, -0.3, 0, TAU);
    ctx.fillStyle = '#fff8ea';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0.09, 0.061, 0.014, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#9a615a';
    ctx.lineWidth = 0.014;
    ctx.stroke(outline);
    ctx.beginPath();
    ctx.moveTo(-0.43, 0.02);
    ctx.bezierCurveTo(-0.30, -0.30, 0.19, -0.39, 0.43, -0.025);
    ctx.lineWidth = 0.037;
    ctx.strokeStyle = lash;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-0.35, -0.20);
    ctx.quadraticCurveTo(0.025, -0.48, 0.34, -0.21);
    ctx.lineWidth = 0.021;
    ctx.strokeStyle = '#934e3d67';
    ctx.stroke();
  });
}

function browTexture(look, features, side) {
  return canvasTexture(160, 70, (ctx, w, h) => {
    ctx.translate(w / 2, h / 2);
    ctx.scale(side * w, h);
    const brow = cssHex(mixColor(look.hair, 0x1d1715, 0.36));
    ctx.fillStyle = brow;
    ctx.beginPath();
    ctx.moveTo(-0.46, 0.22);
    ctx.bezierCurveTo(-0.26, -0.37, 0.18, -0.33, 0.46, 0.13);
    ctx.bezierCurveTo(0.12, -0.02, -0.10, features.brow + 0.08, -0.46, 0.22);
    ctx.fill();
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.013;
    for (let i = 0; i < 18; i++) {
      const x = -0.42 + 0.046 * i;
      ctx.beginPath();
      ctx.moveTo(x, 0.07 + Math.abs(x) * 0.20);
      ctx.lineTo(x + 0.055, -0.19 + Math.abs(x) * 0.59);
      ctx.strokeStyle = i % 3 === 0 ? '#faaf7d40' : brow;
      ctx.stroke();
    }
  });
}

function mouthTexture(look, features, open) {
  return canvasTexture(208, 104, (ctx, w, h) => {
    ctx.scale(w, h);
    const lip = cssHex(mixColor(look.skin, 0x8d3d36, 0.56));
    const top = 0.47 - (open ? 0.13 : features.smile * 0.15);
    const bottom = open ? 0.88 : 0.57 + features.smile * 0.62;
    const corners = 0.51 - features.smile;
    const outline = new Path2D();
    outline.moveTo(0.08, corners + 0.025);
    outline.bezierCurveTo(0.26, top + 0.11, 0.65, top - 0.11, 0.92, corners);
    outline.bezierCurveTo(0.80, bottom - 0.04, 0.30, bottom + 0.13, 0.08, corners + 0.025);
    ctx.strokeStyle = lip;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.084;
    ctx.stroke(outline);
    ctx.fillStyle = '#421f21';
    ctx.fill(outline);
    ctx.save();
    ctx.clip(outline);
    if (open || features.smile > 0.2) {
      const teeth = ctx.createLinearGradient(0, 0.15, 0, 0.59);
      teeth.addColorStop(0, '#dec6ac');
      teeth.addColorStop(0.50, '#fff8e7');
      teeth.addColorStop(1, '#f2e4cb');
      ctx.fillStyle = teeth;
      ctx.fillRect(0.12, 0.12, 0.76, open ? 0.40 : 0.375);
      ctx.strokeStyle = '#b7a29145';
      ctx.lineWidth = 0.008;
      for (const x of [0.30, 0.40, 0.50, 0.60, 0.70]) {
        ctx.beginPath();
        ctx.moveTo(x, 0.39);
        ctx.lineTo(x, 0.525);
        ctx.stroke();
      }
    }
    if (open) {
      ctx.beginPath();
      ctx.ellipse(0.51, 0.86, 0.25, 0.16, 0, 0, TAU);
      ctx.fillStyle = '#be6a69';
      ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(0.38, bottom - 0.01);
    ctx.quadraticCurveTo(0.51, bottom + 0.035, 0.63, bottom - 0.025);
    ctx.strokeStyle = '#fed1a68f';
    ctx.lineWidth = 0.024;
    ctx.stroke();
  });
}

function beardTexture(look) {
  return canvasTexture(288, 186, (ctx, w, h) => {
    ctx.scale(w, h);
    const mask = new Path2D();
    mask.moveTo(0.08, 0.13);
    mask.bezierCurveTo(0.15, 0.45, 0.28, 0.51, 0.38, 0.44);
    mask.quadraticCurveTo(0.50, 0.30, 0.62, 0.44);
    mask.bezierCurveTo(0.72, 0.51, 0.85, 0.45, 0.92, 0.13);
    mask.bezierCurveTo(1.03, 0.65, 0.77, 0.97, 0.50, 0.99);
    mask.bezierCurveTo(0.23, 0.97, -0.03, 0.65, 0.08, 0.13);
    ctx.clip(mask);
    const gradient = ctx.createLinearGradient(0, 0.06, 0, 0.89);
    gradient.addColorStop(0, '#8a54441a');
    gradient.addColorStop(0.49, cssHex(mixColor(look.hair, look.skin, 0.25)) + 'bd');
    gradient.addColorStop(1, cssHex(mixColor(look.hair, 0x692a20, 0.34)));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1, 1);
    for (let i = 0; i < 980; i++) {
      const x = ((i * 73) % 983) / 983;
      const y = ((i * 457) % 991) / 991;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (0.5 - x) * 0.028, y + 0.016);
      ctx.lineWidth = 0.0028;
      ctx.strokeStyle = i % 4 === 0 ? '#e4ad8050' : '#24161165';
      ctx.stroke();
    }
  });
}

export function buildFace(parent, look) {
  const f = FEATURES[look.identity];
  const rings = headRings(f);
  const skin = surface(look.skin, { roughness: 0.77 });
  const warmed = surface(mixColor(look.skin, 0xa55346, 0.2), { roughness: 0.82 });
  const creases = surface(mixColor(look.skin, 0x452a24, 0.45), { roughness: 0.9 });
  const depth = (x, y) => {
    const [width, radius, center] = profileAt(rings, y);
    return center + radius * Math.max(0, 1 - (x / width) ** 2) ** (FRONT_CURVE / 2);
  };
  const tint = new THREE.Color();
  const skull = profileGeometry(rings, {
    power: FRONT_CURVE,
    tint: (v, angle, [x, y]) => {
      const cheek = Math.exp(-(((Math.abs(x) - 0.40) / 0.18) ** 2 + ((y - 0.51) / 0.16) ** 2));
      const socket = Math.exp(-(((Math.abs(x) - f.eyeX) / 0.21) ** 2 + ((y - f.eyeY) / 0.09) ** 2));
      const front = Math.max(0, Math.cos(angle));
      return tint.setRGB(0.86 + v * 0.17, 0.82 + v * 0.18 - front * cheek * 0.15 - front * socket * 0.09,
        0.81 + v * 0.16 - front * cheek * 0.11 - front * socket * 0.08);
    }
  });
  addMesh(parent, skull, surface(look.skin, { vertexColors: true, roughness: 0.77 }));

  const openEyes = [];
  const shutEyes = [];
  for (const side of [-1, 1]) {
    const earX = (f.cheek - 0.01) * side;
    const outerEar = ellipsoid(parent, skin, [earX, 0.631, -0.049], [f.ear, 0.176, 0.099]);
    outerEar.rotation.z = -side * 0.15;
    ellipsoid(parent, warmed, [earX + side * 0.025, 0.640, 0.016], [0.068, 0.103, 0.044]);
    ellipsoid(parent, skin, [earX - side * 0.033, 0.588, 0.047], [0.043, 0.066, 0.034]);

    const x = side * f.eyeX;
    openEyes.push(decal(parent, depth, x, f.eyeY, 0.398, 0.244, eyeTexture(look, f, side, false), 0.010, 4));
    const closed = decal(parent, depth, x, f.eyeY, 0.398, 0.244, eyeTexture(look, f, side, true), 0.010, 4);
    closed.visible = false;
    shutEyes.push(closed);
    decal(parent, depth, x, 0.887, 0.432, 0.150, browTexture(look, f, side), 0.012, 5);
  }

  const [noseWidth, noseHeight, noseDepth] = f.nose;
  const noseRings = [
    [0.398, 0.12, 0.12, -0.022], [0.423, 0.51, 0.24, 0.014], [0.450, 0.90, 0.48, 0.029],
    [0.486, 1.04, 0.76, 0.036], [0.524, 0.79, 0.69, 0.021],
    [0.590, 0.55, 0.54, 0.007], [0.695, 0.45, 0.43, -0.019],
    [0.786, 0.15, 0.20, -0.026]
  ].map(([y, width, radius, lift]) => [
    y + (noseHeight - 0.102) * 2, width * noseWidth, radius * noseDepth, depth(0, y) + lift
  ]);
  addMesh(parent, profileGeometry(noseRings, { rows: 23, columns: 24 }), surface(look.skin, {
    roughness: 0.80, emissive: look.skin, emissiveIntensity: 0.12
  }));
  for (const side of [-1, 1]) {
    const x = noseWidth * 0.57 * side;
    const y = 0.449 + (noseHeight - 0.102) * 2;
    const [width, radius, center] = profileAt(noseRings, y);
    const z = center + radius * Math.sqrt(1 - (x / width) ** 2);
    const nostril = ellipsoid(parent, creases, [x, y, z], [0.022, 0.010, 0.007], 12);
    nostril.rotation.z = side * 0.21;
  }

  let beard;
  if (look.identity === 'messi') {
    beard = decal(parent, depth, 0, 0.242, 1.09, 0.48, beardTexture(look), 0.012, 2);
    beard.visible = false;
  }
  const smile = decal(parent, depth, 0, 0.276, f.mouth, 0.222, mouthTexture(look, f, false), 0.019, 5);
  const mouth = decal(parent, depth, 0, 0.276, f.mouth, 0.266, mouthTexture(look, f, true), 0.021, 6);
  mouth.visible = false;
  let blink = false;

  return {
    rings, depth, eyeX: f.eyeX, eyeY: f.eyeY,
    setAge(maturity) {
      if (!beard) return;
      beard.material.opacity = THREE.MathUtils.smoothstep(maturity, 0.61, 0.93);
      beard.visible = beard.material.opacity > 0.01;
    },
    setExpression(closed, openness) {
      if (closed !== blink) {
        blink = closed;
        openEyes.forEach((mesh) => { mesh.visible = !blink; });
        shutEyes.forEach((mesh) => { mesh.visible = blink; });
      }
      smile.material.opacity = 1 - openness;
      mouth.material.opacity = openness;
      mouth.visible = openness > 0.02;
    }
  };
}

// A tapered lock with an elliptical cross-section following the direction of the comb.
function lock(parent, material, points, width, thickness) {
  const curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
  const frames = curve.computeFrenetFrames(12, false);
  const path = curve.getPoints(12);
  const delta = new THREE.Vector3();
  const geometry = ringGeometry(12, 8, (v, angle) => {
    const i = Math.round(v * 12);
    const taper = 0.04 + Math.sin(Math.PI * v) ** 0.75 * (1 - v * 0.38);
    delta.copy(path[i]).addScaledVector(frames.normals[i], Math.cos(angle) * thickness * taper)
      .addScaledVector(frames.binormals[i], Math.sin(angle) * width * taper);
    return { point: delta.toArray() };
  });
  return addMesh(parent, geometry, material);
}

function curls(parent, color, rings, style, stage) {
  const dense = style === 'afro';
  const signature = style === 'dinho';
  const count = [13, 11, 9, 5];
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), surface(0xffffff), 38);
  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  let index = 0;
  for (let row = 0; row < count.length; row++) {
    const y = (dense ? 0.94 : 1.04) + row * 0.11;
    const section = profileAt(rings, Math.min(y, 1.379));
    for (let i = 0; i < count[row]; i++) {
      const angle = (i / count[row]) * TAU + row * 0.29;
      const lift = signature ? Math.max(0, Math.cos(angle)) * 0.085 : 0;
      const [x, , z] = profilePoint(section, y, angle);
      const size = (0.108 + ((i + row * 2) % 5) * 0.013) * (dense ? 1.12 : 1);
      dummy.position.set(x * (dense ? 1.13 : 1.02), y + 0.026 + (i % 3) * 0.015 + lift, z * 1.05);
      dummy.rotation.set(i * 0.69, row * 0.83, i * 0.5);
      dummy.scale.set(size, size * (signature && stage > 1 ? 0.76 : 0.85), size * 1.03);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      shade.setHex(color).multiplyScalar(0.86 + ((i + row * 5) % 7) * 0.095);
      mesh.setColorAt(index++, shade);
    }
  }
  parent.add(mesh);
}

export function buildHair(parent, look, face, item, stage) {
  const { rings } = face;
  const { style } = item;
  const color = item.color ?? look.hair;
  const dark = new THREE.Color(color);
  const tone = new THREE.Color();
  const skin = new THREE.Color(look.skin);
  const short = ['buzz', 'crop', 'fade', 'mohawk'].includes(style);
  const signature = style === 'dinho';
  const long = signature || ['long', 'braids', 'ponytail', 'bun'].includes(style);
  const crown = short ? 0.027 : 0.060;

  const shell = ringGeometry(25, 64, (v, angle) => {
    const front = Math.cos(angle);
    const line = (long ? 0.62 : 0.74) + 0.34 * Math.max(0, front) + 0.26 * Math.min(0, front);
    const part = style === 'side' ? Math.sin(angle * 1.42) * 0.11 * Math.max(0, front) : 0;
    const hairline = line + part + Math.cos(angle * 19) * 0.009;
    const y = THREE.MathUtils.lerp(hairline, 1.401, v);
    const section = profileAt(rings, y);
    const strand = Math.sin(angle * 39 + v * (style === 'side' ? 14 : 8));
    const raised = THREE.MathUtils.smoothstep(v, 0, 0.25) * (crown + strand * 0.010);
    const point = profilePoint(section, y + raised, angle, FRONT_CURVE);
    point[0] *= 1.013 + raised;
    point[2] = section[2] + (point[2] - section[2]) * (1.012 + raised);
    tone.copy(dark).multiplyScalar(0.91 + 0.21 * v + strand * 0.105);
    if (short) {
      const fade = (1 - THREE.MathUtils.smoothstep(v, 0, 0.38)) * (front > 0.6 ? 0.23 : 0.63);
      tone.lerp(skin, fade);
    }
    return { point, color: tone };
  });
  addMesh(parent, shell, surface(0xffffff, { vertexColors: true, roughness: 0.67 }));
  if (style === 'buzz') return;

  const strandMat = surface(mixColor(color, 0xcaa87b, 0.088), { roughness: 0.56 });
  const deepMat = surface(color, { roughness: 0.61 });
  if (['curly', 'afro', 'dinho'].includes(style)) curls(parent, color, rings, style, stage.index);

  if (long) {
    const tail = signature ? 0.18 + stage.index * 0.20 : 0.37;
    const count = style === 'bun' ? 0 : 7;
    for (let i = 0; i < count; i++) {
      const x = (i - 3) * 0.135;
      const nearEar = style === 'long' || signature;
      const endX = x * (nearEar ? 1.32 : 0.61);
      const endY = 0.28 - tail * (1.0 - Math.abs(x) * 0.74);
      lock(parent, i % 3 === 0 ? strandMat : deepMat,
        [[x * 0.72, 1.07, -0.41], [x * 1.24, 0.71, -0.55],
          [endX, 0.31 - tail * 0.26, -0.54 + Math.abs(x) * 0.32],
          [endX + Math.sin(i) * 0.097, endY - 0.13, -0.45]], 0.124, 0.111);
    }

    if (style === 'braids') {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 6; i++) {
          const curl = ellipsoid(parent, i % 2 ? deepMat : strandMat,
            [side * (0.562 - i * 0.021), 0.67 - i * 0.17, -0.14 + i * 0.035], [0.127, 0.125, 0.111], 10);
          curl.rotation.z = side * (i % 2 ? 0.40 : -0.40);
        }
      }
    } else if (style === 'bun') {
      ellipsoid(parent, deepMat, [0.02, 1.37, -0.36], [0.268, 0.236, 0.263]);
    } else if (style === 'ponytail' || (signature && stage.index > 1)) {
      ellipsoid(parent, deepMat, [0.02, 0.70, -0.53], [0.216, 0.133, 0.153]);
      lock(parent, deepMat, [[0, 0.81, -0.54], [0, 0.43, -0.70], [0.04, -0.02, -0.64],
        [0.18, -tail - 0.12, -0.54]], 0.210, 0.147);
    }
  }

  if (signature) {
    const band = ringGeometry(4, 64, (v, angle) => {
      const front = Math.cos(angle);
      const y = 0.850 + 0.149 * front + (v - 0.5) * 0.077;
      const section = profileAt(rings, y);
      const point = profilePoint(section, y, angle, FRONT_CURVE);
      point[0] *= 1.061;
      point[2] = section[2] + (point[2] - section[2]) * 1.084;
      return { point, color: tone.setHex(v === 0 || v === 1 ? 0x4a4437 : 0x201f1c) };
    });
    addMesh(parent, band, surface(0xffffff, { vertexColors: true, roughness: 0.85 }));
    return;
  }

  if (style === 'curly' || style === 'afro') return;
  const locks = style === 'mohawk' ? 4 : 7;
  for (let i = 0; i < locks; i++) {
    const x = (i - (locks - 1) / 2) * (style === 'mohawk' ? 0.077 : 0.122);
    const crest = style === 'quiff' || style === 'mohawk' ? 0.12 : style === 'fade' ? 0.050 : 0.026;
    const tip = style === 'side'
      ? [x + 0.125, 1.020 + x * 0.32, 0.46 - Math.abs(x) * 0.2]
      : [x - 0.060, 1.05 + crest * 0.31 + x * 0.11, 0.473 - Math.abs(x) * 0.16];
    lock(parent, i % 3 === 0 ? strandMat : deepMat,
      [[x - 0.064, 1.25 - Math.abs(x) * 0.36, -0.323],
        [x - 0.021, 1.426 + crest - Math.abs(x) * 0.54, 0.008],
        [x + 0.056, 1.312 + crest - Math.abs(x) * 0.3, 0.260], tip],
      style === 'crop' ? 0.089 : 0.113, 0.064);
  }
}

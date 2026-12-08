import * as THREE from 'three';
import {
  TAU, addMesh, canvasTexture, cssHex, ellipsoid, mixColor, pathMesh, profileGeometry, surface
} from './playerGeometry.js';

export function jerseyTexture(kit, look) {
  const texture = canvasTexture(768, 512, (ctx, width, height) => {
    ctx.scale(width, height);
    const accent = cssHex(kit.accent);
    const trim = cssHex(kit.trim ?? kit.accent);
    ctx.fillStyle = cssHex(kit.kit);
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = accent;
    switch (kit.kitStyle) {
      case 'stripes':
        for (let index = 0; index < 8; index++) ctx.fillRect(index / 8 - 0.026, 0, 0.055, 1);
        break;
      case 'hoops':
        for (let index = 0; index < 5; index++) ctx.fillRect(0, 0.04 + index * 0.20, 1, 0.07);
        break;
      case 'diagonal':
        for (const offset of [0, 0.5, 1]) {
          ctx.beginPath();
          ctx.moveTo(offset - 0.195, 0.14);
          ctx.lineTo(offset - 0.135, 0.12);
          ctx.lineTo(offset + 0.23, 0.89);
          ctx.lineTo(offset + 0.17, 0.91);
          ctx.fill();
        }
        break;
      case 'chevron':
        for (const center of [0, 0.5, 1]) {
          ctx.beginPath();
          ctx.moveTo(center - 0.25, 0.26);
          ctx.lineTo(center, 0.48);
          ctx.lineTo(center + 0.25, 0.26);
          ctx.lineTo(center + 0.25, 0.35);
          ctx.lineTo(center, 0.59);
          ctx.lineTo(center - 0.25, 0.35);
          ctx.fill();
        }
        break;
      case 'panel':
        for (const side of [0.23, 0.73]) ctx.fillRect(side, 0, 0.048, 1);
        break;
    }

    const shade = ctx.createLinearGradient(0, 0, 0, 1);
    shade.addColorStop(0, '#0c18242e');
    shade.addColorStop(0.38, '#ffffff09');
    shade.addColorStop(0.72, '#111c2612');
    shade.addColorStop(1, '#0c18243e');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 1, 1);
    // Knit ventilation and small running stitches keep detail on close views.
    for (let y = 4; y < height; y += 5) {
      ctx.fillStyle = y % 2 ? '#13273122' : '#ffffff27';
      for (let x = (y % 2) * 3; x < width; x += 6) ctx.fillRect(x / width, y / height, 1.5 / width, 1 / height);
    }
    for (const side of [0.23, 0.27, 0.73, 0.77]) {
      ctx.fillStyle = '#ffffff36';
      for (let i = 0; i < 75; i++) ctx.fillRect(side, 0.06 + i * 0.013, 0.0017, 0.006);
    }
    ctx.fillStyle = trim;
    for (const y of [0.12, 0.91]) ctx.fillRect(0, y, 1, 0.009);
    ctx.fillRect(0, 0.93, 1, 0.005);

    const light = new THREE.Color(kit.kit);
    const pale = light.r * 0.2126 + light.g * 0.7152 + light.b * 0.0722 > 0.45;
    ctx.save();
    ctx.scale(1 / width, 1 / height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const print = (text, x, y, size) => {
      ctx.font = `900 ${size}px "Arial Narrow", "Arial", sans-serif`;
      ctx.fillStyle = pale ? '#172833' : '#fff8dd';
      ctx.strokeStyle = pale ? '#fff5d990' : '#112226a0';
      ctx.lineWidth = size * 0.055;
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    };
    print(look.number, width / 2, height * 0.55, 116);
    for (const x of [0, width]) {
      print(look.shirtName, x, height * 0.31, 26);
      print(look.number, x, height * 0.57, 164);
    }

    ctx.translate(width * 0.545, height * 0.32);
    ctx.fillStyle = pale ? '#283f50' : '#fff4ca';
    ctx.beginPath();
    ctx.moveTo(-12, -11);
    ctx.lineTo(12, -11);
    ctx.lineTo(10, 5);
    ctx.lineTo(0, 18);
    ctx.lineTo(-10, 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(-7, -7, 14, 4);
    ctx.fillRect(-5, 1, 10, 3);
    if (kit.edition >= 3) {
      ctx.fillStyle = trim;
      ctx.fillRect(-7, -16, 4, 3);
      ctx.fillRect(3, -16, 4, 3);
    }
    ctx.restore();
  });
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

const SOLE = [
  [-0.249, 0.018, 0.013, -0.078], [-0.218, 0.114, 0.043, -0.065],
  [-0.100, 0.131, 0.044, -0.063], [0.035, 0.137, 0.040, -0.056],
  [0.218, 0.167, 0.039, -0.061], [0.354, 0.149, 0.036, -0.074],
  [0.430, 0.078, 0.024, -0.087], [0.449, 0.007, 0.009, -0.093]
];
const UPPER = [
  [-0.240, 0.015, 0.031, -0.13], [-0.214, 0.102, 0.076, -0.138],
  [-0.129, 0.125, 0.125, -0.169], [-0.005, 0.126, 0.115, -0.177],
  [0.124, 0.142, 0.076, -0.144], [0.267, 0.156, 0.068, -0.134],
  [0.379, 0.112, 0.043, -0.125], [0.431, 0.015, 0.015, -0.116]
];

export function buildBoot(parent, side) {
  const materials = {
    upper: surface(0xffffff, { roughness: 0.46, vertexColors: true }),
    plate: surface(0xe8e2d6),
    trims: surface(0xffffff, { roughness: 0.38 }),
    lace: surface(0xece6dd, { roughness: 0.75 })
  };
  const pigment = new THREE.Color();
  const upper = profileGeometry(UPPER, {
    rows: 34, columns: 26,
    tint: (v, angle) => pigment.setScalar(0.74 + 0.25 * (1 - Math.cos(angle)) / 2 + 0.06 * v)
  });
  addMesh(parent, upper, materials.upper).rotation.x = Math.PI / 2;
  addMesh(parent, profileGeometry(SOLE, { rows: 26, columns: 22 }), materials.plate).rotation.x = Math.PI / 2;

  ellipsoid(parent, materials.trims, [0, 0.235, -0.014], [0.099, 0.075, 0.131]);
  pathMesh(parent, materials.trims, [[side * 0.121, 0.161, -0.156], [side * 0.131, 0.195, -0.044],
    [side * 0.146, 0.155, 0.169], [side * 0.146, 0.109, 0.28]], 0.025);
  pathMesh(parent, materials.trims, [[side * 0.137, 0.11, 0.08], [side * 0.159, 0.106, 0.21],
    [side * 0.124, 0.103, 0.365]], 0.012);
  for (let i = 0; i < 4; i++) {
    const z = 0.020 + i * 0.045;
    const y = 0.284 - i * 0.020;
    pathMesh(parent, materials.lace, [[-0.073, y - 0.019, z - 0.009], [0.0, y, z], [0.073, y - 0.019, z + 0.008]],
      0.012, { segments: 7 });
  }

  const studs = [];
  for (const [x, z] of [[-0.077, -0.134], [0.077, -0.134], [-0.105, 0.14], [0.105, 0.14], [-0.082, 0.294], [0.082, 0.294]]) {
    studs.push(addMesh(parent, new THREE.CylinderGeometry(0.039, 0.023, 0.047, 8), materials.plate, x, 0.026, z));
  }

  return {
    dress(item, kit, stage) {
      materials.upper.color.setHex(item.color);
      materials.upper.roughness = item.rough ?? 0.43;
      materials.upper.metalness = (item.metal ?? 0.06) * 0.62;
      materials.plate.color.setHex(item.plate ?? mixColor(item.color, 0xe9e8db, 0.7));
      materials.trims.color.setHex(item.trim ?? kit.trim ?? kit.accent);
      materials.lace.color.setHex(mixColor(item.color, 0xf3efe3, 0.81));
      studs.forEach((stud, index) => {
        stud.visible = stage.index > 0 || index < 4;
        stud.scale.y = 0.66 + 0.11 * stage.index;
      });
    }
  };
}

function lensContour(shape, adultFit) {
  if (shape === 'star') {
    return Array.from({ length: 10 }, (_, index) => {
      const angle = Math.PI * 0.5 + index * TAU / 10;
      const radius = index % 2 === 0 ? 0.247 : 0.136;
      return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    });
  }

  const square = shape === 'square';
  const sport = shape === 'sport';
  const round = shape === 'round';
  const wide = sport ? 0.235 : round ? 0.188 : 0.210;
  const tall = (round ? 0.166 : square ? 0.144 : 0.111) * adultFit;
  const curve = square || sport ? 0.56 : 1;
  return Array.from({ length: 28 }, (_, index) => {
    const angle = index * TAU / 28;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return [wide * Math.sign(cos) * Math.abs(cos) ** curve, tall * Math.sign(sin) * Math.abs(sin) ** curve];
  });
}

export function buildGlasses(parent, face, item, stage) {
  if (!item) return;
  const { eyeY, eyeX, depth } = face;
  const frame = surface(item.frame, { roughness: 0.31, metalness: 0.16 + stage.index * 0.05 });
  const hinge = surface(mixColor(item.frame, 0xe9edeb, 0.5), { roughness: 0.38, metalness: 0.35 });
  const glass = surface(item.lens, {
    roughness: 0.16, metalness: 0.12, transparent: true, opacity: item.lensOpacity,
    depthWrite: false, side: THREE.DoubleSide
  });
  const gleam = new THREE.MeshBasicMaterial({
    color: 0xe9f8ff, transparent: true, opacity: 0.4, depthWrite: false
  });
  const contour = lensContour(item.shape, 1 - stage.index * 0.042);
  const gauge = (item.shape === 'sport' ? 0.027 : 0.023) - stage.index * 0.0012;
  const at = (x, y) => [x, y, depth(x, y) + 0.094];

  for (const side of [-1, 1]) {
    const x = eyeX * side;
    const shape = new THREE.Shape(contour.map(([px, py]) => new THREE.Vector2(x + px, eyeY + py)));
    const lens = new THREE.ShapeGeometry(shape);
    const points = lens.attributes.position;
    for (let i = 0; i < points.count; i++) {
      points.setZ(i, at(points.getX(i), points.getY(i))[2]);
    }
    lens.computeVertexNormals();
    addMesh(parent, lens, glass).renderOrder = 8;
    pathMesh(parent, frame, contour.map(([px, py]) => at(x + px, eyeY + py)), gauge, {
      closed: true, segments: contour.length * 2
    });

    const outerX = (eyeX + 0.205) * side;
    const [hingeX, hingeY, hingeZ] = at(outerX, eyeY + 0.046);
    pathMesh(parent, frame, [[hingeX, hingeY, hingeZ], [side * 0.565, eyeY + 0.04, 0.285],
      [side * 0.63, eyeY + 0.005, 0.043], [side * 0.62, eyeY - 0.034, -0.065]], gauge * 0.75);
    ellipsoid(parent, hinge, [hingeX, hingeY, hingeZ + 0.012], [0.027, 0.019, 0.018], 10);

    if (item.shape !== 'star') {
      const glint = [-0.10, 0, 0.10].map((offset) => {
        const [px, py, pz] = at(x + offset, eyeY + 0.075 + offset * 0.25);
        return [px, py, pz + 0.017];
      });
      pathMesh(parent, gleam, glint, 0.007, { segments: 8 }).renderOrder = 9;
    }
  }
  pathMesh(parent, frame, [[-0.070, eyeY + 0.027, 0.552], [0, eyeY + 0.070, 0.597],
    [0.070, eyeY + 0.027, 0.552]], gauge * 0.82);
}

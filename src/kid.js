// The player's rig keeps the same poses as the locker, with independently
// fitted clothing, limbs and facial features as the player grows.
import * as THREE from 'three';
import { createFootball } from './football.js';
import { defaultEquipment, growthAtLevel, playerProportions } from './playerAppearance.js';
import { buildFace, buildHair } from './playerFace.js';
import { buildBoot, buildGlasses, jerseyTexture } from './playerGear.js';
import { disposeSceneGraph } from './scene.js';
import {
  TAU, addMesh, canvasTexture, ellipsoid, mixColor, pathMesh, profileGeometry, surface
} from './playerGeometry.js';

const HALF_PI = Math.PI / 2;
const CHILD_HIP = 1.22;

const JERSEY = [
  [0.039, 0.460, 0.283, 0.004], [0.078, 0.471, 0.284, -0.002],
  [0.268, 0.423, 0.270, -0.010], [0.499, 0.450, 0.272, -0.010],
  [0.723, 0.523, 0.292, 0.005], [0.880, 0.530, 0.267, -0.006],
  [0.981, 0.409, 0.223, -0.008], [1.072, 0.229, 0.182, 0.003],
  [1.097, 0.181, 0.161, 0.005]
];

const SHORT_LEG = [
  [-0.450, 0.235, 0.216, 0.014], [-0.402, 0.232, 0.218, 0.014],
  [-0.181, 0.222, 0.232, 0.010], [-0.020, 0.233, 0.235, -0.008],
  [0.048, 0.212, 0.208, -0.012]
];

const SHORT_WAIST = [
  [-0.24, 0.183, 0.121, 0.04], [-0.17, 0.321, 0.195, 0.014],
  [-0.08, 0.432, 0.239, 0.002], [0.0, 0.441, 0.256, -0.006],
  [0.072, 0.444, 0.258, -0.008]
];

const SLEEVE = [
  [-0.243, 0.155, 0.167, 0], [-0.194, 0.169, 0.183, 0],
  [-0.036, 0.181, 0.195, -0.003], [0.084, 0.142, 0.156, -0.006],
  [0.147, 0.095, 0.105, -0.009], [0.178, 0.006, 0.007, -0.003]
];

const smoothstep = (min, max, value) => THREE.MathUtils.smoothstep(value, min, max);

function buildArm(trunk, side, materials) {
  const shoulder = new THREE.Group();
  shoulder.position.set(side * 0.478, 0.850, -0.012);
  trunk.add(shoulder);

  addMesh(shoulder, profileGeometry(SLEEVE, { rows: 18, columns: 22 }), materials.sleeve);
  addMesh(shoulder, new THREE.CylinderGeometry(0.166, 0.161, 0.057, 22), materials.trim, 0, -0.203);
  addMesh(shoulder, new THREE.CylinderGeometry(0.164, 0.162, 0.022, 22), materials.accent, 0, -0.236);
  ellipsoid(shoulder, materials.skin, [0, -0.293, 0], [0.121, 0.212, 0.125]);

  const elbow = new THREE.Group();
  elbow.position.y = -0.408;
  shoulder.add(elbow);
  ellipsoid(elbow, materials.skin, [0, -0.126, 0], [0.104, 0.224, 0.108]);
  const hand = ellipsoid(elbow, materials.skin, [0, -0.343, 0.009], [0.092, 0.128, 0.066]);
  hand.rotation.z = side * 0.14;
  ellipsoid(elbow, materials.skin, [-side * 0.079, -0.335, 0.029], [0.048, 0.078, 0.045]).rotation.z = -side * 0.3;
  return { shoulder, elbow };
}

function buildLeg(body, side, materials) {
  const hip = new THREE.Group();
  body.add(hip);
  const leg = new THREE.Group();
  hip.add(leg);
  ellipsoid(leg, materials.skin, [0, -0.570, 0.003], [0.154, 0.278, 0.146]);

  const shorts = new THREE.Group();
  leg.add(shorts);
  const pigment = new THREE.Color();
  addMesh(shorts, profileGeometry(SHORT_LEG, {
    rows: 21,
    columns: 26,
    tint: (v, angle) => pigment.setScalar(0.79 + 0.18 * v + 0.075 * Math.cos(angle * 5 + v * 4))
  }), materials.shorts);
  pathMesh(shorts, materials.trim, [[side * 0.194, 0.023, 0.104], [side * 0.214, -0.097, 0.092],
    [side * 0.206, -0.261, 0.112], [side * 0.211, -0.417, 0.108]], 0.021);

  ellipsoid(leg, materials.sock, [0, -0.939, -0.009], [0.142, 0.295, 0.153]);
  addMesh(leg, new THREE.CylinderGeometry(0.144, 0.149, 0.047, 22), materials.trim, 0, -0.754);
  addMesh(leg, new THREE.CylinderGeometry(0.149, 0.151, 0.029, 22), materials.accent, 0, -0.803);

  const foot = new THREE.Group();
  hip.add(foot);
  const boot = buildBoot(foot, side);
  return { side, hip, leg, foot, boot };
}

function createShadow(rig) {
  const texture = canvasTexture(128, 128, (ctx, size) => {
    const center = size / 2;
    const gradient = ctx.createRadialGradient(center, center, 0, center, center, center);
    gradient.addColorStop(0, 'rgba(8,14,13,0.6)');
    gradient.addColorStop(0.58, 'rgba(8,14,13,0.24)');
    gradient.addColorStop(1, 'rgba(8,14,13,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  });
  const shadow = addMesh(rig, new THREE.PlaneGeometry(2.64, 2.33), new THREE.MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false
  }), 0, 0.015);
  shadow.rotation.x = -HALF_PI;
  return shadow;
}

function createShower(rig) {
  const root = new THREE.Group();
  const chrome = surface(0x9bb8c4, { roughness: 0.33, metalness: 0.44 });
  addMesh(root, new THREE.CylinderGeometry(0.038, 0.038, 0.70, 10), chrome, 0, 0.60, -0.08);
  addMesh(root, new THREE.CylinderGeometry(0.142, 0.259, 0.12, 20), chrome, 0, 0.235, -0.08);
  const water = new THREE.MeshBasicMaterial({ color: 0xbbeaff, transparent: true, opacity: 0.76, depthWrite: false });
  const dropShape = new THREE.CylinderGeometry(0.012, 0.012, 0.225, 6);
  const drops = Array.from({ length: 12 }, (_, i) => {
    const angle = (i / 12) * TAU;
    const spread = 0.09 + (i % 4) * 0.074;
    const mesh = addMesh(root, dropShape, water);
    return { mesh, x: Math.cos(angle) * spread, z: Math.sin(angle) * spread, speed: 2.8 + (i % 5) * 0.43, offset: i / 12 };
  });
  root.visible = false;
  rig.add(root);
  return { root, drops };
}

function createSleepSprites(rig) {
  const map = canvasTexture(64, 64, (ctx, size) => {
    ctx.font = '900 48px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#c0f0ff';
    ctx.fillText('Z', size / 2, size / 2 + 2);
  });
  return Array.from({ length: 3 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
    sprite.scale.setScalar(0.50);
    sprite.visible = false;
    rig.add(sprite);
    return sprite;
  });
}

export function createKid(look, outfit = {}, level = 1) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  const body = new THREE.Group();
  const trunk = new THREE.Group();
  const head = new THREE.Group();
  root.add(rig);
  rig.add(body);
  body.add(trunk, head);

  const materials = {
    skin: surface(look.skin, { roughness: 0.76 }),
    jersey: surface(0xffffff, { roughness: 0.79, vertexColors: true }),
    sleeve: surface(look.kit, { roughness: 0.81 }),
    shorts: surface(look.shorts, { roughness: 0.83, vertexColors: true }),
    sock: surface(look.sock, { roughness: 0.9 }),
    trim: surface(look.trim, { roughness: 0.72 }),
    accent: surface(look.accent, { roughness: 0.72 })
  };

  const pigment = new THREE.Color();
  addMesh(trunk, profileGeometry(JERSEY, {
    tint: (v, angle) => pigment.setScalar(0.80 + 0.17 * v + 0.055 * Math.cos(angle * 4 + v * 2))
  }), materials.jersey);
  const collar = addMesh(trunk, new THREE.TorusGeometry(0.204, 0.032, 8, 32), materials.trim, 0, 1.061, 0.008);
  collar.rotation.x = HALF_PI;
  collar.scale.y = 0.86;
  const piping = addMesh(trunk, new THREE.TorusGeometry(0.213, 0.013, 7, 32), materials.accent, 0, 1.034, 0.010);
  piping.rotation.x = HALF_PI;
  piping.scale.y = 0.90;
  addMesh(trunk, new THREE.CylinderGeometry(0.168, 0.186, 0.235, 22), materials.skin, 0, 1.131);
  addMesh(trunk, profileGeometry(SHORT_WAIST, {
    rows: 17, columns: 28,
    tint: (v) => pigment.setScalar(0.83 + v * 0.14)
  }), materials.shorts);

  const face = buildFace(head, look);
  const hair = new THREE.Group();
  const glasses = new THREE.Group();
  head.add(hair, glasses);

  const armL = buildArm(trunk, -1, materials);
  const armR = buildArm(trunk, 1, materials);
  const foodGrip = new THREE.Group();
  foodGrip.position.set(0, -0.344, 0.087);
  armR.elbow.add(foodGrip);
  const foodMesh = ellipsoid(foodGrip, surface(0xd8443a), [0, -0.074, 0.005], [0.133, 0.128, 0.131]);
  foodMesh.visible = false;

  const legL = buildLeg(body, -1, materials);
  const legR = buildLeg(body, 1, materials);
  const shadow = createShadow(rig);
  const shower = createShower(rig);
  const zzz = createSleepSprites(rig);

  const dirtMaterial = surface(mixColor(look.skin, 0x5b391c, 0.76), { roughness: 1 });
  const dirtSpots = [[0.387, 0.462, 0.045], [-0.439, 0.506, 0.052], [0.282, 0.220, 0.043]].map(([x, y, size]) => {
    const spot = ellipsoid(head, dirtMaterial, [x, y, face.depth(x, y) + 0.003], [size, size * 0.62, 0.013], 12);
    spot.rotation.y = x * 0.8;
    return spot;
  });
  dirtSpots.push(
    ellipsoid(trunk, dirtMaterial, [-0.287, 0.410, 0.221], [0.070, 0.039, 0.018], 12),
    ellipsoid(trunk, dirtMaterial, [0.297, 0.273, 0.225], [0.049, 0.043, 0.017], 12),
    ellipsoid(trunk, dirtMaterial, [0.112, 0.664, 0.287], [0.061, 0.042, 0.014], 12)
  );
  dirtSpots.forEach((spot) => { spot.visible = false; });

  const foamMaterial = surface(0xfffbf1, { roughness: 0.9 });
  const bubbles = [
    [head, -0.28, 1.34, 0.14, 0.184], [head, 0.27, 1.26, 0.28, 0.167],
    [head, 0.11, 1.39, 0.14, 0.217], [head, -0.34, 1.22, 0.28, 0.129],
    [trunk, -0.27, 0.75, 0.25, 0.171], [trunk, 0.32, 0.64, 0.25, 0.165],
    [trunk, 0.12, 0.39, 0.29, 0.158]
  ].map(([parent, x, y, z, radius]) => {
    const puff = ellipsoid(parent, foamMaterial, [x, y, z], [radius, radius * 0.75, radius], 12);
    puff.visible = false;
    return puff;
  });

  let stage = growthAtLevel(level);
  let defaults = defaultEquipment(look, stage);
  let targetGrowth = playerProportions(look, stage.progress);
  let maturity = stage.progress;
  let proportions = targetGrowth;
  let ball;
  let worn = outfit;
  let fitted = {};

  function applyGrowth() {
    trunk.position.y = proportions.hip;
    trunk.scale.set(proportions.shoulders, proportions.torso, proportions.depth);
    head.position.y = proportions.neck;
    head.scale.set(proportions.headX, proportions.headY, proportions.headDepth);
    face.setAge(maturity);

    for (const { side, hip, leg, foot } of [legL, legR]) {
      hip.position.set(side * 0.24 * proportions.shoulders, proportions.hip, 0);
      leg.scale.set(proportions.legWidth, proportions.hip / CHILD_HIP, proportions.legWidth);
      foot.position.set(0, -proportions.hip, 0.012);
      foot.scale.setScalar(proportions.boot);
    }
    shower.root.position.y = proportions.height;
    if (ball) ball.root.scale.setScalar(proportions.ball);
  }

  function setOutfit(next = {}, refit = false) {
    worn = next;
    const nextFit = {
      hair: next.hair ?? defaults.hair,
      glasses: next.glasses ?? null,
      kit: next.kit ?? defaults.kit,
      shoes: next.shoes ?? defaults.shoes,
      ball: next.ball ?? defaults.ball
    };

    if (nextFit.hair !== fitted.hair || refit) {
      disposeSceneGraph(hair);
      buildHair(hair, look, face, nextFit.hair, stage);
    }
    if (nextFit.glasses !== fitted.glasses || refit) {
      disposeSceneGraph(glasses);
      buildGlasses(glasses, face, nextFit.glasses, stage);
    }
    if (nextFit.kit !== fitted.kit) {
      const kit = nextFit.kit;
      materials.jersey.map?.dispose();
      materials.jersey.map = jerseyTexture(kit, look);
      materials.jersey.needsUpdate = true;
      materials.sleeve.color.setHex(kit.kit);
      materials.shorts.color.setHex(kit.shorts);
      materials.sock.color.setHex(kit.sock);
      materials.trim.color.setHex(kit.trim ?? kit.accent);
      materials.accent.color.setHex(kit.accent);
    }
    if (nextFit.shoes !== fitted.shoes || nextFit.kit !== fitted.kit || refit) {
      for (const leg of [legL, legR]) leg.boot.dress(nextFit.shoes, nextFit.kit, stage);
    }
    if (ball && nextFit.ball !== fitted.ball) ball.setDesign(nextFit.ball);
    fitted = nextFit;
  }

  function setLevel(nextLevel) {
    const nextStage = growthAtLevel(nextLevel);
    if (nextStage.level === stage.level) return;
    const changedStage = nextStage.index !== stage.index;
    stage = nextStage;
    targetGrowth = playerProportions(look, stage.progress);
    if (changedStage) {
      defaults = defaultEquipment(look, stage);
      setOutfit(worn, true);
    }
  }

  setOutfit(outfit);
  applyGrowth();

  // -------------------------------------------------------------- pose state
  const pose = {
    hop: 0, lean: 0, roll: 0, splayL: 0.16, splayR: 0.16,
    armLX: 0, armRX: 0, elbowL: 0, elbowR: 0,
    headX: 0, headY: 0, headZ: 0,
    mouth: 0.22, eyes: 1, breath: 0, legL: 0, legR: 0, lie: 0, duck: 0
  };
  const want = { ...pose };

  let mode = 'idle';
  let modeT = 0;
  let modeUntil = Infinity;
  let blinkTimer = 2.2;
  let blinkLeft = 0;
  let showerOn = false;
  let dirtLevel = 0;
  let kickBoost = 0;

  function resetWant() {
    want.hop = 0;
    want.lean = 0;
    want.roll = 0;
    want.splayL = 0.16;
    want.splayR = 0.16;
    want.armLX = 0;
    want.armRX = 0;
    want.elbowL = 0;
    want.elbowR = 0;
    want.headX = 0;
    want.headY = 0;
    want.headZ = 0;
    want.mouth = 0.22;
    want.eyes = 1;
    want.breath = 0;
    want.legL = 0;
    want.legR = 0;
    want.lie = 0;
    want.duck = 0;
  }

  function play(next, duration = 0, data = null) {
    mode = next;
    modeT = 0;
    modeUntil = duration > 0 ? duration : Infinity;
    if (next === 'eat' && data) {
      foodMesh.material.color.setHex(data.color ?? 0xd8443a);
      foodMesh.visible = true;
    }
    if (next !== 'eat') foodMesh.visible = false;
    if (next === 'train' && !ball) {
      ball = createFootball(proportions.ball, fitted.ball);
      rig.add(ball.root);
    }
    if (ball) ball.root.visible = next === 'train';
  }

  function setShower(on) {
    showerOn = on;
    shower.root.visible = on;
    setFoam(0);
    if (on && mode !== 'sleep') play('bath');
    if (!on && mode === 'bath') play('idle');
  }

  function setFoam(level) {
    const foamLevel = Math.min(1, Math.max(0, level));
    const shown = Math.round(foamLevel * bubbles.length);
    bubbles.forEach((puff, index) => { puff.visible = index < shown; });
  }

  function setDirt(level) {
    dirtLevel = Math.min(dirtSpots.length, Math.max(0, Math.round(level)));
    dirtSpots.forEach((spot, index) => { spot.visible = index < dirtLevel; });
  }

  function kick() {
    kickBoost = 1.6;
  }

  function update(dt) {
    modeT += dt;
    if (modeT > modeUntil) {
      play(showerOn ? 'bath' : 'idle');
    }

    if (maturity !== stage.progress) {
      maturity = Math.abs(maturity - stage.progress) < 0.0005
        ? stage.progress
        : THREE.MathUtils.damp(maturity, stage.progress, 6, dt);
      proportions = maturity === stage.progress ? targetGrowth : playerProportions(look, maturity);
      applyGrowth();
    }

    blinkTimer -= dt;
    if (blinkTimer <= 0) {
      blinkLeft = 0.11;
      blinkTimer = 2.2 + Math.random() * 3.4;
    }
    if (blinkLeft > 0) blinkLeft -= dt;

    resetWant();
    const t = modeT;

    if (mode === 'idle') {
      want.hop = Math.sin(t * 1.7) * 0.022;
      want.breath = Math.sin(t * 1.7) * 0.022;
      want.headY = Math.sin(t * 0.5) * 0.24;
      want.headX = Math.sin(t * 0.37 + 1) * 0.06;
      want.headZ = Math.sin(t * 0.45) * 0.03;
      want.splayL = want.splayR = 0.16 + Math.sin(t * 1.7) * 0.02;
      want.mouth = 0.2;
    } else if (mode === 'eat') {
      const p = t / 2.6;
      const raise = smoothstep(0, 0.3, p) * (1 - smoothstep(0.86, 1, p));
      want.armRX = 1.45 * raise;
      want.elbowR = 1.75 * raise;
      want.splayR = 0.16 - 0.6 * raise;
      want.headX = -0.12 * raise;
      want.headY = -0.1 * raise;
      want.mouth = 0.2 + 0.75 * raise * (0.6 + 0.4 * Math.sin(t * 13));
      want.hop = Math.sin(t * 6) * 0.02 * raise;
      want.breath = Math.sin(t * 3) * 0.015;
    } else if (mode === 'bath') {
      want.armRX = 1.85 + Math.sin(t * 6.5) * 0.28;
      want.armLX = 1.85 + Math.sin(t * 6.5 + 1.7) * 0.28;
      want.elbowR = 1.15;
      want.elbowL = 1.15;
      want.splayR = 0.95;
      want.splayL = 0.95;
      want.headX = -0.2;
      want.headZ = Math.sin(t * 2.6) * 0.06;
      want.duck = 0.18;
      want.mouth = 0.4;
      want.breath = Math.sin(t * 3.4) * 0.02;
    } else if (mode === 'scrub') {
      want.armRX = 2.0;
      want.armLX = 2.0;
      want.elbowR = 1.5;
      want.elbowL = 1.5;
      want.splayR = 1.1;
      want.splayL = 1.1;
      want.roll = Math.sin(t * 20) * 0.05;
      want.headZ = Math.sin(t * 20) * 0.07;
      want.duck = 0.18;
      want.mouth = 0.55;
    } else if (mode === 'wash') {
      const p = Math.min(1, t / 1.8);
      const reach = Math.sin(Math.PI * p);
      want.armRX = 1.6 * reach;
      want.armLX = 1.6 * reach;
      want.elbowR = 2.1 * reach;
      want.elbowL = 2.1 * reach;
      want.splayR = 0.16 + 0.5 * reach;
      want.splayL = 0.16 + 0.5 * reach;
      want.headX = 0.1 * reach;
      want.roll = Math.sin(t * 16) * 0.02 * reach;
      want.mouth = 0.2 + 0.4 * reach;
    } else if (mode === 'train') {
      const f = t * 5.2;
      want.legR = Math.max(0, Math.sin(f)) * 0.95;
      want.legL = Math.max(0, Math.sin(f + Math.PI)) * 0.95;
      want.hop = Math.abs(Math.sin(f)) * 0.07;
      want.armRX = 0.65 + Math.sin(f) * 0.22;
      want.armLX = 0.65 + Math.sin(f + Math.PI) * 0.22;
      want.splayR = 0.55;
      want.splayL = 0.55;
      want.headX = 0.2;
      want.mouth = 0.45;

      const lift = Math.abs(Math.sin(f * 0.5)) * 1.35 + kickBoost;
      ball.root.position.set(Math.sin(f * 0.5) * 0.52, proportions.ball + lift, 0.66);
      ball.root.rotation.x += dt * 5.5;
      ball.root.rotation.z += dt * 1.8;
    } else if (mode === 'ready') {
      want.lean = 0.08;
      want.duck = 0.045;
      want.armRX = want.armLX = 0.19;
      want.splayR = want.splayL = 0.32;
      want.legR = kickBoost * 0.54;
      want.breath = Math.sin(t * 2.3) * 0.018;
    } else if (mode === 'sleep') {
      want.lie = 1;
      want.eyes = 0.05;
      want.mouth = 0.08;
      want.breath = Math.sin(t * 1.1) * 0.03;
      want.armRX = 0.28;
      want.armLX = 0.28;
      want.splayL = want.splayR = 0.05;
      want.headZ = 0.22;
      want.headX = -0.05;
    } else if (mode === 'wake') {
      const p = Math.min(1, t / 1.6);
      want.lie = 1 - smoothstep(0.05, 0.55, p);
      const stretch = Math.sin(Math.PI * Math.min(1, Math.max(0, (p - 0.35) / 0.55)));
      want.splayR = 0.16 + 2.4 * stretch;
      want.splayL = 0.16 + 2.4 * stretch;
      want.armRX = 0.3 * stretch;
      want.mouth = 0.2 + 0.6 * stretch;
      want.hop = stretch * 0.08;
      want.headX = -0.15 * stretch;
    } else if (mode === 'happy') {
      const falloff = 1 - Math.min(1, t / 1.4);
      want.hop = Math.abs(Math.sin(t * 6.5)) * 0.32 * falloff;
      want.splayR = 0.16 + 2.1 * falloff;
      want.splayL = 0.16 + 2.1 * falloff;
      want.mouth = 0.2 + 0.8 * falloff;
      want.headX = -0.12 * falloff;
      want.breath = Math.sin(t * 6) * 0.02;
    }

    if (mode !== 'sleep' && mode !== 'wake') {
      want.eyes = blinkLeft > 0 ? 0.08 : 1;
    }
    kickBoost = Math.max(0, kickBoost - dt * 3.2);

    const blend = Math.min(1, dt * 9);
    for (const key in pose) pose[key] += (want[key] - pose[key]) * blend;

    // ------------------------------------------------------------- apply
    const lie = pose.lie;
    rig.scale.setScalar(1 - 0.34 * lie);
    body.position.x = -proportions.height * 0.5 * lie;
    body.position.y = (1 - lie) * (pose.hop - pose.duck) + lie * 0.95;
    body.rotation.z = -HALF_PI * lie + pose.roll * (1 - lie);
    body.rotation.x = pose.lean * (1 - lie);

    head.rotation.set(pose.headX, pose.headY, pose.headZ);

    armL.shoulder.rotation.set(-pose.armLX, 0, -pose.splayL);
    armR.shoulder.rotation.set(-pose.armRX, 0, pose.splayR);
    armL.elbow.rotation.x = -pose.elbowL;
    armR.elbow.rotation.x = -pose.elbowR;

    legL.hip.rotation.x = -pose.legL;
    legR.hip.rotation.x = -pose.legR;

    trunk.scale.y = proportions.torso * (1 + pose.breath);
    face.setExpression(pose.eyes <= 0.5, smoothstep(0.30, 0.72, pose.mouth));

    shadow.scale.set(1 + lie * 0.85, 1 + lie * 0.45, 1);
    shadow.position.y = 0.012;

    if (showerOn) {
      for (const drop of shower.drops) {
        const y = 0.18 - ((t * drop.speed + drop.offset) % 1) * 1.50;
        drop.mesh.position.set(drop.x, y, drop.z - 0.08);
      }
    }

    // Zzz drifts up while he sleeps
    zzz.forEach((sprite, index) => {
      if (mode !== 'sleep') {
        sprite.visible = false;
        return;
      }
      const p = ((t * 0.42 + index * 0.33) % 1);
      sprite.visible = true;
      sprite.material.opacity = 1 - p;
      sprite.position.set(1.7 + p * 0.5, 1.5 + p * 1.5, 0.2);
      sprite.scale.setScalar(0.42 + p * 0.28);
    });
  }

  return {
    root,
    body,
    play,
    update,
    setOutfit,
    setLevel,
    setDirt,
    setShower,
    setFoam,
    setShowerOn: setShower,
    kick,
    get height() { return targetGrowth.height; },
    get width() { return targetGrowth.width; },
    get mode() { return mode; },
    get dirtLevel() { return dirtLevel; },
    get isAwake() { return mode !== 'sleep'; }
  };
}

import * as THREE from 'three';
import { addMesh, canvasTexture, cssHex, mixColor, surface } from './playerGeometry.js';

export function lightPlayers(scene) {
  scene.add(new THREE.HemisphereLight(0xf1f7ff, 0x728477, 1.44));
  for (const [color, intensity, position] of [
    [0xffecd9, 2.35, [4, 8, 7]],
    [0xc1ddff, 0.92, [-6, 4, 4]],
    [0x82e9db, 1.3, [-1, 5, -6]]
  ]) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(...position);
    scene.add(light);
  }
}

export function buildShowcase(root, accent = 0x57a78c) {
  const background = mixColor(0x101b21, accent, 0.067);
  const horizon = mixColor(0x122621, accent, 0.15);
  root.background = new THREE.Color(background);

  const wallTexture = canvasTexture(1024, 512, (ctx, w, h) => {
    const gradient = ctx.createRadialGradient(w * 0.50, h * 0.56, 0, w * 0.50, h * 0.56, w * 0.52);
    gradient.addColorStop(0, cssHex(horizon));
    gradient.addColorStop(0.68, cssHex(background));
    gradient.addColorStop(1, '#0b1218');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 27) {
      ctx.fillStyle = '#050b1228';
      ctx.fillRect(x, 0, 3, h);
      ctx.fillStyle = '#d4f6ed09';
      ctx.fillRect(x + 3, 0, 1, h);
    }
    for (const y of [h * 0.38, h * 0.62, h * 0.79]) {
      ctx.fillStyle = '#08131780';
      ctx.fillRect(0, y, w, 8);
      ctx.fillStyle = '#9bdfcf28';
      ctx.fillRect(0, y + 8, w, 2);
    }
  });
  addMesh(root, new THREE.PlaneGeometry(64, 23), new THREE.MeshBasicMaterial({
    map: wallTexture, toneMapped: false
  }), 0, 10, -12);

  const floorTexture = canvasTexture(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 64) {
      ctx.fillStyle = x % 128 ? '#c8d3cb' : '#e4ebe5';
      ctx.fillRect(x, 0, 64, h);
      ctx.fillStyle = '#c0cfc5';
      ctx.fillRect(x, 0, 1, h);
    }
    for (let y = 0; y < h; y += 18) {
      ctx.fillStyle = '#07121806';
      ctx.fillRect(0, y, w, 4);
    }
  });
  floorTexture.wrapS = THREE.RepeatWrapping;
  floorTexture.wrapT = THREE.RepeatWrapping;
  floorTexture.repeat.set(10, 6);
  const floor = addMesh(root, new THREE.PlaneGeometry(120, 80), surface(0x293c39, { map: floorTexture, roughness: 0.93 }), 0, 0, 25);
  floor.rotation.x = -Math.PI / 2;

  const mark = new THREE.MeshBasicMaterial({ color: 0x73988c, transparent: true, opacity: 0.33 });
  const circle = addMesh(root, new THREE.RingGeometry(5.12, 5.145, 84), mark, 0, 0.010, 0);
  circle.rotation.x = -Math.PI / 2;
  addMesh(root, new THREE.BoxGeometry(0.026, 0.003, 28), mark, 0, 0.010, 0);
  addMesh(root, new THREE.BoxGeometry(40, 0.003, 0.028), mark, 0, 0.01, -5.18);

  const beam = new THREE.MeshBasicMaterial({ color: mixColor(0xb0efd9, accent, 0.35), toneMapped: false });
  const frame = surface(0x203034, { roughness: 0.7, metalness: 0.18 });
  const glow = canvasTexture(64, 256, (ctx, w, h) => {
    ctx.scale(1, h / w);
    const spread = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    spread.addColorStop(0, '#cff8e378');
    spread.addColorStop(1, '#cff8e300');
    ctx.fillStyle = spread;
    ctx.fillRect(0, 0, w, w);
  });
  const glowMaterial = new THREE.MeshBasicMaterial({
    map: glow, transparent: true, depthWrite: false, opacity: 0.37, blending: THREE.AdditiveBlending, toneMapped: false
  });
  for (const side of [-1, 1]) {
    const x = side * 7.1;
    const panel = addMesh(root, new THREE.BoxGeometry(0.31, 7.8, 0.24), frame, x, 4, -10.4);
    panel.rotation.z = side * 0.28;
    const lamp = addMesh(root, new THREE.BoxGeometry(0.052, 7.58, 0.36), beam, x - side * 0.08, 4, -10.27);
    lamp.rotation.z = side * 0.28;
    const pool = addMesh(root, new THREE.PlaneGeometry(2.9, 11), glowMaterial, x - side * 0.08, 4, -10.05);
    pool.rotation.z = side * 0.28;
  }
}

export function displayStand(parent, color, radius = 0.98) {
  const root = new THREE.Group();
  parent.add(root);
  addMesh(root, new THREE.CylinderGeometry(radius, radius * 1.07, 0.155, 48),
    surface(0x23372f, { roughness: 0.58, metalness: 0.21 }), 0, 0.078);
  addMesh(root, new THREE.CylinderGeometry(radius * 0.973, radius * 0.99, 0.018, 48),
    surface(0x344c43, { roughness: 0.83 }), 0, 0.162);
  const strip = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const ring = addMesh(root, new THREE.TorusGeometry(radius * 1.037, 0.016, 6, 64), strip, 0, 0.097);
  ring.rotation.x = Math.PI / 2;
  const inner = addMesh(root, new THREE.RingGeometry(radius * 0.84, radius * 0.855, 48),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.38, toneMapped: false }), 0, 0.172);
  inner.rotation.x = -Math.PI / 2;
  return { root, strip };
}

export function framePlayer(camera, viewport, box, kid, { close = false, lift = 0 } = {}) {
  const { width, height } = viewport;
  const framedHeight = close ? Math.min(kid.height, 2.23) : kid.height + 0.27;
  const framedWidth = close ? 1.80 : kid.width + 0.36;
  const worldPerPixel = Math.max(framedHeight / Math.max(1, box.height), framedWidth / Math.max(1, box.width));
  const distance = height * worldPerPixel / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) + 0.32;
  const centeredY = close ? kid.height - framedHeight * 0.45 : kid.height * 0.50;
  const aimX = -(box.x + box.width / 2 - width / 2) * worldPerPixel;
  const aimY = centeredY + lift + (box.y + box.height / 2 - height / 2) * worldPerPixel;
  camera.position.set(aimX, aimY + (close ? 0.16 : 0.5), distance);
  camera.lookAt(aimX, aimY, 0);
}

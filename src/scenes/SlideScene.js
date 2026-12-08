// The puzzle uses a portrait of the player's current 3D model and outfit.

import * as THREE from 'three';
import { Scene, disposeSceneGraph } from '../scene.js';
import { createKid } from '../kid.js';
import { lightPlayers } from '../playerStage.js';
import { CHARACTERS, state, fa, addCoins, addXp, setRecord, save, currentOutfit, levelInfo } from '../state.js';
import { clearHUD } from '../hud.js';
import { el, roundButton, soundButton, sheet, toast, PALETTE } from '../ui.js';
import { haptic } from '../haptics.js';
import { sfx } from '../audio.js';
import { recordDaily } from '../dailies.js';
import { checkMedals } from '../achievements.js';
import { recordGameTime, GAME_TIME_LIMIT_MESSAGE } from '../parentReport.js';
import { LockerScene } from './LockerScene.js';

function portraitDataUrl(renderer, look, outfit, level) {
  const size = 384;
  const portrait = new THREE.Scene();
  portrait.background = new THREE.Color(0x31564b);
  lightPlayers(portrait);
  const kid = createKid(look, outfit, level);
  kid.root.rotation.y = -0.19;
  portrait.add(kid.root);

  const camera = new THREE.OrthographicCamera(-1.19, 1.19, 1.19, -1.19, 0.1, 20);
  const center = kid.height - 1.07;
  camera.position.set(0, center + 0.10, 7);
  camera.lookAt(0, center, 0);
  const target = new THREE.WebGLRenderTarget(size, size, { colorSpace: THREE.SRGBColorSpace });
  const previous = renderer.getRenderTarget();
  const pixels = new Uint8Array(size * size * 4);

  try {
    renderer.setRenderTarget(target);
    renderer.render(portrait, camera);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
  } finally {
    renderer.setRenderTarget(previous);
    target.dispose();
    disposeSceneGraph(portrait);
  }

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  const stride = size * 4;
  for (let row = 0; row < size; row++) {
    const source = (size - row - 1) * stride;
    image.data.set(pixels.subarray(source, source + stride), row * stride);
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL('image/webp', 0.92);
}

export class SlideScene extends Scene {
  create() {
    this.root.background = new THREE.Color('#fdf1d8');
    this.board = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    this.moves = 0;
    this.playing = false;
    this.portrait = portraitDataUrl(this.game.renderer, CHARACTERS[state.char].look, currentOutfit(), levelInfo().level);
    this.buildHud();
    this.render();
  }

  buildHud() {
    clearHUD();
    const hud = document.getElementById('hud');

    const wrap = el('div', 'rk-layer rk-game');
    const card = el('div', 'rk-game-card');

    const head = el('div', 'rk-game-head');
    head.append(
      roundButton({
        iconName: 'arrow-right', label: 'برگشت',
        onPress: () => this.game.start(LockerScene)
      }),
      el('h2', 'rk-game-title', 'جورچین ستاره'),
      soundButton()
    );

    this.movesText = el('span', 'rk-game-record', '۰ حرکت');
    const info = el('div', 'rk-stats-row');
    info.append(this.movesText);

    this.boardEl = el('div', 'rk-slide-board');

    const actions = el('div', 'rk-inline');
    const shuffle = el('button', 'rk-primary', 'به‌هم بزن و شروع کن');
    shuffle.type = 'button';
    shuffle.addEventListener('click', () => this.shuffle());
    actions.append(shuffle);

    card.append(head, info, this.boardEl, actions);
    wrap.appendChild(card);
    hud.appendChild(wrap);
  }

  render() {
    this.boardEl.replaceChildren();
    this.board.forEach((piece, index) => {
      const tile = el('button', 'rk-tile');
      tile.type = 'button';
      if (piece === 8) {
        tile.classList.add('empty');
        tile.disabled = true;
        tile.setAttribute('aria-label', 'جای خالی');
      } else {
        const column = piece % 3;
        const row = Math.floor(piece / 3);
        tile.style.backgroundImage = `url(${this.portrait})`;
        tile.style.backgroundPosition = `${column * 50}% ${row * 50}%`;
        tile.setAttribute('aria-label', `قطعه ${fa(piece + 1)}`);
        tile.addEventListener('click', () => this.tap(index));
      }
      this.boardEl.appendChild(tile);
    });
    this.movesText.textContent = `${fa(this.moves)} حرکت`;
  }

  shuffle() {
    this.board = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    let empty = 8;
    for (let step = 0; step < 80; step++) {
      const row = Math.floor(empty / 3);
      const column = empty % 3;
      const options = [];
      if (row > 0) options.push(empty - 3);
      if (row < 2) options.push(empty + 3);
      if (column > 0) options.push(empty - 1);
      if (column < 2) options.push(empty + 1);
      const pick = options[Math.floor(Math.random() * options.length)];
      this.board[empty] = this.board[pick];
      this.board[pick] = 8;
      empty = pick;
    }
    if (this.board.every((value, index) => value === index)) {
      this.shuffle();
      return;
    }
    this.moves = 0;
    this.playing = true;
    haptic('tick');
    sfx('shuffle');
    this.render();
  }

  tap(index) {
    if (!this.playing) return;
    const empty = this.board.indexOf(8);
    const rowGap = Math.abs(Math.floor(empty / 3) - Math.floor(index / 3));
    const columnGap = Math.abs((empty % 3) - (index % 3));
    if (rowGap + columnGap !== 1) return;

    this.board[empty] = this.board[index];
    this.board[index] = 8;
    this.moves += 1;
    haptic('tick');
    sfx('slide');
    this.render();

    if (this.board.every((value, position) => value === position)) this.win();
  }

  win() {
    this.playing = false;
    this.render();
    addCoins(25);
    state.stars += 1;
    setRecord('slide', this.moves);
    addXp(8);
    recordDaily('minigame');
    checkMedals();
    save();
    haptic('impact');
    sfx('win');

    const result = sheet({ title: 'آفرین!' });
    result.body.append(
      el('p', 'rk-sheet-text', `عکس ${CHARACTERS[state.char].short} را با ${fa(this.moves)} حرکت کامل کردی.`),
      el('p', 'rk-reward', '۲۵ سکه و یک ستاره گرفتی')
    );
    const row = el('div', 'rk-inline');
    const again = el('button', 'rk-primary', 'دوباره');
    again.type = 'button';
    again.addEventListener('click', () => {
      result.close();
      this.shuffle();
    });
    const back = el('button', 'rk-secondary', 'برگشت به رختکن');
    back.type = 'button';
    back.addEventListener('click', () => {
      result.close();
      this.game.start(LockerScene);
    });
    row.append(again, back);
    result.body.appendChild(row);
    toast('۲۵ سکه گرفتی!');
  }

  update(dt) {
    if (recordGameTime(dt)) {
      this.game.start(LockerScene);
      toast(GAME_TIME_LIMIT_MESSAGE);
    }
  }

  resize() {}

  dispose() {
    save();
    clearHUD();
  }
}

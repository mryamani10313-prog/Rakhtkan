import * as THREE from 'three';
import { Scene } from '../scene.js';
import { createKid } from '../kid.js';
import { CHARACTERS, CHAR_KEYS, MAX_LEVEL, fa, levelInfo, setCharacter, state } from '../state.js';
import { growthAtLevel, playerProportions } from '../playerAppearance.js';
import { buildShowcase, displayStand, lightPlayers } from '../playerStage.js';
import { cssHex } from '../playerGeometry.js';
import { clearHUD } from '../hud.js';
import { el, icon, pointerToNdc, roundButton, soundButton } from '../ui.js';
import { haptic } from '../haptics.js';
import { sfx } from '../audio.js';
import { LockerScene } from './LockerScene.js';

export class SelectScene extends Scene {
  create() {
    this.game.camera.fov = 40;
    this.game.camera.updateProjectionMatrix();
    lightPlayers(this.root);
    buildShowcase(this.root);

    const level = levelInfo().level;
    this.entries = CHAR_KEYS.map((key) => {
      const data = CHARACTERS[key];
      const kid = createKid(data.look, undefined, level);
      const stand = displayStand(this.root, data.look.accent, 0.91);
      kid.root.position.y = 0.172;
      stand.root.add(kid.root);
      return { key, kid, stand };
    });
    const adultSizes = CHAR_KEYS.map((key) => playerProportions(CHARACTERS[key].look, 1));
    this.showcaseHeight = Math.max(...adultSizes.map(({ height }) => height)) + 0.25;
    this.showcaseWidth = Math.max(...adultSizes.map(({ width }) => width)) + 0.13;
    this.chosen = null;
    this.pending = 0;
    this.focus = CHAR_KEYS.indexOf(state.char);
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.onPointerDown = (event) => this.handleTap(event);
    this.game.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.onKey = (event) => {
      if (this.chosen || event.repeat || event.target.closest?.('button, input')) return;
      const keyIndex = { Digit1: 0, Digit2: 1, Digit3: 2 }[event.code];
      if (keyIndex !== undefined) this.focusPlayer(keyIndex);
      else if (event.code === 'ArrowLeft' || event.code === 'KeyA') this.moveFocus(1);
      else if (event.code === 'ArrowRight' || event.code === 'KeyD') this.moveFocus(-1);
      else if (event.code === 'Enter' || event.code === 'Space') this.choose(CHAR_KEYS[this.focus]);
      else if (event.code === 'Escape' && state.started) this.game.start(LockerScene);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', this.onKey);

    this.buildHud(level);
    this.moveFocus(0);
  }

  moveFocus(step) {
    this.focusPlayer((this.focus + step + this.entries.length) % this.entries.length);
  }

  focusPlayer(index) {
    if (this.chosen) return;
    const changed = this.focus !== index;
    this.focus = index;
    this.entries.forEach((entry, index) => {
      const active = index === this.focus;
      entry.card.classList.toggle('focus', active);
      entry.card.setAttribute('aria-pressed', String(active));
      entry.stand.strip.color.setHex(active ? 0xd0f892 : CHARACTERS[entry.key].look.accent);
      entry.stand.root.visible = !this.singlePlayer || active;
    });
    this.confirm.textContent = `انتخاب ${CHARACTERS[CHAR_KEYS[index]].short}`;
    if (changed) sfx('tap');
  }

  buildHud(level) {
    clearHUD();
    const hud = document.getElementById('hud');

    this.header = el('header', 'rk-layer rk-select-header');
    const bar = el('div', 'rk-select-bar');
    const brand = el('div', 'rk-brand');
    brand.append(icon('shirt', '#142b24', 20), el('span', '', 'رختکن فوتبالیستا'));
    const tools = el('div', 'rk-header-tools');
    tools.appendChild(soundButton());
    if (state.started) {
      tools.appendChild(roundButton({
        iconName: 'arrow-right', label: 'برگشت به رختکن',
        onPress: () => this.game.start(LockerScene)
      }));
    }
    bar.append(brand, tools);
    this.header.append(bar, el('h1', 'rk-select-title', 'بازیکنت را انتخاب کن'));
    hud.appendChild(this.header);

    this.footer = el('div', 'rk-layer rk-select-footer');
    const cards = el('div', 'rk-cards');
    for (const [index, entry] of this.entries.entries()) {
      const data = CHARACTERS[entry.key];
      const card = el('button', 'rk-card');
      card.type = 'button';
      card.setAttribute('aria-label', data.name);
      card.style.setProperty('--player-color', cssHex(data.look.kit));
      const text = el('span', 'rk-card-copy');
      text.append(el('strong', 'rk-card-name', data.name), el('span', 'rk-card-tag', data.tag));
      card.append(text, icon('arrow-left', '#d4f6b1', 18));
      card.addEventListener('click', () => this.focusPlayer(index));
      entry.card = card;
      cards.appendChild(card);
    }

    const growth = el('div', 'rk-select-growth');
    const label = el('label', 'rk-growth-label', 'پیش‌نمایش رشد');
    label.htmlFor = 'rk-growth-level';
    const range = el('input', 'rk-growth-range');
    range.id = label.htmlFor;
    range.type = 'range';
    range.min = '1';
    range.max = String(MAX_LEVEL);
    range.value = String(level);
    range.addEventListener('input', () => {
      const stage = this.showGrowth(Number(range.value));
      for (const entry of this.entries) entry.kid.setLevel(stage.level);
      this.resize(this.game.stage.clientWidth, this.game.stage.clientHeight);
    });
    const track = el('div', 'rk-growth-track');
    track.append(el('span', '', '۱'), range, el('span', '', fa(MAX_LEVEL)));
    this.growthText = el('output', 'rk-growth-output');
    this.growthText.setAttribute('for', range.id);
    this.range = range;
    growth.append(label, track, this.growthText);
    const controls = el('div', 'rk-select-controls');
    this.confirm = el('button', 'rk-select-confirm');
    this.confirm.type = 'button';
    this.confirm.addEventListener('click', () => this.choose(CHAR_KEYS[this.focus]));
    controls.append(growth, this.confirm);
    this.footer.append(cards, controls);
    hud.appendChild(this.footer);
    this.showGrowth(level);
  }

  showGrowth(level) {
    const stage = growthAtLevel(level);
    const status = `سطح ${fa(stage.level)} · ${stage.name} · ${fa(stage.age)} سال`;
    this.growthText.textContent = status;
    this.range.setAttribute('aria-valuetext', status);
    this.range.style.setProperty('--progress', `${stage.progress * 100}%`);
    return stage;
  }

  handleTap(event) {
    if (this.chosen) return;
    const ndc = pointerToNdc(event, this.game.renderer);
    this.pointer.set(ndc.x, ndc.y);
    this.raycaster.setFromCamera(this.pointer, this.game.camera);
    for (const [index, entry] of this.entries.entries()) {
      if (entry.stand.root.visible && this.raycaster.intersectObject(entry.kid.body, true).length) {
        this.focusPlayer(index);
        return;
      }
    }
  }

  choose(key) {
    if (this.chosen) return;
    this.chosen = key;
    setCharacter(key);
    haptic('impact');
    sfx('select');
    for (const entry of this.entries) {
      entry.card.classList.toggle('sel', entry.key === key);
      if (entry.key === key) entry.kid.play('happy', 1.2);
    }
    this.range.disabled = true;
    this.confirm.disabled = true;
    this.pending = 0.74;
  }

  update(dt) {
    this.entries.forEach(({ kid }) => kid.update(dt));
    if (this.chosen) {
      this.pending -= dt;
      if (this.pending <= 0) this.game.start(LockerScene);
    }
  }

  resize(width, height) {
    if (!width || !height) return;
    this.singlePlayer = width <= 600 && width / height < 0.85;
    const top = this.header.getBoundingClientRect().bottom + 6;
    const bottom = this.footer.getBoundingClientRect().top - 12;
    const available = Math.max(80, bottom - top);
    const slotWidth = this.singlePlayer ? width * 0.78 : this.entries[0].card.getBoundingClientRect().width;
    const worldPerPixel = Math.max(this.showcaseHeight / (available * 0.96), this.showcaseWidth / slotWidth);
    const halfAngle = THREE.MathUtils.degToRad(this.game.camera.fov / 2);
    const distance = height * worldPerPixel / (2 * Math.tan(halfAngle)) + 0.32;
    const aimY = this.showcaseHeight * 0.52 + ((top + available / 2) - height / 2) * worldPerPixel;

    this.entries.forEach((entry, index) => {
      const card = entry.card.getBoundingClientRect();
      const x = this.singlePlayer ? 0 : (card.left + card.width / 2 - width / 2) * worldPerPixel;
      entry.stand.root.position.x = x;
      entry.stand.root.visible = !this.singlePlayer || index === this.focus;
      entry.kid.root.rotation.y = this.singlePlayer ? -0.06 : (index - 1) * 0.12;
    });
    this.game.camera.position.set(0, aimY + 0.55, distance);
    this.game.camera.lookAt(0, aimY, 0);
  }

  dispose() {
    this.game.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('keydown', this.onKey);
    clearHUD();
  }
}

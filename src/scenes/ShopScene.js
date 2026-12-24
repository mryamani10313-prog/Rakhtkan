// Equipment is fitted to the current player as soon as an item is previewed.

import { Scene } from '../scene.js';
import { createKid } from '../kid.js';
import { TABS, SLOT_ICON, SLOT_LABEL, itemById, itemsForSlot, resolveOutfit } from '../items.js';
import {
  CHARACTERS, state, fa, levelInfo, buyItem, equipItem, ownsItem, save
} from '../state.js';
import { clearHUD } from '../hud.js';
import { defaultEquipment, growthAtLevel } from '../playerAppearance.js';
import { buildShowcase, displayStand, framePlayer, lightPlayers } from '../playerStage.js';
import { cssHex } from '../playerGeometry.js';
import { el, icon, chip, roundButton, soundButton, toast, hideToast } from '../ui.js';
import { haptic } from '../haptics.js';
import { sfx } from '../audio.js';
import { checkMedals } from '../achievements.js';
import { LockerScene } from './LockerScene.js';

function swatchFor(slot, colors) {
  const swatch = el('span', 'rk-swatch');
  if (colors) {
    swatch.style.setProperty('--swatch-light', cssHex(colors[0]));
    swatch.style.setProperty('--swatch-dark', cssHex(colors[1] ?? colors[0]));
  }
  swatch.appendChild(icon(colors ? SLOT_ICON[slot] : 'ban', '#fff9ed', 23));
  return swatch;
}

function defaultSwatch(slot, equipment) {
  const item = equipment[slot];
  switch (slot) {
    case 'hair': return [item.color, item.color];
    case 'kit': return [item.kit, item.shorts];
    case 'shoes': return [item.color, item.trim];
    case 'ball': return [item.base, item.spot];
    default: return null;
  }
}

export class ShopScene extends Scene {
  create() {
    const camera = this.game.camera;
    camera.fov = 45;
    camera.updateProjectionMatrix();

    const { level } = levelInfo();
    this.growth = growthAtLevel(level);
    this.look = CHARACTERS[state.char].look;
    this.defaults = defaultEquipment(this.look, this.growth);
    this.pending = null;
    this.tab = TABS[0];
    this.time = 0;
    this.happyLeft = 0;
    lightPlayers(this.root);
    buildShowcase(this.root, this.look.accent);

    const stand = displayStand(this.root, this.look.accent, 1.34);
    this.kid = createKid(this.look, this.effectiveOutfit(), level);
    this.kid.root.position.y = 0.172;
    this.kid.setDirt(state.dirt);
    stand.root.add(this.kid.root);

    this.onKey = (event) => this.handleKey(event);
    window.addEventListener('keydown', this.onKey);

    this.buildHud();
    this.selectTab(this.tab);
  }

  // ------------------------------------------------------------------- hud
  buildHud() {
    clearHUD();
    const hud = document.getElementById('hud');

    this.header = el('header', 'rk-layer rk-shop-top');
    this.coinsChip = chip({ iconName: 'coins', text: fa(state.coins), iconColor: '#ecce79' });
    const identity = el('div', 'rk-shop-identity');
    identity.append(
      roundButton({
        iconName: 'arrow-right', label: 'برگشت به رختکن',
        onPress: () => this.leave()
      })
    );
    const label = el('div', '');
    label.append(
      el('h1', 'rk-shop-title', 'فروشگاه تجهیزات'),
      el('span', 'rk-shop-sub', `${CHARACTERS[state.char].short} · ${this.growth.name} · سطح ${fa(this.growth.level)}`)
    );
    identity.appendChild(label);
    const tools = el('div', 'rk-header-tools');
    tools.append(this.coinsChip.root, soundButton());
    this.header.append(identity, tools);
    hud.appendChild(this.header);

    this.panel = el('div', 'rk-layer rk-shop');

    this.tabsEl = el('div', 'rk-tabs');
    this.tabButtons = TABS.map((tab) => {
      const button = el('button', 'rk-tab');
      button.type = 'button';
      button.setAttribute('aria-label', tab.label);
      button.append(icon(tab.icon, '#294d42', 19), el('span', 'rk-tab-label', tab.label));
      button.addEventListener('click', () => this.selectTab(tab));
      this.tabsEl.appendChild(button);
      return button;
    });

    this.gridEl = el('div', 'rk-shop-scroll');

    this.buyBar = el('div', 'rk-buybar');
    this.buyText = el('div', 'rk-buy-text');
    this.buyButton = el('button', 'rk-primary rk-buy-button', 'خرید و استفاده');
    this.buyButton.type = 'button';
    this.buyButton.addEventListener('click', () => this.buy());
    this.buyBar.append(this.buyText, this.buyButton);

    this.panel.append(this.tabsEl, this.gridEl, this.buyBar);
    hud.appendChild(this.panel);
  }

  selectTab(tab) {
    hideToast();
    this.tab = tab;
    this.tabButtons.forEach((button, index) => {
      const active = TABS[index] === tab;
      button.classList.toggle('on', active);
      button.setAttribute('aria-pressed', String(active));
    });
    this.gridEl.scrollTop = 0;
    this.applyTabPose();
    this.renderItems();
    this.renderBuyBar();
    this.resize(this.game.stage.clientWidth, this.game.stage.clientHeight);
  }

  /// The ball and the shoes are easiest to judge in motion, so that tab has
  /// him juggling; every other tab has him standing and looking around.
  applyTabPose() {
    if (this.tab.id === 'gear') this.kid.play('train');
    else this.kid.play('idle');
  }

  renderItems() {
    const scroll = this.gridEl.scrollTop;
    const focused = this.gridEl.contains(document.activeElement)
      ? document.activeElement.getAttribute('aria-label') : null;
    this.gridEl.replaceChildren();
    const seasonNumber = this.growth.index + 1;

    for (const slot of this.tab.slots) {
      if (this.tab.slots.length > 1) {
        this.gridEl.appendChild(el('h3', 'rk-shop-heading', SLOT_LABEL[slot]));
      }
      const grid = el('div', 'rk-shop-grid');
      grid.appendChild(this.ownLookCard(slot));
      const seasonalItems = itemsForSlot(slot).filter(
        (item) => item.season === seasonNumber || ownsItem(item.id)
      );
      for (const item of seasonalItems) grid.appendChild(this.itemCard(item));
      this.gridEl.appendChild(grid);
    }
    this.gridEl.scrollTop = scroll;
    if (focused) {
      const card = [...this.gridEl.querySelectorAll('button')]
        .find((button) => button.getAttribute('aria-label') === focused);
      card?.focus({ preventScroll: true });
    }
  }

  ownLookCard(slot) {
    const card = el('button', 'rk-item');
    card.type = 'button';
    card.setAttribute('aria-label', `${SLOT_LABEL[slot]} اصلی`);

    const swatch = swatchFor(slot, defaultSwatch(slot, this.defaults));
    const worn = state.equipped[slot] === null && this.pending?.slot !== slot;
    card.classList.toggle('worn', worn);
    card.setAttribute('aria-pressed', String(worn));
    card.append(
      swatch,
      el('span', 'rk-item-name', slot === 'glasses' ? 'بدون عینک' : `طرح ${this.growth.gear}`),
      el('span', 'rk-item-state', worn ? 'فعال' : 'انتخاب')
    );
    card.addEventListener('click', () => this.pickOwnLook(slot));
    return card;
  }

  itemCard(item) {
    const owned = ownsItem(item.id);
    const worn = state.equipped[item.slot] === item.id && this.pending?.slot !== item.slot;
    const previewing = this.pending?.id === item.id;

    const card = el('button', 'rk-item');
    card.type = 'button';
    card.setAttribute('aria-label', item.name);
    card.classList.toggle('worn', worn);
    card.classList.toggle('sel', previewing);

    card.setAttribute('aria-pressed', String(worn || previewing));
    const swatch = swatchFor(item.slot, item.swatch);

    let status;
    if (worn) status = 'فعال';
    else if (owned) status = 'خریداری‌شده';
    else status = `${fa(item.price)} سکه`;

    const stateEl = el('span', 'rk-item-state', status);
    if (!owned) stateEl.classList.add('price');

    card.append(swatch, el('span', 'rk-item-name', item.name), stateEl);
    card.addEventListener('click', () => this.pickItem(item));
    return card;
  }

  renderBuyBar() {
    const pending = this.pending ? itemById(this.pending.id) : null;
    this.buyBar.classList.toggle('on', Boolean(pending));
    if (!pending) {
      this.buyText.textContent = 'برای پیش‌نمایش، یک آیتم انتخاب کن';
      this.buyButton.hidden = true;
      return;
    }
    this.buyButton.hidden = false;
    this.buyText.textContent = `${pending.name} · ${fa(pending.price)} سکه`;
    this.buyButton.classList.toggle('poor', state.coins < pending.price);
  }

  // ---------------------------------------------------------------- actions
  effectiveOutfit() {
    const worn = { ...state.equipped };
    if (this.pending) worn[this.pending.slot] = this.pending.id;
    return resolveOutfit(worn);
  }

  applyOutfit() {
    this.kid.setOutfit(this.effectiveOutfit());
    this.renderItems();
    this.renderBuyBar();
  }

  cheer() {
    // The gear tab keeps juggling so the player can keep judging the ball.
    if (this.tab.id === 'gear') return;
    this.kid.play('happy', 1.2);
    this.happyLeft = 1.2;
  }

  pickItem(item) {
    haptic('tick');
    if (ownsItem(item.id)) {
      // Owned things are free to wear and swap: one tap, no questions.
      this.pending = null;
      equipItem(item.slot, item.id);
      this.cheer();
      sfx('select');
    } else {
      this.pending = { slot: item.slot, id: item.id };
    }
    this.applyOutfit();
  }

  pickOwnLook(slot) {
    haptic('tick');
    if (this.pending?.slot === slot) this.pending = null;
    equipItem(slot, null);
    this.applyOutfit();
  }

  buy() {
    if (!this.pending) return;
    const { id } = this.pending;
    const result = buyItem(id);

    if (result === 'poor') {
      haptic('tick');
      sfx('nope');
      toast('سکه کم داری! برو جورچین یا حافظه بازی کن');
      return;
    }
    if (result === 'ok') {
      this.pending = null;
      haptic('impact');
      sfx('buy');
      toast('خریدی و تنش کردی!');
      checkMedals();
      this.coinsChip.set(fa(state.coins));
      this.cheer();
    }
    this.applyOutfit();
  }

  leave() {
    save();
    sfx('back');
    this.game.start(LockerScene);
  }

  handleKey(event) {
    if (event.repeat) return;
    if (event.code === 'Escape') {
      event.preventDefault();
      this.leave();
      return;
    }
    const index = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 }[event.code];
    if (index !== undefined) {
      event.preventDefault();
      this.selectTab(TABS[index]);
      return;
    }
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight' ||
        event.code === 'KeyA' || event.code === 'KeyD') {
      event.preventDefault();
      // The layout is right-to-left, so the arrows follow what is on screen.
      const step = event.code === 'ArrowRight' || event.code === 'KeyD' ? -1 : 1;
      const current = TABS.indexOf(this.tab);
      this.selectTab(TABS[(current + step + TABS.length) % TABS.length]);
      return;
    }
    if (event.code === 'Enter' || event.code === 'Space') {
      if (event.target.closest?.('button')) return;
      event.preventDefault();
      this.buy();
    }
  }

  // ------------------------------------------------------------------ loop
  update(dt) {
    this.time += dt;
    this.kid.update(dt);
    this.kid.root.rotation.y = Math.sin(this.time * 0.7) * 0.5;

    if (this.happyLeft > 0) {
      this.happyLeft -= dt;
      if (this.happyLeft <= 0) this.applyTabPose();
    }
  }

  resize(width, height) {
    if (!width || !height) return;
    const panel = this.panel.getBoundingClientRect();
    const top = this.header.getBoundingClientRect().bottom + 8;
    const sideLayout = (width >= 880 && height >= 550) || (width >= 660 && width / height >= 1.45);
    const x = sideLayout ? panel.right + 12 : 8;
    const bottom = sideLayout ? height - 26 : panel.top - 7;
    framePlayer(this.game.camera, { width, height }, {
      x, y: top,
      width: Math.max(80, width - x - 12),
      height: Math.max(80, bottom - top)
    }, this.kid, { close: this.tab.id === 'hair' || this.tab.id === 'glasses', lift: 0.172 });
  }

  dispose() {
    save();
    window.removeEventListener('keydown', this.onKey);
    clearHUD();
  }
}

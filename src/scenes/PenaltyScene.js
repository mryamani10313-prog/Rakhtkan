// A five-shot penalty shootout with alternating attack and defence turns.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import { CHARACTERS, CHAR_KEYS, state, fa, addCoins, currentOutfit, levelInfo } from '../state.js';
import { clearHUD } from '../hud.js';
import { el, icon, roundButton, soundButton, toast } from '../ui.js';
import { haptic } from '../haptics.js';
import { sfx } from '../audio.js';
import { createKid } from '../kid.js';
import { createFootball } from '../football.js';
import { defaultEquipment, growthAtLevel } from '../playerAppearance.js';
import { recordPenalty } from '../leagues.js';
import { recordPenaltyMatch } from '../stats.js';
import { recordGameTime, GAME_TIME_LIMIT_MESSAGE } from '../parentReport.js';
import { LockerScene } from './LockerScene.js';

const SHOTS_PER_SIDE = 5;
const DIFFICULTIES = {
  easy: { label: 'آسان', keeperRead: 0.16, accuracy: 0.62, adapt: 0.12, power: [0.48, 0.69] },
  normal: { label: 'معمولی', keeperRead: 0.43, accuracy: 0.8, adapt: 0.38, power: [0.55, 0.78] },
  hard: { label: 'سخت', keeperRead: 0.7, accuracy: 0.94, adapt: 0.68, power: [0.67, 0.88] }
};
const KEY_CODES = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS',
  'Space', 'Enter', 'Escape', 'KeyR', 'Digit1', 'Digit2', 'Digit3'
]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const randomLane = () => Math.floor(Math.random() * 3);

export class PenaltyScene extends Scene {
  create() {
    this.game.camera.fov = 45;
    this.game.camera.updateProjectionMatrix();
    this.root.background = new THREE.Color('#b8e4e8');
    this.root.add(new THREE.AmbientLight(0xffffff, 1.2));
    const key = new THREE.DirectionalLight(0xfff5e0, 2);
    key.position.set(-4, 8, 10);
    this.root.add(key);

    this.phase = 'menu';
    this.difficulty = 'normal';
    this.hasTouch = window.matchMedia('(any-pointer: coarse)').matches;
    this.keys = new Set();
    this.pointer = null;
    this.lane = 1;
    this.power = 0.62;
    this.round = 0;
    this.scores = [0, 0];
    this.shotResults = [[], []];
    this.defensePicks = [];
    this.flight = null;
    this.betweenTimer = 0;

    this.buildWorld();
    this.buildHud();

    this.onKeyDown = (event) => this.handleKeyDown(event);
    this.onKeyUp = (event) => this.keys.delete(event.code);
    this.onBlur = () => this.clearInputs();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    const canvas = this.game.renderer.domElement;
    this.onPointerDown = (event) => this.handlePointerDown(event);
    this.onPointerUp = (event) => this.handlePointerUp(event);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
  }

  buildWorld() {
    this.boxGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.frameMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.netMaterial = new THREE.MeshBasicMaterial({ color: 0xc9f0e6, transparent: true, opacity: 0.52 });
    this.pitchMaterial = new THREE.MeshBasicMaterial({ color: 0x58b56d });
    this.lineMaterial = new THREE.MeshBasicMaterial({ color: 0xf2fff6, transparent: true, opacity: 0.72 });

    const box = (material) => new THREE.Mesh(this.boxGeometry, material);
    this.pitch = box(this.pitchMaterial);
    this.root.add(this.pitch);

    this.net = box(this.netMaterial);
    this.root.add(this.net);
    this.netLines = [];
    for (const fraction of [-0.34, 0, 0.34]) {
      const mesh = box(this.lineMaterial);
      this.netLines.push({ mesh, axis: 'vertical', fraction });
      this.root.add(mesh);
    }
    for (const fraction of [0.25, 0.5, 0.75]) {
      const mesh = box(this.lineMaterial);
      this.netLines.push({ mesh, axis: 'horizontal', fraction });
      this.root.add(mesh);
    }

    this.goalPosts = [box(this.frameMaterial), box(this.frameMaterial), box(this.frameMaterial)];
    this.goalPosts.forEach((mesh) => this.root.add(mesh));
    this.goalLaneLines = [box(this.lineMaterial), box(this.lineMaterial)];
    this.goalLaneLines.forEach((mesh) => this.root.add(mesh));

    this.penaltySpot = new THREE.Mesh(
      new THREE.CircleGeometry(0.13, 20),
      new THREE.MeshBasicMaterial({ color: 0xf2fff6, transparent: true, opacity: 0.72 })
    );
    this.penaltySpot.position.set(0, 0.025, 1.25);
    this.root.add(this.penaltySpot);

    const otherKey = CHAR_KEYS[(CHAR_KEYS.indexOf(state.char) + 1) % CHAR_KEYS.length];
    const outfit = currentOutfit();
    const { level } = levelInfo();
    this.actors = [
      this.makeActor(state.char, outfit, level),
      this.makeActor(otherKey, undefined, level)
    ];
    this.targetMarker = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.045, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0xffc53d, transparent: true, opacity: 0.95 })
    );
    this.root.add(this.targetMarker);

    const design = outfit.ball ?? defaultEquipment(CHARACTERS[state.char].look, growthAtLevel(level)).ball;
    this.ball = createFootball(0.2, design).root;
    this.root.add(this.ball);
    this.resetBall();
  }

  makeActor(characterKey, outfit, level) {
    const kid = createKid(CHARACTERS[characterKey].look, outfit, level);
    kid.play('ready');
    this.root.add(kid.root);
    return { kid, root: kid.root };
  }

  buildHud() {
    clearHUD();
    const hud = document.getElementById('hud');
    this.ui = el('div', 'rk-pen-ui');

    const header = el('div', 'rk-pen-header');
    header.append(
      roundButton({ iconName: 'arrow-right', label: 'برگشت به رختکن', onPress: () => this.leave() }),
      el('h1', 'rk-pen-title', 'ضربه پنالتی'),
      soundButton()
    );

    this.scoreboard = el('div', 'rk-pen-scoreboard');
    this.scoreRows = [this.makeScoreRow('تو'), this.makeScoreRow('حریف')];
    this.roundText = el('span', 'rk-pen-round', 'ضربه ۱ از ۵');
    this.scoreboard.append(this.scoreRows[0].root, this.roundText, this.scoreRows[1].root);
    this.statusText = el('div', 'rk-pen-status', 'آمادهٔ مسابقه‌ای؟');

    this.controls = this.buildControls();
    this.menu = this.buildMenu();
    this.ui.append(header, this.scoreboard, this.statusText, this.controls, this.menu);
    hud.appendChild(this.ui);
    this.refreshScoreboard();
  }

  makeScoreRow(name) {
    const root = el('div', 'rk-pen-score-row');
    const nameText = el('span', 'rk-pen-name', name);
    const score = el('b', 'rk-pen-score', '۰');
    const pips = el('span', 'rk-pen-pips');
    const marks = [];
    for (let i = 0; i < SHOTS_PER_SIDE; i++) {
      const pip = el('i', 'rk-pen-pip');
      marks.push(pip);
      pips.appendChild(pip);
    }
    root.append(nameText, pips, score);
    return { root, score, marks };
  }

  buildControls() {
    const controls = el('div', 'rk-pen-controls');
    controls.hidden = true;
    const help = el('div', 'rk-pen-control-help', 'جهت را انتخاب کن');
    this.laneButtons = [];
    const lanes = el('div', 'rk-pen-lanes');
    const laneInfo = [
      { label: 'چپ', iconName: 'arrow-left' },
      { label: 'وسط', iconName: 'circle' },
      { label: 'راست', iconName: 'arrow-right' }
    ];
    laneInfo.forEach((item, index) => {
      const button = el('button', 'rk-pen-lane');
      button.type = 'button';
      button.setAttribute('aria-label', item.label);
      button.append(icon(item.iconName, '#22303e', 20), el('span', '', item.label));
      button.addEventListener('click', () => this.setLane(index));
      this.laneButtons.push(button);
      lanes.appendChild(button);
    });

    this.powerRow = el('div', 'rk-pen-power-row');
    const weaker = el('button', 'rk-pen-power-button', '−');
    weaker.type = 'button';
    weaker.setAttribute('aria-label', 'کم کردن قدرت');
    weaker.addEventListener('click', () => this.adjustPower(-0.08));
    const track = el('span', 'rk-pen-power-track');
    this.powerFill = el('i', 'rk-pen-power-fill');
    track.appendChild(this.powerFill);
    this.powerText = el('b', 'rk-pen-power-text', 'قدرت ۶۲٪');
    const stronger = el('button', 'rk-pen-power-button', '+');
    stronger.type = 'button';
    stronger.setAttribute('aria-label', 'زیاد کردن قدرت');
    stronger.addEventListener('click', () => this.adjustPower(0.08));
    this.powerRow.append(weaker, track, stronger, this.powerText);

    this.actionButton = el('button', 'rk-primary rk-pen-action');
    this.actionButton.type = 'button';
    this.actionButton.addEventListener('click', () => this.commitAction());
    controls.append(help, lanes, this.powerRow, this.actionButton);
    this.controlHelp = help;
    return controls;
  }

  buildMenu() {
    const overlay = el('div', 'rk-pen-modal');
    const card = el('div', 'rk-pen-menu-card');
    card.append(
      el('h2', 'rk-pen-menu-title', 'مسابقهٔ پنالتی!'),
      el('p', 'rk-pen-menu-copy', 'برای هر طرف پنج ضربه؛ یک بار شوت بزن و یک بار دروازه‌بانی کن.')
    );

    this.difficultyButtons = {};
    const difficultyRow = el('div', 'rk-pen-difficulties');
    for (const [id, difficulty] of Object.entries(DIFFICULTIES)) {
      const button = el('button', 'rk-pen-difficulty', difficulty.label);
      button.type = 'button';
      button.classList.toggle('on', id === this.difficulty);
      button.addEventListener('click', () => this.setDifficulty(id));
      this.difficultyButtons[id] = button;
      difficultyRow.appendChild(button);
    }
    this.menuInstructions = el('p', 'rk-pen-instructions', 'بکش یا با کلیدهای جهت انتخاب کن؛ بالا و پایین قدرت را عوض می‌کند و فاصله شوت یا دفاع می‌کند.');
    const start = el('button', 'rk-primary rk-pen-start', 'شروع پنالتی‌ها');
    start.type = 'button';
    start.addEventListener('click', () => this.startMatch());
    card.append(difficultyRow, this.menuInstructions, start);
    overlay.appendChild(card);
    overlay.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('button')) this.startMatch();
    });
    return overlay;
  }

  setDifficulty(id) {
    if (!DIFFICULTIES[id] || this.phase !== 'menu') return;
    this.difficulty = id;
    for (const [key, button] of Object.entries(this.difficultyButtons)) {
      button.classList.toggle('on', key === id);
    }
    sfx('select');
  }

  startMatch() {
    this.resultOverlay?.remove();
    this.resultOverlay = null;
    this.phase = 'aim';
    this.round = 0;
    this.scores = [0, 0];
    this.shotResults = [[], []];
    this.defensePicks = [];
    this.lane = 1;
    this.power = 0.62;
    this.clearInputs();
    this.menu.hidden = true;
    this.setRoles(0);
    this.resetBall();
    this.setStatus('نوبت تو: جهت و قدرت شوت را انتخاب کن');
    this.refreshScoreboard();
    this.updateControls();
    haptic('tick');
    sfx('whistle');
  }

  setRoles(shooterIndex) {
    this.shooterIndex = shooterIndex;
    this.keeperIndex = 1 - shooterIndex;
    for (let index = 0; index < this.actors.length; index++) {
      const actor = this.actors[index];
      const shooting = index === shooterIndex;
      actor.root.rotation.y = shooting ? Math.PI : 0;
      actor.root.position.set(0, 0, shooting ? 2.45 : -2.12);
      actor.kid.play('ready');
    }
    this.updateMarker();
  }

  resetBall() {
    this.ball.position.set(0, 0.22, 2.02);
    this.ball.rotation.set(0, 0, 0);
    this.ball.visible = true;
  }

  laneX(lane) {
    return (lane - 1) * this.goalWidth * 0.29;
  }

  updateMarker() {
    if (!this.targetMarker || !this.goalWidth) return;
    const targetY = this.phase === 'aim' ? 0.45 + this.power * this.goalHeight * 0.52 : 0.58;
    this.targetMarker.position.set(this.laneX(this.lane), targetY, -2.24);
    this.targetMarker.visible = this.phase === 'aim' || this.phase === 'defend';
  }

  setLane(index) {
    if (this.phase !== 'aim' && this.phase !== 'defend') return;
    this.lane = clamp(index, 0, 2);
    this.updateMarker();
    this.updateControls();
    sfx('select');
  }

  adjustPower(amount) {
    if (this.phase !== 'aim') return;
    this.power = Math.round(clamp(this.power + amount, 0.18, 0.94) * 100) / 100;
    this.updateMarker();
    this.updateControls();
    sfx('select');
  }

  updateControls() {
    if (!this.controls) return;
    const active = this.phase === 'aim' || this.phase === 'defend';
    this.controls.hidden = !(this.hasTouch && active);
    this.powerRow.hidden = this.phase !== 'aim';
    this.controlHelp.textContent = this.phase === 'defend' ? 'دروازه‌بان را به کدام سمت بفرستی؟' : 'جهت شوت را انتخاب کن';
    this.laneButtons.forEach((button, index) => {
      button.classList.toggle('on', index === this.lane);
      button.setAttribute('aria-pressed', String(index === this.lane));
    });
    this.powerFill.style.width = `${Math.round(this.power * 100)}%`;
    this.powerText.textContent = `قدرت ${fa(Math.round(this.power * 100))}٪`;
    this.actionButton.replaceChildren(
      icon(this.phase === 'defend' ? 'shield' : 'footprints', '#ffffff', 21),
      el('span', '', this.phase === 'defend' ? 'دفاع' : 'شوت')
    );
    this.actionButton.disabled = !active;
  }

  setStatus(text) {
    this.statusText.textContent = text;
  }

  refreshScoreboard() {
    if (!this.scoreRows) return;
    this.scoreRows.forEach((row, index) => {
      row.score.textContent = fa(this.scores[index]);
      row.marks.forEach((pip, shotIndex) => {
        const result = this.shotResults[index][shotIndex];
        pip.classList.toggle('goal', result === 'goal');
        pip.classList.toggle('miss', result === 'save' || result === 'miss');
        pip.classList.toggle('next', !result && shotIndex === this.shotResults[index].length && this.phase !== 'menu' && this.phase !== 'result');
      });
    });
    this.roundText.textContent = `ضربه ${fa(Math.min(this.round + 1, SHOTS_PER_SIDE))} از ${fa(SHOTS_PER_SIDE)}`;
  }

  commitAction() {
    if (this.phase === 'aim') this.shootPlayer();
    else if (this.phase === 'defend') this.commitDefense();
  }

  shootPlayer() {
    if (this.phase !== 'aim') return;
    const skill = DIFFICULTIES[this.difficulty];
    const keeperLane = Math.random() < skill.keeperRead ? this.lane : randomLane();
    let outcome = 'goal';
    if (this.power < 0.27) outcome = 'save';
    else if (this.power > 0.83 && Math.random() < (this.power - 0.83) * 2.2) outcome = 'miss';
    else if (keeperLane === this.lane && this.power < 0.83) outcome = 'save';
    this.launchShot({ shooterIndex: 0, lane: this.lane, power: this.power, keeperLane, outcome });
  }

  beginOpponentTurn() {
    this.phase = 'defend';
    this.lane = 1;
    this.setRoles(1);
    this.aiLane = this.chooseOpponentLane();
    const range = DIFFICULTIES[this.difficulty].power;
    this.aiPower = range[0] + Math.random() * (range[1] - range[0]);
    this.setStatus('نوبت دفاع: مسیر توپ را حدس بزن');
    this.updateMarker();
    this.updateControls();
    this.refreshScoreboard();
  }

  chooseOpponentLane() {
    const skill = DIFFICULTIES[this.difficulty];
    if (!this.defensePicks.length || Math.random() >= skill.adapt) return randomLane();
    const counts = [0, 0, 0];
    this.defensePicks.forEach((lane) => { counts[lane] += 1; });
    const mostGuarded = Math.max(...counts);
    const alternatives = [0, 1, 2].filter((lane) => counts[lane] < mostGuarded);
    return alternatives.length ? alternatives[Math.floor(Math.random() * alternatives.length)] : randomLane();
  }

  commitDefense() {
    if (this.phase !== 'defend') return;
    this.defensePicks.push(this.lane);
    const skill = DIFFICULTIES[this.difficulty];
    const accurate = Math.random() < skill.accuracy;
    const outcome = !accurate ? 'miss'
      : this.lane === this.aiLane && this.aiPower < 0.86 ? 'save' : 'goal';
    this.launchShot({
      shooterIndex: 1,
      lane: this.aiLane,
      power: this.aiPower,
      keeperLane: this.lane,
      outcome
    });
  }

  launchShot({ shooterIndex, lane, power, keeperLane, outcome }) {
    if (this.phase !== 'aim' && this.phase !== 'defend') return;
    this.shooterIndex = shooterIndex;
    this.keeperIndex = 1 - shooterIndex;
    this.phase = 'flight';
    this.flight = {
      shooterIndex,
      keeperLane,
      outcome,
      elapsed: 0,
      duration: 0.68,
      startZ: 2.02,
      startY: 0.22,
      targetX: this.laneX(lane),
      targetY: 0.45 + power * this.goalHeight * 0.52,
      targetZ: -2.12
    };
    this.ball.position.set(0, this.flight.startY, this.flight.startZ);
    this.ball.visible = true;
    const keeper = this.actors[this.keeperIndex];
    keeper.root.position.x = 0;
    this.actors[shooterIndex].kid.kick();
    this.targetMarker.visible = false;
    this.updateControls();
    this.setStatus(shooterIndex === 0 ? 'شوت کن!' : 'شوت حریف!');
    haptic('tick');
    sfx('kick');
  }

  updateFlight(dt) {
    const flight = this.flight;
    if (!flight) return;
    flight.elapsed = Math.min(flight.duration, flight.elapsed + dt);
    const t = flight.elapsed / flight.duration;
    const eased = t * t * (3 - 2 * t);
    const keeper = this.actors[this.keeperIndex];
    keeper.root.position.x = this.laneX(flight.keeperLane) * eased;
    const arc = Math.sin(Math.PI * t) * 0.42;
    this.ball.position.set(
      flight.targetX * eased,
      flight.startY + (flight.targetY - flight.startY) * eased + arc,
      flight.startZ + (flight.targetZ - flight.startZ) * eased
    );
    this.ball.rotation.z += dt * 8;
    if (t >= 1) this.finishFlight();
  }

  finishFlight() {
    const { shooterIndex, outcome } = this.flight;
    this.flight = null;
    this.shotResults[shooterIndex].push(outcome);
    if (outcome === 'goal') {
      this.scores[shooterIndex] += 1;
      this.setStatus(shooterIndex === 0 ? 'گل! آفرین!' : 'حریف گل زد!');
      this.actors[shooterIndex].kid.play('happy', 0.8);
      haptic('impact');
      sfx('win');
    } else if (outcome === 'save') {
      this.setStatus(shooterIndex === 0 ? 'دروازه‌بان گرفت!' : 'توپ را گرفتی!');
      this.actors[1 - shooterIndex].kid.play('happy', 0.7);
      haptic('tick');
      sfx('nope');
    } else {
      this.setStatus('توپ بیرون رفت!');
      haptic('tick');
      sfx('nope');
    }
    this.phase = 'between';
    this.betweenTimer = 0.72;
    this.targetMarker.visible = false;
    this.refreshScoreboard();
    this.updateControls();
  }

  advanceTurn() {
    if (this.shooterIndex === 0) {
      this.beginOpponentTurn();
      return;
    }
    this.round += 1;
    if (this.round >= SHOTS_PER_SIDE) {
      this.finishMatch();
      return;
    }
    this.phase = 'aim';
    this.lane = 1;
    this.power = 0.62;
    this.setRoles(0);
    this.resetBall();
    this.setStatus('نوبت تو: جهت و قدرت شوت را انتخاب کن');
    this.refreshScoreboard();
    this.updateControls();
  }

  finishMatch() {
    this.phase = 'result';
    this.clearInputs();
    const result = this.scores[0] > this.scores[1] ? 'win'
      : this.scores[0] < this.scores[1] ? 'loss' : 'draw';
    const reward = result === 'win' ? 30 : result === 'draw' ? 15 : 8;
    addCoins(reward);
    recordPenaltyMatch({ result, gf: this.scores[0], ga: this.scores[1], difficulty: this.difficulty });
    recordPenalty(result);
    this.showResult(result, reward);
    this.updateControls();
    if (result === 'win') {
      haptic('impact');
      sfx('win');
    } else {
      haptic('tick');
      sfx('nope');
    }
  }

  showResult(result, reward) {
    const titles = { win: 'بردی!', loss: 'این بار حریف برد!', draw: 'مساوی شد!' };
    const overlay = el('div', 'rk-pen-modal rk-pen-result');
    const card = el('div', 'rk-pen-menu-card');
    card.append(
      el('h2', 'rk-pen-menu-title', titles[result]),
      el('p', 'rk-pen-result-score', `${fa(this.scores[0])}  ـ  ${fa(this.scores[1])}`),
      el('p', 'rk-reward', `${fa(reward)} سکه گرفتی`)
    );
    if (state.club) {
      const points = result === 'win' ? 12 : result === 'draw' ? 6 : 3;
      card.appendChild(el('p', 'rk-pen-league-points', `${fa(points)} امتیاز به لیگ کلابت اضافه شد`));
    }
    const again = el('button', 'rk-primary rk-pen-start', 'دوباره بازی کن');
    again.type = 'button';
    again.addEventListener('click', () => this.startMatch());
    const back = el('button', 'rk-secondary rk-pen-start', 'برگشت به رختکن');
    back.type = 'button';
    back.addEventListener('click', () => this.leave());
    card.append(again, back);
    overlay.appendChild(card);
    overlay.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('button')) this.startMatch();
    });
    this.ui.appendChild(overlay);
    this.resultOverlay = overlay;
  }

  handleKeyDown(event) {
    if (!KEY_CODES.has(event.code)) return;
    event.preventDefault();
    if (event.repeat) return;
    this.keys.add(event.code);

    if (event.code === 'Escape') {
      this.leave();
      return;
    }
    if (this.phase === 'menu') {
      if (event.code === 'Enter' || event.code === 'Space') this.startMatch();
      else if (event.code === 'Digit1') this.setDifficulty('easy');
      else if (event.code === 'Digit2') this.setDifficulty('normal');
      else if (event.code === 'Digit3') this.setDifficulty('hard');
      return;
    }
    if (this.phase === 'result') {
      if (event.code === 'Enter' || event.code === 'Space' || event.code === 'KeyR') this.startMatch();
      return;
    }
    if (this.phase !== 'aim' && this.phase !== 'defend') return;

    if (event.code === 'ArrowLeft' || event.code === 'KeyA') this.setLane(this.lane - 1);
    else if (event.code === 'ArrowRight' || event.code === 'KeyD') this.setLane(this.lane + 1);
    else if (this.phase === 'aim' && (event.code === 'ArrowUp' || event.code === 'KeyW')) this.adjustPower(0.08);
    else if (this.phase === 'aim' && (event.code === 'ArrowDown' || event.code === 'KeyS')) this.adjustPower(-0.08);
    else if (event.code === 'Space' || event.code === 'Enter') this.commitAction();
  }

  handlePointerDown(event) {
    if (this.phase !== 'aim' && this.phase !== 'defend') return;
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, phase: this.phase };
    const canvas = this.game.renderer.domElement;
    if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  handlePointerUp(event) {
    if (!this.pointer || this.pointer.id !== event.pointerId) return;
    const start = this.pointer;
    this.pointer = null;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.hypot(dx, dy) < 28 || start.phase !== this.phase) return;
    const selected = dx < -42 ? 0 : dx > 42 ? 2 : 1;
    this.lane = selected;
    if (this.phase === 'aim') {
      this.power = Math.round(clamp(0.48 - dy / 300, 0.18, 0.94) * 100) / 100;
      this.updateMarker();
      this.updateControls();
      this.shootPlayer();
    } else {
      this.updateMarker();
      this.updateControls();
      this.commitDefense();
    }
  }

  clearInputs() {
    this.keys.clear();
    this.pointer = null;
  }

  leave() {
    this.game.start(LockerScene);
  }

  update(dt) {
    if (recordGameTime(dt)) {
      this.game.start(LockerScene);
      toast(GAME_TIME_LIMIT_MESSAGE);
      return;
    }
    this.actors.forEach((actor) => actor.kid.update(dt));
    if (this.phase === 'flight') {
      this.updateFlight(dt);
    } else if (this.phase === 'between') {
      this.betweenTimer = Math.max(0, this.betweenTimer - dt);
      if (this.betweenTimer === 0) this.advanceTurn();
    }
  }

  resize(width, height) {
    if (!this.actors) return;
    this.layoutForSize(width, height);
  }

  layoutForSize(width, height) {
    const aspect = Math.max(width / height, 0.35);
    this.goalWidth = clamp(aspect * 7.5, 3.6, 7.2);
    this.goalHeight = 2.8;
    const viewHeight = Math.max(7.8, this.goalWidth / aspect * 1.14);
    const distance = (viewHeight / 2) / Math.tan(THREE.MathUtils.degToRad(this.game.camera.fov) / 2);
    this.game.camera.position.set(0, 2.35, distance + 1.9);
    this.game.camera.lookAt(0, 2.35, -0.2);

    this.pitch.scale.set(this.goalWidth + 3.8, 0.38, 8.4);
    this.pitch.position.set(0, -0.19, -0.15);
    this.net.scale.set(this.goalWidth, this.goalHeight, 0.08);
    this.net.position.set(0, this.goalHeight / 2, -2.8);
    this.goalPosts[0].scale.set(0.15, this.goalHeight, 0.18);
    this.goalPosts[0].position.set(-this.goalWidth / 2, this.goalHeight / 2, -2.52);
    this.goalPosts[1].scale.set(0.15, this.goalHeight, 0.18);
    this.goalPosts[1].position.set(this.goalWidth / 2, this.goalHeight / 2, -2.52);
    this.goalPosts[2].scale.set(this.goalWidth + 0.15, 0.15, 0.18);
    this.goalPosts[2].position.set(0, this.goalHeight, -2.52);
    this.netLines.forEach(({ mesh, axis, fraction }) => {
      if (axis === 'vertical') {
        mesh.scale.set(0.035, this.goalHeight, 0.035);
        mesh.position.set(this.goalWidth * fraction, this.goalHeight / 2, -2.73);
      } else {
        mesh.scale.set(this.goalWidth, 0.035, 0.035);
        mesh.position.set(0, this.goalHeight * fraction, -2.73);
      }
    });
    this.goalLaneLines.forEach((mesh, index) => {
      mesh.scale.set(0.025, this.goalHeight, 0.025);
      mesh.position.set((index === 0 ? -1 : 1) * this.goalWidth / 6, this.goalHeight / 2, -2.66);
    });

    this.actors.forEach((actor) => actor.root.scale.setScalar(Math.min(0.62, this.goalHeight / 4.8)));
    this.actors.forEach((actor) => {
      if (actor.root.position.z > 0) actor.root.position.z = 2.45;
      else actor.root.position.z = -2.12;
    });
    this.penaltySpot.position.set(0, 0.025, 1.25);
    this.updateMarker();
  }

  dispose() {
    this.clearInputs();
    const canvas = this.game.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    clearHUD();
  }
}

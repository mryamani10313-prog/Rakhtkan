// A short side-view football match with a lightweight hand-written arcade ball.

import * as THREE from 'three';
import { Scene } from '../scene.js';
import {
  CHARACTERS, CHAR_KEYS, state, fa, addCoins, currentOutfit, levelInfo
} from '../state.js';
import { clearHUD } from '../hud.js';
import { el, icon, roundButton, soundButton, PALETTE, toast } from '../ui.js';
import { haptic } from '../haptics.js';
import { sfx } from '../audio.js';
import { createKid } from '../kid.js';
import { createFootball } from '../football.js';
import { defaultEquipment, growthAtLevel } from '../playerAppearance.js';
import { teamFriend, recordTeamMatch, playerName } from '../friends.js';
import { recordHeadball } from '../leagues.js';
import { recordMatch } from '../stats.js';
import { recordDaily } from '../dailies.js';
import { checkMedals } from '../achievements.js';
import { recordGameTime, GAME_TIME_LIMIT_MESSAGE } from '../parentReport.js';
import { LockerScene } from './LockerScene.js';

const MATCH_SECONDS = 60;
const DIFFICULTIES = {
  easy: { label: 'آسان', speed: 3.2, reaction: 0.95, accuracy: 0.38, shot: 5.8, jumpChance: 0.18 },
  normal: { label: 'معمولی', speed: 4.15, reaction: 0.62, accuracy: 0.66, shot: 6.8, jumpChance: 0.42 },
  hard: { label: 'سخت', speed: 5.05, reaction: 0.34, accuracy: 0.9, shot: 7.7, jumpChance: 0.72 }
};
const CONTROL_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'KeyA', 'KeyD', 'KeyW', 'Space', 'KeyF',
  'KeyJ', 'KeyL', 'KeyI', 'KeyK', 'Enter', 'Escape', 'Digit1', 'Digit2', 'Digit3',
  'KeyM', 'KeyR'
]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export class HeadballScene extends Scene {
  /// `options.team` starts a match between the player and their team-mate, on
  /// this one phone.
  constructor(game, options = {}) {
    super(game);
    this.friend = options.team ? teamFriend() : null;
  }

  create() {
    const camera = this.game.camera;
    camera.fov = 45;
    camera.updateProjectionMatrix();
    this.root.background = new THREE.Color('#b8e4e8');
    this.root.add(new THREE.AmbientLight(0xffffff, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 1.65);
    key.position.set(-4, 8, 12);
    this.root.add(key);

    this.phase = 'menu';
    this.mode = this.friend ? 'local' : 'ai';
    this.difficulty = 'normal';
    this.hasTouch = window.matchMedia('(any-pointer: coarse)').matches;
    this.keys = new Set();
    this.touchHeld = [
      { left: new Set(), right: new Set() },
      { left: new Set(), right: new Set() }
    ];
    this.pointerControls = new Map();
    this.pointerTargets = [null, null];
    this.scores = [0, 0];
    this.timeLeft = MATCH_SECONDS;
    this.displayedSecond = MATCH_SECONDS;
    this.goalPause = 0;
    this.aiThink = 0;
    this.ballState = { x: 0, y: 0, vx: 0, vy: 0, radius: 0.3 };

    this.createArena();
    this.buildHud();

    this.onKeyDown = (event) => this.handleKeyDown(event);
    this.onKeyUp = (event) => this.keys.delete(event.code);
    this.onBlur = () => this.clearInputs();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    const canvas = this.game.renderer.domElement;
    this.onPointerDown = (event) => this.handlePointerDown(event);
    this.onPointerMove = (event) => this.handlePointerMove(event);
    this.onPointerUp = (event) => this.handlePointerUp(event);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
  }

  createArena() {
    const boxGeometry = new THREE.BoxGeometry(1, 1, 0.12);
    const box = (color, options = {}) => new THREE.Mesh(
      boxGeometry,
      new THREE.MeshBasicMaterial({ color, ...options })
    );

    this.field = box(0x3c9b60);
    this.field.position.z = -0.8;
    this.root.add(this.field);

    this.fieldStripes = [];
    for (let index = 0; index < 6; index++) {
      const stripe = box(index % 2 === 0 ? 0x46a96b : 0x3c9b60);
      stripe.position.z = -0.68;
      this.fieldStripes.push(stripe);
      this.root.add(stripe);
    }

    this.ground = box(0x276b4b);
    this.ground.position.z = -0.62;
    this.root.add(this.ground);

    this.centerLine = box(0xe9f5e7);
    this.centerCircle = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.035, 6, 36),
      new THREE.MeshBasicMaterial({ color: 0xe9f5e7 })
    );
    this.centerCircle.position.z = -0.55;
    this.root.add(this.centerLine, this.centerCircle);

    this.goalNets = [];
    this.goalFrames = [];
    for (const side of [-1, 1]) {
      const net = box(0xddebf0, { transparent: true, opacity: 0.42 });
      net.position.z = -0.48;
      this.goalNets.push({ side, net });
      this.root.add(net);

      const frame = [box(0xffffff), box(0xffffff), box(0xffffff)];
      frame.forEach((piece) => {
        piece.position.z = -0.35;
        this.goalFrames.push({ side, piece });
        this.root.add(piece);
      });
    }

    const outfit = currentOutfit();
    const { level } = levelInfo();
    const look = CHARACTERS[state.char].look;
    this.players = [
      this.makePlayer(state.char, outfit, level, 1),
      this.makePlayer(this.opponentKey(), undefined, this.friend?.level ?? level, -1)
    ];

    const design = outfit.ball ?? defaultEquipment(look, growthAtLevel(level)).ball;
    this.ballMesh = createFootball(1, design).root;
    this.ballMesh.position.z = 0.9;
    this.root.add(this.ballMesh);
  }

  opponentKey() {
    if (this.friend) return this.friend.char;
    const index = CHAR_KEYS.indexOf(state.char);
    return CHAR_KEYS[(index + 1) % CHAR_KEYS.length];
  }

  makePlayer(characterKey, outfit, level, attackDirection) {
    const kid = createKid(CHARACTERS[characterKey].look, outfit, level);
    kid.setDirt(0);
    kid.play('idle');
    const root = new THREE.Group();
    root.scale.setScalar(0.42);
    root.add(kid.root);
    this.root.add(root);
    return {
      kid,
      root,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      grounded: true,
      width: 0.78,
      height: 2.25,
      attackDirection,
      kickCooldown: 0,
      contactCooldown: 0,
      jumpCooldown: 0
    };
  }

  resetBall() {
    this.ballState.x = 0;
    this.ballState.y = this.groundY + this.ballState.radius + this.fieldHeight * 0.025;
    this.ballState.vx = 0;
    this.ballState.vy = 0;
    this.ballMesh.scale.setScalar(this.ballState.radius);
    this.ballMesh.position.set(this.ballState.x, this.ballState.y, 0.9);
  }

  buildHud() {
    clearHUD();
    const hud = document.getElementById('hud');
    this.ui = el('div', 'rk-hb-ui');

    const header = el('div', 'rk-hb-header');
    header.append(
      roundButton({ iconName: 'arrow-right', label: 'برگشت به رختکن', onPress: () => this.leave() }),
      el('h1', 'rk-hb-title', 'مسابقه هدبال'),
      soundButton()
    );

    const scoreboard = el('div', 'rk-hb-scoreboard');
    this.p1Name = el('span', 'rk-hb-name', 'تو');
    this.p1Score = el('b', 'rk-hb-number', '۰');
    this.timerText = el('span', 'rk-hb-clock', fa(MATCH_SECONDS));
    this.p2Score = el('b', 'rk-hb-number', '۰');
    this.p2Name = el('span', 'rk-hb-name', 'حریف');
    scoreboard.append(this.p1Name, this.p1Score, this.timerText, this.p2Score, this.p2Name);

    this.controls = this.buildTouchControls();
    this.menu = this.buildMenu();
    this.ui.append(header, scoreboard, this.controls, this.menu);
    hud.appendChild(this.ui);
    this.refreshScoreboard();
  }

  buildMenu() {
    const overlay = el('div', 'rk-hb-modal');
    const card = el('div', 'rk-hb-menu-card');
    card.append(
      el('h2', 'rk-hb-menu-title', 'آمادهٔ مسابقه‌ای؟'),
      el('p', 'rk-hb-menu-copy', 'دو بازیکن، یک توپ و ۶۰ ثانیه فرصت برای گل زدن!')
    );

    this.difficultyRow = el('div', 'rk-hb-difficulties');
    this.difficultyButtons = {};
    for (const [id, value] of Object.entries(DIFFICULTIES)) {
      const button = el('button', 'rk-hb-difficulty', value.label);
      button.type = 'button';
      button.classList.toggle('on', id === this.difficulty);
      button.addEventListener('click', () => this.setDifficulty(id));
      this.difficultyButtons[id] = button;
      this.difficultyRow.appendChild(button);
    }

    this.modeButton = el('button', 'rk-secondary rk-hb-mode', 'حالت: تک‌نفره با حریف');
    this.modeButton.type = 'button';
    this.modeButton.addEventListener('click', () => this.toggleMode());
    this.menuInstructions = el('p', 'rk-hb-instructions');
    const start = el('button', 'rk-primary rk-hb-start', 'شروع مسابقه');
    start.type = 'button';
    start.addEventListener('click', () => this.startMatch());
    card.append(this.difficultyRow, this.modeButton, this.menuInstructions, start);
    overlay.appendChild(card);
    this.updateMenuCopy();
    return overlay;
  }

  buildTouchControls() {
    const controls = el('div', 'rk-hb-controls');
    this.touchPanels = [];
    for (let player = 0; player < 2; player++) {
      const panel = el('div', `rk-hb-player-controls rk-hb-player-${player + 1}`);
      panel.setAttribute('aria-label', `کنترل بازیکن ${fa(player + 1)}`);
      const heading = el('span', 'rk-hb-pad-label', `بازیکن ${fa(player + 1)}`);
      const buttons = el('div', 'rk-hb-pad-buttons');
      buttons.append(
        this.makeControlButton(player, 'left', 'arrow-left', 'چپ', true),
        this.makeControlButton(player, 'right', 'arrow-right', 'راست', true),
        this.makeControlButton(player, 'jump', 'arrow-up', 'پرش', false),
        this.makeControlButton(player, 'kick', 'footprints', 'شوت', false)
      );
      panel.append(heading, buttons);
      this.touchPanels.push(panel);
      controls.appendChild(panel);
    }
    controls.hidden = true;
    return controls;
  }

  makeControlButton(player, action, iconName, label, held) {
    const button = el('button', 'rk-hb-control');
    button.type = 'button';
    button.setAttribute('aria-label', `بازیکن ${fa(player + 1)}: ${label}`);
    button.appendChild(icon(iconName, '#ffffff', 23));
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (button.setPointerCapture) button.setPointerCapture(event.pointerId);
      if (held) this.touchHeld[player][action].add(event.pointerId);
      else if (action === 'jump') this.jumpPlayer(player);
      else this.kickPlayer(player);
    });
    if (held) {
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        button.addEventListener(type, (event) => this.touchHeld[player][action].delete(event.pointerId));
      }
    }
    return button;
  }

  updateMenuCopy() {
    this.modeButton.hidden = !!this.friend;
    this.modeButton.textContent = this.mode === 'ai'
      ? 'حالت: تک‌نفره با حریف'
      : 'حالت: دو نفره روی یک گوشی';
    this.difficultyRow.hidden = this.mode !== 'ai';
    this.menuInstructions.textContent = this.hasTouch
      ? 'با دکمه‌های پایین حرکت کن؛ با پرش و شوت، توپ را با کله یا پا بزن.'
      : 'بازیکن ۱: A/D حرکت، W پرش و Space شوت. بازیکن ۲: J/L حرکت، I پرش و K شوت.';
    this.refreshScoreboard();
  }

  toggleMode() {
    if (this.friend) return;
    this.mode = this.mode === 'ai' ? 'local' : 'ai';
    this.updateMenuCopy();
    sfx('select');
  }

  setDifficulty(id) {
    if (!DIFFICULTIES[id]) return;
    this.difficulty = id;
    for (const [key, button] of Object.entries(this.difficultyButtons)) {
      button.classList.toggle('on', key === id);
    }
    sfx('select');
  }

  playerLabel(index) {
    const crown = (pro) => (pro ? '👑 ' : '');
    if (this.friend) {
      return index === 0 ? crown(state.pro) + playerName() : crown(this.friend.pro) + this.friend.name;
    }
    if (this.mode === 'local') return index === 0 ? 'بازیکن ۱' : 'بازیکن ۲';
    return index === 0 ? crown(state.pro) + 'تو' : 'حریف';
  }

  refreshScoreboard() {
    this.p1Name.textContent = this.playerLabel(0);
    this.p2Name.textContent = this.playerLabel(1);
    this.p1Score.textContent = fa(this.scores[0]);
    this.p2Score.textContent = fa(this.scores[1]);
    this.timerText.textContent = fa(Math.ceil(this.timeLeft));
  }

  startMatch() {
    this.resultOverlay?.remove();
    this.resultOverlay = null;
    this.phase = 'playing';
    this.scores = [0, 0];
    this.timeLeft = MATCH_SECONDS;
    this.displayedSecond = MATCH_SECONDS;
    this.goalPause = 0;
    this.aiThink = 0.35;
    this.clearInputs();
    this.resetRoundPositions();
    this.menu.hidden = true;
    this.controls.hidden = !this.hasTouch;
    this.controls.classList.toggle('local', this.mode === 'local');
    this.touchPanels[1].hidden = this.mode !== 'local';
    this.players.forEach((player) => player.kid.play('idle'));
    this.refreshScoreboard();
    haptic('tick');
    sfx('whistle');
  }

  resetRoundPositions() {
    this.players[0].x = -this.fieldWidth * 0.23;
    this.players[1].x = this.fieldWidth * 0.23;
    for (const player of this.players) {
      player.y = 0;
      player.vx = 0;
      player.vy = 0;
      player.grounded = true;
      player.kickCooldown = 0.2;
      player.contactCooldown = 0.2;
      player.jumpCooldown = 0;
      player.root.position.set(player.x, this.groundY, 0.2);
      player.kid.play('idle');
    }
    this.resetBall();
  }

  leave() {
    this.game.start(LockerScene);
  }

  handleKeyDown(event) {
    if (!CONTROL_KEYS.has(event.code)) return;
    event.preventDefault();
    if (event.repeat && [
      'Enter', 'Escape', 'Space', 'KeyF', 'KeyK', 'KeyW', 'ArrowUp', 'KeyI',
      'KeyM', 'KeyR', 'Digit1', 'Digit2', 'Digit3'
    ].includes(event.code)) return;

    if (event.code === 'Escape') {
      this.leave();
      return;
    }

    if (this.phase === 'menu') {
      if (event.code === 'Enter' || event.code === 'Space') this.startMatch();
      else if (event.code === 'KeyM') this.toggleMode();
      else if (event.code === 'Digit1') this.setDifficulty('easy');
      else if (event.code === 'Digit2') this.setDifficulty('normal');
      else if (event.code === 'Digit3') this.setDifficulty('hard');
      return;
    }

    if (this.phase === 'result') {
      if (event.code === 'Enter' || event.code === 'KeyR' || event.code === 'Space') this.startMatch();
      return;
    }

    if (this.phase !== 'playing') return;
    if (event.code === 'KeyW' || event.code === 'ArrowUp') this.jumpPlayer(0);
    else if (event.code === 'Space' || event.code === 'KeyF') this.kickPlayer(0);
    else if (this.mode === 'local' && event.code === 'KeyI') this.jumpPlayer(1);
    else if (this.mode === 'local' && event.code === 'KeyK') this.kickPlayer(1);
    else this.keys.add(event.code);
  }

  handlePointerDown(event) {
    if (this.phase !== 'playing') return;
    const canvas = this.game.renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const player = this.mode === 'local' && event.clientX > rect.left + rect.width / 2 ? 1 : 0;
    const control = {
      player,
      startX: event.clientX,
      startY: event.clientY,
      targetX: this.pointerWorldX(event.clientX, rect),
      moved: false
    };
    this.pointerControls.set(event.pointerId, control);
    this.pointerTargets[player] = control.targetX;
    if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  handlePointerMove(event) {
    const control = this.pointerControls.get(event.pointerId);
    if (!control) return;
    const rect = this.game.renderer.domElement.getBoundingClientRect();
    control.targetX = this.pointerWorldX(event.clientX, rect);
    if (Math.abs(event.clientX - control.startX) > 18 || Math.abs(event.clientY - control.startY) > 18) {
      control.moved = true;
    }
    this.pointerTargets[control.player] = control.targetX;
  }

  handlePointerUp(event) {
    const control = this.pointerControls.get(event.pointerId);
    if (!control) return;
    const deltaY = event.clientY - control.startY;
    if (deltaY < -30) this.jumpPlayer(control.player);
    else if (!control.moved) this.kickPlayer(control.player);
    this.pointerControls.delete(event.pointerId);
    this.pointerTargets[control.player] = null;
  }

  pointerWorldX(clientX, rect) {
    return ((clientX - rect.left) / rect.width - 0.5) * this.viewWidth;
  }

  clearInputs() {
    this.keys.clear();
    for (const player of this.touchHeld) {
      player.left.clear();
      player.right.clear();
    }
    this.pointerControls.clear();
    this.pointerTargets[0] = null;
    this.pointerTargets[1] = null;
  }

  moveIntent(index) {
    const player = this.players[index];
    let move = 0;
    if (index === 0) {
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) move -= 1;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) move += 1;
    } else if (this.mode === 'local') {
      if (this.keys.has('KeyJ')) move -= 1;
      if (this.keys.has('KeyL')) move += 1;
    }
    if (this.touchHeld[index].left.size) move -= 1;
    if (this.touchHeld[index].right.size) move += 1;
    if (this.pointerTargets[index] !== null) {
      const difference = this.pointerTargets[index] - player.x;
      if (Math.abs(difference) > 0.2) move += Math.sign(difference);
    }
    return clamp(move, -1, 1);
  }

  jumpPlayer(index) {
    if (this.phase !== 'playing') return;
    const player = this.players[index];
    if (!player || !player.grounded || player.jumpCooldown > 0) return;
    player.vy = this.fieldHeight * 1.05;
    player.grounded = false;
    player.jumpCooldown = 0.22;
    player.kid.kick();
    haptic('tick');
  }

  kickPlayer(index) {
    if (this.phase !== 'playing') return;
    const player = this.players[index];
    if (!player || player.kickCooldown > 0) return;
    const ball = this.ballState;
    const baseY = this.groundY + player.y;
    const distanceX = Math.abs(ball.x - player.x);
    const headHeight = player.height * 0.72;
    if (distanceX > player.width + ball.radius + 0.6 || ball.y < baseY + 0.18 || ball.y > baseY + player.height + 0.35) return;

    const isHeader = player.y > 0.25 || ball.y > baseY + headHeight;
    const power = isHeader ? this.fieldHeight * 1.02 : this.fieldHeight * 0.88;
    ball.vx = player.attackDirection * power + player.vx * 0.28;
    ball.vy = isHeader ? this.fieldHeight * 0.64 : this.fieldHeight * 0.34;
    player.kickCooldown = 0.34;
    player.kid.kick();
    haptic('impact');
    sfx('kick');
  }

  updatePlayers(dt) {
    const ai = this.players[1];
    let aiMove = 0;
    if (this.mode === 'ai') {
      const skill = DIFFICULTIES[this.difficulty];
      const targetX = clamp(
        this.ballState.x + 1.0 + clamp(this.ballState.vx * 0.16, -0.8, 0.8),
        -this.fieldWidth / 2 + 0.9,
        this.fieldWidth / 2 - 0.9
      );
      const gap = targetX - ai.x;
      if (Math.abs(gap) > 0.22) aiMove = Math.sign(gap) * skill.speed / 5.1;

      this.aiThink -= dt;
      if (this.aiThink <= 0) {
        this.aiThink = skill.reaction;
        const close = Math.abs(this.ballState.x - ai.x) < playerRange(ai);
        const high = this.ballState.y > this.groundY + ai.height * 0.62;
        if (close && (!high || Math.random() < skill.jumpChance) && Math.random() < skill.accuracy) {
          if (high && ai.grounded) this.jumpPlayer(1);
          this.kickPlayer(1);
        }
      }
    }

    for (let index = 0; index < this.players.length; index++) {
      const player = this.players[index];
      const input = index === 1 && this.mode === 'ai' ? aiMove : this.moveIntent(index);
      const speed = index === 1 && this.mode === 'ai'
        ? DIFFICULTIES[this.difficulty].speed
        : this.fieldHeight * 0.68;
      const targetVelocity = input * speed;
      player.vx += (targetVelocity - player.vx) * Math.min(1, dt * 12);
      player.x += player.vx * dt;
      player.x = clamp(player.x, -this.fieldWidth / 2 + player.width / 2, this.fieldWidth / 2 - player.width / 2);

      player.vy -= this.fieldHeight * 2.4 * dt;
      player.y += player.vy * dt;
      if (player.y <= 0) {
        player.y = 0;
        player.vy = 0;
        player.grounded = true;
      }
      player.kickCooldown = Math.max(0, player.kickCooldown - dt);
      player.contactCooldown = Math.max(0, player.contactCooldown - dt);
      player.jumpCooldown = Math.max(0, player.jumpCooldown - dt);
      player.root.position.set(player.x, this.groundY + player.y, 0.2);
      player.kid.update(dt);
    }

    const first = this.players[0];
    const second = this.players[1];
    if (Math.abs(first.x - second.x) < (first.width + second.width) * 0.48 &&
        Math.abs(first.y - second.y) < this.fieldHeight * 0.18) {
      const direction = first.x <= second.x ? -1 : 1;
      first.x += direction * dt * 1.8;
      second.x -= direction * dt * 1.8;
    }
  }

  updateBall(dt) {
    const ball = this.ballState;
    const gravity = this.fieldHeight * 1.85;
    ball.vy -= gravity * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    ball.vx *= Math.exp(-0.22 * dt);
    ball.rotation = (ball.rotation || 0) + ball.vx * dt * 2.2;

    if (ball.y - ball.radius < this.groundY) {
      ball.y = this.groundY + ball.radius;
      ball.vy = ball.vy < -0.8 ? -ball.vy * 0.56 : 0;
      ball.vx *= 0.86;
    }
    if (ball.y + ball.radius > this.fieldTop) {
      ball.y = this.fieldTop - ball.radius;
      ball.vy = -Math.abs(ball.vy) * 0.72;
    }

    const half = this.fieldWidth / 2;
    if (ball.x > half && ball.y < this.groundY + this.goalHeight - ball.radius) {
      this.scoreGoal(0);
      return;
    }
    if (ball.x < -half && ball.y < this.groundY + this.goalHeight - ball.radius) {
      this.scoreGoal(1);
      return;
    }
    if (ball.x + ball.radius > half && ball.y >= this.groundY + this.goalHeight - ball.radius) {
      ball.x = half - ball.radius;
      ball.vx = -Math.abs(ball.vx) * 0.64;
    }
    if (ball.x - ball.radius < -half && ball.y >= this.groundY + this.goalHeight - ball.radius) {
      ball.x = -half + ball.radius;
      ball.vx = Math.abs(ball.vx) * 0.64;
    }

    this.players.forEach((player) => this.resolvePlayerBall(player));
    this.ballMesh.position.set(ball.x, ball.y, 0.9);
    this.ballMesh.rotation.z = ball.rotation;
  }

  resolvePlayerBall(player) {
    if (player.contactCooldown > 0) return;
    const ball = this.ballState;
    const baseY = this.groundY + player.y;
    const dx = ball.x - player.x;
    const lower = baseY + 0.25;
    const upper = baseY + player.height + ball.radius;
    if (Math.abs(dx) > player.width / 2 + ball.radius || ball.y < lower || ball.y > upper) return;

    const hitDirection = dx === 0 ? player.attackDirection : Math.sign(dx);
    const isHeader = ball.y > baseY + player.height * 0.66 || player.y > 0.25;
    ball.vx = hitDirection * Math.max(Math.abs(ball.vx), this.fieldHeight * (isHeader ? 0.66 : 0.46));
    ball.vy = Math.max(ball.vy, this.fieldHeight * (isHeader ? 0.55 : 0.22));
    player.contactCooldown = 0.28;
    player.kid.kick();
    haptic('tick');
    sfx('kick');
  }

  scoreGoal(side) {
    if (this.phase !== 'playing') return;
    this.scores[side] += 1;
    this.refreshScoreboard();
    this.goalPause = 1.05;
    this.players[side].kid.play('happy', 1.05);
    this.players[1 - side].kid.play('idle');
    this.resetBall();
    haptic('impact');
    sfx('win');
    toast(side === 0 ? 'گل برای تو!' : `${this.mode === 'local' ? this.playerLabel(1) : 'حریف'} گل زد!`);
  }

  finishMatch() {
    if (this.phase !== 'playing') return;
    this.phase = 'result';
    this.clearInputs();
    const result = this.scores[0] > this.scores[1] ? 'win'
      : this.scores[0] < this.scores[1] ? 'loss' : 'draw';
    const reward = result === 'win' ? 30 : result === 'draw' ? 15 : 8;
    addCoins(reward);
    if (this.friend) recordTeamMatch(result);
    recordHeadball(result);
    recordMatch({
      result,
      gf: this.scores[0],
      ga: this.scores[1],
      mode: this.friend ? 'team' : this.mode === 'local' ? 'local' : this.difficulty
    });
    recordDaily('play');
    if (result === 'win') recordDaily('win');
    checkMedals();
    const title = result === 'draw'
      ? 'مساوی شد!'
      : result === 'win'
        ? (this.mode === 'local' ? `${this.playerLabel(0)} برد!` : 'بردی!')
        : (this.mode === 'local' ? `${this.playerLabel(1)} برد!` : 'این بار حریف برد!');
    this.showResult(title, reward);
    if (result === 'win') {
      haptic('impact');
      sfx('win');
    } else {
      haptic('tick');
      sfx('nope');
    }
  }

  showResult(title, reward) {
    this.controls.hidden = true;
    const overlay = el('div', 'rk-hb-modal');
    const card = el('div', 'rk-hb-menu-card rk-hb-result-card');
    card.append(
      el('h2', 'rk-hb-menu-title', title),
      el('p', 'rk-hb-result-score', `${fa(this.scores[0])}  ـ  ${fa(this.scores[1])}`),
      el('p', 'rk-reward', `${fa(reward)} سکه گرفتی`)
    );
    const actions = el('div', 'rk-hb-result-actions');
    const again = el('button', 'rk-primary rk-hb-start', 'دوباره بازی کن');
    again.type = 'button';
    again.addEventListener('click', () => {
      overlay.remove();
      this.startMatch();
    });
    const back = el('button', 'rk-secondary rk-hb-start', 'برگشت به رختکن');
    back.type = 'button';
    back.addEventListener('click', () => this.leave());
    actions.append(again, back);
    card.appendChild(actions);
    overlay.appendChild(card);
    this.ui.appendChild(overlay);
    this.resultOverlay = overlay;
  }

  update(dt) {
    if (recordGameTime(dt)) {
      this.game.start(LockerScene);
      toast(GAME_TIME_LIMIT_MESSAGE);
      return;
    }
    if (this.phase !== 'playing') {
      this.players.forEach((player) => player.kid.update(dt));
      return;
    }

    this.timeLeft = Math.max(0, this.timeLeft - dt);
    const second = Math.ceil(this.timeLeft);
    if (second !== this.displayedSecond) {
      this.displayedSecond = second;
      this.timerText.textContent = fa(second);
    }
    if (this.timeLeft <= 0) {
      this.finishMatch();
      return;
    }

    if (this.goalPause > 0) {
      this.goalPause = Math.max(0, this.goalPause - dt);
      this.players.forEach((player) => player.kid.update(dt));
      if (this.goalPause === 0) this.resetRoundPositions();
      return;
    }

    this.updatePlayers(dt);
    this.updateBall(dt);
  }

  resize(width, height) {
    if (this.players && this.field) this.layoutForSize(width, height);
  }

  layoutForSize(width, height) {
    // Called through resize() after every canvas size change.
    const aspect = Math.max(width / height, 0.35);
    this.fieldWidth = clamp(12 * aspect, 11.2, 19.2);
    this.viewWidth = this.fieldWidth + 1.8;
    this.viewHeight = this.viewWidth / aspect;
    this.fieldHeight = Math.min(8.6, Math.max(6.8, this.fieldWidth * 0.48));
    this.groundY = -this.fieldHeight / 2;
    this.fieldTop = this.groundY + this.fieldHeight;
    this.goalHeight = this.fieldHeight * 0.34;
    this.goalDepth = this.fieldHeight * 0.18;
    this.playerHeight = this.fieldHeight * 0.34;
    this.ballState.radius = this.fieldHeight * 0.044;

    const camera = this.game.camera;
    const halfFov = THREE.MathUtils.degToRad(camera.fov) / 2;
    const distance = (this.viewHeight / 2) / Math.tan(halfFov);
    camera.position.set(0, 0, distance);
    camera.lookAt(0, 0, 0);

    this.field.scale.set(this.fieldWidth, this.fieldHeight, 1);
    this.field.position.set(0, 0, -0.8);
    const stripeWidth = this.fieldWidth / this.fieldStripes.length;
    this.fieldStripes.forEach((stripe, index) => {
      stripe.scale.set(stripeWidth, this.fieldHeight, 1);
      stripe.position.set(-this.fieldWidth / 2 + stripeWidth * (index + 0.5), 0, -0.68);
    });
    this.ground.scale.set(this.fieldWidth + 1.4, 0.34, 1);
    this.ground.position.set(0, this.groundY - 0.17, -0.62);
    this.centerLine.scale.set(0.035, this.fieldHeight, 1);
    this.centerLine.position.set(0, 0, -0.54);
    const centerRadius = this.fieldHeight * 0.17;
    this.centerCircle.scale.set(centerRadius, centerRadius, 1);

    this.goalNets.forEach(({ side, net }) => {
      net.scale.set(this.goalDepth, this.goalHeight, 1);
      net.position.set(side * (this.fieldWidth / 2 + this.goalDepth / 2), this.groundY + this.goalHeight / 2, -0.48);
    });
    this.goalFrames.forEach(({ side, piece }, index) => {
      const pieceIndex = index % 3;
      const frameX = side * this.fieldWidth / 2;
      if (pieceIndex === 0) {
        piece.scale.set(0.13, this.goalHeight, 1);
        piece.position.set(frameX, this.groundY + this.goalHeight / 2, -0.34);
      } else if (pieceIndex === 1) {
        piece.scale.set(this.goalDepth, 0.13, 1);
        piece.position.set(side * (this.fieldWidth / 2 + this.goalDepth / 2), this.groundY + this.goalHeight, -0.34);
      } else {
        piece.scale.set(0.11, this.goalHeight, 1);
        piece.position.set(side * (this.fieldWidth / 2 + this.goalDepth), this.groundY + this.goalHeight / 2, -0.34);
      }
    });

    this.players.forEach((player, index) => {
      player.width = this.fieldHeight * 0.12;
      player.height = this.playerHeight;
      player.root.scale.setScalar(this.playerHeight / player.kid.height);
      player.x = index === 0 ? -this.fieldWidth * 0.23 : this.fieldWidth * 0.23;
      player.y = 0;
      player.root.position.set(player.x, this.groundY, 0.2);
    });
    this.resetBall();
  }

  dispose() {
    this.clearInputs();
    const canvas = this.game.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    clearHUD();
  }
}

function playerRange(player) {
  return player.width + 1.1;
}

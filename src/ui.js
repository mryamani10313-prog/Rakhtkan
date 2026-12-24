// The game's own interface, built on the generic layer in hud.js.
//
// The game has its own art direction, so its colours are fixed here rather than
// following the system's light and dark mode — a locker room should look the
// same at night.

import { iconDataURI } from './icons.js';
import { fa } from './state.js';
import { isSoundOn, setSound } from './audio.js';

const hud = () => document.getElementById('hud');

export const PALETTE = {
  ink: '#22303e',
  card: '#ffffff',
  cream: '#fff6e3',
  green: '#43a047',
  coral: '#ff6b4a',
  sun: '#ffc53d',
  sky: '#2fa8e0',
  teal: '#0fb5a3',
  pink: '#ff8fb2',
  muted: '#7c8c9b'
};

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function icon(name, color = '#ffffff', size = 26) {
  const wrap = el('span', 'rk-icon');
  const uri = iconDataURI(name, color);
  if (uri) wrap.style.backgroundImage = `url("${uri}")`;
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  return wrap;
}

/// The Pro crown that sits beside a name.
export function proCrown(size = 16) {
  const crown = icon('crown', '#e0a100', size);
  crown.classList.add('rk-name-crown');
  crown.setAttribute('title', 'پرو');
  return crown;
}

/// A full-width layer that lets taps through to the 3D world; only its buttons
/// take input.
function layer(className) {
  const node = el('div', `rk-layer ${className}`);
  hud().appendChild(node);
  return node;
}

export function chip({ iconName, text, iconColor = PALETTE.ink, onPress = null }) {
  const root = el(onPress ? 'button' : 'div', 'rk-chip');
  if (onPress) {
    root.type = 'button';
    root.setAttribute('aria-label', 'باز کردن فروشگاه سکه');
    root.addEventListener('click', onPress);
    root.classList.add('rk-chip-button');
  }
  if (iconName) root.appendChild(icon(iconName, iconColor, 20));
  const label = el('span', 'rk-chip-text', text);
  root.appendChild(label);
  return {
    root,
    set(next) { label.textContent = next; }
  };
}

/// One stat readout: name, bar, number.
export function statBar({ label, color }) {
  const root = el('div', 'rk-bar');
  root.setAttribute('role', 'meter');
  root.setAttribute('aria-label', label);
  root.setAttribute('aria-valuemin', '0');
  root.setAttribute('aria-valuemax', '100');
  const fill = el('i', 'rk-bar-fill');
  fill.style.background = color;
  const track = el('span', 'rk-bar-track');
  track.appendChild(fill);
  const value = el('span', 'rk-bar-value', '۰');
  root.append(el('span', 'rk-bar-label', label), track, value);
  let shown = -1;

  return {
    root,
    set(amount) {
      const rounded = Math.round(Math.max(0, Math.min(100, amount)));
      if (rounded === shown) return;
      shown = rounded;
      fill.style.width = `${rounded}%`;
      root.setAttribute('aria-valuenow', String(rounded));
      value.textContent = fa(rounded);
    }
  };
}

export function actionButton({ iconName, label, tone = PALETTE.green, onPress }) {
  const button = el('button', 'rk-act');
  button.type = 'button';
  button.setAttribute('aria-label', label);

  const disc = el('span', 'rk-act-disc');
  disc.style.background = tone;
  disc.appendChild(icon(iconName, '#ffffff', 28));

  button.append(disc, el('span', 'rk-act-label', label));
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    onPress(button);
  });
  button.addEventListener('click', (event) => {
    if (event.detail !== 0 || event.pointerType) return;
    onPress(button);
  });
  return button;
}

/// The action row along the bottom of the screen.
export function actionBar(buttons) {
  const bar = layer('rk-actions');
  for (const button of buttons) bar.appendChild(button);
  return bar;
}

export function moodBubble(text) {
  const node = el('div', 'rk-layer rk-mood');
  const bubble = el('div', 'rk-mood-text', text);
  node.appendChild(bubble);
  return {
    root: node,
    set(next) { bubble.textContent = next; }
  };
}

export function roundButton({ iconName, label, tone = PALETTE.card, iconColor = PALETTE.ink, onPress }) {
  const button = el('button', 'rk-round');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.style.background = tone;
  button.appendChild(icon(iconName, iconColor, 22));
  button.addEventListener('click', onPress);
  return button;
}

/// A speaker that switches the game's sound on and off. It shows the state it
/// is in rather than a word, so a child who cannot read still knows what it is.
export function soundButton({ tone = PALETTE.card } = {}) {
  const button = el('button', 'rk-round');
  button.type = 'button';
  button.style.background = tone;

  const paint = () => {
    const on = isSoundOn();
    button.replaceChildren(icon(on ? 'volume-2' : 'volume-x', PALETTE.ink, 22));
    button.setAttribute('aria-label', on ? 'خاموش کردن صدا' : 'روشن کردن صدا');
  };
  paint();

  const toggle = () => {
    setSound(!isSoundOn());
    paint();
  };
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    toggle();
  });
  button.addEventListener('click', (event) => {
    if (event.detail !== 0 || event.pointerType) return;
    toggle();
  });
  return button;
}

/// A card over everything: the food tray, a game's board, a result.
export function sheet({ title, onClose }) {
  const previousFocus = document.activeElement;
  const root = el('div', 'rk-sheet');
  const card = el('div', 'rk-sheet-card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', title);
  const head = el('div', 'rk-sheet-head');
  const closeButton = el('button', 'rk-sheet-close');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'بستن');
  closeButton.appendChild(icon('x', PALETTE.ink, 20));

  head.append(el('h2', 'rk-sheet-title', title), closeButton);
  const body = el('div', 'rk-sheet-body');
  card.append(head, body);
  root.appendChild(card);
  hud().appendChild(root);

  const dismiss = () => {
    if (!root.isConnected) return;
    root.remove();
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    onClose?.();
  };
  closeButton.addEventListener('click', dismiss);
  root.addEventListener('click', (event) => {
    if (event.target === root) dismiss();
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
    if (event.key !== 'Tab') return;
    const focusable = [...card.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]
      .filter((node) => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
    const edge = event.shiftKey ? focusable[0] : focusable[focusable.length - 1];
    if (document.activeElement === edge) {
      event.preventDefault();
      const opposite = event.shiftKey ? focusable[focusable.length - 1] : focusable[0];
      opposite?.focus();
    }
  });
  closeButton.focus({ preventScroll: true });

  return { root, body, close: dismiss };
}

let toastTimer = null;

export function toast(message) {
  let box = document.getElementById('rk-toast');
  if (!box) {
    box = el('div', 'rk-toast');
    box.id = 'rk-toast';
    hud().appendChild(box);
  }
  box.textContent = message;
  box.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('on'), 2100);
}

/// Hides any visible toast now (e.g. «سکه کم داری» must not follow the
/// player onto the next shop tab).
export function hideToast() {
  clearTimeout(toastTimer);
  document.getElementById('rk-toast')?.classList.remove('on');
}

/// Turns a tap on the canvas into a normalized device coordinate.
export function pointerToNdc(event, renderer) {
  const rect = renderer.domElement.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
    y: -((event.clientY - rect.top) / rect.height) * 2 + 1
  };
}

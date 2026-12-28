// The save file, and every number the game is balanced on.
//
// One store for coins, XP and the kid's stats: every screen reads and writes
// here and nowhere else, so two screens can never drift apart or fight over the
// same value.

import { itemById, resolveOutfit, SLOTS } from './items.js';
import { MAX_LEVEL, SEASONS, seasonAtLevel } from './progression.js';
import { BADGES, COLORS, CATALOG, MAX_MESSAGES } from './clubData.js';
import { PRODUCTS, isOneTime } from './products.js';
import { MEDAL_IDS } from './medalData.js';

export { MAX_LEVEL, SEASONS, seasonAtLevel };

const SAVE_KEY = 'rakhtkan-save-v2';
// The build this game replaces kept its progress here. It is read once, folded
// into the new save, and left untouched on the device.
const LEGACY_KEY = 'rakhtkan-save-v1';

/// The three players and the colours of their signature kits.
export const CHARACTERS = {
  ronaldo: {
    key: 'ronaldo',
    name: 'کریستیانو رونالدو',
    short: 'رونالدو',
    tag: 'سریع و پرقدرت',
    look: {
      identity: 'ronaldo', skin: 0xce8d66, hair: 0x241a18, eye: 0x625239,
      kit: 0xce2641, accent: 0x228669, trim: 0xffd080, shorts: 0x103f37, sock: 0xcc2842,
      shoe: 0xf3efeb, number: '7', shirtName: 'RONALDO'
    }
  },
  dinho: {
    key: 'dinho',
    name: 'رونالدینیو',
    short: 'دینیو',
    tag: 'خوش‌خنده و تکنیکی',
    look: {
      identity: 'dinho', skin: 0x945939, hair: 0x211916, eye: 0x4b2e24,
      kit: 0xf4bd1d, accent: 0x177c50, trim: 0xeaffaa, shorts: 0x2357bb, sock: 0xf5f3e4,
      shoe: 0x263144, number: '10', shirtName: 'RONALDINHO'
    }
  },
  messi: {
    key: 'messi',
    name: 'لیونل مسی',
    short: 'مسی',
    tag: 'آرام و دریبل‌زن',
    look: {
      identity: 'messi', skin: 0xe2a586, hair: 0x51352a, eye: 0x684430,
      kit: 0xf5f5ec, accent: 0x65b9e3, trim: 0x22354d, shorts: 0x202c3e, sock: 0xf1f4e9,
      shoe: 0xfa7652, number: '10', shirtName: 'MESSI'
    }
  }
};

export const CHAR_KEYS = Object.keys(CHARACTERS);

/// Food the kid can be given. The first two are free so a player with no coins
/// can always feed him; the last two are the treat that coins buy.
export const FOODS = [
  { id: 'apple', emoji: '🍎', label: 'سیب', cost: 0, hunger: 11, happy: 2, energy: 2, color: 0xd8443a },
  { id: 'milk', emoji: '🥛', label: 'شیر', cost: 0, hunger: 8, happy: 3, energy: 8, color: 0xf3f6fa },
  { id: 'burger', emoji: '🍔', label: 'همبرگر', cost: 8, hunger: 27, happy: 9, energy: 4, color: 0xc98a3c },
  { id: 'cake', emoji: '🍰', label: 'کیک', cost: 10, hunger: 15, happy: 20, energy: 5, color: 0xf3b8cf }
];

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function finiteOr(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

/// Persian digits, with thousands separated — every number the player reads.
export function fa(value) {
  return Number(value).toLocaleString('fa-IR');
}

export const state = {
  version: 2,
  char: 'ronaldo',
  name: '',
  coins: 30,
  stars: 0,
  xp: 0,
  stats: { hunger: 72, clean: 66, energy: 80, happy: 78 },
  dirt: 1,
  records: { slide: null, memory: null },
  owned: [],
  equipped: { hair: null, glasses: null, kit: null, shoes: null, ball: null },
  sound: true,
  // Which sound rules this save has already been through. A save from before
  // the audio rebuild has no such field, and gets its sound switched back on
  // once rather than staying silent for ever.
  soundVersion: 2,
  started: false,
  // How many times the game has been opened. The first session never shows
  // an interstitial ad; older saves have no such field and count as not new.
  sessionsPlayed: 0,
  createdAt: Date.now(),
  lastSeen: Date.now(),
  sleepRewardDay: '',
  focusRewardDay: '',
  completedSeasons: [],
  // Friends and team. Until an online service is connected these live only on
  // this device: see friends.js.
  myCode: '',
  friends: [],
  team: null,
  // The club the player made or joined, with its members and its chat.
  club: null,
  // The weekly and monthly club league: this player's points in the running
  // week and month, the care points earned today, and prizes waiting to be
  // celebrated. See leagues.js.
  league: {
    week: '', month: '', weekPoints: 0, monthPoints: 0,
    careDay: '', careToday: 0, pending: []
  },
  // Pro and the packs bought from the store (coin bundles are not recorded).
  pro: false,
  purchases: [],
  // Ids of consumed coin purchases (native lateRecovered entries) whose
  // coins are already granted in this save. grantProduct records the id
  // in the SAME save as the coins, before acking it to native; if the
  // ack is lost (process death) native redelivers the entry and this
  // list makes that redelivery a no-op instead of a second grant. Ids
  // are never pruned: an un-acked entry can be redelivered at any later
  // launch, and each id is only a UUID.
  grantedEntryIds: [],
  // The daily challenge: today's progress per mission, the missions already
  // paid, whether the chest was opened, and the streak of days with a chest.
  daily: { day: '', progress: {}, done: [], chest: false, streak: 0, last: '' },
  // Medals won (id -> when) and the days in a row the kid was looked after.
  medals: {},
  care: { last: '', streak: 0 },
  // Headball results: totals, a win/draw/loss count per difficulty, the best
  // result and the last ten matches. See stats.js.
  headball: {
    win: 0, loss: 0, draw: 0, goalsFor: 0, goalsAgainst: 0, best: null,
    levels: {
      easy: { win: 0, loss: 0, draw: 0 },
      normal: { win: 0, loss: 0, draw: 0 },
      hard: { win: 0, loss: 0, draw: 0 }
    },
    recent: []
  },
  penalties: {
    win: 0, loss: 0, draw: 0, goalsFor: 0, goalsAgainst: 0,
    levels: {
      easy: { win: 0, loss: 0, draw: 0 },
      normal: { win: 0, loss: 0, draw: 0 },
      hard: { win: 0, loss: 0, draw: 0 }
    },
    recent: []
  }
};

const CODE_PATTERN = /^[A-Z0-9]{6}$/;
const RESULTS = ['win', 'loss', 'draw'];

/// A club read back from the save. Anything malformed is dropped; a chat
/// message with a key outside the allowed catalogue never survives, so the
/// chat can only ever hold stickers, ready phrases and emoji.
function cleanClub(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const code = typeof raw.code === 'string' ? raw.code.toUpperCase() : '';
  const owner = typeof raw.owner === 'string' ? raw.owner.toUpperCase() : '';
  if (!CODE_PATTERN.test(code) || !CODE_PATTERN.test(owner)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 16) : '';
  if (!name) return null;

  const seen = new Set();
  const members = (Array.isArray(raw.members) ? raw.members : [])
    .map((member) => {
      const base = cleanFriend(member);
      return base ? { ...base, points: Math.max(0, Math.round(finiteOr(member.points, 0))) } : null;
    })
    .filter((member) => member && !seen.has(member.code) && seen.add(member.code));

  const messages = (Array.isArray(raw.messages) ? raw.messages : [])
    .filter((message) => message && typeof message.id === 'string' && typeof message.from === 'string' && CATALOG[message.key])
    .map((message) => ({
      id: message.id.slice(0, 40),
      from: message.from.toUpperCase(),
      key: message.key,
      at: finiteOr(message.at, Date.now())
    }))
    .slice(-MAX_MESSAGES);

  return {
    code,
    owner,
    name,
    badge: BADGES.includes(raw.badge) ? raw.badge : BADGES[0],
    color: COLORS.includes(raw.color) ? raw.color : COLORS[0],
    members,
    messages,
    pinned: messages.some((message) => message.id === raw.pinned) ? raw.pinned : null
  };
}

/// The league block read back from the save; anything malformed becomes zero.
function cleanLeague(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const text = (value) => (typeof value === 'string' ? value.slice(0, 24) : '');
  const count = (value) => Math.max(0, Math.round(finiteOr(value, 0)));
  const pending = (Array.isArray(r.pending) ? r.pending : [])
    .filter((p) => p && (p.kind === 'week' || p.kind === 'month') && p.rank >= 1 && p.rank <= 3)
    .map((p) => ({
      kind: p.kind,
      key: text(p.key),
      rank: Math.round(p.rank),
      coins: count(p.coins),
      itemId: typeof p.itemId === 'string' && itemById(p.itemId) ? p.itemId : null,
      clubName: text(p.clubName)
    }))
    .slice(-6);
  return {
    week: text(r.week),
    month: text(r.month),
    weekPoints: count(r.weekPoints),
    monthPoints: count(r.monthPoints),
    careDay: text(r.careDay),
    careToday: count(r.careToday),
    pending
  };
}

/// The daily challenge block read back from the save.
function cleanDaily(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const text = (value) => (typeof value === 'string' ? value.slice(0, 24) : '');
  const progress = {};
  if (r.progress && typeof r.progress === 'object') {
    for (const [id, count] of Object.entries(r.progress)) {
      if (id.length <= 30 && Number.isFinite(count)) progress[id] = clamp(Math.round(count), 0, 99);
    }
  }
  return {
    day: text(r.day),
    progress,
    done: (Array.isArray(r.done) ? r.done : []).filter((id) => typeof id === 'string' && id.length <= 30).slice(0, 12),
    chest: r.chest === true,
    streak: clamp(Math.round(finiteOr(r.streak, 0)), 0, 9999),
    last: text(r.last)
  };
}

/// The Headball statistics block read back from the save.
const HEADBALL_MODES = ['easy', 'normal', 'hard', 'local', 'team'];

function cleanHeadball(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const count = (value) => Math.max(0, Math.min(999999, Math.round(finiteOr(value, 0))));
  const tally = (t) => ({ win: count(t?.win), loss: count(t?.loss), draw: count(t?.draw) });
  const best = r.best && typeof r.best === 'object'
    ? { gf: count(r.best.gf), ga: count(r.best.ga) }
    : null;
  return {
    win: count(r.win),
    loss: count(r.loss),
    draw: count(r.draw),
    goalsFor: count(r.goalsFor),
    goalsAgainst: count(r.goalsAgainst),
    best: best && best.gf > best.ga ? best : null,
    levels: {
      easy: tally(r.levels?.easy),
      normal: tally(r.levels?.normal),
      hard: tally(r.levels?.hard)
    },
    recent: (Array.isArray(r.recent) ? r.recent : [])
      .filter((m) => m && RESULTS.includes(m.result) && HEADBALL_MODES.includes(m.mode))
      .map((m) => ({
        result: m.result,
        mode: m.mode,
        gf: count(m.gf),
        ga: count(m.ga),
        at: Number.isFinite(new Date(m.at).getTime()) && Number.isFinite(m.at) ? m.at : Date.now()
      }))
      .slice(-10)
  };
}

function cleanPenalties(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const count = (value) => Math.max(0, Math.min(999999, Math.round(finiteOr(value, 0))));
  const tally = (t) => ({ win: count(t?.win), loss: count(t?.loss), draw: count(t?.draw) });
  return {
    win: count(r.win),
    loss: count(r.loss),
    draw: count(r.draw),
    goalsFor: count(r.goalsFor),
    goalsAgainst: count(r.goalsAgainst),
    levels: {
      easy: tally(r.levels?.easy),
      normal: tally(r.levels?.normal),
      hard: tally(r.levels?.hard)
    },
    recent: (Array.isArray(r.recent) ? r.recent : [])
      .filter((m) => m && RESULTS.includes(m.result) && ['easy', 'normal', 'hard'].includes(m.difficulty))
      .map((m) => ({
        result: m.result,
        difficulty: m.difficulty,
        gf: count(m.gf),
        ga: count(m.ga),
        at: Number.isFinite(new Date(m.at).getTime()) && Number.isFinite(m.at) ? m.at : Date.now()
      }))
      .slice(-10)
  };
}

function cleanFriend(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const code = typeof raw.code === 'string' ? raw.code.toUpperCase() : '';
  if (!CODE_PATTERN.test(code)) return null;
  const last = raw.lastGame;
  const lastGame = last && typeof last.game === 'string'
    ? {
        game: last.game,
        result: RESULTS.includes(last.result) ? last.result : null,
        at: finiteOr(last.at, Date.now())
      }
    : null;
  return {
    code,
    name: typeof raw.name === 'string' && raw.name ? raw.name.slice(0, 16) : 'دوست',
    char: CHARACTERS[raw.char] ? raw.char : 'ronaldo',
    level: clamp(Math.round(finiteOr(raw.level, 1)), 1, MAX_LEVEL),
    pro: raw.pro === true,
    lastGame
  };
}

// ---------------------------------------------------------------- levelling

/// XP one level costs. The first three levels come quickly so a new player
/// sees progress on the first day; after that a level is roughly a week of
/// looking after him properly.
export function xpForLevel(level) {
  if (level <= 0) return 1;
  if (level === 1) return 220;
  if (level === 2) return 320;
  if (level === 3) return 420;
  return 500 + (level - 3) * 12;
}

/// Total XP at which `level` begins.
function xpAtLevel(level) {
  let total = 0;
  for (let i = 1; i < level; i++) total += xpForLevel(i);
  return total;
}

export function levelInfo(xp = state.xp) {
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpAtLevel(level + 1)) level++;
  if (level >= MAX_LEVEL) {
    return { level: MAX_LEVEL, into: 1, need: 1, progress: 1 };
  }
  const base = xpAtLevel(level);
  const need = xpForLevel(level);
  const into = xp - base;
  return { level, into, need, progress: clamp(into / need, 0, 1) };
}

/// Adds XP and reports whether the kid grew a level.
export function addXp(amount) {
  const before = levelInfo().level;
  state.xp += Math.max(0, Math.round(amount));
  const after = levelInfo().level;
  const seasonRewards = [];

  for (const season of SEASONS) {
    if (season.end <= after && season.end > before && !state.completedSeasons.includes(season.id)) {
      state.completedSeasons.push(season.id);
      state.coins += season.reward.coins;
      seasonRewards.push(season);
    }
  }

  save();
  return { before, after, leveledUp: after > before, seasonRewards };
}

function localDayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/// A full night's sleep is the biggest daily growth reward, available once per local day.
export function claimDailySleepXp() {
  const today = localDayKey();
  if (state.sleepRewardDay === today) return null;
  state.sleepRewardDay = today;
  return addXp(50);
}

// --------------------------------------------------------------------- money

export function addCoins(amount) {
  state.coins = Math.max(0, state.coins + Math.round(amount));
  save();
}

/// Returns false and changes nothing when the player cannot afford it, so a
/// caller can never end up with a negative balance.
export function spendCoins(amount) {
  if (amount <= 0) return true;
  if (state.coins < amount) return false;
  state.coins -= Math.round(amount);
  save();
  return true;
}

// ---------------------------------------------------------------------- shop

export function ownsItem(id) {
  return state.owned.includes(id);
}

/// Buys an item and puts it on the kid straight away. Returns 'ok', 'owned',
/// 'poor' (not enough coins) or 'unknown'; nothing changes unless it is 'ok'.
export function buyItem(id) {
  const item = itemById(id);
  if (!item) return 'unknown';
  if (ownsItem(id)) return 'owned';
  if (!spendCoins(item.price)) return 'poor';
  state.owned.push(id);
  state.equipped[item.slot] = id;
  save();
  return 'ok';
}

/// Wears something already owned, or takes the slot back to the kid's own look
/// with `id` null. Returns false for anything not owned.
export function equipItem(slot, id) {
  if (!SLOTS.includes(slot)) return false;
  if (id === null) {
    state.equipped[slot] = null;
  } else {
    const item = itemById(id);
    if (!item || item.slot !== slot || !ownsItem(id)) return false;
    state.equipped[slot] = id;
  }
  save();
  return true;
}

export function currentOutfit() {
  return resolveOutfit(state.equipped);
}

// --------------------------------------------------------------------- stats

export function changeStat(name, delta) {
  const stats = state.stats;
  if (!(name in stats)) return;
  stats[name] = clamp(stats[name] + delta, 0, 100);
}

/// One night of looking after him badly is enough to notice, not to lose.
export function moodLabel() {
  const { hunger, clean, energy, happy } = state.stats;
  if (energy < 22) return 'خوابم میاد 😴';
  if (hunger < 30) return 'گشنمه 🍎';
  if (clean < 30) return 'کثیف شدم 🛁';
  if (happy < 35) return 'حوصله‌م سر رفته';
  if (happy > 80 && hunger > 60) return 'حالم خوبه 😄';
  return 'سلام! 👋';
}

/// Called once when the game opens: time kept passing while it was closed.
/// Capped so a month away does not bring him back starving.
export function applyElapsed(now = Date.now()) {
  const elapsed = clamp(now - finiteOr(state.lastSeen, now), 0, 12 * 3600 * 1000);
  state.lastSeen = now;
  if (elapsed < 60 * 1000) return 0;

  const hours = elapsed / 3600000;
  state.stats.hunger = clamp(state.stats.hunger - hours * (100 / 9), 0, 100);
  state.stats.clean = clamp(state.stats.clean - hours * (100 / 14), 0, 100);
  state.stats.energy = clamp(state.stats.energy + hours * (100 / 5), 0, 100);

  const average = (state.stats.hunger + state.stats.clean + state.stats.energy) / 3;
  state.stats.happy = clamp(
    state.stats.happy + (average - state.stats.happy) * clamp(hours / 6, 0, 1),
    0,
    100
  );
  return hours;
}

// ---------------------------------------------------------------------- save

export function save() {
  state.lastSeen = Date.now();
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch (error) {
    // A full or blocked store must never stop the game mid-frame.
  }
}

function adopt(saved) {
  if (!saved || typeof saved !== 'object') return false;
  state.version = 2;
  if (CHARACTERS[saved.char]) state.char = saved.char;
  if (typeof saved.name === 'string') state.name = saved.name;
  state.coins = Math.max(0, finiteOr(saved.coins, state.coins));
  state.stars = Math.max(0, finiteOr(saved.stars, 0));
  state.xp = Math.max(0, finiteOr(saved.xp, 0));
  state.dirt = clamp(finiteOr(saved.dirt, 1), 0, 4);
  // Sound defaults to on: a save from before the toggle has no field at all.
  // A save from before the audio rebuild (no soundVersion) is switched back on
  // once, because the old build could leave it stuck off.
  state.sound = saved.soundVersion === 2 ? saved.sound !== false : true;
  state.soundVersion = 2;
  state.started = saved.started === true;
  // Sessions played: a save from before this counter has no field, and that
  // player is not on their first session any more.
  state.sessionsPlayed = Number.isFinite(saved.sessionsPlayed)
    ? clamp(Math.round(saved.sessionsPlayed), 0, 999999)
    : 1;
  state.createdAt = finiteOr(saved.createdAt, Date.now());
  state.lastSeen = finiteOr(saved.lastSeen, Date.now());
  state.sleepRewardDay = typeof saved.sleepRewardDay === 'string' ? saved.sleepRewardDay : '';
  state.focusRewardDay = typeof saved.focusRewardDay === 'string' ? saved.focusRewardDay : '';
  state.completedSeasons = Array.isArray(saved.completedSeasons)
    ? [...new Set(saved.completedSeasons.filter((id) => SEASONS.some((season) => season.id === id)))]
    : [];
  state.myCode = typeof saved.myCode === 'string' && CODE_PATTERN.test(saved.myCode) ? saved.myCode : '';
  const seen = new Set();
  state.friends = (Array.isArray(saved.friends) ? saved.friends : [])
    .map(cleanFriend)
    .filter((friend) => friend && !seen.has(friend.code) && seen.add(friend.code));
  const team = saved.team;
  state.team = team && state.friends.some((friend) => friend.code === team.code)
    ? {
        code: team.code,
        mine: Math.max(0, Math.round(finiteOr(team.mine, 0))),
        theirs: Math.max(0, Math.round(finiteOr(team.theirs, 0))),
        draws: Math.max(0, Math.round(finiteOr(team.draws, 0)))
      }
    : null;
  state.club = cleanClub(saved.club);
  state.league = cleanLeague(saved.league);
  state.pro = saved.pro === true;
  state.daily = cleanDaily(saved.daily);
  state.medals = {};
  if (saved.medals && typeof saved.medals === 'object') {
    for (const id of MEDAL_IDS) {
      if (Number.isFinite(saved.medals[id])) state.medals[id] = saved.medals[id];
    }
  }
  const care = saved.care && typeof saved.care === 'object' ? saved.care : {};
  state.care = {
    last: typeof care.last === 'string' ? care.last.slice(0, 24) : '',
    streak: clamp(Math.round(finiteOr(care.streak, 0)), 0, 9999)
  };
  state.headball = cleanHeadball(saved.headball);
  state.penalties = cleanPenalties(saved.penalties);
  state.purchases = Array.isArray(saved.purchases)
    ? [...new Set(saved.purchases.filter((id) => typeof id === 'string' && PRODUCTS[id] && isOneTime(id)))]
    : [];
  if (state.pro && !state.purchases.includes('pro')) state.purchases.push('pro');
  state.grantedEntryIds = Array.isArray(saved.grantedEntryIds)
    ? [...new Set(saved.grantedEntryIds.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 80))]
    : [];
  const stats = saved.stats || {};
  state.stats.hunger = clamp(finiteOr(stats.hunger, 72), 0, 100);
  state.stats.clean = clamp(finiteOr(stats.clean, 66), 0, 100);
  state.stats.energy = clamp(finiteOr(stats.energy, 80), 0, 100);
  state.stats.happy = clamp(finiteOr(stats.happy, 78), 0, 100);
  const records = saved.records || {};
  state.records.slide = Number.isFinite(records.slide) ? records.slide : null;
  state.records.memory = Number.isFinite(records.memory) ? records.memory : null;

  // Shop: a save from before the shop has neither field, which simply means
  // nothing bought yet. Unknown ids (an item removed later) are dropped.
  state.owned = Array.isArray(saved.owned)
    ? [...new Set(saved.owned.filter((id) => typeof id === 'string' && itemById(id)))]
    : [];
  const worn = saved.equipped || {};
  for (const slot of SLOTS) {
    const id = worn[slot];
    const item = typeof id === 'string' ? itemById(id) : null;
    state.equipped[slot] = item && item.slot === slot && state.owned.includes(id) ? id : null;
  }
  return true;
}

/// Folds the previous build's save into the new one: coins, level and the name
/// the child gave his player are the things worth carrying across.
function migrateLegacy() {
  let raw = null;
  try {
    raw = localStorage.getItem(LEGACY_KEY);
  } catch (error) {
    return false;
  }
  if (!raw) return false;

  try {
    const old = JSON.parse(raw);
    const pet = old.pet || {};
    adopt({
      char: pet.char,
      started: true,
      name: pet.customName,
      coins: old.tokens,
      xp: pet.xp,
      dirt: pet.faceDirt,
      stats: {
        hunger: pet.hunger,
        clean: pet.clean,
        energy: pet.energy,
        happy: pet.happy
      }
    });
    return true;
  } catch (error) {
    return false;
  }
}

let loaded = false;

/// Reads the save on startup. A save from the old build is carried over once;
/// after that this build's own save is the only one that counts.
export function load() {
  if (loaded) return;
  loaded = true;

  let raw = null;
  try {
    raw = localStorage.getItem(SAVE_KEY);
  } catch (error) {
    raw = null;
  }

  let adopted = false;
  if (raw) {
    try {
      adopted = adopt(JSON.parse(raw));
    } catch (error) {
      adopted = false;
    }
  }
  if (!adopted) adopted = migrateLegacy();

  // One open of the game is one session, counted once at startup.
  state.sessionsPlayed += 1;
  applyElapsed();
  save();
}

export function setCharacter(key) {
  if (!CHARACTERS[key]) return;
  state.char = key;
  state.started = true;
  save();
}

export function setRecord(game, value) {
  if (!Number.isFinite(value)) return;
  const current = state.records[game];
  if (current === null || value < current) {
    state.records[game] = value;
    save();
  }
}

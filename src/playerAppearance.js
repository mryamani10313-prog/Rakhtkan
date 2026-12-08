import { MAX_LEVEL, SEASONS } from './progression.js';

export const GROWTH_STAGES = SEASONS.map((season, index) => ({
  start: season.start,
  end: season.end,
  index,
  name: ['کودکی', 'نونهالی', 'نوجوانی', 'جوانی', 'جوان حرفه‌ای'][index],
  gear: ['تمرینی', 'آکادمی', 'تیمی', 'رقابتی', 'قهرمانی'][index]
}));

export function growthAtLevel(level) {
  const safe = Math.min(MAX_LEVEL, Math.max(1, Math.round(level) || 1));
  const stage = GROWTH_STAGES.find(({ end }) => safe <= end);
  return {
    ...stage,
    level: safe,
    age: 7 + Math.floor((safe - 1) / 2),
    progress: (safe - 1) / (MAX_LEVEL - 1)
  };
}

const lerp = (from, to, amount) => from + (to - from) * amount;

const BUILD = {
  ronaldo: { leg: 2.10, torso: 1.31, shoulders: 1.24, depth: 1.13, head: 0.91 },
  messi: { leg: 1.91, torso: 1.23, shoulders: 1.13, depth: 1.06, head: 0.92 },
  dinho: { leg: 2.01, torso: 1.28, shoulders: 1.19, depth: 1.12, head: 0.95 }
};

export function playerProportions(look, amount) {
  const build = BUILD[look.identity];
  const hip = lerp(1.22, build.leg, amount);
  const torso = lerp(0.89, build.torso, amount);
  const shoulders = lerp(0.91, build.shoulders, amount);
  const headX = lerp(1.04, build.head, amount);
  const headY = lerp(1.02, 0.97, amount);
  const neck = hip + 1.13 * torso;

  return {
    hip, torso, shoulders, neck, headX, headY,
    depth: lerp(0.91, build.depth, amount),
    headDepth: lerp(1, 0.94, amount),
    legWidth: lerp(0.95, 1.11, amount),
    boot: lerp(0.84, 1.19, amount),
    ball: lerp(0.25, 0.37, amount),
    height: neck + headY * 1.57,
    width: Math.max(headX * 1.5, shoulders * 1.85)
  };
}

const HOME_GEAR = {
  ronaldo: {
    hair: ['quiff', 'crop', 'fade', 'fade', 'quiff'],
    kits: ['panel', 'diagonal', 'plain', 'chevron', 'panel'],
    boots: [0xf1ece2, 0x252a35, 0xf5c04e, 0xf5efe6, 0xcd394e],
    balls: [0x283240, 0xc52d46, 0x168268, 0x37394a, 0xe5b251]
  },
  messi: {
    hair: ['side', 'side', 'crop', 'side', 'fade'],
    kits: ['stripes', 'panel', 'stripes', 'diagonal', 'stripes'],
    boots: [0xf17750, 0x3b92bc, 0xf5ede0, 0x3673b5, 0xe6b349],
    balls: [0x4087b7, 0x2d70ae, 0x302f4b, 0x58a9cc, 0xe5b251]
  },
  dinho: {
    hair: ['dinho', 'dinho', 'dinho', 'dinho', 'dinho'],
    kits: ['plain', 'panel', 'chevron', 'diagonal', 'panel'],
    boots: [0x263144, 0xffce58, 0x2f9966, 0xf4f2e1, 0x345ab2],
    balls: [0x386d51, 0x299262, 0x234d9c, 0x2a8059, 0xe5b251]
  }
};

export function defaultEquipment(look, stage) {
  const { index } = stage;
  const styles = HOME_GEAR[look.identity];
  return {
    hair: { style: styles.hair[index], color: look.hair, signature: true },
    glasses: null,
    kit: {
      ...look,
      kitStyle: styles.kits[index],
      trim: index === 4 ? 0xffd884 : look.trim,
      edition: index
    },
    shoes: {
      color: styles.boots[index], trim: index === 4 ? 0xffe0a0 : look.accent,
      plate: index > 1 ? look.trim : 0xebeee5
    },
    ball: {
      base: [0xf9f3e7, 0xeaf1ef, 0xf4f8fa, 0xf1efe2, 0xfdf3d6][index],
      spot: styles.balls[index],
      pattern: ['classic', 'bands', 'stars', 'spots', 'stars'][index]
    }
  };
}

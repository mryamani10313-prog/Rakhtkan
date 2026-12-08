// The five chapters that shape the player's thirty-level journey.
export const SEASONS = [
  {
    id: 'alley', name: 'کوچه', start: 1, end: 6,
    rival: { name: 'رادین', title: 'دریبل‌زن کوچه' },
    training: { name: 'روپایی', short: 'روپایی', instruction: 'توپ را با ضربه‌های پیاپی نگه دار', reps: 20, seconds: 28, coins: 8, xp: 14 },
    reward: { coins: 60, label: 'پاداش فصل کوچه' },
    colors: { wall: 0xdcc8a8, floor: 0xb68d67, field: 0x4b955d, trim: 0x755338, locker: 0x79553c, door: 0x986d4b, accent: 0xe7ad48, shop: 0xf3e3c8 }
  },
  {
    id: 'academy', name: 'آکادمی', start: 7, end: 12,
    rival: { name: 'نیما', title: 'ستارهٔ آکادمی' },
    training: { name: 'دریبل مارپیچ', short: 'دریبل', instruction: 'با ضربه‌های کوتاه از بین مخروط‌ها رد شو', reps: 18, seconds: 25, coins: 10, xp: 16 },
    reward: { coins: 90, label: 'پاداش فصل آکادمی' },
    colors: { wall: 0xc4e1e0, floor: 0xc6a975, field: 0x3c8a62, trim: 0x27685b, locker: 0x2e7867, door: 0x3f9880, accent: 0xf1c64d, shop: 0xe3f1e9 }
  },
  {
    id: 'junior-team', name: 'تیم نونهالان', start: 13, end: 18,
    rival: { name: 'آرین', title: 'کاپیتان نونهالان' },
    training: { name: 'پاس‌کاری', short: 'پاس‌کاری', instruction: 'پاس‌های دقیق را پشت سر هم بفرست', reps: 16, seconds: 24, coins: 12, xp: 18 },
    reward: { coins: 120, label: 'پاداش تیم نونهالان' },
    colors: { wall: 0xbdd1e9, floor: 0xb89975, field: 0x39866c, trim: 0x355477, locker: 0x3d6697, door: 0x537eb0, accent: 0xf2c34e, shop: 0xe0ebfa }
  },
  {
    id: 'youth-team', name: 'تیم جوانان', start: 19, end: 24,
    rival: { name: 'سامان', title: 'مهاجم تیم جوانان' },
    training: { name: 'شوت دقیق', short: 'شوت', instruction: 'برای رسیدن به هدف، شوت‌های پیاپی بزن', reps: 14, seconds: 22, coins: 14, xp: 20 },
    reward: { coins: 160, label: 'پاداش تیم جوانان' },
    colors: { wall: 0xd4c4e5, floor: 0xb59a82, field: 0x3b8269, trim: 0x65477d, locker: 0x79569a, door: 0x936eb2, accent: 0xf3c64e, shop: 0xf0e5f8 }
  },
  {
    id: 'star', name: 'ستاره', start: 25, end: 30,
    rival: { name: 'آوا', title: 'ستارهٔ بزرگ فوتبال' },
    training: { name: 'ضربهٔ آزاد', short: 'ضربهٔ آزاد', instruction: 'ضربه‌های آزاد را با تمرکز پشت هم بزن', reps: 12, seconds: 20, coins: 18, xp: 24 },
    reward: { coins: 220, label: 'پاداش فصل ستاره‌ها' },
    colors: { wall: 0x304966, floor: 0x8c795d, field: 0x276b54, trim: 0x172c45, locker: 0x294564, door: 0x3c6386, accent: 0xf1c74f, shop: 0xdce8f2 }
  }
];

export const MAX_LEVEL = SEASONS[SEASONS.length - 1].end;

export function seasonAtLevel(level) {
  return SEASONS.find((season) => level >= season.start && level <= season.end) || SEASONS[SEASONS.length - 1];
}

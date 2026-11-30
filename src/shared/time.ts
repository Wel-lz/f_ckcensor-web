// Относительное время для popup.

const MIN = 60_000;

/** «только что», «5 мин назад», «3 ч назад», иначе дата. short — для списка: «сейчас», «5 мин», «3 ч». */
export function ago(ms: number, now: number, short = false): string {
  if (!ms) return 'ещё не было';
  const m = Math.floor((now - ms) / MIN);
  if (m < 1) return short ? 'сейчас' : 'только что';
  if (m < 60) return m + (short ? ' мин' : ' мин назад');
  const h = Math.floor(m / 60);
  if (h < 24) return h + (short ? ' ч' : ' ч назад');
  return new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

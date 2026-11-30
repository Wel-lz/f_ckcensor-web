// Иконка расширения: белая «звёздочка цензуры» (✱) на цветном круге. Цвет показывает состояние
// подмены (ADR-017). Рисуется кодом, без бинарных файлов в репозитории: сборка превращает результат
// в PNG (scripts/icons.mjs), а SW переключает готовые файлы по состоянию.

/** Состояние расширения для иконки и popup. */
export type ExtState = 'on' | 'off' | 'warn';

type Rgb = readonly [number, number, number];

/** Цвета круга: работает — зелёный, пауза — серый, проблема — янтарный. Не цвета Яндекса (ADR-002). */
export const ICON_COLORS: Record<ExtState, Rgb> = {
  on: [31, 157, 85],
  off: [134, 134, 139],
  warn: [222, 134, 18],
};

export const ICON_SIZES = [16, 32, 48, 128] as const;

/** Путь к готовой иконке в сборке. */
export const iconPath = (state: ExtState, size: number): string => `icons/${state}-${size}.png`;

/** Лучи звёздочки: углы (градусы), полудлина и полуширина в долях стороны. */
const RAYS = [90, 30, 150].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a), Math.sin(a)] as const;
});
const RAY_HALF_LENGTH = 0.27;
const RAY_HALF_WIDTH = 0.068;
/** Подвыборка на пиксель (SUPER × SUPER) — сглаживание краёв. */
const SUPER = 4;

function inRay(x: number, y: number): boolean {
  for (const [dx, dy] of RAYS) {
    // проекция на ось луча, зажатая в отрезок, — капсула со скруглёнными концами
    const t = Math.max(-RAY_HALF_LENGTH, Math.min(RAY_HALF_LENGTH, x * dx + y * dy));
    const px = x - t * dx;
    const py = y - t * dy;
    if (px * px + py * py <= RAY_HALF_WIDTH * RAY_HALF_WIDTH) return true;
  }
  return false;
}

/** RGBA (без предумножения альфы) size×size: круг цвета rgb, белая звёздочка в центре. */
export function drawIcon(size: number, rgb: Rgb): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  const n = SUPER * SUPER;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let disc = 0;
      let white = 0;
      for (let sy = 0; sy < SUPER; sy++) {
        for (let sx = 0; sx < SUPER; sx++) {
          // координаты от центра, сторона = 1
          const x = (px + (sx + 0.5) / SUPER) / size - 0.5;
          const y = (py + (sy + 0.5) / SUPER) / size - 0.5;
          if (x * x + y * y > 0.25) continue;
          disc++;
          if (inRay(x, y)) white++;
        }
      }
      const i = (py * size + px) * 4;
      if (!disc) continue;
      for (let c = 0; c < 3; c++) out[i + c] = Math.round((white * 255 + (disc - white) * (rgb[c] ?? 0)) / disc);
      out[i + 3] = Math.round((disc / n) * 255);
    }
  }
  return out;
}

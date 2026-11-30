// Подсказка на странице «не найдено» для удалённых релизов из базы (ADR-016).
//
// Прямую ссылку /track/<id> или /album/<id> удалённого релиза сервер Яндекса отдаёт как «не найдено»
// (SSR), и перехват в браузере этого не меняет. Внутри приложения такие релизы доступны (страница
// исполнителя), поэтому показываем плашку: что это за релиз и куда идти. Только DOM API, без HTML.

import type { Meta } from '../sw/list';

const BANNER_ID = 'fkc-web-notfound';
/** Текст страницы «не найдено» в вебе (снято владельцем 2026-11-30: «Ничего не нашлось»). */
const NOT_FOUND_RE = /Ничего не (нашлось|найдено)/;

interface ArtistRef {
  id: string;
  name: string;
}

interface Release {
  kind: 'трек' | 'альбом';
  title: string;
  artists: ArtistRef[];
}

/** Релиз из базы по адресу страницы: /track/<id>, /album/<id>/track/<id>, /album/<id>. */
export function releaseForPath(path: string, meta: Meta | undefined): Release | null {
  if (!meta) return null;
  const parts = path.split('/').filter(Boolean);
  const after = (seg: string) => {
    const i = parts.lastIndexOf(seg);
    return i >= 0 ? (parts[i + 1] ?? null) : null;
  };
  const artistsOf = (list: unknown): ArtistRef[] =>
    (Array.isArray(list) ? list : [])
      .map((a: unknown) => {
        const r = a as { id?: unknown; name?: unknown } | null;
        return r && (typeof r.id === 'string' || typeof r.id === 'number') && typeof r.name === 'string'
          ? { id: String(r.id), name: r.name }
          : null;
      })
      .filter((a): a is ArtistRef => a !== null && /^\d{1,15}$/.test(a.id));

  const trackId = after('track');
  if (trackId) {
    const t = meta.tracks[trackId];
    if (!t || typeof t.title !== 'string') return null;
    return { kind: 'трек', title: t.title, artists: artistsOf(t.artists) };
  }
  const albumId = after('album');
  if (albumId) {
    const a = meta.albums[albumId];
    if (!a || typeof a.title !== 'string') return null;
    const fc = (a.__fckCensor ?? {}) as { trackArtists?: unknown };
    const artists = artistsOf(a.artists);
    return { kind: 'альбом', title: a.title, artists: artists.length ? artists : artistsOf(fc.trackArtists) };
  }
  return null;
}

/** На странице показано «не найдено». Проверяем только на адресах релизов из базы, так что обход body дёшев. */
function pageIsNotFound(): boolean {
  return NOT_FOUND_RE.test(document.body?.textContent ?? '');
}

function render(rel: Release): HTMLElement {
  const box = document.createElement('div');
  box.id = BANNER_ID;
  box.setAttribute('role', 'status');
  box.style.cssText = [
    'position:fixed',
    'left:50%',
    'top:16px',
    'transform:translateX(-50%)',
    'z-index:2147483000',
    'max-width:min(560px,calc(100vw - 32px))',
    'padding:12px 40px 12px 16px',
    'border-radius:12px',
    'background:#1f1f1f',
    'color:#fff',
    'font:14px/1.4 system-ui,sans-serif',
    'box-shadow:0 4px 24px rgba(0,0,0,.4)',
  ].join(';');

  const head = document.createElement('div');
  head.style.fontWeight = '600';
  head.textContent = `«${rel.title}»${rel.artists.length ? ' — ' + rel.artists.map((a) => a.name).join(', ') : ''}`;
  box.appendChild(head);

  const text = document.createElement('div');
  text.style.opacity = '.85';
  text.style.marginTop = '4px';
  text.textContent =
    `Яндекс удалил этот ${rel.kind}, но он есть в базе F_ckCensor. ` +
    'По прямой ссылке веб-версия его не откроет — он доступен на странице исполнителя.';
  box.appendChild(text);

  if (rel.artists.length) {
    const links = document.createElement('div');
    links.style.marginTop = '8px';
    rel.artists.forEach((a, i) => {
      if (i) links.appendChild(document.createTextNode(' · '));
      const link = document.createElement('a');
      link.href = '/artist/' + encodeURIComponent(a.id);
      link.textContent = 'Открыть ' + a.name + ' →';
      link.style.color = '#ffcc00';
      links.appendChild(link);
    });
    box.appendChild(links);
  }

  const close = document.createElement('button');
  close.type = 'button';
  close.setAttribute('aria-label', 'Закрыть');
  close.textContent = '×';
  close.style.cssText =
    'position:absolute;top:6px;right:10px;background:none;border:0;color:inherit;font-size:20px;cursor:pointer';
  close.addEventListener('click', () => {
    dismissedPath = location.pathname;
    box.remove();
  });
  box.appendChild(close);
  return box;
}

let dismissedPath: string | null = null;

/** Проверить страницу и показать/убрать плашку. Вызывается по изменениям DOM и данных (с троттлингом). */
export function updateNotFoundBanner(meta: Meta | undefined, enabled: boolean): void {
  const existing = document.getElementById(BANNER_ID);
  const path = location.pathname;
  const rel = enabled && path !== dismissedPath ? releaseForPath(path, meta) : null;
  const show = !!rel && pageIsNotFound();
  if (!show) {
    existing?.remove();
    return;
  }
  if (existing?.dataset.path === path) return;
  existing?.remove();
  const box = render(rel);
  box.dataset.path = path;
  document.body.appendChild(box);
}

export function installNotFoundBanner(getState: () => { meta: Meta | undefined; enabled: boolean }): () => void {
  let timer: number | null = null;
  const schedule = () => {
    if (timer !== null) return;
    timer = window.setTimeout(() => {
      timer = null;
      const { meta, enabled } = getState();
      updateNotFoundBanner(meta, enabled);
    }, 400);
  };
  const start = () => {
    new MutationObserver((records) => {
      // свои изменения плашки не считаем
      if (records.every((r) => [...r.addedNodes, ...r.removedNodes].every((n) => (n as Element).id === BANNER_ID))) {
        return;
      }
      schedule();
    }).observe(document.body, { childList: true, subtree: true });
    schedule();
  };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
  return schedule;
}

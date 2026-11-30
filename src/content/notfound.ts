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

const KIND_TITLE: Record<Release['kind'], string> = {
  трек: 'Трек удалён из Яндекс Музыки',
  альбом: 'Альбом удалён из Яндекс Музыки',
};

/** Карточка в стиле страницы Яндекса: крупно, по центру блока «Ничего не нашлось», жёлтые кнопки. */
function render(rel: Release): HTMLElement {
  const card = document.createElement('div');
  card.id = BANNER_ID;
  card.setAttribute('role', 'status');
  card.style.cssText = [
    'box-sizing:border-box',
    'width:min(460px,calc(100vw - 32px))',
    'margin:0 auto 40px',
    'padding:28px 28px 24px',
    'border-radius:20px',
    'background:rgba(255,255,255,.07)',
    'color:#fff',
    'font-family:inherit',
    'text-align:center',
  ].join(';');

  const label = document.createElement('div');
  label.textContent = 'F_ckCensor';
  label.style.cssText = 'font-size:13px;letter-spacing:.04em;opacity:.55;margin-bottom:10px';
  card.appendChild(label);

  const head = document.createElement('div');
  head.textContent = KIND_TITLE[rel.kind];
  head.style.cssText = 'font-size:22px;font-weight:700;line-height:1.25';
  card.appendChild(head);

  const name = document.createElement('div');
  name.textContent =
    '«' + rel.title + '»' + (rel.artists.length ? ' · ' + rel.artists.map((a) => a.name).join(', ') : '');
  name.style.cssText = 'font-size:17px;font-weight:600;margin-top:10px';
  card.appendChild(name);

  const text = document.createElement('div');
  text.textContent = rel.artists.length
    ? 'Он есть в базе F_ckCensor. Послушать можно на странице исполнителя — там он вернулся в список.'
    : 'Он есть в базе F_ckCensor, но по прямой ссылке веб-версия его не откроет.';
  text.style.cssText = 'font-size:15px;line-height:1.4;opacity:.7;margin-top:8px';
  card.appendChild(text);

  if (rel.artists.length) {
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:20px';
    for (const a of rel.artists) {
      const link = document.createElement('a');
      link.href = '/artist/' + encodeURIComponent(a.id);
      link.textContent = 'Открыть: ' + a.name;
      link.style.cssText = [
        'display:inline-flex',
        'align-items:center',
        'height:44px',
        'padding:0 22px',
        'border-radius:22px',
        'background:#ffdb4d',
        'color:#000',
        'font-size:15px',
        'font-weight:600',
        'text-decoration:none',
      ].join(';');
      actions.appendChild(link);
    }
    card.appendChild(actions);
  }
  return card;
}

/** Блок «Ничего не нашлось»: родитель заголовка с этим текстом (карточка встаёт в его начало). */
function notFoundBlock(): HTMLElement | null {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (NOT_FOUND_RE.test(n.nodeValue ?? '')) {
      const heading = n.parentElement;
      if (heading && !heading.closest('#' + BANNER_ID)) return heading.parentElement;
    }
  }
  return null;
}

/** Проверить страницу и показать/убрать карточку. Вызывается по изменениям DOM и данных (с троттлингом). */
export function updateNotFoundBanner(meta: Meta | undefined, enabled: boolean): void {
  const existing = document.getElementById(BANNER_ID);
  const path = location.pathname;
  const rel = enabled ? releaseForPath(path, meta) : null;
  const block = rel && pageIsNotFound() ? notFoundBlock() : null;
  if (!rel || !block) {
    existing?.remove();
    return;
  }
  if (existing?.dataset.path === path && existing.parentElement === block) return;
  existing?.remove();
  const card = render(rel);
  card.dataset.path = path;
  block.insertBefore(card, block.firstChild);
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

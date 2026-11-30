// Обложки с raw.githubusercontent.com при строгой CSP (ADR-015).
//
// Интерфейс Яндекса сам ставит <img src="https://raw.githubusercontent.com/…"> из coverUri базы,
// а img-src страницы GitHub не пускает. Перехватываем установку src/srcset у <img> (свойства и
// setAttribute): GitHub-адрес сразу заменяем прозрачной заглушкой — браузер не пробует его грузить
// и не шлёт отчёт о нарушении CSP, — а саму картинку скачиваем через мост и ставим как blob:.

import { isAllowedFetchUrl } from '../shared/protocol';

export type ImageFetcher = (url: string) => Promise<{ status: number; contentType: string; body: ArrayBuffer }>;

const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const CACHE_MAX = 200;
/** Атрибут с исходным адресом: и для диагностики, и чтобы поздний ответ не перезаписал новую картинку. */
const ORIGIN_ATTR = 'data-fkc-src';

function imageType(contentType: string, url: string): string {
  if (contentType.startsWith('image/')) return contentType;
  const ext = /\.(png|jpe?g|webp|gif|avif)(?:$|[?#])/i.exec(url)?.[1]?.toLowerCase();
  return ext === 'jpg' ? 'image/jpeg' : ext ? `image/${ext}` : 'image/png';
}

/** Первый адрес GitHub из srcset ("url 1x, url 2x"). */
function fromSrcset(srcset: string): string | null {
  for (const part of srcset.split(',')) {
    const url = part.trim().split(/\s+/)[0] ?? '';
    if (isAllowedFetchUrl(url)) return url;
  }
  return null;
}

export function installCovers(fetchImage: ImageFetcher): void {
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  const srcsetDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'srcset');
  const origSetAttribute = Element.prototype.setAttribute;
  if (!srcDesc?.set || !srcDesc.get || !srcsetDesc?.set || !srcsetDesc.get) return;
  const setSrc = srcDesc.set;
  const setSrcset = srcsetDesc.set;

  const cache = new Map<string, Promise<string>>();
  /** Уже скачанные: адрес GitHub → blob: (для синхронной подстановки в обложку медиа-виджета). */
  const ready = new Map<string, string>();
  function resolve(url: string): Promise<string> {
    let p = cache.get(url);
    if (!p) {
      p = fetchImage(url).then((f) => {
        if (f.status >= 400) throw new Error('HTTP ' + f.status);
        const blobUrl = URL.createObjectURL(new Blob([f.body], { type: imageType(f.contentType, url) }));
        if (cache.get(url) === p) ready.set(url, blobUrl);
        return blobUrl;
      });
      p.catch(() => cache.delete(url)); // ошибку не кэшируем: повтор при следующем показе
      cache.set(url, p);
      while (cache.size > CACHE_MAX) {
        const [oldUrl, oldP] = cache.entries().next().value as [string, Promise<string>];
        cache.delete(oldUrl);
        ready.delete(oldUrl);
        void oldP.then(
          (b) => URL.revokeObjectURL(b),
          () => {},
        );
      }
    }
    return p;
  }

  installMediaArtwork(resolve, (url) => ready.get(url));

  /** Подменить картинку: сейчас — заглушка, после загрузки — blob:. */
  function redirect(img: HTMLImageElement, url: string): void {
    origSetAttribute.call(img, ORIGIN_ATTR, url);
    setSrcset.call(img, '');
    setSrc.call(img, PLACEHOLDER);
    resolve(url).then(
      (blobUrl) => {
        if (img.getAttribute(ORIGIN_ATTR) === url) setSrc.call(img, blobUrl);
      },
      (e: unknown) => console.warn('[F_ckCensor Web] обложка не скачалась:', e instanceof Error ? e.message : e),
    );
  }

  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...srcDesc,
    set(this: HTMLImageElement, v: unknown) {
      const url = String(v);
      if (isAllowedFetchUrl(url)) redirect(this, url);
      else {
        this.removeAttribute(ORIGIN_ATTR);
        setSrc.call(this, v);
      }
    },
  });

  Object.defineProperty(HTMLImageElement.prototype, 'srcset', {
    ...srcsetDesc,
    set(this: HTMLImageElement, v: unknown) {
      const url = fromSrcset(String(v));
      if (url) redirect(this, url);
      else setSrcset.call(this, v);
    },
  });

  // Запасной путь: <img>, созданные парсером HTML (SSR) или через innerHTML страницы, минуют сеттеры
  const sweep = (root: ParentNode) => {
    root.querySelectorAll('img[src^="https://raw.githubusercontent.com/"]').forEach((img) => {
      const url = img.getAttribute('src') ?? '';
      if (isAllowedFetchUrl(url)) redirect(img as HTMLImageElement, url);
    });
  };
  new MutationObserver((records) => {
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (n instanceof HTMLImageElement) {
          const url = n.getAttribute('src') ?? '';
          if (isAllowedFetchUrl(url)) redirect(n, url);
        } else if (n instanceof Element && n.querySelector('img')) sweep(n);
      }
    }
  }).observe(document, { childList: true, subtree: true });

  Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
    if (this instanceof HTMLImageElement) {
      const n = String(name).toLowerCase();
      if (n === 'src' && isAllowedFetchUrl(String(value))) return redirect(this, String(value));
      if (n === 'srcset') {
        const url = fromSrcset(String(value));
        if (url) return redirect(this, url);
      }
    }
    return origSetAttribute.call(this, name, value);
  };
}

/**
 * Обложка медиа-виджета (системное «Сейчас играет»): приложение кладёт адрес из coverUri базы в
 * navigator.mediaSession.metadata.artwork, браузер скачивает его сам и упирается в img-src страницы
 * (smoke 5.14). GitHub-адрес до браузера не доходит: в artwork сразу blob: (если картинка уже скачана)
 * или ничего, а после загрузки через мост — blob:. Перехватываем и установку metadata (artwork из
 * конструктора MediaMetadata), и metadata.artwork = ….
 */
function installMediaArtwork(
  resolve: (url: string) => Promise<string>,
  ready: (url: string) => string | undefined,
): void {
  if (typeof MediaMetadata === 'undefined' || typeof MediaSession === 'undefined') return;
  const artworkDesc = Object.getOwnPropertyDescriptor(MediaMetadata.prototype, 'artwork');
  const metadataDesc = Object.getOwnPropertyDescriptor(MediaSession.prototype, 'metadata');
  if (!artworkDesc?.get || !artworkDesc.set || !metadataDesc?.set) return;
  const getArtwork = artworkDesc.get;
  const setArtwork = artworkDesc.set;
  const setMetadata = metadataDesc.set;

  /** Исходный список, каким его задало приложение: по нему пересобираем artwork, когда blob: готов. */
  const wanted = new WeakMap<MediaMetadata, readonly MediaImage[]>();

  /** Копия списка: GitHub-адреса — на готовый blob:, иначе картинка пока выпадает (и ждёт загрузки). */
  function rewrite(list: readonly MediaImage[]): { safe: MediaImage[]; pending: string[] } {
    const safe: MediaImage[] = [];
    const pending: string[] = [];
    for (const img of list) {
      const src = String(img.src);
      if (!isAllowedFetchUrl(src)) safe.push(img);
      else {
        const blobUrl = ready(src);
        if (blobUrl) safe.push({ ...img, src: blobUrl });
        else if (!pending.includes(src)) pending.push(src);
      }
    }
    return { safe, pending };
  }

  /** Поставить безопасный artwork; если чего-то не хватает — дозагрузить и пересобрать, пока список тот же. */
  function apply(md: MediaMetadata, list: readonly MediaImage[]): void {
    wanted.set(md, list);
    const { safe, pending } = rewrite(list);
    setArtwork.call(md, safe);
    if (!pending.length) return;
    void Promise.allSettled(pending.map(resolve)).then(() => {
      // приложение успело задать другой artwork — он уже обработан своим вызовом apply
      if (wanted.get(md) === list) setArtwork.call(md, rewrite(list).safe);
    });
  }

  const hasGithub = (list: readonly MediaImage[]) => list.some((img) => isAllowedFetchUrl(String(img.src)));

  Object.defineProperty(MediaMetadata.prototype, 'artwork', {
    ...artworkDesc,
    set(this: MediaMetadata, v: readonly MediaImage[]) {
      const list = Array.isArray(v) ? v : [];
      if (hasGithub(list)) apply(this, list);
      else {
        wanted.delete(this);
        setArtwork.call(this, v as MediaImage[]);
      }
    },
  });

  Object.defineProperty(MediaSession.prototype, 'metadata', {
    ...metadataDesc,
    set(this: MediaSession, md: MediaMetadata | null) {
      // artwork из конструктора: метаданные ещё не в сессии, браузер их пока не грузит
      if (md instanceof MediaMetadata && !wanted.has(md)) {
        const list = getArtwork.call(md) as readonly MediaImage[];
        if (hasGithub(list)) apply(md, list);
      }
      setMetadata.call(this, md);
    },
  });
}

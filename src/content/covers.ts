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
  function resolve(url: string): Promise<string> {
    let p = cache.get(url);
    if (!p) {
      p = fetchImage(url).then((f) => {
        if (f.status >= 400) throw new Error('HTTP ' + f.status);
        return URL.createObjectURL(new Blob([f.body], { type: imageType(f.contentType, url) }));
      });
      p.catch(() => cache.delete(url)); // ошибку не кэшируем: повтор при следующем показе
      cache.set(url, p);
      while (cache.size > CACHE_MAX) {
        const [oldUrl, oldP] = cache.entries().next().value as [string, Promise<string>];
        cache.delete(oldUrl);
        void oldP.then(
          (b) => URL.revokeObjectURL(b),
          () => {},
        );
      }
    }
    return p;
  }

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

// Все сетевые адреса и origin-ы расширения — только здесь (IDEA.md 11.4).

/** Страницы, куда внедряются content scripts (ADR-013: в MVP только .ru). */
export const PAGE_MATCHES = ['https://music.yandex.ru/*'] as const;

/** Origin страницы Яндекс Музыки. */
export const PAGE_ORIGIN = 'https://music.yandex.ru';

/** API веб-клиента (ADR-007): авторизация по cookie, credentials:'include' — только сюда. */
export const YANDEX_API_PREFIX = 'https://api.music.yandex.ru/';

/** База замен (IDEA.md, раздел 2). */
export const LIST_URL = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json';

/** Хосты, с которых SW разрешено скачивать данные и медиа (ADR-006, ADR-013). */
export const FETCH_ALLOWED_HOSTS = ['raw.githubusercontent.com', 'api.github.com'] as const;

/** host_permissions манифеста (ADR-013). Тест сверяет манифест с этим списком. */
export const HOST_PERMISSIONS = ['https://raw.githubusercontent.com/*', 'https://api.github.com/*'] as const;

/** Как часто SW перезагружает базу (минуты; SYNC_MS апстрима). */
export const SYNC_MINUTES = 10;

/** Как часто перепроверять хранилище после ошибки (минуты; RECHECK_MS апстрима). */
export const RECHECK_MINUTES = 1;

/** Предел размера файла, который мост скачивает для страницы (байты). */
export const FETCH_MAX_BYTES = 64 * 1024 * 1024;

/** Таймаут скачивания через мост (мс). */
export const FETCH_TIMEOUT_MS = 60_000;

/** Сколько скачанных замен держать в памяти вкладки как blob: (остальные освобождаются). */
export const MEDIA_CACHE_MAX = 12;

/** Как часто забирать события из renderer (__fkcTake), мс — APP_SYNC_MS апстрима. */
export const TAKE_INTERVAL_MS = 2000;

/**
 * ID расширения в Firefox (ADR-020): нужен для chrome.storage в MV3 и подписи на AMO. После первой подписи не
 * меняется — иначе Firefox сочтёт новую версию другим расширением.
 */
export const GECKO_ID = 'f_ckcensor-web@wel-lz.github.io';

/** С какой версии Firefox работает расширение: world MAIN — с 128, data_collection_permissions — с 140 (ESR). */
export const FIREFOX_MIN_VERSION = '140.0';

/** permissions манифеста (ADR-013). */
export const PERMISSIONS = ['storage', 'alarms'] as const;

/**
 * Холодная загрузка (ADR-014): сколько самое большее придерживать запросы страницы к API, пока мост не
 * прислал базу и состояние (мс). Обычно база приходит раньше первых запросов, и задержки нет совсем.
 */
export const START_GATE_MS = 1500;

/**
 * Хосты очередей жалоб апстрима (Supabase). Жалобы выключены (ADR-008, патч 007); page-shim вдобавок
 * отклоняет любые запросы страницы к этим хостам, даже если в новой версии апстрима появится другой путь.
 */
export const BLOCKED_HOST_SUFFIXES = ['.supabase.co'] as const;

/** Оригинальный проект (атрибуция в popup, IDEA.md 8). */
export const UPSTREAM_URL = 'https://github.com/S4YN3X/F_ckCensor';

/** Сколько последних замен показывает popup. */
export const POPUP_HISTORY_SHOWN = 8;

/**
 * Лайки вне каталога (ADR-018): сколько page-shim накладывает свою отправленную операцию поверх списка
 * из хранилища, пока не увидит её там (мс). Обычно подтверждение приходит через доли секунды.
 */
export const LIKE_ACK_MS = 30_000;

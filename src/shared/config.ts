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

/** permissions манифеста (ADR-013). */
export const PERMISSIONS = ['storage', 'alarms'] as const;

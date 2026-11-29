// Тонкая обёртка над API расширений: в Firefox есть `browser.*` (промисы), в Chromium — `chrome.*`.
// Весь наш код обращается к API только через `ext`, чтобы Firefox добавился без переписывания (ADR-004).

type ExtApi = typeof chrome;

export const ext: ExtApi = (globalThis as { browser?: ExtApi }).browser ?? chrome;

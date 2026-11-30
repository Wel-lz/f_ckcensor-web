// Имитация нужного нам кусочка music.yandex.ru (IDEA.md 10.3):
// • Next.js-рантайм webpackChunk_N_E с модулем, в исходнике которого есть "resources/v2/file-info",
//   и классом ресурса с getFileInfo / getFileInfoBatch (как модуль 72882 в вебе);
// • запрос приложения к API с заголовками клиента и credentials: 'include'.
// Файл не форматируется Prettier: строка "resources/v2/file-info" должна остаться в двойных кавычках.
(function () {
  'use strict';

  var modules = {
    72882: function (module, exports) {
      class FileInfoResource {
        async getFileInfo(params) {
          var path = "resources/v2/file-info";
          window.__mockCalls.push({ path: path, trackId: String(params.trackId) });
          return {
            responseTime: 1,
            url: 'https://api.music.yandex.ru/' + path,
            downloadInfo: {
              trackId: String(params.trackId),
              quality: params.quality || 'nq',
              codec: 'aac-mp4',
              bitrate: 192,
              transport: 'encraw',
              key: 'mock-secret-key',
              urls: ['https://strm.example.invalid/original/' + params.trackId],
            },
          };
        }

        async getFileInfoBatch(params) {
          var ids = String(params.trackIds).split(',');
          return {
            downloadInfos: ids.map(function (id) {
              return {
                trackId: id,
                codec: 'aac-mp4',
                transport: 'encraw',
                key: 'mock-secret-key',
                urls: ['https://strm.example.invalid/original/' + id],
              };
            }),
          };
        }
      }
      exports.K = FileInfoResource;
    },
  };

  var cache = {};
  function req(id) {
    if (cache[id]) return cache[id].exports;
    var m = { exports: {} };
    cache[id] = m;
    modules[id](m, m.exports, req);
    return m.exports;
  }
  req.m = modules;

  // Как в webpack: push() чанка с runtime-функцией вызывает её с require
  var chunks = (window.webpackChunk_N_E = window.webpackChunk_N_E || []);
  chunks.push = function (chunk) {
    if (chunk && typeof chunk[2] === 'function') chunk[2](req);
    return Array.prototype.push.call(this, chunk);
  };

  window.__mockCalls = [];
  window.__mockApp = { Resource: req('72882').K };

  // Запрос приложения к API: так renderer узнаёт заголовки клиента (патч 002)
  fetch('https://api.music.yandex.ru/account/about', {
    credentials: 'include',
    headers: { 'x-yandex-music-client': 'FAKE-CLIENT/1.0', 'x-yandex-music-multi-auth-user-id': '42' },
  }).catch(function () {});

  // Холодная загрузка (ADR-014): ?cold=<путь API> — приложение запрашивает API сразу при старте,
  // не дожидаясь расширения, и читает ответ через clone(), как веб-клиент
  var cold = new URLSearchParams(location.search).get('cold');
  if (cold) {
    window.__coldResult = fetch('https://api.music.yandex.ru/' + cold, {
      credentials: 'include',
      headers: { 'x-yandex-music-without-invocation-info': '1' },
    })
      .then(function (r) {
        var copy = r.clone();
        return copy.json().then(function (body) {
          return { status: r.status, body: body, t: performance.now() };
        });
      })
      .catch(function (e) {
        return { status: 0, error: String(e), t: performance.now() };
      });
  }
})();

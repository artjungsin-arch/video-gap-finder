/* AI 음성 인식(실험 기능): 말소리 구간을 묶어 Whisper 작업자에게 보내고, 시간이 붙은 받아 적기 결과를 모읍니다. */
(function (VG) {
  'use strict';

  var worker = null;
  var ready = null;
  var seq = 0;
  var pending = {};
  var onDownload = null;

  function getWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('js/asr-worker.js', location.href), { type: 'module' });
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.type === 'download' && onDownload) onDownload(m);
      if (m.type === 'result' || m.type === 'error') {
        var p = pending[m.id];
        if (!p) return;
        delete pending[m.id];
        if (m.type === 'result') p.resolve(m); else p.reject(new Error(m.message));
      }
    };
    return worker;
  }

  /** 모델 준비 (처음 한 번 내려받음) */
  function load(hooks) {
    if (ready) return ready;
    if (location.protocol === 'file:') {
      return Promise.reject(new Error('AI 음성 인식은 웹 주소로 열었을 때만 쓸 수 있습니다.'));
    }
    onDownload = hooks && hooks.onDownload;
    var w = getWorker();
    ready = new Promise(function (resolve, reject) {
      function handler(e) {
        if (e.data.type === 'ready') { w.removeEventListener('message', handler); resolve(e.data.model); }
        if (e.data.type === 'error' && e.data.id === undefined) {
          w.removeEventListener('message', handler);
          ready = null;
          reject(new Error('AI 음성 인식 모델을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
        }
      }
      w.addEventListener('message', handler);
      w.onerror = function () {
        ready = null;
        reject(new Error('AI 음성 인식을 시작하지 못했습니다. 최신 크롬이나 엣지에서 다시 시도해 주세요.'));
      };
      w.postMessage({ type: 'load' });
    });
    return ready;
  }

  function run(audio) {
    var id = ++seq;
    return new Promise(function (resolve, reject) {
      pending[id] = { resolve: resolve, reject: reject };
      getWorker().postMessage({ type: 'run', id: id, audio: audio });
    });
  }

  /**
   * 말소리 구간을 25초 이하 묶음으로 나눕니다. 1.5초 넘게 쉬면 새 묶음을 시작합니다.
   * 묶음 경계가 쉬는 곳이라 말이 중간에 잘리지 않습니다.
   */
  function groups(segments, duration) {
    var out = [];
    var cur = null;
    segments.forEach(function (s) {
      if (cur && (s.start - cur.end > 1.5 || s.end - cur.start > 25)) { out.push(cur); cur = null; }
      if (!cur) cur = { start: s.start, end: s.end };
      else cur.end = Math.max(cur.end, s.end);
    });
    if (cur) out.push(cur);
    return out.map(function (g) {
      return { start: Math.max(0, g.start - 0.3), end: Math.min(duration, g.end + 0.3) };
    });
  }

  /**
   * raw: 16kHz 모노 소리, segments: 말소리 구간
   * 돌려주는 값: [{ start, end, text }] (영상 기준 시간)
   */
  function transcribe(raw, segments, duration, hooks) {
    hooks = hooks || {};
    var rate = VG.audio.RATE;
    var list = groups(segments, duration);
    var chunks = [];
    return load(hooks).then(function () {
      var started = Date.now();
      function step(i) {
        if (hooks.isCancelled && hooks.isCancelled()) return Promise.reject(new Error('cancelled'));
        if (i >= list.length) return Promise.resolve(chunks);
        var g = list[i];
        var audio = raw.slice(Math.floor(g.start * rate), Math.ceil(g.end * rate));
        return run(audio).then(function (res) {
          (res.chunks.length ? res.chunks : [{ timestamp: [0, g.end - g.start], text: res.text }]).forEach(function (c) {
            var a = c.timestamp && c.timestamp[0] != null ? c.timestamp[0] : 0;
            var b = c.timestamp && c.timestamp[1] != null ? c.timestamp[1] : g.end - g.start;
            var text = (c.text || '').trim();
            if (text) chunks.push({ start: g.start + a, end: Math.min(g.end, g.start + b), text: text });
          });
          if (hooks.onProgress) {
            var per = (Date.now() - started) / 1000 / (i + 1);
            hooks.onProgress(i + 1, list.length, Math.round(per * (list.length - i - 1)));
          }
          return step(i + 1);
        });
      }
      return step(0);
    });
  }

  VG.asr = { transcribe: transcribe, load: load, groups: groups };
})(window.VG = window.VG || {});

/* 말소리 구간 찾기: 영상의 소리를 브라우저에서 읽어 말소리(음성 대역) 크기로 구간을 나눕니다. */
(function (VG) {
  'use strict';

  var RATE = 16000;
  var FRAME = 0.02; // 20ms

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    var idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
    return sorted[idx];
  }

  /**
   * File → 16kHz 모노.
   * samples: 음성 대역(250–3500Hz)만 남긴 소리 (말소리 구간 찾기용)
   * raw: 거르지 않은 소리 (AI 음성 인식용)
   */
  function decodeSpeechBand(file) {
    return file.arrayBuffer().then(function (buf) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      var ctx = new Ctx();
      return ctx.decodeAudioData(buf).then(function (decoded) {
        ctx.close();
        var length = Math.ceil(decoded.duration * RATE);
        var mono = new OfflineAudioContext(1, length, RATE);
        var src0 = mono.createBufferSource();
        src0.buffer = decoded;
        src0.connect(mono.destination);
        src0.start();
        return mono.startRendering().then(function (monoBuf) {
          var off = new OfflineAudioContext(1, length, RATE);
          var src = off.createBufferSource();
          src.buffer = monoBuf;
          var hp = off.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 250;
          var lp = off.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3500;
          src.connect(hp); hp.connect(lp); lp.connect(off.destination);
          src.start();
          return off.startRendering().then(function (rendered) {
            return { samples: rendered.getChannelData(0), raw: monoBuf.getChannelData(0), duration: decoded.duration };
          });
        });
      }, function () {
        ctx.close();
        throw new Error('영상에서 소리를 읽을 수 없습니다. 소리가 없는 영상이거나 브라우저가 지원하지 않는 소리 형식입니다.');
      });
    });
  }

  var SENS = { sensitive: 0.25, normal: 0.35, relaxed: 0.45 };

  /**
   * 말소리 구간 [{start, end, musicLike}] 을 찾습니다.
   * - 프레임별 음성 대역 에너지(dB)를 구하고, 잡음 바닥과 최댓값 사이 문턱으로 나눕니다.
   * - 0.35초보다 짧은 쉼은 이어 붙이고, 0.25초보다 짧은 소리는 버립니다.
   * - 4초 넘게 크기 변화 없이 이어지는 소리는 배경음악일 수 있어 musicLike 로 표시합니다.
   */
  function detectSpeech(samples, duration, sensitivity) {
    var frameLen = Math.round(RATE * FRAME);
    var n = Math.floor(samples.length / frameLen);
    var db = new Float32Array(n);
    for (var f = 0; f < n; f++) {
      var sum = 0, off = f * frameLen;
      for (var k = 0; k < frameLen; k++) { var v = samples[off + k]; sum += v * v; }
      db[f] = 10 * Math.log10(sum / frameLen + 1e-12);
    }
    var sorted = Array.prototype.slice.call(db).sort(function (a, b) { return a - b; });
    var floor = percentile(sorted, 0.1);
    var peak = percentile(sorted, 0.98);
    var ratio = SENS[sensitivity] || SENS.normal;
    var threshold = Math.max(floor + Math.max(8, (peak - floor) * ratio), -55);
    var stats = { floor: floor, peak: peak, threshold: threshold };
    if (peak < -55 || peak - floor < 6) return { segments: [], stats: stats, db: db };

    var segs = [];
    var cur = null;
    for (var i = 0; i < n; i++) {
      var on = db[i] >= threshold;
      if (on && !cur) cur = { s: i, e: i };
      else if (on && cur) cur.e = i;
      else if (!on && cur && (i - cur.e) * FRAME > 0.35) { segs.push(cur); cur = null; }
    }
    if (cur) segs.push(cur);

    var out = [];
    segs.forEach(function (sg) {
      var start = sg.s * FRAME;
      var end = Math.min(duration, (sg.e + 1) * FRAME);
      if (end - start < 0.25) return;
      var musicLike = false;
      if (end - start > 4) {
        // 말소리는 음절마다 크기가 크게 오르내리고, 음악은 비교적 고르게 이어집니다.
        var vals = [];
        for (var j = sg.s; j <= sg.e; j++) vals.push(db[j]);
        var mean = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
        var varc = vals.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / vals.length;
        var below = vals.filter(function (x) { return x < threshold + 3; }).length / vals.length;
        musicLike = Math.sqrt(varc) < 4 && below < 0.12;
      }
      out.push({ start: start, end: end, musicLike: musicLike });
    });
    return { segments: out, stats: stats, db: db };
  }

  /** 말소리가 없는 빈 시간 [{start, end}] */
  function silences(segments, duration, minLen) {
    var out = [];
    var t = 0;
    segments.forEach(function (s) {
      if (s.start - t >= minLen) out.push({ start: t, end: s.start });
      t = Math.max(t, s.end);
    });
    if (duration - t >= minLen) out.push({ start: t, end: duration });
    return out;
  }

  VG.audio = { decodeSpeechBand: decodeSpeechBand, detectSpeech: detectSpeech, silences: silences, FRAME: FRAME, RATE: RATE };
})(window.VG = window.VG || {});

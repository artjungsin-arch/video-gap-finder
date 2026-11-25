/* 화면 글자 읽기: 영상을 일정 간격으로 캡처해 Tesseract.js 로 글자를 인식합니다. 모두 브라우저 안에서 처리합니다. */
(function (VG) {
  'use strict';

  var worker = null;

  function loadWorker(onStatus) {
    if (worker) return Promise.resolve(worker);
    if (!window.Tesseract) {
      return Promise.reject(new Error('글자 인식 엔진을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
    }
    onStatus && onStatus('글자 인식 엔진과 한국어 데이터를 내려받는 중입니다. 처음 한 번만 걸립니다.');
    return window.Tesseract.createWorker('kor+eng', 1).then(function (w) {
      worker = w;
      return w;
    }, function () {
      throw new Error('글자 인식 엔진을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
    });
  }

  function waitEvent(el, name, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { cleanup(); reject(new Error('timeout')); }, timeoutMs || 8000);
      function ok() { cleanup(); resolve(); }
      function bad() { cleanup(); reject(new Error('error')); }
      function cleanup() { clearTimeout(timer); el.removeEventListener(name, ok); el.removeEventListener('error', bad); }
      el.addEventListener(name, ok);
      el.addEventListener('error', bad);
    });
  }

  var SIG_W = 160, SIG_H = 90;

  function signature(ctx, w, h) {
    // 160×90 회색조 축소본으로 장면 변화를 비교합니다. 글자만 바뀐 화면도 구분할 수 있는 크기입니다.
    var small = document.createElement('canvas');
    small.width = SIG_W; small.height = SIG_H;
    var sctx = small.getContext('2d');
    sctx.drawImage(ctx.canvas, 0, 0, w, h, 0, 0, SIG_W, SIG_H);
    var d = sctx.getImageData(0, 0, SIG_W, SIG_H).data;
    var out = new Uint8Array(SIG_W * SIG_H);
    for (var i = 0; i < out.length; i++) out[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) | 0;
    return out;
  }

  /** 눈에 띄게 바뀐 화소의 비율 (압축 잡음은 무시) */
  function sigDiff(a, b) {
    if (!a || !b) return 1;
    var changed = 0;
    for (var i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 28) changed++;
    return changed / a.length;
  }

  /** 원하는 시간의 화면으로 이동합니다. */
  function seekTo(video, time) {
    video.currentTime = time;
    return waitEvent(video, 'seeked', 8000);
  }

  /**
   * 찾아가기(seek)가 안 되는 영상(브라우저로 녹화한 WebM 등)은 소리 없이 빠르게 재생하다가
   * 원하는 시간에 멈춥니다.
   */
  function playTo(video, time) {
    return new Promise(function (resolve) {
      if (video.currentTime >= time || video.ended) { resolve(); return; }
      var finished = false;
      var timer = setTimeout(finish, 20000);
      function finish() {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        video.pause();
        video.removeEventListener('timeupdate', check);
        video.removeEventListener('ended', finish);
        resolve();
      }
      function check() { if (video.currentTime >= time) finish(); }
      function onFrame(now, meta) {
        if (finished) return;
        if (meta.mediaTime >= time) finish();
        else video.requestVideoFrameCallback(onFrame);
      }
      video.addEventListener('timeupdate', check);
      video.addEventListener('ended', finish);
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
      var p = video.play();
      if (p && p.catch) p.catch(finish);
    });
  }

  /**
   * 영상 프레임을 interval 초마다 읽습니다.
   * 돌려주는 값: [{ t, text, confidence, entities, thumb }]
   * 장면이 이전 프레임과 거의 같으면 인식을 다시 하지 않고 이전 결과를 씁니다.
   */
  function readFrames(videoUrl, duration, interval, hooks) {
    hooks = hooks || {};
    var video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;
    video.src = videoUrl;

    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var frames = [];
    var times = [];
    for (var t = Math.min(0.5, duration / 2); t < duration; t += interval) times.push(t);

    return loadWorker(hooks.onStatus).then(function (w) {
      // 엔진을 내려받는 동안 영상이 이미 준비됐을 수 있습니다.
      var ready = video.readyState >= 2 ? Promise.resolve() : waitEvent(video, 'loadeddata', 15000);
      return ready.then(function () {
        var canSeek = isFinite(video.duration) && video.seekable.length > 0 && isFinite(video.seekable.end(0));
        if (!canSeek) video.playbackRate = 4;
        var scale = Math.min(1, 1280 / (video.videoWidth || 1280));
        canvas.width = Math.round((video.videoWidth || 1280) * scale);
        canvas.height = Math.round((video.videoHeight || 720) * scale);
        var prevSig = null;
        var prev = null;
        var started = Date.now();
        var recognized = 0;

        function step(idx) {
          if (hooks.isCancelled && hooks.isCancelled()) return Promise.reject(new Error('cancelled'));
          if (idx >= times.length) return Promise.resolve(frames);
          var time = times[idx];
          var move = canSeek ? seekTo(video, time) : playTo(video, time);
          return move.then(function () {
            if (!canSeek && video.ended && idx < times.length - 1) {
              // 영상이 생각보다 일찍 끝났으면 남은 시간은 건너뜁니다.
              times.length = idx + 1;
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            var sig = signature(ctx, canvas.width, canvas.height);
            var same = prev && sigDiff(sig, prevSig) < 0.002;
            prevSig = sig;
            var p;
            if (same) {
              p = Promise.resolve({ text: prev.text, confidence: prev.confidence, thumb: prev.thumb, reused: true });
            } else {
              recognized++;
              p = w.recognize(canvas).then(function (res) {
                var text = (res.data && res.data.text) || '';
                return { text: text, confidence: (res.data && res.data.confidence) || 0, thumb: null };
              });
            }
            return p.then(function (r) {
              var ents = VG.entities.extract(r.text, false);
              var thumb = r.thumb;
              if (!thumb && Object.keys(ents).length) {
                var tc = document.createElement('canvas');
                var ts = Math.min(1, 480 / canvas.width);
                tc.width = Math.round(canvas.width * ts);
                tc.height = Math.round(canvas.height * ts);
                tc.getContext('2d').drawImage(canvas, 0, 0, tc.width, tc.height);
                thumb = tc.toDataURL('image/jpeg', 0.72);
              }
              var frame = { t: time, text: r.text.trim(), confidence: r.confidence, entities: ents, thumb: thumb };
              frames.push(frame);
              prev = frame;
              if (hooks.onProgress) {
                var elapsed = (Date.now() - started) / 1000;
                var perFrame = elapsed / (idx + 1);
                hooks.onProgress(idx + 1, times.length, Math.round(perFrame * (times.length - idx - 1)));
              }
              return step(idx + 1);
            });
          });
        }
        return step(0);
      });
    }).then(function (res) {
      video.removeAttribute('src');
      video.load();
      return res;
    }, function (err) {
      video.removeAttribute('src');
      video.load();
      throw err;
    });
  }

  VG.ocr = { readFrames: readFrames, loadWorker: loadWorker };
})(window.VG = window.VG || {});

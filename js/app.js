/* 화면 동작: S1 올리기 → 분석 진행 → S3 결과 → S4 보고서 */
(function (VG) {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var fmt = function (t) { return VG.rules.fmt(t); };

  var OPTION_KEYS = ['c1Min', 'syncMax', 'cpsMax', 'maxChars', 'maxLineChars', 'maxLines', 'minDur', 'silenceMin', 'ocrInterval', 'sensitivity', 'ocrOn', 'asrOn'];
  var STORE_KEY = 'vg-options';

  var state = {
    files: { video: null, subs: null, script: null },
    cancelled: false,
    result: null,
    selectedId: null,
    loop: false
  };

  function sevClass(sev) { return sev === '확인 필요' ? 'sev-확인' : 'sev-' + sev; }
  function stClass(st) { return st === '예외 처리' ? 'st-예외' : 'st-' + st; }
  VG.app = { sevClass: sevClass, state: state };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function announce(msg) {
    var el = $('#announce');
    el.textContent = '';
    setTimeout(function () { el.textContent = msg; }, 50);
  }

  var VIEW_TITLES = {
    upload: '영상 점검하기',
    progress: '분석 중',
    results: '점검 결과',
    report: '빈틈 보고서'
  };

  function showView(name) {
    ['upload', 'progress', 'results', 'report'].forEach(function (v) {
      $('#view-' + v).hidden = v !== name;
    });
    document.title = VIEW_TITLES[name] + ' | 영상 빈틈 찾기';
    window.scrollTo(0, 0);
  }

  /* ---------------- 점검 기준 ---------------- */

  function loadOptions() {
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    // 예전에 저장된 설정에 없는 새 항목은 기본값을 씁니다.
    Object.keys(saved).forEach(function (k) { if (saved[k] === null || saved[k] === undefined || saved[k] === '') delete saved[k]; });
    setOptionInputs(Object.assign({}, VG.rules.DEFAULTS, saved));
  }

  function setOptionInputs(o) {
    OPTION_KEYS.forEach(function (k) {
      var el = $('#opt-' + k);
      if (el.type === 'checkbox') el.checked = !!o[k];
      else el.value = o[k];
    });
  }

  function readOptions() {
    var o = {};
    OPTION_KEYS.forEach(function (k) {
      var el = $('#opt-' + k);
      if (el.type === 'checkbox') o[k] = el.checked;
      else if (el.tagName === 'SELECT') o[k] = el.value;
      else {
        var v = parseFloat(el.value);
        var min = parseFloat(el.min), max = parseFloat(el.max);
        if (isNaN(v)) v = VG.rules.DEFAULTS[k];
        o[k] = Math.min(max, Math.max(min, v));
        el.value = o[k];
      }
    });
    try { localStorage.setItem(STORE_KEY, JSON.stringify(o)); } catch (e) { /* 저장 못 해도 점검에는 지장 없음 */ }
    return o;
  }

  /* ---------------- S1 올리기 ---------------- */

  var KINDS = {
    video: { input: '#file-video', name: '#name-video', err: '#err-video', label: '영상 파일' },
    subs: { input: '#file-subs', name: '#name-subs', err: '#err-subs', label: '자막 파일' },
    script: { input: '#file-script', name: '#name-script', err: '#err-script', label: '화면해설 대본' }
  };

  function sizeText(bytes) {
    if (bytes > 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + 'MB';
    return Math.max(1, Math.round(bytes / 1024)) + 'KB';
  }

  function setFile(kind, file) {
    state.files[kind] = file || null;
    $(KINDS[kind].name).textContent = file ? '선택한 파일: ' + file.name + ' (' + sizeText(file.size) + ')' : '';
    setFieldError(kind, '');
  }

  function setFieldError(kind, msg) {
    $(KINDS[kind].err).textContent = msg;
    var field = $(KINDS[kind].input).closest('.field');
    field.classList.toggle('invalid', !!msg);
    $(KINDS[kind].input).setAttribute('aria-invalid', msg ? 'true' : 'false');
  }

  function ext(name) { var m = /\.([^.]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; }

  function bindUpload() {
    Object.keys(KINDS).forEach(function (kind) {
      var input = $(KINDS[kind].input);
      input.addEventListener('change', function () { setFile(kind, input.files[0]); });
      var field = input.closest('.field');
      field.addEventListener('dragover', function (e) { e.preventDefault(); field.classList.add('dragover'); });
      field.addEventListener('dragleave', function () { field.classList.remove('dragover'); });
      field.addEventListener('drop', function (e) {
        e.preventDefault();
        field.classList.remove('dragover');
        var f = e.dataTransfer.files[0];
        if (!f) return;
        try { var dt = new DataTransfer(); dt.items.add(f); input.files = dt.files; } catch (err) { /* 표시만 갱신 */ }
        setFile(kind, f);
      });
    });

    $('#reset-options').addEventListener('click', function () {
      setOptionInputs(VG.rules.DEFAULTS);
      try { localStorage.removeItem(STORE_KEY); } catch (e) { /* 무시 */ }
      announce('점검 기준을 기본값으로 되돌렸습니다.');
    });

    $('#upload-form').addEventListener('submit', function (e) {
      e.preventDefault();
      validateAndStart();
    });
    $('#try-sample').addEventListener('click', trySample);
  }

  function showErrorSummary(errors) {
    var box = $('#form-errors');
    if (!errors.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.innerHTML = '<h2>고칠 곳이 ' + errors.length + '개 있습니다</h2><ul>' + errors.map(function (er) {
      return '<li><a href="' + KINDS[er.kind].input + '">' + esc(er.msg) + '</a></li>';
    }).join('') + '</ul>';
    box.hidden = false;
    box.focus();
  }

  function validateAndStart() {
    var errors = [];
    var f = state.files;
    if (!f.video) errors.push({ kind: 'video', msg: '영상 파일을 선택해 주세요.' });
    else if (!/^video\//.test(f.video.type) && ['mp4', 'webm', 'mov', 'm4v'].indexOf(ext(f.video.name)) === -1) {
      errors.push({ kind: 'video', msg: '영상 파일은 MP4, WebM 또는 MOV 형식이어야 합니다. 선택한 파일: ' + f.video.name });
    }
    if (!f.subs) errors.push({ kind: 'subs', msg: '자막 파일(SRT 또는 VTT)을 선택해 주세요.' });
    else if (['srt', 'vtt'].indexOf(ext(f.subs.name)) === -1) {
      errors.push({ kind: 'subs', msg: '자막 파일은 SRT 또는 VTT 형식이어야 합니다. 선택한 파일: ' + f.subs.name });
    }
    if (f.script && ['txt', 'srt', 'vtt'].indexOf(ext(f.script.name)) === -1) {
      errors.push({ kind: 'script', msg: '화면해설 대본은 TXT 형식이어야 합니다. 선택한 파일: ' + f.script.name });
    }

    var parsePromise = Promise.resolve();
    if (!errors.length) {
      parsePromise = f.subs.text().then(function (txt) {
        try { state.cues = VG.subtitles.parseSubtitles(txt); }
        catch (err) { errors.push({ kind: 'subs', msg: '자막 파일: ' + err.message }); }
      }).then(function () {
        if (!f.script) { state.script = null; return; }
        return f.script.text().then(function (txt) {
          try { state.script = VG.subtitles.parseScript(txt); }
          catch (err) { errors.push({ kind: 'script', msg: '화면해설 대본: ' + err.message }); }
        });
      });
    }

    parsePromise.then(function () {
      Object.keys(KINDS).forEach(function (k) {
        var mine = errors.filter(function (er) { return er.kind === k; });
        setFieldError(k, mine.length ? mine[0].msg : '');
      });
      showErrorSummary(errors);
      if (!errors.length) startAnalysis();
    });
  }

  function trySample() {
    var note = $('#sample-note');
    note.textContent = '예시 파일을 불러오는 중입니다.';
    function get(url, type) {
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error(url);
        return r.blob();
      }).then(function (b) { return new File([b], url.split('/').pop(), { type: type || b.type }); });
    }
    get('sample/sample.mp4', 'video/mp4').catch(function () { return get('sample/sample.webm', 'video/webm'); })
      .then(function (video) {
        return Promise.all([get('sample/sample.srt', 'text/plain'), get('sample/sample-script.txt', 'text/plain')])
          .then(function (rest) {
            setFile('video', video);
            setFile('subs', rest[0]);
            setFile('script', rest[1]);
            $('#video-title').value = '청년 주거 지원금 신청 안내 (예시)';
            note.textContent = '예시 파일을 불러왔습니다. 점검을 시작합니다.';
            validateAndStart();
          });
      })
      .catch(function () {
        note.textContent = '예시 파일을 불러오지 못했습니다. 이 페이지를 파일로 직접 열었다면, 내려받은 폴더의 sample 폴더에 있는 파일을 위 칸에 직접 올려 주세요.';
      });
  }

  /* ---------------- 분석 진행 ---------------- */

  function stepState(step, cls, text) {
    var li = $('#progress-steps li[data-step="' + step + '"]');
    li.classList.remove('active', 'done', 'skipped');
    if (cls) li.classList.add(cls);
    $('.step-state', li).textContent = text;
    if (cls === 'active') $('#progress-live').textContent = $('.step-name', li).textContent + ' 중입니다.';
  }

  function getDuration(url) {
    return new Promise(function (resolve, reject) {
      var v = document.createElement('video');
      v.preload = 'metadata';
      function done(d) {
        v.removeAttribute('src'); v.load();
        if (!isFinite(d) || d <= 0) reject(new Error('영상 길이를 알 수 없습니다. 다른 프로그램으로 다시 저장한 뒤 올려 주세요.'));
        else resolve(d);
      }
      v.onloadedmetadata = function () {
        if (isFinite(v.duration)) { done(v.duration); return; }
        // 브라우저 녹화(WebM) 파일은 길이 정보가 없을 수 있어, 끝으로 이동해 길이를 알아냅니다.
        var timer = setTimeout(function () { done(v.duration); }, 15000);
        v.ondurationchange = function () {
          if (isFinite(v.duration)) { clearTimeout(timer); v.ondurationchange = null; done(v.duration); }
        };
        v.currentTime = 1e101;
      };
      v.onerror = function () { reject(new Error('영상을 열 수 없습니다. 브라우저가 지원하지 않는 형식일 수 있습니다. MP4(H.264) 또는 WebM으로 바꿔 올려 주세요.')); };
      v.src = url;
    });
  }

  function startAnalysis() {
    var f = state.files;
    state.options = readOptions();
    state.cancelled = false;
    state.notices = [];
    state.title = $('#video-title').value.trim() || f.video.name.replace(/\.[^.]+$/, '');
    if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
    state.videoUrl = URL.createObjectURL(f.video);

    ['subs', 'audio', 'asr', 'ocr', 'rules'].forEach(function (s) { stepState(s, '', '대기'); });
    $('.ocr-progress').hidden = true;
    $('#progress-file').textContent = f.video.name;
    showView('progress');
    $('#progress-title').focus();

    var speech = null, frames = null, raw = null, asr = null;
    var check = function () { if (state.cancelled) throw new Error('cancelled'); };
    $('.asr-progress').hidden = true;

    stepState('subs', 'active', '진행 중');
    getDuration(state.videoUrl).then(function (d) {
      state.duration = d;
      var lastCue = state.cues[state.cues.length - 1];
      if (lastCue.start > d + 1) {
        state.notices.push('자막 시간이 영상 길이(' + fmt(d) + ')보다 깁니다. 다른 영상의 자막 파일이 아닌지 확인하세요.');
      }
      stepState('subs', 'done', '자막 ' + state.cues.length + '개' + (state.script ? ', 해설 ' + state.script.cues.length + '개' : ''));
      check();
      stepState('audio', 'active', '진행 중');
      return VG.audio.decodeSpeechBand(f.video).then(function (res) {
        check();
        var det = VG.audio.detectSpeech(res.samples, d, state.options.sensitivity);
        speech = det.segments;
        raw = res.raw;
        if (!speech.length) state.notices.push('말소리를 찾지 못했습니다. 소리가 아주 작거나 없는 영상일 수 있습니다. 민감도를 "민감하게"로 바꿔 다시 점검해 보세요.');
        stepState('audio', 'done', '말소리 ' + speech.length + '구간');
      }, function (err) {
        if (err.message === 'cancelled') throw err;
        state.notices.push(err.message + ' 그래서 자막 누락, 싱크, 해설 넣을 자리는 점검하지 못했습니다.');
        stepState('audio', 'skipped', '건너뜀');
      });
    }).then(function () {
      check();
      // AI 음성 인식 (실험 기능): 켜져 있고 말소리를 찾았을 때만
      if (!state.options.asrOn) { stepState('asr', 'skipped', '꺼짐'); return; }
      if (!raw || !speech || !speech.length) {
        state.notices.push('말소리를 찾지 못해 AI 음성 인식을 하지 않았습니다.');
        stepState('asr', 'skipped', '건너뜀');
        return;
      }
      stepState('asr', 'active', '모델 준비 중');
      $('.asr-progress').hidden = false;
      $('#asr-detail').textContent = 'AI 모델을 준비하는 중입니다. 처음 한 번은 내려받느라 1~2분 걸릴 수 있습니다.';
      var files = {};
      var lastAnnounced = 0;
      return VG.asr.transcribe(raw, speech, state.duration, {
        isCancelled: function () { return state.cancelled; },
        onDownload: function (m) {
          if (!m.total) return;
          files[m.file] = { loaded: m.loaded, total: m.total };
          var l = 0, t = 0;
          Object.keys(files).forEach(function (k) { l += files[k].loaded; t += files[k].total; });
          var pct = Math.round((l / t) * 100);
          $('#asr-bar').value = pct;
          $('#asr-detail').textContent = 'AI 모델 내려받는 중 ' + Math.round(l / 1048576) + 'MB / ' + Math.round(t / 1048576) + 'MB';
        },
        onProgress: function (done, total, remain) {
          var pct = Math.round((done / total) * 100);
          $('#asr-bar').value = pct;
          $('#asr-detail').textContent = '말소리 묶음 ' + done + ' / ' + total + (remain > 0 ? ', 약 ' + (remain >= 60 ? Math.ceil(remain / 60) + '분' : remain + '초') + ' 남음' : '');
          stepState('asr', 'active', pct + '%');
          if (pct - lastAnnounced >= 25) { lastAnnounced = pct; $('#progress-live').textContent = 'AI 음성 인식 ' + pct + '퍼센트'; }
        }
      }).then(function (chunks) {
        asr = chunks;
        stepState('asr', 'done', '받아 적기 ' + chunks.length + '줄');
      }, function (err) {
        if (err.message === 'cancelled') throw err;
        if (window.console) console.warn('AI 음성 인식 실패', err);
        state.notices.push((err.message && err.message.indexOf('AI') === 0 ? err.message : 'AI 음성 인식을 하지 못했습니다.') + ' 그래서 자막 내용 확인(AI)은 하지 못했습니다.');
        stepState('asr', 'skipped', '건너뜀');
      });
    }).then(function () {
      check();
      if (!state.options.ocrOn) {
        state.notices.push('점검 기준 설정에서 화면 글자 해설 점검을 껐습니다.');
        stepState('ocr', 'skipped', '건너뜀');
        return;
      }
      stepState('ocr', 'active', '준비 중');
      $('.ocr-progress').hidden = false;
      var lastAnnounced = 0;
      return VG.ocr.readFrames(state.videoUrl, state.duration, state.options.ocrInterval, {
        isCancelled: function () { return state.cancelled; },
        onStatus: function (msg) { $('#ocr-detail').textContent = msg; },
        onProgress: function (done, total, remain) {
          var pct = Math.round((done / total) * 100);
          $('#ocr-bar').value = pct;
          $('#ocr-detail').textContent = done + ' / ' + total + '장' + (remain > 0 ? ', 약 ' + (remain >= 60 ? Math.ceil(remain / 60) + '분' : remain + '초') + ' 남음' : '');
          stepState('ocr', 'active', pct + '%');
          if (pct - lastAnnounced >= 25) { lastAnnounced = pct; $('#progress-live').textContent = '화면 글자 읽기 ' + pct + '퍼센트'; }
        }
      }).then(function (res) {
        frames = res;
        stepState('ocr', 'done', res.length + '장 읽음');
      }, function (err) {
        if (err.message === 'cancelled') throw err;
        if (window.console) console.warn('화면 글자 읽기 실패', err);
        state.notices.push((err.message && err.message.indexOf('글자 인식') === 0 ? err.message : '화면 글자를 읽지 못했습니다.') + ' 그래서 화면 글자 해설은 점검하지 못했습니다.');
        stepState('ocr', 'skipped', '건너뜀');
      });
    }).then(function () {
      check();
      stepState('rules', 'active', '진행 중');
      var script = state.script;
      state.result = VG.rules.run({
        duration: state.duration,
        cues: state.cues,
        adCues: script && script.timed ? script.cues : [],
        scriptText: script ? script.text : '',
        speech: speech,
        frames: frames,
        asr: asr,
        options: state.options
      });
      state.speech = speech;
      state.asr = asr;
      state.checkedAt = new Date();
      if (!state.script) state.notices.push('화면해설 대본이 없어 화면해설 트랙은 비어 있습니다. 화면 글자 정보는 자막과만 비교했습니다.');
      else if (!state.script.timed) state.notices.push('화면해설 대본에 시간이 없어 해설 구간은 표시하지 않고, 화면 글자 비교에만 썼습니다.');
      stepState('rules', 'done', '완료');
      showResults();
    }).catch(function (err) {
      if (err.message === 'cancelled') {
        showView('upload');
        $('#sample-note').textContent = '분석을 취소했습니다.';
        $('#upload-title').focus();
        return;
      }
      showView('upload');
      showErrorSummary([{ kind: 'video', msg: err.message || '분석 중 문제가 생겼습니다. 다시 시도해 주세요.' }]);
    });
  }

  /* ---------------- S3 결과 ---------------- */

  var player;

  function filtered() {
    var tr = $('#filter-track').value, sv = $('#filter-sev').value, st = $('#filter-status').value;
    return state.result.findings.filter(function (f) {
      return (tr === 'all' || f.track === tr) && (sv === 'all' || f.severity === sv) && (st === 'all' || f.status === st);
    });
  }

  function findById(id) {
    return state.result.findings.filter(function (f) { return f.id === id; })[0];
  }

  function showResults() {
    var r = state.result;
    state.selectedId = null;
    state.loop = false;

    // 플레이어와 자막
    $$('track', player).forEach(function (t) { t.remove(); });
    player.src = state.videoUrl;
    var vtt = new Blob([VG.subtitles.toVTT(state.cues)], { type: 'text/vtt' });
    var track = document.createElement('track');
    track.kind = 'captions'; track.srclang = 'ko'; track.label = '한국어 자막'; track.default = true;
    track.src = URL.createObjectURL(vtt);
    player.appendChild(track);

    $('#results-meta').textContent = state.title + ' · 길이 ' + fmt(state.duration) + ' · 자막 ' + state.cues.length + '개';
    $('#notices').innerHTML = state.notices.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('');
    $('#filter-track').value = 'all'; $('#filter-sev').value = 'all'; $('#filter-status').value = 'all';

    renderSummary();
    renderTimeline();
    renderList();
    renderSlots();
    renderDetail();
    showView('results');
    $('#results-title').focus();
    announce('분석이 끝났습니다. 빈틈 ' + r.findings.length + '곳, 해설 넣을 자리 ' + r.slots.length + '곳을 찾았습니다.');
  }

  function renderSummary() {
    var s = VG.report.stats(state.result.findings);
    $('#results-summary').innerHTML =
      '<li class="' + (s.total ? 'warn' : '') + '">빈틈 ' + s.total + '곳</li>' +
      '<li>자막 ' + s.caption + '</li>' +
      '<li>화면해설 ' + s.ad + '</li>' +
      '<li>필수 ' + s['필수'] + ' · 권장 ' + s['권장'] + ' · 확인 필요 ' + s['확인 필요'] + '</li>' +
      '<li>처리 ' + s.done + '/' + s.total + '</li>';
  }

  function pct(t) { return (Math.max(0, Math.min(state.duration, t)) / state.duration * 100) + '%'; }
  function widthPct(a, b) { return (Math.max(0, b - a) / state.duration * 100) + '%'; }

  function renderTimeline() {
    var r = state.result;
    var bars = {
      caption: $('.tl-bar[data-track="caption"]'),
      ad: $('.tl-bar[data-track="ad"]'),
      quiet: $('.tl-bar[data-track="quiet"]')
    };
    Object.keys(bars).forEach(function (k) { bars[k].innerHTML = ''; });

    function seg(bar, cls, a, b) {
      var el = document.createElement('span');
      el.className = cls;
      el.style.left = pct(a); el.style.width = widthPct(a, b);
      bar.appendChild(el);
    }
    state.cues.forEach(function (c) { seg(bars.caption, 'tl-seg', c.start, c.end); });
    if (state.script && state.script.timed) state.script.cues.forEach(function (c) { seg(bars.ad, 'tl-seg', c.start, c.end); });
    r.slots.forEach(function (s) { seg(bars.quiet, 'tl-quiet', s.start, s.end); });

    r.findings.forEach(function (f) {
      var b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1;
      b.className = 'tl-gap' + (f.severity === '확인 필요' ? ' sev-check' : '');
      b.dataset.id = f.id;
      b.style.left = pct(f.start); b.style.width = widthPct(f.start, f.end);
      b.title = fmt(f.start) + ' ' + f.type;
      b.addEventListener('click', function (e) { e.stopPropagation(); select(f.id, { seek: true }); });
      bars[f.track].appendChild(b);
    });

    // 눈금
    var d = state.duration;
    var step = [5, 10, 15, 30, 60, 120, 300, 600, 1200].filter(function (s) { return d / s <= 6; })[0] || 1800;
    var ticks = [];
    for (var t = 0; t <= d - step * 0.4; t += step) ticks.push(t);
    ticks.push(d);
    $('#tl-ruler').innerHTML = ticks.map(function (t) { return '<li style="left:' + pct(t) + '">' + fmt(t) + '</li>'; }).join('');
    updateGapClasses();
  }

  function updateGapClasses() {
    $$('.tl-gap').forEach(function (g) {
      var f = findById(g.dataset.id);
      g.classList.toggle('selected', g.dataset.id === state.selectedId);
      g.classList.toggle('resolved', f && f.status !== '미처리');
    });
  }

  function renderList() {
    // 목록을 다시 그려도 키보드 초점이 같은 항목에 남도록 합니다.
    var active = document.activeElement;
    var keepId = active && active.classList && active.classList.contains('finding-btn') ? active.dataset.id : null;
    drawList();
    if (keepId) {
      var again = $('.finding-btn[data-id="' + keepId + '"]');
      (again || $('#list-title')).focus();
    }
  }

  function drawList() {
    var list = filtered();
    var total = state.result.findings.length;
    $('#list-count').textContent = list.length === total ? '(' + total + ')' : '(' + list.length + ' / ' + total + ')';
    if (!total) {
      $('#finding-list').innerHTML = '<li class="empty">점검한 항목에서 빈틈을 찾지 못했습니다. "확인 필요"가 없어도 사람이 한 번 더 보는 것을 권합니다.</li>';
      return;
    }
    if (!list.length) {
      $('#finding-list').innerHTML = '<li class="empty">조건에 맞는 빈틈이 없습니다. 거르기 조건을 바꿔 보세요.</li>';
      return;
    }
    $('#finding-list').innerHTML = list.map(function (f) {
      return '<li><button type="button" class="finding-btn" data-id="' + f.id + '"' +
        (f.id === state.selectedId ? ' aria-current="true"' : '') + '>' +
        '<span class="f-time">' + fmt(f.start) + '</span>' +
        '<span class="f-type">' + esc(f.type) + '</span>' +
        '<span class="f-meta"><span class="tag tag-' + f.track + '">' + (f.track === 'caption' ? '자막' : '화면해설') + '</span>' +
        '<span class="sev ' + sevClass(f.severity) + '">' + f.severity + '</span>' +
        (f.ai ? '<span class="tag tag-ai">AI</span>' : '') +
        '<span class="st ' + stClass(f.status) + '">' + f.status + '</span></span>' +
        '</button></li>';
    }).join('');
  }

  function renderSlots() {
    var slots = state.result.slots;
    $('#slot-count').textContent = '(' + slots.length + ')';
    $('#slots').hidden = !state.speech;
    $('#slot-list').innerHTML = slots.length ? slots.map(function (s) {
      return '<li><button type="button" class="slot-btn" data-t="' + s.start + '">' + fmt(s.start) + '–' + fmt(s.end) +
        ' · ' + (s.end - s.start).toFixed(1) + '초</button></li>';
    }).join('') : '<li class="empty">' + state.options.silenceMin + '초 이상 비어 있는 시간이 없습니다.</li>';
  }

  function renderDetail() {
    var f = state.selectedId && findById(state.selectedId);
    var title = $('#detail-title');
    var body = $('#detail-body');
    if (!f) {
      title.textContent = '빈틈을 선택하세요';
      body.innerHTML = '<p class="hint">오른쪽 목록이나 타임라인의 노란 구간을 누르면 자세한 내용이 나옵니다. <kbd>J</kbd> <kbd>K</kbd> 키로 이전·다음 빈틈으로 이동할 수 있습니다.</p>';
      return;
    }
    title.textContent = VG.rules.fmt(f.start) + '–' + VG.rules.fmt(f.end) + ' ' + f.type;
    var ev = '';
    if (f.evidence && f.evidence.img) {
      ev = '<figure class="evidence"><img src="' + f.evidence.img + '" alt="' + esc(fmt(f.evidence.t) + ' 화면 캡처') + '">' +
        '<figcaption>인식한 글자: ' + esc(f.evidence.text.slice(0, 300)) + '</figcaption></figure>';
    }
    var statuses = ['미처리', '수정함', '예외 처리'];
    body.innerHTML =
      '<p class="detail-meta"><span class="tag tag-' + f.track + '">' + (f.track === 'caption' ? '자막' : '화면해설') + '</span>' +
        '<span class="sev ' + sevClass(f.severity) + '">' + f.severity + '</span>' +
        (f.ai ? ' <span class="tag tag-ai">AI 음성 인식</span>' : '') +
        ' <span>점검 규칙 ' + f.rule + '</span></p>' +
      '<dl>' +
        '<dt>찾은 내용</dt><dd>' + esc(f.what) + '</dd>' +
        (f.heard ? '<dt>AI가 들은 말</dt><dd><p class="heard">' + esc(f.heard) + '</p></dd>' : '') +
        '<dt>권장 수정</dt><dd>' + esc(f.fix) + '</dd>' +
        '<dt>관련 기준</dt><dd>' + esc(f.basis) + '</dd>' +
      '</dl>' + ev +
      '<div class="detail-actions">' +
        '<button type="button" class="btn btn-secondary btn-small" id="play-range">이 구간 재생</button>' +
        '<button type="button" class="btn btn-secondary btn-small" id="loop-range" aria-pressed="' + state.loop + '">' +
          (state.loop ? '구간 반복 끄기' : '구간 반복 켜기') + '</button>' +
      '</div>' +
      '<fieldset class="status-set"><legend>처리 상태</legend><div class="status-options">' +
        statuses.map(function (s, i) {
          return '<label><input type="radio" name="status" value="' + s + '"' + (f.status === s ? ' checked' : '') + '> ' + s +
            ' <kbd aria-hidden="true">' + (i + 1) + '</kbd></label>';
        }).join('') +
      '</div></fieldset>' +
      '<div class="note-field" id="reason-field"' + (f.status === '예외 처리' ? '' : ' hidden') + '>' +
        '<label for="reason">예외 처리 사유 <span class="req">필수</span></label>' +
        '<textarea id="reason" aria-describedby="reason-error">' + esc(f.reason) + '</textarea>' +
        '<p class="note-error" id="reason-error"></p>' +
      '</div>' +
      '<div class="note-field"><label for="memo">메모 <span class="opt">선택</span></label>' +
        '<textarea id="memo">' + esc(f.memo) + '</textarea></div>';
    checkReason(f, false);
  }

  function checkReason(f, show) {
    var field = $('#reason-field');
    if (!field) return;
    var missing = f.status === '예외 처리' && !f.reason.trim();
    $('#reason-error').textContent = missing && show !== false ? '예외 처리 사유를 입력해 주세요. 보고서에 함께 들어갑니다.' : '';
    field.classList.toggle('invalid', missing && show !== false);
    $('#reason').setAttribute('aria-invalid', missing && show !== false ? 'true' : 'false');
  }

  function select(id, opts) {
    opts = opts || {};
    var f = findById(id);
    if (!f) return;
    state.selectedId = id;
    if (opts.seek !== false) {
      player.pause();
      player.currentTime = Math.max(0, f.start - 2);
    }
    renderDetail();
    $$('.finding-btn').forEach(function (b) {
      if (b.dataset.id === id) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    updateGapClasses();
    if (opts.focusList) {
      var btn = $('.finding-btn[data-id="' + id + '"]');
      if (btn) { btn.focus(); btn.scrollIntoView({ block: 'nearest' }); }
    }
  }

  function setStatus(f, status) {
    if (!f || f.status === status) return;
    f.status = status;
    var radios = $$('input[name="status"]');
    radios.forEach(function (r) { r.checked = r.value === status; });
    $('#reason-field').hidden = status !== '예외 처리';
    checkReason(f, true);
    renderSummary();
    renderList();
    updateGapClasses();
    announce(fmt(f.start) + ' 빈틈을 ' + status + '(으)로 바꿨습니다.' + (status === '예외 처리' && !f.reason ? ' 사유를 입력해 주세요.' : ''));
  }

  function move(dir) {
    var list = filtered();
    if (!list.length) return;
    var idx = list.map(function (f) { return f.id; }).indexOf(state.selectedId);
    var next = idx === -1 ? (dir > 0 ? 0 : list.length - 1) : Math.max(0, Math.min(list.length - 1, idx + dir));
    select(list[next].id, { seek: true, focusList: true });
  }

  function bindResults() {
    player = $('#player');

    $('#finding-list').addEventListener('click', function (e) {
      var b = e.target.closest('.finding-btn');
      if (b) select(b.dataset.id, { seek: true });
    });
    ['#filter-track', '#filter-sev', '#filter-status'].forEach(function (s) {
      $(s).addEventListener('change', renderList);
    });
    $('#slot-list').addEventListener('click', function (e) {
      var b = e.target.closest('.slot-btn');
      if (b) { player.currentTime = parseFloat(b.dataset.t); player.focus(); }
    });
    $$('.tl-bar').forEach(function (bar) {
      bar.addEventListener('click', function (e) {
        var rect = bar.getBoundingClientRect();
        player.currentTime = ((e.clientX - rect.left) / rect.width) * state.duration;
      });
    });

    player.addEventListener('seeked', function () {
      if (state.duration) $('#tl-playhead').style.left = pct(player.currentTime);
    });
    player.addEventListener('timeupdate', function () {
      if (!state.duration) return;
      $('#tl-playhead').style.left = pct(player.currentTime);
      var f = state.loop && findById(state.selectedId);
      if (f && player.currentTime > f.end + 0.3) player.currentTime = Math.max(0, f.start - 0.5);
    });

    var detail = $('#detail');
    detail.addEventListener('change', function (e) {
      if (e.target.name === 'status') setStatus(findById(state.selectedId), e.target.value);
    });
    detail.addEventListener('input', function (e) {
      var f = findById(state.selectedId);
      if (!f) return;
      if (e.target.id === 'reason') { f.reason = e.target.value; checkReason(f, true); }
      if (e.target.id === 'memo') f.memo = e.target.value;
    });
    detail.addEventListener('click', function (e) {
      var f = findById(state.selectedId);
      if (!f) return;
      if (e.target.id === 'play-range') {
        player.currentTime = Math.max(0, f.start - 1);
        player.play();
      }
      if (e.target.id === 'loop-range') toggleLoop();
    });

    $('#open-report').addEventListener('click', openReport);
    $('#new-check').addEventListener('click', function () {
      if (state.result && state.result.findings.length &&
          !window.confirm('새 영상을 점검하면 지금 결과와 처리 상태가 사라집니다. 보고서를 저장했나요?')) return;
      player.pause();
      state.result = null;
      showView('upload');
      $('#upload-title').focus();
    });

    document.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', function (e) {
      if (state.result && state.result.findings.length) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  function toggleLoop() {
    state.loop = !state.loop;
    var b = $('#loop-range');
    if (b) { b.setAttribute('aria-pressed', String(state.loop)); b.textContent = state.loop ? '구간 반복 끄기' : '구간 반복 켜기'; }
    announce(state.loop ? '선택 구간 반복을 켰습니다.' : '선택 구간 반복을 껐습니다.');
  }

  function onKey(e) {
    if ($('#view-results').hidden) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) {
      if (!(t.type === 'radio' && /^Digit[123]$/.test(e.code))) return;
    }
    switch (e.code) {
      case 'KeyJ': e.preventDefault(); move(1); break;
      case 'KeyK': e.preventDefault(); move(-1); break;
      case 'KeyR':
        if (state.selectedId) { e.preventDefault(); toggleLoop(); }
        break;
      case 'Digit1': case 'Digit2': case 'Digit3':
        if (state.selectedId && !e.shiftKey) {
          e.preventDefault();
          setStatus(findById(state.selectedId), ['미처리', '수정함', '예외 처리'][+e.code.slice(-1) - 1]);
        }
        break;
      case 'Space':
        if (/^(BUTTON|A|SUMMARY|VIDEO)$/.test(t.tagName) || t.type === 'radio') return;
        e.preventDefault();
        if (player.paused) player.play(); else player.pause();
        break;
      case 'Slash':
        if (e.shiftKey) {
          e.preventDefault();
          var d = $('.shortcuts');
          d.open = true;
          $('summary', d).focus();
        }
        break;
    }
  }

  /* ---------------- S4 보고서 ---------------- */

  function openReport() {
    $('#report').innerHTML = VG.report.render(state);
    showView('report');
    $('#report-title').focus();
  }

  function bindReport() {
    $('#back-results').addEventListener('click', function () {
      showView('results');
      var btn = state.selectedId && $('.finding-btn[data-id="' + state.selectedId + '"]');
      (btn || $('#results-title')).focus();
    });
    $('#print-report').addEventListener('click', function () { window.print(); });
    $('#download-csv').addEventListener('click', function () {
      VG.report.downloadCSV(state);
      announce('CSV 파일을 내려받았습니다.');
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    loadOptions();
    bindUpload();
    bindResults();
    bindReport();
  });
})(window.VG = window.VG || {});

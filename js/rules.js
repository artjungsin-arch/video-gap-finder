/* 점검 규칙: C1 자막 누락, C4 싱크, C5 읽기 속도, A1 화면 글자 해설, A3 해설 넣을 자리 */
(function (VG) {
  'use strict';

  var BASIS = {
    caption: 'KWCAG 2.2 자막 제공 · WCAG 2.2 1.2.2 자막(녹화)',
    ad: 'WCAG 2.2 1.2.5 화면해설(녹화) · 장애인차별금지법 제21조'
  };

  var DEFAULTS = {
    c1Min: 2,        // 자막 없이 말소리가 이어지는 최소 시간(초)
    syncMax: 1,      // 자막이 말보다 늦게 나오는 허용 시간(초)
    cpsMax: 12,      // 초당 글자 수(공백 제외) 상한
    minDur: 1,       // 자막 최소 표시 시간(초)
    silenceMin: 2,   // 해설 넣을 자리로 볼 최소 빈 시간(초)
    ocrInterval: 2,  // 화면 캡처 간격(초)
    ocrOn: true,
    sensitivity: 'normal',
    maxChars: 40,    // 자막 하나의 최대 글자 수(공백 포함) — 가치봄 가이드라인 40자
    maxLineChars: 22,// 한 줄 최대 글자 수(공백 포함) — 가이드라인 "20자 내외"
    maxLines: 2,     // 최대 줄 수 — 가이드라인 2줄
    asrOn: false,    // AI 음성 인식 (실험 기능)
    asrMatchMin: 0.4 // 자막과 들린 말의 일치 비율이 이보다 낮으면 C6
  };

  function fmt(t) {
    t = Math.max(0, t);
    var m = Math.floor(t / 60);
    var s = Math.floor(t % 60);
    return m + ':' + String(s).padStart(2, '0');
  }
  function fmt1(t) {
    t = Math.max(0, t);
    var m = Math.floor(t / 60);
    var s = (t % 60).toFixed(1);
    return m + ':' + (s.length < 4 ? '0' + s : s);
  }
  function sec(x) { return x.toFixed(1).replace(/\.0$/, '') + '초'; }

  function covered(intervals, t) {
    for (var i = 0; i < intervals.length; i++) {
      if (intervals[i].start <= t && t < intervals[i].end) return true;
    }
    return false;
  }

  /** a 구간들에서 b 구간들을 뺀 나머지 */
  function subtract(a, b) {
    var out = [];
    a.forEach(function (seg) {
      var pieces = [{ start: seg.start, end: seg.end, src: seg }];
      b.forEach(function (cut) {
        var next = [];
        pieces.forEach(function (p) {
          if (cut.end <= p.start || cut.start >= p.end) { next.push(p); return; }
          if (cut.start > p.start) next.push({ start: p.start, end: cut.start, src: p.src });
          if (cut.end < p.end) next.push({ start: cut.end, end: p.end, src: p.src });
        });
        pieces = next;
      });
      out = out.concat(pieces);
    });
    return out;
  }

  function charCount(text) { return text.replace(/[\s\[\]().,!?·…"'“”‘’-]/g, '').length; }

  var seq = 0;
  function finding(o) {
    seq++;
    return Object.assign({ id: 'f' + seq, status: '미처리', reason: '', memo: '' }, o);
  }

  /** C4: 자막이 말보다 늦게 나오는 곳. 설명된 구간(늦게 나온 시간)도 돌려줘 C1 에서 중복을 막습니다. */
  function checkSync(speech, cues, opt) {
    var out = [], explained = [];
    speech.forEach(function (s) {
      if (s.musicLike) return;
      if (covered(cues, s.start + 0.05)) return;
      var next = null;
      for (var i = 0; i < cues.length; i++) {
        if (cues[i].start > s.start && cues[i].start <= s.start + 3) { next = cues[i]; break; }
      }
      if (!next || next.start > s.end) return;
      var late = next.start - s.start;
      if (late >= opt.syncMax) {
        explained.push({ start: s.start, end: next.start });
        out.push(finding({
          rule: 'C4', track: 'caption', start: s.start, end: next.start,
          severity: '권장', type: '자막 싱크 늦음',
          what: fmt1(s.start) + '에 말이 시작되지만 자막은 ' + sec(late) + ' 늦은 ' + fmt1(next.start) + '에 나옵니다. "' + next.text.replace(/\n/g, ' ') + '"',
          fix: '자막 시작 시간을 ' + fmt1(s.start) + '로 앞당기세요.',
          basis: BASIS.caption
        }));
      }
    });
    return { findings: out, explained: explained };
  }

  /** C1: 말소리가 있는데 자막이 없는 구간 */
  function checkMissing(speech, cues, explained, opt) {
    var cueCover = cues.map(function (c) { return { start: c.start - 0.3, end: c.end + 0.3 }; });
    var rest = subtract(speech, cueCover.concat(explained));
    // 가까운 조각(0.6초 이내)은 한 구간으로 합칩니다.
    rest.sort(function (a, b) { return a.start - b.start; });
    var merged = [];
    rest.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r.start - last.end < 0.6) {
        last.end = Math.max(last.end, r.end);
        last.music = last.music && r.src.musicLike;
      } else {
        merged.push({ start: r.start, end: r.end, music: !!r.src.musicLike });
      }
    });
    return merged.filter(function (m) { return m.end - m.start >= opt.c1Min; }).map(function (m) {
      var len = m.end - m.start;
      return finding({
        rule: 'C1', track: 'caption', start: m.start, end: m.end,
        severity: m.music ? '확인 필요' : '필수',
        type: m.music ? '자막 누락 의심 (배경음악 가능성)' : '자막 누락',
        what: fmt(m.start) + '부터 ' + fmt(m.end) + '까지 ' + sec(len) + ' 동안 말소리가 있지만 자막이 없습니다.' +
          (m.music ? ' 소리 크기가 고르게 이어져 배경음악일 수 있습니다. 직접 들어 확인하세요.' : ''),
        fix: m.music ? '말소리라면 대사를 자막으로 추가하고, 음악이라면 [음악]처럼 소리 정보를 넣거나 예외 처리하세요.'
          : '해당 구간 대사를 자막으로 추가하세요.',
        basis: BASIS.caption
      });
    });
  }

  /** C5: 읽기 속도와 최소 표시 시간 */
  function checkReading(cues, opt) {
    var out = [];
    cues.forEach(function (c) {
      var dur = c.end - c.start;
      var n = charCount(c.text);
      if (!n) return;
      var cps = n / dur;
      var tooFast = cps > opt.cpsMax;
      var tooShort = dur < opt.minDur;
      if (!tooFast && !tooShort) return;
      var what = fmt1(c.start) + ' 자막 ' + n + '자가 ' + sec(dur) + ' 동안 표시되어 ';
      what += tooFast ? '초당 ' + cps.toFixed(1) + '자입니다 (기준 ' + opt.cpsMax + '자).' : '최소 표시 시간(' + sec(opt.minDur) + ')보다 짧습니다.';
      var need = Math.max(opt.minDur, n / opt.cpsMax);
      out.push(finding({
        rule: 'C5', track: 'caption', start: c.start, end: c.end,
        severity: '권장', type: '읽기 속도 초과',
        what: what + ' "' + c.text.replace(/\n/g, ' ') + '"',
        fix: '자막을 둘로 나누거나 표시 시간을 ' + sec(Math.ceil(need * 10) / 10) + ' 이상으로 늘리세요.',
        basis: BASIS.caption
      }));
    });
    return out;
  }

  /** 가운데에 가장 가까운 띄어쓰기에서 둘로 나눕니다. 쉼표·마침표 뒤를 먼저 고릅니다. */
  function splitNearMiddle(text) {
    var t = text.replace(/\s*\n\s*/g, ' ').trim();
    var mid = t.length / 2, best = -1, bestScore = Infinity;
    for (var i = 1; i < t.length - 1; i++) {
      if (t.charAt(i) !== ' ') continue;
      var score = Math.abs(i - mid) - (/[,.!?]/.test(t.charAt(i - 1)) ? t.length * 0.15 : 0);
      if (score < bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) return [t];
    return [t.slice(0, best).trim(), t.slice(best + 1).trim()];
  }

  /** C8: 자막 길이 — 자막 하나의 글자 수, 한 줄 글자 수, 줄 수 (공백 포함) */
  function checkLength(cues, opt) {
    var out = [];
    cues.forEach(function (c) {
      var lines = c.text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      if (!lines.length) return;
      var total = lines.join(' ').length;
      var longest = Math.max.apply(null, lines.map(function (l) { return l.length; }));
      var tooLong = total > opt.maxChars;
      var lineLong = longest > opt.maxLineChars;
      var tooMany = lines.length > opt.maxLines;
      if (!tooLong && !lineLong && !tooMany) return;

      var problems = [];
      if (tooLong) problems.push('자막 하나가 ' + total + '자 (기준 ' + opt.maxChars + '자)');
      if (lineLong) problems.push((lines.length === 1 ? '한 줄로 ' : '가장 긴 줄이 ') + longest + '자 (기준 한 줄 ' + opt.maxLineChars + '자)');
      if (tooMany) problems.push(lines.length + '줄 (기준 ' + opt.maxLines + '줄)');

      var parts = splitNearMiddle(c.text);
      var fix;
      if (tooLong && parts.length === 2) {
        fix = '자막을 두 개로 나누세요: ① "' + parts[0] + '" ② "' + parts[1] + '"' +
          (Math.max(parts[0].length, parts[1].length) > opt.maxChars ? ' 나눈 뒤에도 길면 내용을 줄이세요.' : '');
      } else if (tooMany) {
        fix = opt.maxLines + '줄 이하가 되도록 자막을 나누거나 줄이세요.';
      } else if (parts.length === 2) {
        fix = '두 줄로 나누세요: "' + parts[0] + '" / "' + parts[1] + '"';
      } else {
        fix = '자막을 줄이거나 나누세요.';
      }
      out.push(finding({
        rule: 'C8', track: 'caption', start: c.start, end: c.end,
        severity: '권장', type: '자막 길이 초과',
        what: fmt1(c.start) + ' 자막이 깁니다: ' + problems.join(', ') + '. "' + lines.join(' / ') + '"',
        fix: fix,
        basis: '가치봄 한글자막제작 가이드라인(2025) 자막의 길이 · KWCAG 2.2 자막 제공'
      }));
    });
    return out;
  }

  /* ---------- AI 음성 인식(실험) ---------- */

  /** [a, b]와 겹치는 받아 적기 결과를 이어 붙입니다. */
  function heardIn(asr, a, b) {
    return asr.filter(function (c) { return c.start < b && c.end > a; })
      .map(function (c) { return c.text; }).join(' ').replace(/\s+/g, ' ').trim();
  }

  function normKo(s) { return (s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, ''); }

  function bigrams(s) {
    var out = {};
    for (var i = 0; i < s.length - 1; i++) out[s.slice(i, i + 2)] = true;
    return out;
  }

  /** 자막 글자 2자 묶음 중 들린 말에도 있는 비율 (0~1) */
  function recall(captionText, heardText) {
    var c = normKo(captionText), h = normKo(heardText);
    if (c.length < 2) return 1;
    var hb = bigrams(h), total = 0, hit = 0;
    for (var i = 0; i < c.length - 1; i++) { total++; if (hb[c.slice(i, i + 2)]) hit++; }
    return total ? hit / total : 1;
  }

  // 소리 정보·화자 표기로 시작하는 자막은 말과 비교하지 않습니다.
  var SOUND_CUE = /^[\s\-]*[♪♬☎\[\(]/;

  /** C6: 자막 내용이 들린 말과 많이 다른 곳 (AI, 확인 필요) */
  function checkAccuracy(cues, asr, opt) {
    var out = [];
    cues.forEach(function (c) {
      if (SOUND_CUE.test(c.text) || normKo(c.text).length < 4) return;
      var heard = heardIn(asr, c.start - 1.5, c.end + 1.5);
      if (normKo(heard).length < 4) return; // 들린 말이 없거나 너무 짧으면 판단하지 않음
      var r = recall(c.text, heard);
      if (r >= opt.asrMatchMin) return;
      // 반대 방향도 확인: 들린 말이 그 받아 적기 묶음이 걸친 시간(앞뒤 1초 여유)의 자막에 이미 있으면,
      // 자막이 틀린 것이 아니라 AI가 문장을 건너뛰었거나 시간을 잘못 붙인 것이므로 빈틈으로 보지 않습니다.
      var used = asr.filter(function (h) { return h.start < c.end + 1.5 && h.end > c.start - 1.5; });
      var spanA = Math.min.apply(null, used.map(function (h) { return h.start; }).concat([c.start - 3]));
      var spanB = Math.max.apply(null, used.map(function (h) { return h.end; }).concat([c.end + 3]));
      var nearCaps = cues.filter(function (o) { return o.start < spanB + 1 && o.end > spanA - 1; })
        .map(function (o) { return o.text; }).join(' ');
      if (recall(heard, nearCaps) >= 0.6) return;
      out.push(finding({
        rule: 'C6', track: 'caption', start: c.start, end: c.end, ai: true,
        severity: '확인 필요', type: '자막 내용 불일치 의심 (AI)',
        what: fmt1(c.start) + ' 자막과 AI가 들은 말이 많이 다릅니다 (일치 ' + Math.round(r * 100) + '%). 자막: "' +
          c.text.replace(/\n/g, ' ') + '" / 들린 말: "' + heard + '"',
        fix: '영상을 들어 보고 자막이 말과 다르면 고치세요. AI가 잘못 들었을 수도 있습니다.',
        heard: heard,
        basis: BASIS.caption
      }));
    });
    return out;
  }

  /** C1 빈틈에 들린 말을 붙여, 추가할 자막 초안을 제안합니다. */
  function addHeardToMissing(findings, asr) {
    findings.forEach(function (f) {
      if (f.rule !== 'C1') return;
      var heard = heardIn(asr, f.start - 0.3, f.end + 0.3);
      if (!normKo(heard)) {
        // 소리는 있는데 AI가 말을 하나도 못 들었다면 음악·효과음(로고 소리, 배경음)일 가능성이 큽니다.
        f.ai = true;
        f.severity = '확인 필요';
        f.type = '자막 누락 의심 (말소리 아닐 수 있음)';
        f.what += ' AI 음성 인식이 이 구간에서 말을 듣지 못했습니다. 음악이나 효과음일 수 있습니다.';
        f.fix = '들어 보고 말소리라면 자막을 추가하고, 음악·효과음이라면 ♬음악♬, ♪효과음♪처럼 소리 정보를 넣거나 예외 처리하세요.';
        return;
      }
      f.heard = heard;
      f.ai = true;
      f.what += ' AI가 들은 말: "' + heard + '"';
      f.fix = '다음 내용을 자막으로 추가하세요(AI가 받아 적은 초안이므로 들어 보고 고쳐 쓰세요): "' + heard + '"';
    });
  }

  /** A3: 해설 넣을 자리 (빈틈이 아닌 제안). 이미 화면해설이 있는 빈 시간은 뺍니다. */
  function suggestSlots(silenceList, adCues) {
    return silenceList.filter(function (s) {
      return !adCues.some(function (a) { return a.start < s.end && a.end > s.start; });
    }).map(function (s) { return { start: s.start, end: s.end }; });
  }

  /** A1: 화면 글자 정보가 자막·대본 어디에도 없는 곳 */
  function checkScreenText(frames, corpus, interval, slots, adCues) {
    if (!frames || !frames.length) return [];
    // 정보별로 나온 시간을 모읍니다.
    var byId = {};
    frames.forEach(function (f) {
      Object.keys(f.entities).forEach(function (id) {
        var e = f.entities[id];
        if (VG.entities.isMentioned(e, corpus)) return;
        if (!byId[id]) byId[id] = { entity: e, hits: [], near: VG.entities.nearMoney(e, corpus) };
        byId[id].hits.push(f);
      });
    });
    // 연속해서 나온 시간끼리 묶어 구간을 만듭니다.
    var ranges = [];
    Object.keys(byId).forEach(function (id) {
      var item = byId[id];
      var cur = null;
      item.hits.forEach(function (f) {
        if (cur && f.t - cur.lastT <= interval * 1.6) {
          cur.lastT = f.t; cur.frames.push(f);
        } else {
          cur = { entity: item.entity, near: item.near, start: f.t, lastT: f.t, frames: [f] };
          ranges.push(cur);
        }
      });
    });
    // 화면이 바뀐 정확한 시점은 다음 캡처 전 어딘가이므로 간격의 절반까지로 봅니다.
    ranges.forEach(function (r) { r.end = r.lastT + interval / 2; });
    // 시간이 겹치는 정보는 하나의 빈틈으로 묶습니다.
    ranges.sort(function (a, b) { return a.start - b.start; });
    var groups = [];
    ranges.forEach(function (r) {
      var g = groups[groups.length - 1];
      if (g && r.start < g.end) {
        g.end = Math.max(g.end, r.end);
        g.items.push(r);
      } else {
        groups.push({ start: r.start, end: r.end, items: [r] });
      }
    });
    return groups.map(function (g) {
      // 종류별로 묶어 "날짜 2026. 12. 1, 12. 31. / 전화번호 02-123-4567" 처럼 씁니다.
      var byKind = {};
      var kindOrder = [];
      var seen = {};
      g.items.forEach(function (r) {
        if (seen[r.entity.id]) return;
        seen[r.entity.id] = true;
        if (!byKind[r.entity.kindLabel]) { byKind[r.entity.kindLabel] = []; kindOrder.push(r.entity.kindLabel); }
        byKind[r.entity.kindLabel].push(r.entity.label);
      });
      var info = kindOrder.map(function (k) { return k + ' ' + byKind[k].join(', '); }).join(' / ').replace(/[.\s]+$/, '');
      var allFrames = [];
      g.items.forEach(function (r) { allFrames = allFrames.concat(r.frames); });
      var best = allFrames.filter(function (f) { return f.thumb; })
        .sort(function (a, b) { return b.confidence - a.confidence; })[0] || allFrames[0];
      var conf = allFrames.reduce(function (a, f) { return a + f.confidence; }, 0) / allFrames.length;
      var nearAd = (adCues || []).filter(function (a) { return a.start < g.end && a.end > g.start - 1; })[0];
      var slot = nearestSlot(slots, g.start, g.end);
      var fix;
      if (nearAd) fix = fmt(nearAd.start) + ' 화면해설("' + nearAd.text + '")에 이 정보를 넣어 읽어 주세요.';
      else if (slot) fix = '가까운 빈 시간(' + fmt(slot.start) + '–' + fmt(slot.end) + ', ' + sec(slot.end - slot.start) + ')에 화면해설로 읽어 주거나, 대사에 이 정보를 넣으세요.';
      else fix = '대사나 화면해설로 이 정보를 읽어 주세요.';
      // 모든 정보가 "자막에 비슷한 금액이 있음"이면 글자 인식 오류일 가능성이 커서 확인 필요로 낮춥니다.
      var nears = g.items.filter(function (r) { return r.near; });
      var allNear = nears.length === g.items.length;
      var nearNote = nears.length
        ? ' 자막에 비슷한 금액(' + nears.map(function (r) { return r.near; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', ') + ')이 있어, 화면 숫자를 잘못 읽었을 수 있습니다.'
        : '';
      return finding({
        rule: 'A1', track: 'ad', start: g.start, end: g.end,
        severity: conf < 60 || allNear ? '확인 필요' : '필수',
        type: '화면 글자 해설 누락 (' + kindOrder.join(', ') + ')',
        what: fmt(g.start) + ' 화면에 나온 정보가 자막과 화면해설 어디에도 없습니다: ' + info + '.' +
          nearNote + (conf < 60 ? ' 글자 인식 결과가 불확실하니 화면을 직접 확인하세요.' : ''),
        fix: fix,
        basis: BASIS.ad,
        evidence: best ? { img: best.thumb, text: best.text, t: best.t } : null
      });
    });
  }

  function nearestSlot(slots, start, end) {
    var best = null, bestDist = Infinity;
    (slots || []).forEach(function (s) {
      var dist = s.end < start ? start - s.end : s.start > end ? s.start - end : 0;
      if (dist < bestDist && dist <= 6) { best = s; bestDist = dist; }
    });
    return best;
  }

  /**
   * 모든 규칙을 실행합니다.
   * input: { duration, cues, adCues, scriptText, speech (null=소리 분석 실패), frames (null=글자 인식 안 함), options }
   */
  function run(input) {
    seq = 0;
    var opt = Object.assign({}, DEFAULTS, input.options || {});
    var findings = [];
    var slots = [];
    var silenceList = [];
    var ran = [];

    if (input.speech) {
      var sync = checkSync(input.speech, input.cues, opt);
      findings = findings.concat(sync.findings);
      findings = findings.concat(checkMissing(input.speech, input.cues, sync.explained, opt));
      silenceList = VG.audio.silences(input.speech, input.duration, opt.silenceMin);
      slots = suggestSlots(silenceList, input.adCues || []);
      ran.push('C1', 'C4', 'A3');
    }
    findings = findings.concat(checkReading(input.cues, opt));
    findings = findings.concat(checkLength(input.cues, opt));
    ran.push('C5', 'C8');

    if (input.asr) {
      addHeardToMissing(findings, input.asr);
      findings = findings.concat(checkAccuracy(input.cues, input.asr, opt));
      ran.push('C6');
    }

    if (input.frames) {
      var texts = input.cues.map(function (c) { return c.text; });
      if (input.scriptText) texts.push(input.scriptText);
      // 소리로 전달된 정보(AI가 들은 말)도 전달된 것으로 봅니다.
      if (input.asr) texts.push(input.asr.map(function (c) { return c.text; }).join('\n'));
      var corpus = VG.entities.buildCorpus(texts);
      findings = findings.concat(checkScreenText(input.frames, corpus, opt.ocrInterval, slots, input.adCues));
      ran.push('A1');
    }

    findings.sort(function (a, b) { return a.start - b.start || a.rule.localeCompare(b.rule); });
    findings.forEach(function (f, i) { f.no = i + 1; });
    return { findings: findings, slots: slots, silences: silenceList, ran: ran, options: opt };
  }

  VG.rules = { run: run, DEFAULTS: DEFAULTS, fmt: fmt, fmt1: fmt1, BASIS: BASIS, recall: recall, heardIn: heardIn, splitNearMiddle: splitNearMiddle };
})(window.VG = window.VG || {});

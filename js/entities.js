/* 화면 글자와 자막·대본에서 중요한 정보(전화번호, 날짜, 시간, 웹 주소, 이메일, 금액)를 찾습니다. */
(function (VG) {
  'use strict';

  var KIND = {
    phone: '전화번호',
    date: '날짜',
    time: '시간',
    url: '웹 주소',
    email: '이메일',
    money: '금액'
  };

  function digits(s) { return s.replace(/\D/g, ''); }

  /** 글자 인식에서 흔한 오인식을 바로잡습니다 (숫자 사이의 O, l, 대시 종류 등). */
  function normalizeOcr(text) {
    return text
      .replace(/[‐‑‒–—―−]/g, '-')
      .replace(/[～〜]/g, '~')
      .replace(/(\d)[oO](?=\d)/g, '$10')
      .replace(/(\d)[lI|](?=\d)/g, '$11')
      .replace(/(\d)\s*[:;]\s*(\d{2})/g, '$1:$2');
  }

  function add(map, kind, key, label) {
    var id = kind + ':' + key;
    if (!map[id]) map[id] = { id: id, kind: kind, kindLabel: KIND[kind], key: key, label: label.trim() };
  }

  /**
   * 텍스트에서 정보를 찾아 { id: {kind, key, label} } 로 돌려줍니다.
   * spoken=true 이면 자막·대본처럼 말로 쓴 표현(오후 6시, 12월 1일부터 31일까지)도 읽습니다.
   */
  function extract(text, spoken) {
    var map = {};
    var t = normalizeOcr(text || '');
    var m, re;

    re = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
    while ((m = re.exec(t))) add(map, 'email', m[0].toLowerCase(), m[0]);
    var noEmail = t.replace(re, ' ');

    re = /(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:go\.kr|or\.kr|co\.kr|ac\.kr|re\.kr|kr|com|net|org))(?:\/[^\s]*)?/gi;
    while ((m = re.exec(noEmail))) {
      var host = m[1].toLowerCase().replace(/^www\./, '');
      add(map, 'url', host, m[0]);
    }
    var noUrl = noEmail.replace(re, ' ');

    re = /(?<!\d)(0\d{1,2})\s*[-.)]\s*(\d{3,4})\s*[-.]\s*(\d{4})(?!\d)/g;
    while ((m = re.exec(noUrl))) add(map, 'phone', m[1] + m[2] + m[3], m[0]);
    re = /(?<!\d)(1[5-9]\d{2})\s*-\s*(\d{4})(?!\d)/g;
    while ((m = re.exec(noUrl))) add(map, 'phone', m[1] + m[2], m[0]);
    var noPhone = noUrl
      .replace(/(?<!\d)(0\d{1,2})\s*[-.)]\s*(\d{3,4})\s*[-.]\s*(\d{4})(?!\d)/g, ' ')
      .replace(/(?<!\d)(1[5-9]\d{2})\s*-\s*(\d{4})(?!\d)/g, ' ');

    re = /(?<!\d)(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?/g;
    while ((m = re.exec(noPhone))) {
      var mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) add(map, 'date', mo + '-' + d, m[0]);
    }
    var noFullDate = noPhone.replace(re, ' ');
    re = /(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일/g;
    while ((m = re.exec(noFullDate))) {
      var mo2 = +m[1], d2 = +m[2];
      if (mo2 >= 1 && mo2 <= 12 && d2 >= 1 && d2 <= 31) add(map, 'date', mo2 + '-' + d2, m[0]);
    }
    // "12. 31." 처럼 점으로 쓴 월·일
    re = /(?<![\d.])(\d{1,2})\s*\.\s*(\d{1,2})\s*\.(?!\d)/g;
    while ((m = re.exec(noFullDate))) {
      var mo3 = +m[1], d3 = +m[2];
      if (mo3 >= 1 && mo3 <= 12 && d3 >= 1 && d3 <= 31) add(map, 'date', mo3 + '-' + d3, m[0]);
    }
    if (spoken) {
      // "12월 1일부터 31일까지" → 12-31
      re = /(\d{1,2})\s*월\s*\d{1,2}\s*일\s*(?:부터|~|-|에서)\s*(\d{1,2})\s*일/g;
      while ((m = re.exec(noFullDate))) add(map, 'date', (+m[1]) + '-' + (+m[2]), m[0]);
    }

    re = /(?<![\d.])([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?!\d)/g;
    while ((m = re.exec(noPhone))) add(map, 'time', String(+m[1]), m[0]);
    if (spoken) {
      re = /(오전|오후|낮|밤|저녁|새벽)?\s*(\d{1,2})\s*시/g;
      while ((m = re.exec(noPhone))) {
        var h = +m[2];
        if ((m[1] === '오후' || m[1] === '밤' || m[1] === '저녁') && h < 12) h += 12;
        if (h <= 24) add(map, 'time', String(h), m[0]);
      }
    }

    re = /(?<![\d,])(\d{1,3}(?:,\d{3})+|\d+)\s*(만\s*)?원/g;
    while ((m = re.exec(noPhone))) {
      var v = parseInt(digits(m[1]), 10) * (m[2] ? 10000 : 1);
      // 화면 글자에서 1,000원 미만 금액은 대부분 글자 인식 잡음입니다("200만 원"→"201 원").
      if (v > 0 && (spoken || v >= 1000)) add(map, 'money', String(v), m[0]);
    }
    return map;
  }

  /**
   * 자막·대본 전체에서 찾은 정보 목록. 전화번호는 큐별 숫자 열에 포함되는지도 확인할 수 있게 숫자 열을 함께 둡니다.
   */
  function buildCorpus(texts) {
    var map = {};
    var digitRuns = [];
    texts.forEach(function (t) {
      var e = extract(t, true);
      Object.keys(e).forEach(function (k) { map[k] = e[k]; });
      digitRuns.push(digits(t));
    });
    var lower = texts.join('\n').toLowerCase().replace(/\s+/g, '');
    return { map: map, digitRuns: digitRuns, lower: lower };
  }

  /** 금액을 "200만" / "1500" 같은 짧은 글자로 (글자 인식 오류 비교용) */
  function moneyForm(key) {
    var v = parseInt(key, 10);
    return v % 10000 === 0 ? (v / 10000) + '만' : String(v);
  }

  function editDistance(a, b) {
    var prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  /**
   * 화면 글자 인식은 숫자를 자주 틀리게 읽습니다(150만→750만, 4000만→074000만).
   * 자막·대본에 같은 자릿수에서 한 글자만 다르거나, 앞에 잡음 글자가 붙은 꼴의 금액이 있으면 그 금액 글자를 돌려줍니다.
   * 진짜 다른 금액(2000만과 4000만)일 수도 있으므로, 이 경우는 빈틈에서 빼지 않고 "확인 필요"로 낮춥니다.
   * 단위가 다르거나(2,000원과 200만 원) 자릿수가 다르면(20만과 200만) 다른 금액으로 봅니다.
   */
  function nearMoney(entity, corpus) {
    if (entity.kind !== 'money') return null;
    var f = moneyForm(entity.key);
    var hit = null;
    Object.keys(corpus.map).some(function (id) {
      var e = corpus.map[id];
      if (e.kind !== 'money') return false;
      var g = moneyForm(e.key);
      if ((f.slice(-1) === '만') !== (g.slice(-1) === '만')) return false;
      var near = (f.length === g.length && editDistance(f, g) <= 1) ||
        (f.length > g.length && f.length - g.length <= 2 && f.slice(-g.length) === g);
      if (near) hit = e.label;
      return near;
    });
    return hit;
  }

  function isMentioned(entity, corpus) {
    if (corpus.map[entity.id]) return true;
    if (entity.kind === 'phone') {
      return corpus.digitRuns.some(function (r) { return r.indexOf(entity.key) !== -1; });
    }
    if (entity.kind === 'url' || entity.kind === 'email') {
      return corpus.lower.indexOf(entity.key) !== -1;
    }
    return false;
  }

  VG.entities = { extract: extract, buildCorpus: buildCorpus, isMentioned: isMentioned, nearMoney: nearMoney, KIND: KIND };
})(window.VG = window.VG || {});

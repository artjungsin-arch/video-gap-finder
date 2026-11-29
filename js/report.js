/* S4 보고서: 화면·인쇄용 보고서와 CSV 내려받기 */
(function (VG) {
  'use strict';

  var TRACK = { caption: '자막', ad: '화면해설' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function range(f) { return VG.rules.fmt(f.start) + '–' + VG.rules.fmt(f.end); }

  function dateStr(d) {
    return d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + '. ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function stats(findings) {
    var s = { total: findings.length, caption: 0, ad: 0, '필수': 0, '권장': 0, '확인 필요': 0, done: 0, open: 0 };
    findings.forEach(function (f) {
      s[f.track]++;
      s[f.severity]++;
      if (f.status === '미처리') s.open++; else s.done++;
    });
    s.rate = s.total ? Math.round((s.done / s.total) * 100) : 100;
    return s;
  }

  var RULE_NAMES = {
    C1: '자막이 빠진 구간', C4: '자막 싱크', C5: '읽기 속도', C6: '자막 내용 확인(AI)', C8: '자막 길이', A1: '화면 글자 해설', A3: '해설 넣을 자리'
  };

  function render(state) {
    var r = state.result;
    var o = r.options;
    var s = stats(r.findings);
    var files = [state.files.video.name, state.files.subs.name];
    if (state.files.script) files.push(state.files.script.name);

    var rows = r.findings.map(function (f) {
      var status = f.status + (f.status === '예외 처리' ? (f.reason ? ': ' + f.reason : ': (사유 미입력)') : '');
      return '<tr>' +
        '<td>' + f.no + '</td>' +
        '<th scope="row" class="time">' + range(f) + '</th>' +
        '<td class="r-item">' + TRACK[f.track] + ' · ' + esc(f.type) + '<br><span class="sev ' + VG.app.sevClass(f.severity) + '">' + f.severity + '</span>' +
          (f.ai ? ' <span class="tag tag-ai">AI</span>' : '') + '</td>' +
        '<td>' + esc(f.what) + '</td>' +
        '<td>' + esc(f.fix) + '</td>' +
        '<td>' + esc(f.basis) + '</td>' +
        '<td>' + esc(status) + (f.memo ? '<br>메모: ' + esc(f.memo) : '') + '</td>' +
        '</tr>';
    }).join('');

    var slotRows = r.slots.map(function (sl) {
      return '<li>' + VG.rules.fmt(sl.start) + '–' + VG.rules.fmt(sl.end) + ' (' + (sl.end - sl.start).toFixed(1) + '초)</li>';
    }).join('');

    var notRun = ['C1', 'C4', 'C5', 'C8', 'A1', 'A3'].filter(function (c) { return r.ran.indexOf(c) === -1; });

    return '' +
      '<h1 id="report-title" tabindex="-1">빈틈 보고서</h1>' +
      '<dl class="r-meta">' +
        '<dt>영상</dt><dd>' + esc(state.title) + ' (' + VG.rules.fmt(state.duration) + ')</dd>' +
        '<dt>점검한 파일</dt><dd>' + files.map(esc).join(', ') + '</dd>' +
        '<dt>점검 일시</dt><dd>' + dateStr(state.checkedAt) + '</dd>' +
        '<dt>보고서 작성</dt><dd>' + dateStr(new Date()) + '</dd>' +
      '</dl>' +
      '<h2>요약</h2>' +
      '<ul class="r-stats">' +
        '<li><strong>' + s.total + '곳</strong>찾은 빈틈</li>' +
        '<li><strong>' + s.caption + ' / ' + s.ad + '</strong>자막 / 화면해설</li>' +
        '<li><strong>' + s['필수'] + ' · ' + s['권장'] + ' · ' + s['확인 필요'] + '</strong>필수 · 권장 · 확인 필요</li>' +
        '<li><strong>' + s.rate + '%</strong>처리율 (' + s.done + '/' + s.total + ')</li>' +
      '</ul>' +
      '<h2>빈틈 목록</h2>' +
      (r.findings.length ?
        '<div class="table-scroll"><table><thead><tr>' +
          '<th scope="col">번호</th><th scope="col">시간</th><th scope="col">항목</th>' +
          '<th scope="col" class="r-wide">찾은 내용</th><th scope="col" class="r-wide">권장 수정</th><th scope="col">관련 기준</th><th scope="col">처리 상태</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<p>점검한 항목에서 빈틈을 찾지 못했습니다.</p>') +
      (r.slots.length ? '<h2>해설 넣을 자리</h2><p class="hint">대사와 해설이 없는 빈 시간입니다. 화면해설을 넣을 수 있습니다.</p><ul>' + slotRows + '</ul>' : '') +
      '<h2>점검 기준</h2>' +
      '<ul class="r-criteria">' +
        '<li>자막 누락: 자막 없이 말소리가 ' + o.c1Min + '초 이상 이어질 때</li>' +
        '<li>자막 싱크: 자막이 말보다 ' + o.syncMax + '초 이상 늦게 나올 때</li>' +
        '<li>읽기 속도: 초당 ' + o.cpsMax + '자(공백 제외) 초과, 또는 표시 시간 ' + o.minDur + '초 미만</li>' +
        '<li>자막 길이: 자막 하나 ' + o.maxChars + '자, 한 줄 ' + o.maxLineChars + '자, ' + o.maxLines + '줄 초과 (공백 포함, 가치봄 한글자막제작 가이드라인 2025 참고)</li>' +
        '<li>화면 글자 해설: ' + o.ocrInterval + '초 간격으로 화면 글자를 읽어 전화번호·날짜·시간·웹 주소·이메일·금액이 자막과 화면해설 대본에 있는지 확인</li>' +
        '<li>해설 넣을 자리: 대사와 해설이 없는 시간이 ' + o.silenceMin + '초 이상일 때</li>' +
        (r.ran.indexOf('C6') !== -1 ? '<li>자막 내용 확인(AI, 실험): 브라우저 안에서 실행한 AI 음성 인식(Whisper)이 받아 적은 말과 자막의 일치 비율이 ' + Math.round(o.asrMatchMin * 100) + '% 미만일 때. AI 결과는 사람이 확인해야 합니다.</li>' : '') +
        (notRun.length ? '<li>이번에 점검하지 못한 항목: ' + notRun.map(function (c) { return RULE_NAMES[c]; }).join(', ') + '</li>' : '') +
      '</ul>' +
      '<p class="disclaimer">이 결과는 자동 분석으로 만든 수정·보완 참고 자료이며 웹 접근성 인증 심사를 대신하지 않습니다. "확인 필요" 항목은 사람이 직접 보고 판단해 주세요. 영상 빈틈 찾기는 영상을 서버로 전송하지 않고 브라우저 안에서만 분석합니다.</p>';
  }

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCSV(state) {
    var head = ['번호', '시작', '끝', '구분', '항목', '심각도', '찾은 내용', '권장 수정', '관련 기준', '처리 상태', '예외 사유', '메모'];
    var lines = [head.map(csvCell).join(',')];
    state.result.findings.forEach(function (f) {
      lines.push([
        f.no, VG.rules.fmt1(f.start), VG.rules.fmt1(f.end), TRACK[f.track], f.type, f.severity,
        f.what, f.fix, f.basis, f.status, f.reason, f.memo
      ].map(csvCell).join(','));
    });
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  function downloadCSV(state) {
    var blob = new Blob([toCSV(state)], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    var d = state.checkedAt;
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    a.href = URL.createObjectURL(blob);
    a.download = '빈틈보고서_' + state.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) + '_' + stamp + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  VG.report = { render: render, toCSV: toCSV, downloadCSV: downloadCSV, stats: stats };
})(window.VG = window.VG || {});

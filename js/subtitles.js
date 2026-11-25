/* 자막(SRT·VTT)과 화면해설 대본(TXT) 읽기 */
(function (VG) {
  'use strict';

  var TIME_RE = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/;

  function parseTime(str) {
    var m = TIME_RE.exec(String(str).trim());
    if (!m) return null;
    var h = m[1] ? parseInt(m[1], 10) : 0;
    var min = parseInt(m[2], 10);
    var s = parseInt(m[3], 10);
    var ms = m[4] ? parseInt((m[4] + '00').slice(0, 3), 10) : 0;
    if (min > 59 || s > 59) return null;
    return h * 3600 + min * 60 + s + ms / 1000;
  }

  function cleanText(t) {
    return t
      .replace(/<[^>]+>/g, '')        // <i>, <c.yellow>, <v 화자>
      .replace(/\{\\[^}]*\}/g, '')    // {\an8}
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .trim();
  }

  function stripBom(text) { return text.replace(/^﻿/, ''); }

  /**
   * SRT 또는 VTT 텍스트를 읽어 [{start, end, text, line}] 로 돌려줍니다.
   * 형식 오류는 줄 번호와 함께 Error 로 던집니다.
   */
  function parseSubtitles(text) {
    var lines = stripBom(text).replace(/\r\n?/g, '\n').split('\n');
    var cues = [];
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (line.indexOf('-->') !== -1) {
        var parts = line.split('-->');
        var startStr = parts[0].trim();
        var endStr = (parts[1] || '').trim().split(/\s+/)[0];
        var start = parseTime(startStr);
        var end = parseTime(endStr);
        if (start === null || end === null) {
          throw new Error((i + 1) + '번째 줄의 시간 형식이 올바르지 않습니다. "00:01:05,200 --> 00:01:08,000" 형식으로 고쳐 주세요.');
        }
        if (end <= start) {
          throw new Error((i + 1) + '번째 줄의 끝 시간이 시작 시간보다 빠르거나 같습니다. 시간을 확인해 주세요.');
        }
        var textLines = [];
        i++;
        while (i < lines.length && lines[i].trim() !== '' && lines[i].indexOf('-->') === -1) {
          textLines.push(lines[i]);
          i++;
        }
        // 다음 큐 번호(SRT)가 텍스트에 섞이지 않도록 마지막 줄이 숫자뿐이면 제거
        if (textLines.length > 1 && /^\d+$/.test(textLines[textLines.length - 1].trim()) &&
            i < lines.length && lines[i].indexOf('-->') !== -1) {
          textLines.pop();
        }
        var body = cleanText(textLines.join('\n'));
        cues.push({ start: start, end: end, text: body, line: i + 1 });
        continue;
      }
      i++;
    }
    if (!cues.length) {
      throw new Error('자막 파일에서 자막을 찾지 못했습니다. SRT 또는 VTT 형식인지 확인해 주세요.');
    }
    cues.sort(function (a, b) { return a.start - b.start; });
    return cues;
  }

  var SCRIPT_LINE_RE = /^\s*\[?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?\s*(?:(?:-->|[-~–])\s*\[?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?)?\s*[:\-]?\s*(.*)$/;

  /**
   * 화면해설 대본 읽기.
   * - SRT/VTT 형식이면 그대로 읽습니다.
   * - "[00:01:12] 내용" 또는 "00:01:12 - 00:01:16 내용" 줄은 시간이 있는 해설로 읽습니다.
   * - 시간이 없는 줄은 글자 비교(A1)에만 씁니다.
   */
  function parseScript(text) {
    text = stripBom(text);
    if (text.indexOf('-->') !== -1) {
      var subs = parseSubtitles(text);
      return { cues: subs, text: subs.map(function (c) { return c.text; }).join('\n'), timed: true };
    }
    var lines = text.replace(/\r\n?/g, '\n').split('\n');
    var cues = [];
    var all = [];
    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;
      var m = SCRIPT_LINE_RE.exec(line);
      if (m && parseTime(m[1]) !== null) {
        var start = parseTime(m[1]);
        var end = m[2] ? parseTime(m[2]) : null;
        var body = cleanText(m[3] || '');
        cues.push({ start: start, end: end, text: body });
        all.push(body);
      } else {
        all.push(cleanText(line));
      }
    });
    cues.sort(function (a, b) { return a.start - b.start; });
    cues.forEach(function (c, idx) {
      if (c.end === null || c.end <= c.start) {
        var est = Math.max(1.5, c.text.replace(/\s/g, '').length / 6);
        var next = cues[idx + 1];
        c.end = next ? Math.min(c.start + est, next.start) : c.start + est;
        if (c.end <= c.start) c.end = c.start + 1;
      }
    });
    return { cues: cues, text: all.join('\n'), timed: cues.length > 0 };
  }

  function vttTime(t) {
    var h = Math.floor(t / 3600);
    var m = Math.floor((t % 3600) / 60);
    var s = t % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' +
      s.toFixed(3).padStart(6, '0');
  }

  function toVTT(cues) {
    return 'WEBVTT\n\n' + cues.map(function (c) {
      return vttTime(c.start) + ' --> ' + vttTime(c.end) + '\n' + c.text;
    }).join('\n\n') + '\n';
  }

  VG.subtitles = { parseTime: parseTime, parseSubtitles: parseSubtitles, parseScript: parseScript, toVTT: toVTT };
})(window.VG = window.VG || {});

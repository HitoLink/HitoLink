/* =============================================================
 * バーコ工房 — バーコードの符号化 (依存 0・自前)
 *
 * JAN (EAN-13 / EAN-8)・Code128 (B と C を自動で切り替え)・Code39 を
 * 「0/1 のモジュール列」に変換する。描画は app.js (canvas) 側。
 * ブラウザでは window.BarcoEncoder、Node では require() で使える
 * (tests/encode.test.js が同じファイルを試験する)。
 *
 * 古い Safari でも動くよう ES5 の書き方だけを使う。
 * ============================================================= */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BarcoEncoder = factory();
})(this, function () {
  "use strict";

  // ---------------------------------------------------------------
  // 共通: 全角英数・記号を半角に寄せる (日本語キーボードの打ち間違い対策)
  // ---------------------------------------------------------------
  function toHalfWidth(s) {
    var out = "";
    var changed = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xff01 && c <= 0xff5e) { out += String.fromCharCode(c - 0xfee0); changed = true; }
      else if (c === 0x3000) { out += " "; changed = true; }
      else out += s.charAt(i);
    }
    return { text: out, changed: changed };
  }

  function fail(message, extra) {
    var r = { ok: false, error: message };
    if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) r[k] = extra[k];
    return r;
  }

  function quoteChars(list) {
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length && out.length < 5; i++) {
      var ch = list[i] === " " ? "空白" : list[i];
      if (!seen[ch]) { seen[ch] = true; out.push("「" + ch + "」"); }
    }
    return out.join("");
  }

  // ---------------------------------------------------------------
  // JAN (EAN-13 / EAN-8)
  // ---------------------------------------------------------------
  var EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011",
               "0110001", "0101111", "0111011", "0110111", "0001011"];
  var EAN_G = [];
  var EAN_R = [];
  (function () {
    for (var d = 0; d < 10; d++) {
      var l = EAN_L[d];
      var r = "";
      for (var i = 0; i < 7; i++) r += l.charAt(i) === "1" ? "0" : "1";
      EAN_R.push(r);
      EAN_G.push(r.split("").reverse().join(""));
    }
  })();
  // 1 桁目 (左外に印字される数字) で決まる左 6 桁の L/G の並び
  var EAN13_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
                      "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

  /**
   * チェックデジット (モジュラス 10・ウェイト 3-1)。
   * 右端 (チェックデジットのすぐ左) の桁から 3,1,3,1... を掛けて足す。
   * EAN-13 でも EAN-8 でも同じ式になる。
   */
  function eanCheckDigit(body) {
    var sum = 0;
    for (var i = 0; i < body.length; i++) {
      var d = +body.charAt(body.length - 1 - i);
      sum += d * (i % 2 === 0 ? 3 : 1);
    }
    return (10 - (sum % 10)) % 10;
  }

  function cleanDigits(raw) {
    var hw = toHalfWidth(raw);
    var s = hw.text.replace(/[\s\-]/g, "");
    return { text: s, changed: hw.changed || s !== hw.text };
  }

  function encodeEAN(raw, len) {
    var name = len === 13 ? "JAN-13 (EAN-13)" : "JAN-8 (EAN-8)";
    var c = cleanDigits(raw);
    var s = c.text;
    var notes = [];
    if (c.changed) notes.push("全角・空白・ハイフンを取り除きました");
    if (s === "") return fail("数字を入れてください。");
    if (!/^[0-9]+$/.test(s)) {
      var bad = s.replace(/[0-9]/g, "").split("");
      return fail(name + " は数字だけです。" + quoteChars(bad) + "は使えません。");
    }
    var bodyLen = len - 1;
    var full;
    if (s.length === bodyLen) {
      var cd = eanCheckDigit(s);
      full = s + cd;
      notes.push("チェックデジット " + cd + " を自動で付けました");
    } else if (s.length === len) {
      var want = eanCheckDigit(s.slice(0, bodyLen));
      var got = +s.charAt(bodyLen);
      if (want !== got) {
        return fail("最後の桁（チェックデジット）が合いません。" + s.slice(0, bodyLen) +
          " なら最後は " + want + " です（入っているのは " + got + "）。数字の打ち間違いがないかも見てください。",
          { suggestion: s.slice(0, bodyLen) + want });
      }
      full = s;
      notes.push("チェックデジットは正しいです");
    } else {
      var hint = len === 13
        ? "12 桁（チェックデジットを自動で付ける）か 13 桁で入れてください。"
        : "7 桁（チェックデジットを自動で付ける）か 8 桁で入れてください。";
      var other = "";
      if (len === 13 && (s.length === 7 || s.length === 8)) other = "8 桁なら JAN-8 を選んでください。";
      if (len === 8 && (s.length === 12 || s.length === 13)) other = "13 桁なら JAN-13 を選んでください。";
      return fail(name + " は桁数が合いません（いま " + s.length + " 桁）。" + hint + other);
    }

    var m = "101";
    var guards = [[0, 3]];
    var hri = [];
    var i;
    if (len === 13) {
      var parity = EAN13_PARITY[+full.charAt(0)];
      for (i = 1; i <= 6; i++) {
        var d = +full.charAt(i);
        m += parity.charAt(i - 1) === "L" ? EAN_L[d] : EAN_G[d];
      }
      guards.push([45, 50]);
      m += "01010";
      for (i = 7; i <= 12; i++) m += EAN_R[+full.charAt(i)];
      m += "101";
      guards.push([92, 95]);
      hri = [
        { text: full.charAt(0), from: -8, to: -1 },
        { text: full.slice(1, 7), from: 3, to: 45 },
        { text: full.slice(7), from: 50, to: 92 }
      ];
      return { ok: true, type: "ean13", value: full, text: full, modules: m,
        quietLeft: 11, quietRight: 7, guards: guards, hri: hri, notes: notes };
    }
    for (i = 0; i < 4; i++) m += EAN_L[+full.charAt(i)];
    guards.push([31, 36]);
    m += "01010";
    for (i = 4; i < 8; i++) m += EAN_R[+full.charAt(i)];
    m += "101";
    guards.push([64, 67]);
    hri = [
      { text: full.slice(0, 4), from: 3, to: 31 },
      { text: full.slice(4), from: 36, to: 64 }
    ];
    return { ok: true, type: "ean8", value: full, text: full, modules: m,
      quietLeft: 7, quietRight: 7, guards: guards, hri: hri, notes: notes };
  }

  // ---------------------------------------------------------------
  // Code128 (コードセット B と C。A は使わない)
  // ---------------------------------------------------------------
  // 値 0..106 の「バー・スペースの幅」(各 11 モジュール、ストップだけ 13)
  var C128 = [
    "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
    "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
    "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
    "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
    "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
    "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
    "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
    "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
    "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
    "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
    "114131", "311141", "411131", "211412", "211214", "211232", "2331112"
  ];
  var C128_CODE_C = 99, C128_CODE_B = 100;
  var C128_START_B = 104, C128_START_C = 105, C128_STOP = 106;
  var C128_MAX = 80;

  function widthsToModules(w) {
    var m = "";
    for (var i = 0; i < w.length; i++) {
      var n = +w.charAt(i);
      var bit = i % 2 === 0 ? "1" : "0";
      for (var j = 0; j < n; j++) m += bit;
    }
    return m;
  }

  function isDigit(s, i) {
    var c = s.charCodeAt(i);
    return c >= 48 && c <= 57;
  }

  /**
   * B と C の切り替えを、記号の数が最少になるように決める (動的計画法)。
   * cost[i][set] = 位置 i から後ろを、いま set の状態で符号化するのに要る記号数。
   * 返り値は値 (0..105) の並び (スタート記号を含み、チェック記号・ストップは含まない)。
   */
  function code128Values(s) {
    var n = s.length;
    var INF = 1e9;
    var costB = new Array(n + 1), costC = new Array(n + 1);
    var stepB = new Array(n + 1), stepC = new Array(n + 1);
    costB[n] = 0; costC[n] = 0;
    for (var i = n - 1; i >= 0; i--) {
      var pair = i + 1 < n && isDigit(s, i) && isDigit(s, i + 1);
      // C の状態
      var cStay = pair ? 1 + costC[i + 2] : INF;
      var cSwitch = 1 + 1 + costB[i + 1]; // CODE B を出してから B で 1 文字
      if (cStay <= cSwitch) { costC[i] = cStay; stepC[i] = "pair"; }
      else { costC[i] = cSwitch; stepC[i] = "toB"; }
      // B の状態
      var bStay = 1 + costB[i + 1];
      var bSwitch = pair ? 1 + 1 + costC[i + 2] : INF; // CODE C を出してから C で 2 桁
      if (bStay <= bSwitch) { costB[i] = bStay; stepB[i] = "char"; }
      else { costB[i] = bSwitch; stepB[i] = "toC"; }
    }
    var startC = n >= 2 && isDigit(s, 0) && isDigit(s, 1) && costC[0] < costB[0];
    var vals = [startC ? C128_START_C : C128_START_B];
    var set = startC ? "C" : "B";
    var p = 0;
    while (p < n) {
      if (set === "C") {
        if (stepC[p] === "pair") { vals.push(+s.substr(p, 2)); p += 2; }
        else { vals.push(C128_CODE_B); set = "B"; vals.push(s.charCodeAt(p) - 32); p += 1; }
      } else {
        if (stepB[p] === "char") { vals.push(s.charCodeAt(p) - 32); p += 1; }
        else { vals.push(C128_CODE_C); set = "C"; vals.push(+s.substr(p, 2)); p += 2; }
      }
    }
    return vals;
  }

  function encodeCode128(raw) {
    var notes = [];
    var hw = toHalfWidth(raw);
    var s = hw.text;
    if (hw.changed) notes.push("全角の英数字を半角にしました");
    if (s === "") return fail("文字か数字を入れてください。");
    var bad = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 32 || c > 126) bad.push(s.charAt(i));
    }
    if (bad.length) {
      return fail("Code128 で使えるのは半角の英数字と記号だけです。" + quoteChars(bad) +
        "は使えません（ひらがな・漢字・絵文字は入りません）。");
    }
    if (s.length > C128_MAX) {
      return fail("長すぎます（いま " + s.length + " 文字）。読み取りやすさのため " + C128_MAX + " 文字までにしています。");
    }
    var vals = code128Values(s);
    var sum = vals[0];
    for (i = 1; i < vals.length; i++) sum += vals[i] * i;
    var check = sum % 103;
    var m = "";
    for (i = 0; i < vals.length; i++) m += widthsToModules(C128[vals[i]]);
    m += widthsToModules(C128[check]);
    m += widthsToModules(C128[C128_STOP]);
    var usedC = false, usedB = false;
    for (i = 0; i < vals.length; i++) {
      if (vals[i] === C128_START_C || vals[i] === C128_CODE_C) usedC = true;
      if (vals[i] === C128_START_B || vals[i] === C128_CODE_B) usedB = true;
    }
    return { ok: true, type: "code128", value: s, text: s, modules: m,
      quietLeft: 10, quietRight: 10, guards: [], hri: null, notes: notes,
      values: vals, check: check,
      sets: (usedB ? "B" : "") + (usedB && usedC ? "+" : "") + (usedC ? "C" : "") };
  }

  // ---------------------------------------------------------------
  // Code39 (細:太 = 1:3、文字のあいだは細いスペース 1)
  // ---------------------------------------------------------------
  var C39_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%";
  // バー・スペース・バー… の順で 9 本 (n=細, w=太)。並びは C39_CHARS と同じ
  var C39 = [
    "nnnwwnwnn", "wnnwnnnnw", "nnwwnnnnw", "wnwwnnnnn", "nnnwwnnnw",
    "wnnwwnnnn", "nnwwwnnnn", "nnnwnnwnw", "wnnwnnwnn", "nnwwnnwnn",
    "wnnnnwnnw", "nnwnnwnnw", "wnwnnwnnn", "nnnnwwnnw", "wnnnwwnnn",
    "nnwnwwnnn", "nnnnnwwnw", "wnnnnwwnn", "nnwnnwwnn", "nnnnwwwnn",
    "wnnnnnnww", "nnwnnnnww", "wnwnnnnwn", "nnnnwnnww", "wnnnwnnwn",
    "nnwnwnnwn", "nnnnnnwww", "wnnnnnwwn", "nnwnnnwwn", "nnnnwnwwn",
    "wwnnnnnnw", "nwwnnnnnw", "wwwnnnnnn", "nwnnwnnnw", "wwnnwnnnn",
    "nwwnwnnnn", "nwnnnnwnw", "wwnnnnwnn", "nwwnnnwnn", "nwnwnwnnn",
    "nwnwnnnwn", "nwnnnwnwn", "nnnwnwnwn"
  ];
  var C39_STAR = "nwnnwnwnn";
  var C39_WIDE = 3;
  var C39_MAX = 40;

  function c39Modules(pattern) {
    var m = "";
    for (var i = 0; i < pattern.length; i++) {
      var n = pattern.charAt(i) === "w" ? C39_WIDE : 1;
      var bit = i % 2 === 0 ? "1" : "0";
      for (var j = 0; j < n; j++) m += bit;
    }
    return m;
  }

  /** モジュラス 43 のチェック文字 (付けるかは選べる) */
  function code39CheckChar(s) {
    var sum = 0;
    for (var i = 0; i < s.length; i++) sum += C39_CHARS.indexOf(s.charAt(i));
    return C39_CHARS.charAt(sum % 43);
  }

  function encodeCode39(raw, opts) {
    opts = opts || {};
    var notes = [];
    var hw = toHalfWidth(raw);
    var s = hw.text;
    if (hw.changed) notes.push("全角の英数字を半角にしました");
    if (s === "") return fail("英数字を入れてください。");
    if (s.indexOf("*") !== -1) {
      return fail("「*」は Code39 の始まりと終わりの印なので、中には入れられません。");
    }
    var up = s.toUpperCase();
    if (up !== s) { notes.push("小文字を大文字にしました（Code39 は大文字だけ）"); s = up; }
    var bad = [];
    for (var i = 0; i < s.length; i++) if (C39_CHARS.indexOf(s.charAt(i)) === -1) bad.push(s.charAt(i));
    if (bad.length) {
      return fail("Code39 で使えるのは 0〜9・A〜Z と「- . 空白 $ / + %」だけです。" + quoteChars(bad) +
        "は使えません。ほかの記号を使うなら Code128 を選んでください。");
    }
    if (s.length > C39_MAX) {
      return fail("長すぎます（いま " + s.length + " 文字）。Code39 は横に長くなるので " + C39_MAX + " 文字までにしています。");
    }
    var data = s;
    if (opts.checkChar) {
      var cc = code39CheckChar(s);
      data = s + cc;
      notes.push("チェック文字「" + (cc === " " ? "空白" : cc) + "」を付けました");
    }
    var m = c39Modules(C39_STAR) + "0";
    for (i = 0; i < data.length; i++) m += c39Modules(C39[C39_CHARS.indexOf(data.charAt(i))]) + "0";
    m += c39Modules(C39_STAR);
    return { ok: true, type: "code39", value: data, text: data, modules: m,
      quietLeft: 10, quietRight: 10, guards: [], hri: null, notes: notes };
  }

  // ---------------------------------------------------------------
  // 入口
  // ---------------------------------------------------------------
  var TYPES = {
    ean13: { label: "JAN-13", sub: "EAN-13・お店の商品", placeholder: "例）490123456789（12 桁で最後を自動）" },
    ean8: { label: "JAN-8", sub: "EAN-8・短縮版", placeholder: "例）4912345（7 桁で最後を自動）" },
    code128: { label: "Code128", sub: "英数字・記号・管理番号", placeholder: "例）ABC-12345" },
    code39: { label: "Code39", sub: "英大文字と数字・備品", placeholder: "例）BIHIN-001" }
  };

  function encode(type, raw, opts) {
    raw = raw == null ? "" : String(raw);
    if (type === "ean13") return encodeEAN(raw, 13);
    if (type === "ean8") return encodeEAN(raw, 8);
    if (type === "code128") return encodeCode128(raw);
    if (type === "code39") return encodeCode39(raw, opts);
    return fail("バーコードの種類が分かりません。");
  }

  return {
    encode: encode,
    TYPES: TYPES,
    eanCheckDigit: eanCheckDigit,
    code39CheckChar: code39CheckChar,
    code128Values: code128Values,
    _tables: { C128: C128, C39: C39, C39_CHARS: C39_CHARS, EAN_L: EAN_L, EAN_G: EAN_G, EAN_R: EAN_R }
  };
});

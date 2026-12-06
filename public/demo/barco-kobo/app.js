/* =============================================================
 * バーコ工房 — 品名を打つだけで、バーコードのラベル (client-only)
 *
 * 流れ: 何に貼る？ (お店の自家製品 / 備品 / 番号はもう持っている)
 *   → 一覧 (品名・番号・枚数。番号はアプリが振る) → 刷る (A4 ラベル)。
 * 画面は「何に貼る？」と、下のタブの 3 つ (一覧・刷る・設定)。URL の # で切り替える。
 * 符号化は barcode.js (自前・依存 0)、描画は canvas。
 * 保存は localStorage だけ。外部への送信はしない。
 * 古い Safari でも動くよう ES5 の書き方だけを使う
 * (let/const・アロー関数・テンプレート文字列・?. を使わない)。
 * ============================================================= */
(function () {
  "use strict";

  var B = window.BarcoEncoder;
  var K = {
    lists: "barco.lists.v2",
    settings: "barco.settings.v2",
    look: "barco.look.v1",
    sheet: "barco.sheet.v2",
    own: "barco.own.v2"
  };
  // v0.1 の保存場所 (履歴は「番号はもう持っている」の一覧に 1 回だけ移す)
  var OLD = ["barco.state.v1", "barco.history.v1", "barco.settings.v1", "barco.sheet.v1"];

  var MODES = {
    shop: { name: "お店の自家製品", type: "ean13", layout: "a12", count: 12 },
    bihin: { name: "備品・管理番号", type: "code128", layout: "a44", count: 1 },
    own: { name: "番号はもう持っている", type: null, layout: "a24", count: 1 }
  };
  var DEFAULT_LOOK = { module: 3, height: 50, quiet: 1, showText: true, color: "#000000", bg: "white", print: 1, thick: false };
  var DEFAULT_SETTINGS = { mode: null, shopNoteSeen: false };
  var DEFAULT_SHEET = { layouts: { shop: "a12", bihin: "a44", own: "a24" }, memo: true, border: true, skip: 0 };
  var DEFAULT_LISTS = {
    shop: { items: [], head: "2", next: 1 },
    bihin: { items: [], prefix: "BIHIN-", digits: 3, next: 1 },
    own: { items: [], type: "ean13" }
  };
  var LABELS = {
    ean13: "数字（12 桁か 13 桁）",
    ean8: "数字（7 桁か 8 桁）",
    code128: "半角の英数字・記号",
    code39: "英大文字・数字と - . $ / + % 空白"
  };
  var SCREENS = ["start", "list", "print", "settings"];
  var MODULE_MM = 0.33; // JAN の標準倍率 (100%) の細いバー 1 本の幅
  // A4 の割り付け (mm)。x, y = 左上のラベルの位置、w, h = ラベル 1 片、gx, gy = ラベルの間隔。
  // エーワンの寸法は公式サイトの面付け図から (2026-12-06 確認)
  //   72212 (F12A4-1) https://www.a-one.co.jp/product/search/detail.php?id=72212
  //   72224 (F24A4-3) https://www.a-one.co.jp/product/search/detail.php?id=72224
  //   72244 (F44A4-1) https://www.a-one.co.jp/product/search/detail.php?id=72244
  // 汎用 (12 / 24 / 44) は余白を決め打ちした割り付け。
  function generic(cols, rows, mx, my) {
    return { cols: cols, rows: rows, x: mx, y: my, w: (210 - mx * 2) / cols, h: (297 - my * 2) / rows, gx: 0, gy: 0, name: "汎用 " + cols * rows + " 面" };
  }
  var LAYOUTS = {
    a12: { cols: 2, rows: 6, x: 18.6, y: 21.2, w: 86.4, h: 42.3, gx: 0, gy: 0, name: "エーワン 72212 など（12 面）" },
    a24: { cols: 3, rows: 8, x: 6, y: 12.9, w: 66, h: 33.9, gx: 0, gy: 0, name: "エーワン 72224 など（24 面）" },
    a44: { cols: 4, rows: 11, x: 8.4, y: 8.8, w: 48.3, h: 25.4, gx: 0, gy: 0, name: "エーワン 72244 など（44 面）" },
    "12": generic(2, 6, 10, 13),
    "24": generic(3, 8, 8, 13),
    "44": generic(4, 11, 6, 10)
  };
  var ITEMS_MAX = 500;   // 1 つの一覧の品数
  var COUNT_MAX = 500;   // 1 品の枚数
  var LABELS_MAX = 3000; // 1 回に刷る枚数

  // ============================================================
  // Storage (古い Safari のプライベートモードでは setItem が例外を出す)
  // ============================================================
  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  var storageWarned = false;
  function store(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); }
    catch (e) {
      if (!storageWarned) { storageWarned = true; snack("この端末では保存できません（プライベートモード？）", "error"); }
    }
  }
  function extend(base, over) {
    var o = {}, k;
    for (k in base) if (base.hasOwnProperty(k)) o[k] = base[k];
    if (over && typeof over === "object") for (k in over) if (over.hasOwnProperty(k) && base.hasOwnProperty(k)) o[k] = over[k];
    return o;
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function trim(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, ""); }
  function pad(n, w) { var s = String(n); while (s.length < w) s = "0" + s; return s; }
  function clampInt(v, lo, hi, dflt) {
    var n = Math.floor(+v);
    if (isNaN(n)) n = dflt;
    return Math.max(lo, Math.min(hi, n));
  }

  var settings = extend(DEFAULT_SETTINGS, load(K.settings, null));
  if (settings.mode && !MODES[settings.mode]) settings.mode = null;
  var look = extend(DEFAULT_LOOK, load(K.look, null));
  var sheet = extend(DEFAULT_SHEET, load(K.sheet, null));
  sheet.layouts = extend(DEFAULT_SHEET.layouts, sheet.layouts);
  var ownInput = extend({ value: "", name: "", c39check: false }, load(K.own, null));

  var savedLists = load(K.lists, null);
  var lists = {};
  (function () {
    for (var m in DEFAULT_LISTS) if (DEFAULT_LISTS.hasOwnProperty(m)) {
      var l = extend(DEFAULT_LISTS[m], savedLists && savedLists[m]);
      if (!Array.isArray(l.items)) l.items = [];
      lists[m] = l;
    }
    if (!B.TYPES[lists.own.type]) lists.own.type = "ean13";
    // v0.1 の履歴を「番号はもう持っている」に移す (1 回だけ)
    if (!savedLists) {
      var old = load("barco.history.v1", []);
      if (Array.isArray(old)) {
        for (var i = 0; i < old.length && lists.own.items.length < ITEMS_MAX; i++) {
          var h = old[i];
          if (h && B.TYPES[h.type] && B.encode(h.type, h.value).ok) {
            lists.own.items.push({ id: uid(), name: h.memo || "", type: h.type, value: h.value, count: 1 });
          }
        }
      }
    }
  })();
  function saveLists() { store(K.lists, lists); }
  function mode() { return settings.mode || "shop"; }
  function cur() { return lists[mode()]; }

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function each(list, fn) { for (var i = 0; i < list.length; i++) fn(list[i], i); }
  function qsa(sel, root) { return (root || document).querySelectorAll(sel); }
  function closest(el, sel) { return el && el.closest ? el.closest(sel) : null; }

  // ============================================================
  // 描画 (canvas)
  // ============================================================
  function isEan(type) { return type === "ean13" || type === "ean8"; }

  function measure(enc, lk, mw) {
    var ean = isEan(enc.type);
    var n = enc.modules.length;
    var qL = Math.round(enc.quietLeft * lk.quiet) * mw;
    var qR = Math.round(enc.quietRight * lk.quiet) * mw;
    var pad5 = Math.round(mw * 5);
    var barH = Math.max(8, Math.round(lk.height * mw));
    var font = ean ? Math.round(mw * 9) : Math.max(10, Math.round(mw * 8));
    var showText = !!lk.showText;
    var guardExt = ean && showText ? Math.round(font * 0.55) : 0;
    var textTop = pad5 + barH + (ean ? Math.round(mw * 1) : Math.round(mw * 2.5));
    var H = showText ? textTop + Math.round(font * 1.05) + pad5 : pad5 + barH + guardExt + pad5;
    return { mw: mw, n: n, qL: qL, qR: qR, W: qL + n * mw + qR, H: H, top: pad5, barH: barH,
      guardExt: guardExt, font: font, textTop: textTop, showText: showText, ean: ean };
  }

  function inGuard(enc, i) {
    for (var g = 0; g < enc.guards.length; g++) if (i >= enc.guards[g][0] && i < enc.guards[g][1]) return true;
    return false;
  }

  /** canvas にバーコードを描く。mw = 細いバー 1 本の px */
  function drawBarcode(canvas, enc, lk, mw) {
    var L = measure(enc, lk, mw);
    canvas.width = L.W;
    canvas.height = L.H;
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, L.W, L.H);
    if (lk.bg !== "clear") { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, L.W, L.H); }
    ctx.fillStyle = lk.color;
    var m = enc.modules;
    var i = 0;
    while (i < L.n) {
      if (m.charAt(i) === "1") {
        var j = i;
        while (j < L.n && m.charAt(j) === "1") j++;
        var h = L.barH + (inGuard(enc, i) ? L.guardExt : 0);
        ctx.fillRect(L.qL + i * mw, L.top, (j - i) * mw, h);
        i = j;
      } else i++;
    }
    if (!L.showText) return L;
    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    var family = "Helvetica, Arial, sans-serif";
    if (L.ean) {
      ctx.font = "500 " + L.font + "px " + family;
      each(enc.hri, function (seg) {
        var k = seg.text.length;
        var cell = (seg.to - seg.from) / k;
        for (var c = 0; c < k; c++) {
          var x = L.qL + (seg.from + cell * (c + 0.5)) * mw;
          ctx.fillText(seg.text.charAt(c), x, L.textTop);
        }
      });
    } else {
      var size = L.font;
      ctx.font = "500 " + size + "px " + family;
      var maxW = L.n * mw;
      while (size > 8 && ctx.measureText(enc.text).width > maxW) {
        size -= 1;
        ctx.font = "500 " + size + "px " + family;
      }
      ctx.fillText(enc.text, L.qL + maxW / 2, L.textTop);
    }
    return L;
  }

  function physMM(enc, lk, scale) {
    var L = measure(enc, lk, 1);
    var mm = MODULE_MM * (scale || 1);
    return { w: L.W * mm, h: L.H * mm, module: mm };
  }

  function lookForSheet() {
    // シートでは白背景で描く (透明だと切り取り線と重なって見にくい)
    var lk = extend(DEFAULT_LOOK, look);
    lk.bg = "white";
    return lk;
  }

  var encCache = {};
  function encItem(item) {
    var key = item.type + "|" + item.value;
    if (!encCache[key]) encCache[key] = B.encode(item.type, item.value);
    return encCache[key];
  }

  // ============================================================
  // 番号を振る
  // ============================================================
  function shopCode(n) {
    var l = lists.shop;
    var w = 12 - l.head.length;
    if (String(n).length > w) return null;
    var r = B.encode("ean13", l.head + pad(n, w));
    return r.ok ? r.value : null;
  }
  function bihinCode(prefix, n, digits) { return prefix + pad(n, digits); }
  function hasValue(list, type, value) {
    for (var i = 0; i < list.items.length; i++) if (list.items[i].type === type && list.items[i].value === value) return true;
    return false;
  }
  /** 次に振る番号 (一覧にもうある番号は飛ばす) */
  function peekNext(m) {
    var l = lists[m], n = l.next, guard = 0, v;
    while (guard++ < 100000) {
      v = m === "shop" ? shopCode(n) : bihinCode(l.prefix, n, l.digits);
      if (v === null) return null;
      if (!hasValue(l, MODES[m].type, v)) return { n: n, value: v };
      n++;
    }
    return null;
  }

  function addItem(m, name, type, value, count) {
    var item = { id: uid(), name: name, type: type, value: value, count: count };
    lists[m].items.push(item);
    return item;
  }

  function addAuto() {
    var m = mode();
    var name = trim($("addName").value);
    var st = $("addStatus");
    st.className = "status";
    st.innerHTML = "";
    if (m === "shop" && !name) { showAddError("品名を入れてください。"); return; }
    if (lists[m].items.length >= ITEMS_MAX) { showAddError("一覧は " + ITEMS_MAX + " 品までです。"); return; }
    var nx = peekNext(m);
    if (!nx) { showAddError("番号が桁あふれしました。設定で「頭の数字」か「次の番号」を見直してください。"); return; }
    if (m === "bihin" && !B.encode("code128", nx.value).ok) { showAddError(B.encode("code128", nx.value).error); return; }
    addItem(m, name, MODES[m].type, nx.value, MODES[m].count);
    lists[m].next = nx.n + 1;
    saveLists();
    $("addName").value = "";
    renderList();
    flashLast();
    try { $("addName").focus(); } catch (e) { /* ignore */ }
  }
  function showAddError(msg) {
    var st = $("addStatus");
    st.className = "status err";
    st.textContent = msg;
  }
  function flashLast() {
    var rows = qsa("#itemList .item");
    if (rows.length) rows[rows.length - 1].className += " is-new";
  }

  // 備品: 連番でまとめて
  function bulkPlan() {
    var prefix = $("bulkPrefix").value;
    var startStr = trim($("bulkStart").value).replace(/[^0-9]/g, "");
    var count = clampInt($("bulkCount").value, 0, ITEMS_MAX, 0);
    if (!startStr || !count) return null;
    var digits = startStr.length;
    var start = parseInt(startStr, 10);
    return { prefix: prefix, start: start, digits: digits, count: count,
      first: bihinCode(prefix, start, digits), last: bihinCode(prefix, start + count - 1, digits) };
  }
  function paintBulk() {
    var p = bulkPlan();
    $("bulkBtn").disabled = !p;
    $("bulkBtnText").textContent = p ? p.first + (p.count > 1 ? " 〜 " + p.last : "") + " を足す（" + p.count + " 個）" : "まとめて足す";
  }
  function addBulk() {
    var p = bulkPlan();
    if (!p) return;
    var l = lists.bihin;
    var bad = B.encode("code128", p.last);
    if (!bad.ok) { showAddError(bad.error); return; }
    if (l.items.length + p.count > ITEMS_MAX) { showAddError("一覧は " + ITEMS_MAX + " 品までです（いま " + l.items.length + " 品）。"); return; }
    var added = 0, skipped = 0;
    for (var i = 0; i < p.count; i++) {
      var v = bihinCode(p.prefix, p.start + i, p.digits);
      if (hasValue(l, "code128", v)) { skipped++; continue; }
      addItem("bihin", "", "code128", v, 1);
      added++;
    }
    l.prefix = p.prefix;
    l.digits = p.digits;
    l.next = Math.max(l.next, p.start + p.count);
    saveLists();
    renderList();
    snack(added + " 個 足しました" + (skipped ? "（" + skipped + " 個はもう一覧にあったので飛ばしました）" : ""), "playlist_add");
  }

  // ============================================================
  // 番号はもう持っている: 入力とプレビュー
  // ============================================================
  var valueInput = $("valueInput");
  var statusEl = $("status");
  var previewCanvas = $("previewCanvas");
  var ownCurrent = null;

  function setOwnType(type) {
    if (!B.TYPES[type]) return;
    lists.own.type = type;
    saveLists();
    paintOwnType();
    $("valueLabel").textContent = LABELS[type];
    valueInput.placeholder = B.TYPES[type].placeholder;
    valueInput.setAttribute("inputmode", isEan(type) ? "numeric" : "text");
    $("c39CheckField").style.display = type === "code39" ? "" : "none";
    refreshOwn();
  }

  function refreshOwn() {
    var type = lists.own.type;
    var r = ownInput.value === "" ? null : B.encode(type, ownInput.value, { checkChar: ownInput.c39check });
    ownCurrent = r && r.ok ? r : null;
    statusEl.className = "status";
    statusEl.innerHTML = "";
    valueInput.className = "input input-big tabular";
    if (r && !r.ok) {
      statusEl.className = "status err";
      statusEl.innerHTML = '<span class="material-symbols-rounded size-18" style="vertical-align:-3px">error</span> ' + esc(r.error);
      if (r.suggestion) {
        statusEl.innerHTML += ' <button type="button" class="fix" id="fixBtn">' + esc(r.suggestion.slice(-1)) + " に直す</button>";
        $("fixBtn").onclick = function () { valueInput.value = r.suggestion; onOwnValue(); };
      }
      valueInput.className += " is-error";
    } else if (ownCurrent) {
      var lines = [];
      if (isEan(type) || ownCurrent.value !== ownInput.value.replace(/\s/g, "")) {
        lines.push("できあがり: <strong class=\"tabular\">" + esc(ownCurrent.value) + "</strong>" + (isEan(type) ? "（最後の 1 桁は自動）" : ""));
      }
      statusEl.className = lines.length ? "status ok" : "status";
      statusEl.innerHTML = lines.join("<br />");
    }
    $("ownAddBtn").disabled = !ownCurrent;
    if (ownCurrent) {
      previewCanvas.className = "preview-canvas";
      drawBarcode(previewCanvas, ownCurrent, look, look.module);
      $("previewEmptyText").className = "own-preview-empty is-hidden";
    } else {
      previewCanvas.className = "preview-canvas is-hidden";
      $("previewEmptyText").className = "own-preview-empty";
      $("previewEmptyText").textContent = r && !r.ok ? "入力を直すと、ここにバーコードが出ます。" : "番号を入れると、ここにバーコードが出ます。";
    }
    store(K.own, ownInput);
  }
  function onOwnValue() { ownInput.value = valueInput.value; refreshOwn(); }

  function addOwn() {
    if (!ownCurrent) return;
    var l = lists.own;
    if (hasValue(l, ownCurrent.type, ownCurrent.value)) { snack("同じ番号がもう一覧にあります", "error"); return; }
    if (l.items.length >= ITEMS_MAX) { snack("一覧は " + ITEMS_MAX + " 品までです", "error"); return; }
    addItem("own", trim($("ownName").value), ownCurrent.type, ownCurrent.value, 1);
    saveLists();
    valueInput.value = "";
    $("ownName").value = "";
    ownInput.value = "";
    refreshOwn();
    renderList();
    flashLast();
  }

  // ============================================================
  // 一覧
  // ============================================================
  var THUMB_LOOK = extend(DEFAULT_LOOK, { height: 34, showText: false, quiet: 0.6 });

  function totals(m) {
    var l = lists[m || mode()], n = 0;
    each(l.items, function (it) { n += it.count; });
    return { items: l.items.length, labels: n };
  }

  function stepperHTML(it) {
    return '<div class="stepper">' +
      '<button type="button" class="step" data-step="-1" aria-label="1 枚減らす"><span class="material-symbols-rounded size-18">remove</span></button>' +
      '<input class="input tabular step-input" type="number" min="0" max="' + COUNT_MAX + '" inputmode="numeric" value="' + it.count + '" aria-label="' + esc((it.name || it.value) + " の枚数") + '" />' +
      '<button type="button" class="step" data-step="1" aria-label="1 枚増やす"><span class="material-symbols-rounded size-18">add</span></button>' +
      "</div>";
  }

  function renderList() {
    var m = mode();
    var l = lists[m];
    document.body.setAttribute("data-mode", m);
    $("modeChip").textContent = MODES[m].name;
    $("modeBarText").textContent = m === "own" ? "種類を選んで番号を入れる" : (m === "shop" ? "JAN-13・「" + l.head + "」で始まる番号" : "Code128・連番");
    $("shopNote").className = "first-note" + (m === "shop" && !settings.shopNoteSeen ? "" : " is-hidden");
    $("addAuto").style.display = m === "own" ? "none" : "";
    $("addOwn").style.display = m === "own" ? "" : "none";
    $("bulkBox").style.display = m === "bihin" ? "" : "none";
    $("addLabel").textContent = m === "shop" ? "品名を入れて「足す」" : "品名（任意）を入れて「足す」";
    $("addName").placeholder = m === "shop" ? "例）いちごジャム 小" : "例）プロジェクター";
    if (m !== "own") {
      var nx = peekNext(m);
      $("addNext").innerHTML = nx ? "次の番号 <strong class=\"tabular\">" + esc(nx.value) + "</strong>" + (m === "shop" ? "（アプリが振ります・最後の 1 桁は自動）" : "")
        : "番号が桁あふれしました。設定で見直してください。";
    }
    if (m === "bihin") {
      if (document.activeElement !== $("bulkPrefix")) $("bulkPrefix").value = l.prefix;
      if (document.activeElement !== $("bulkStart")) $("bulkStart").value = pad(l.next, l.digits);
      if (!$("bulkCount").value) $("bulkCount").value = 30;
      paintBulk();
    }

    var box = $("itemList");
    box.innerHTML = "";
    each(l.items, function (it) {
      var row = document.createElement("div");
      row.className = "item";
      row.setAttribute("data-id", it.id);
      row.innerHTML =
        '<button type="button" class="item-thumb" data-act="open" aria-label="' + esc((it.name || it.value) + " を開く") + '"></button>' +
        '<button type="button" class="item-main" data-act="open">' +
          '<span class="item-name' + (it.name ? "" : " none") + '">' + esc(it.name || "品名なし") + "</span>" +
          '<span class="item-value tabular">' + esc(it.value) + "</span>" +
        "</button>" + stepperHTML(it);
      var enc = encItem(it);
      if (enc.ok) {
        var c = document.createElement("canvas");
        drawBarcode(c, enc, THUMB_LOOK, 2);
        row.firstChild.appendChild(c);
      }
      box.appendChild(row);
    });
    var empty = !l.items.length;
    $("listEmpty").style.display = empty ? "" : "none";
    $("listEmptyText").innerHTML = m === "own" ? "番号を入れて「足す」を押すと、ここに並びます。"
      : (m === "bihin" ? "「連番でまとめて足す」か、品名を入れて「足す」を押すと、番号が振られてここに並びます。" : "品名を入れて「足す」を押すと、番号が振られてここに並びます。");
    $("listFoot").style.display = empty ? "none" : "";
    $("listTitle").textContent = m === "shop" ? "商品の一覧" : (m === "bihin" ? "備品の一覧" : "一覧");
    renderTotals();
  }

  function renderTotals() {
    var t = totals();
    var lay = LAYOUTS[sheet.layouts[mode()]] || LAYOUTS.a12;
    var per = lay.cols * lay.rows;
    var pages = Math.ceil((t.labels + (+sheet.skip || 0)) / per);
    $("listCount").textContent = t.items ? t.items + " 品 ・ " + t.labels + " 枚" : "";
    $("listTotal").innerHTML = t.labels ? "<strong>" + t.labels + " 枚</strong> → A4 " + pages + " 枚（" + esc(lay.name) + "）"
      : "枚数がすべて 0 です。刷る枚数を決めてください。";
    $("toPrintBtn").className = "btn btn-accent btn-lg btn-block" + (t.labels ? "" : " is-disabled");
  }

  function findItem(id) {
    var l = cur();
    for (var i = 0; i < l.items.length; i++) if (l.items[i].id === id) return { item: l.items[i], index: i };
    return null;
  }

  function setCount(item, v, input) {
    item.count = clampInt(v, 0, COUNT_MAX, item.count);
    if (input && String(input.value) !== String(item.count) && input !== document.activeElement) input.value = item.count;
    saveLists();
    renderTotals();
  }

  function onListClick(e) {
    var row = closest(e.target, ".item");
    if (!row) return;
    var f = findItem(row.getAttribute("data-id"));
    if (!f) return;
    var step = closest(e.target, ".step");
    if (step) {
      var input = qsa(".step-input", row)[0];
      setCount(f.item, f.item.count + (+step.getAttribute("data-step")), null);
      input.value = f.item.count;
      return;
    }
    if (closest(e.target, "[data-act=open]")) openItem(f.item);
  }
  function onListInput(e) {
    if (!e.target.className || e.target.className.indexOf("step-input") === -1) return;
    var row = closest(e.target, ".item");
    var f = row && findItem(row.getAttribute("data-id"));
    if (f && e.target.value !== "") setCount(f.item, e.target.value, e.target);
  }
  function onListBlur(e) {
    if (!e.target.className || e.target.className.indexOf("step-input") === -1) return;
    var row = closest(e.target, ".item");
    var f = row && findItem(row.getAttribute("data-id"));
    if (f) e.target.value = f.item.count;
  }

  // ---- 番号を写す (コピー・CSV) ----
  function listRows() {
    var rows = [];
    each(cur().items, function (it) { rows.push(it); });
    return rows;
  }
  function copyListText() {
    return listRows().map(function (it) { return (it.name || "").replace(/[\t\r\n]/g, " ") + "\t" + it.value; }).join("\n") + "\n";
  }
  function csvField(s) {
    s = String(s == null ? "" : s);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function csvText() {
    var lines = ["品名,番号,枚数"];
    each(listRows(), function (it) { lines.push(csvField(it.name) + "," + csvField(it.value) + "," + it.count); });
    return lines.join("\r\n") + "\r\n";
  }
  function legacyCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    var ok = false;
    try {
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand("copy");
    } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function showText(title, text) {
    $("textTitle").textContent = title;
    $("textOut").value = text;
    openScrim("textScrim");
  }
  function copyList() {
    var text = copyListText();
    var n = cur().items.length;
    function done() { snack(n + " 品の品名と番号をコピーしました", "content_copy"); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () {
        if (legacyCopy(text)) done(); else showText("番号の一覧", text);
      });
      return;
    }
    if (legacyCopy(text)) done(); else showText("番号の一覧", text);
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2);
  }
  function saveCSV() {
    var text = csvText();
    var a = document.createElement("a");
    if (!("download" in a) || !window.URL || !URL.createObjectURL || typeof Blob !== "function") { showText("CSV（品名,番号,枚数）", text); return; }
    // 先頭の BOM は、Excel で開いたときに日本語が化けないように
    var blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    a.href = url;
    a.download = "barco-kobo-" + mode() + "-" + today() + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    snack("CSV を保存しました", "download");
  }

  // ============================================================
  // 1 品の詳しい画面 (1 枚ずつの保存・共有・印刷)
  // ============================================================
  var detailItem = null;
  function openItem(item) {
    detailItem = item;
    var enc = encItem(item);
    $("itemTitle").textContent = item.name || "品名なし";
    $("detailType").textContent = B.TYPES[item.type].label;
    $("detailValue").textContent = item.value;
    $("detailName").value = item.name;
    $("detailCount").value = item.count;
    if (enc.ok) drawBarcode($("detailCanvas"), enc, look, look.module);
    $("detailCanvas").parentNode.className = "detail-stage" + (look.bg === "clear" ? " is-clear" : "");
    paintPrint();
    renderShareState();
    openScrim("itemScrim");
  }
  function closeItem() {
    closeScrim("itemScrim");
    detailItem = null;
    renderList();
  }

  function renderShareState() {
    var canFiles = false;
    try {
      canFiles = !!(navigator.canShare && typeof File === "function" &&
        navigator.canShare({ files: [new File(["x"], "x.png", { type: "image/png" })] }));
    } catch (e) { canFiles = false; }
    $("shareDesc").textContent = canFiles ? "LINE・メールへ" : "この端末は未対応";
  }

  function fileName(enc) {
    return "barcode-" + enc.type + "-" + enc.value.replace(/[^0-9A-Za-z\-_.]/g, "_").slice(0, 40) + ".png";
  }
  function renderPNG(enc) {
    var c = document.createElement("canvas");
    drawBarcode(c, enc, look, look.module);
    return c;
  }
  function canvasToBlob(c, cb) {
    if (c.toBlob) { c.toBlob(function (b) { cb(b); }, "image/png"); return; }
    var d = c.toDataURL("image/png");
    var bin = atob(d.split(",")[1]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    cb(new Blob([arr], { type: "image/png" }));
  }
  function showImageFallback(c) {
    $("imgFallback").src = c.toDataURL("image/png");
    openScrim("imgScrim");
  }
  function detailEnc() {
    if (!detailItem) return null;
    var enc = encItem(detailItem);
    return enc.ok ? enc : null;
  }

  function savePNG() {
    var enc = detailEnc();
    if (!enc) return;
    var c = renderPNG(enc);
    var a = document.createElement("a");
    if (!("download" in a) || !window.URL || !URL.createObjectURL) { showImageFallback(c); return; }
    canvasToBlob(c, function (blob) {
      if (!blob) { showImageFallback(c); return; }
      var url = URL.createObjectURL(blob);
      a.href = url;
      a.download = fileName(enc);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      snack("PNG を保存しました", "download");
    });
  }

  function share() {
    var enc = detailEnc();
    if (!enc) return;
    var c = renderPNG(enc);
    canvasToBlob(c, function (blob) {
      var file = null;
      try { file = new File([blob], fileName(enc), { type: "image/png" }); } catch (e) { file = null; }
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: "バーコード " + enc.value }).then(function () {}, function () { /* 取り消しは何もしない */ });
      } else {
        showImageFallback(c);
      }
    });
  }

  function printNow() {
    var area = $("printArea");
    var imgs = qsa("img", area);
    var left = imgs.length;
    var done = false;
    function go() { if (done) return; done = true; setTimeout(function () { window.print(); }, 60); }
    if (!left) { go(); return; }
    each(imgs, function (im) {
      if (im.complete) { left--; if (!left) go(); }
      else im.onload = im.onerror = function () { left--; if (!left) go(); };
    });
    setTimeout(go, 1500);
  }

  function printSingle() {
    var enc = detailEnc();
    if (!enc) return;
    var c = document.createElement("canvas");
    drawBarcode(c, enc, look, 4);
    var p = physMM(enc, look, look.print);
    var memo = detailItem.name ? '<div class="memo">' + esc(detailItem.name) + "</div>" : "";
    $("printArea").innerHTML = '<div class="print-page print-single"><img src="' + c.toDataURL("image/png") +
      '" style="width:' + p.w.toFixed(2) + 'mm;height:' + p.h.toFixed(2) + 'mm" alt="" />' + memo + "</div>";
    printNow();
  }

  var lastDeleted = null;
  function deleteDetail() {
    if (!detailItem) return;
    var m = mode();
    var f = findItem(detailItem.id);
    if (!f) return;
    lastDeleted = { mode: m, item: f.item, index: f.index };
    lists[m].items.splice(f.index, 1);
    saveLists();
    closeItem();
    snack("「" + (f.item.name || f.item.value) + "」を消しました", "delete", function () {
      if (!lastDeleted) return;
      lists[lastDeleted.mode].items.splice(lastDeleted.index, 0, lastDeleted.item);
      lastDeleted = null;
      saveLists();
      renderList();
    });
  }

  // ============================================================
  // 刷る (A4 ラベル)
  // ============================================================
  var imgCache = {};

  function cellImage(enc) {
    var key = enc.type + "|" + enc.value + "|" + look.height + "|" + look.quiet + "|" + look.showText + "|" + look.color;
    if (imgCache[key]) return imgCache[key];
    var c = document.createElement("canvas");
    drawBarcode(c, enc, lookForSheet(), 3);
    imgCache[key] = c.toDataURL("image/png");
    return imgCache[key];
  }

  function layoutKey() { return LAYOUTS[sheet.layouts[mode()]] ? sheet.layouts[mode()] : MODES[mode()].layout; }

  /** シートの割り付けを mm で計算する (プレビューも印刷も同じ値を使う) */
  function planSheet() {
    var lay = LAYOUTS[layoutKey()];
    var per = lay.cols * lay.rows;
    var cw = lay.w;
    var ch = lay.h;
    var skip = Math.max(0, Math.min(per - 1, Math.floor(+sheet.skip || 0)));
    var list = [], cut = false;
    each(cur().items, function (it) {
      var enc = encItem(it);
      if (!enc.ok) return;
      for (var k = 0; k < it.count; k++) {
        if (list.length >= LABELS_MAX) { cut = true; return; }
        list.push({ enc: enc, memo: it.name });
      }
    });
    var slots = [];
    for (var s = 0; s < skip; s++) slots.push(null);
    for (var k = 0; k < list.length; k++) slots.push(list[k]);
    var pages = [];
    for (var p = 0; p * per < slots.length; p++) pages.push(slots.slice(p * per, (p + 1) * per));
    var minModule = Infinity;
    var memoH = sheet.memo ? Math.min(4, ch * 0.18) : 0;
    var cap = look.thick ? 2.2 : 1.2;
    var sizeCache = {};
    var cells = pages.map(function (pg) {
      return pg.map(function (item, idx) {
        var col = idx % lay.cols, row = Math.floor(idx / lay.cols);
        var cell = { x: lay.x + col * (cw + lay.gx), y: lay.y + row * (ch + lay.gy), w: cw, h: ch, item: item };
        if (item) {
          var key = item.enc.type + "|" + item.enc.value + "|" + (item.memo ? 1 : 0);
          var sz = sizeCache[key];
          if (!sz) {
            var ph = physMM(item.enc, lookForSheet(), 1);
            var mh = item.memo ? memoH : 0;
            var scale = Math.min((cw * 0.88) / ph.w, (ch * 0.86 - mh) / ph.h, cap);
            sz = sizeCache[key] = { iw: ph.w * scale, ih: ph.h * scale, module: MODULE_MM * scale };
          }
          cell.iw = sz.iw;
          cell.ih = sz.ih;
          cell.module = sz.module;
          if (cell.module < minModule) minModule = cell.module;
        }
        return cell;
      });
    });
    return { lay: lay, per: per, pages: cells, count: list.length, minModule: minModule, skip: skip, cut: cut };
  }

  function renderSheet() {
    var m = mode();
    var has = cur().items.length > 0;
    $("printEmpty").style.display = has ? "none" : "";
    $("printBody").style.display = has ? "" : "none";
    $("beforeShop").style.display = m === "shop" ? "" : "none";
    $("beforeOther").style.display = m === "shop" ? "none" : "";
    if (!has) return null;
    var plan = planSheet();
    var t = totals();
    var st = $("sheetStatus");
    var msgs = [];
    if (plan.count) {
      st.className = "status ok";
      msgs.push(t.items + " 品・" + plan.count + " 枚 → A4 " + plan.pages.length + " 枚（" + plan.lay.name + "）");
      if (plan.cut) msgs.push("1 回に刷れるのは " + LABELS_MAX + " 枚までです。残りは次に刷ってください。");
      if (plan.minModule < 0.25) msgs.push("バーがかなり細くなります（細いバー " + plan.minModule.toFixed(2) + " mm）。面の少ない用紙がおすすめです。");
      st.innerHTML = msgs.map(esc).join("<br />");
    } else {
      st.className = "status err";
      st.textContent = "枚数がすべて 0 です。一覧で刷る枚数を決めてください。";
    }
    $("sheetPrintBtn").disabled = !plan.count;
    var wrap = $("sheetPreviewWrap");
    if (!plan.count) { wrap.innerHTML = ""; return plan; }
    var html = "";
    var showPages = Math.min(plan.pages.length, 3);
    for (var p = 0; p < showPages; p++) {
      html += '<div class="a4"><div class="a4-inner">';
      each(plan.pages[p], function (c) {
        var style = "left:" + (c.x / 210 * 100) + "%;top:" + (c.y / 297 * 100) + "%;width:" + (c.w / 210 * 100) +
          "%;height:" + (c.h / 297 * 100) + "%";
        var cls = "label-cell" + (sheet.border ? " bordered" : "") + (c.item ? "" : " skipped");
        html += '<div class="' + cls + '" style="' + style + '">';
        if (c.item) {
          html += '<img src="' + cellImage(c.item.enc) + '" data-value="' + esc(c.item.enc.value) + '" style="width:' + (c.iw / c.w * 100) + '%;max-width:none;max-height:none" alt="" />';
          if (sheet.memo && c.item.memo) html += '<span class="memo">' + esc(c.item.memo) + "</span>";
        }
        html += "</div>";
      });
      html += '<span class="a4-page-no">' + (p + 1) + " / " + plan.pages.length + "</span></div></div>";
    }
    if (plan.pages.length > showPages) html += '<p class="sheet-summary">ほか ' + (plan.pages.length - showPages) + " 枚（印刷には全部入ります）</p>";
    wrap.innerHTML = html;
    return plan;
  }

  function printSheet() {
    var plan = planSheet();
    if (!plan.count) return;
    var html = "";
    each(plan.pages, function (pg) {
      html += '<div class="print-page">';
      each(pg, function (c) {
        html += '<div class="print-cell' + (sheet.border ? " bordered" : "") + '" style="left:' + c.x.toFixed(2) + "mm;top:" +
          c.y.toFixed(2) + "mm;width:" + c.w.toFixed(2) + "mm;height:" + c.h.toFixed(2) + 'mm">';
        if (c.item) {
          html += '<img src="' + cellImage(c.item.enc) + '" style="width:' + c.iw.toFixed(2) + "mm;height:" + c.ih.toFixed(2) + 'mm" alt="" />';
          if (sheet.memo && c.item.memo) html += '<div class="memo">' + esc(c.item.memo) + "</div>";
        }
        html += "</div>";
      });
      html += "</div>";
    });
    $("printArea").innerHTML = html;
    printNow();
  }

  var sheetTimer = null;
  function sheetChanged(immediate) {
    store(K.sheet, sheet);
    clearTimeout(sheetTimer);
    if (immediate) renderSheet();
    else sheetTimer = setTimeout(renderSheet, 200);
  }

  // ---- 見た目 (「読めなかったとき」と、その奥) ----
  function bindSeg(id, get, set) {
    var root = $(id);
    function paint() {
      var v = String(get());
      each(qsa("button", root), function (b) {
        b.className = b.getAttribute("data-v") === v ? "active" : "";
      });
    }
    root.addEventListener("click", function (e) {
      var b = closest(e.target, "button");
      if (!b || !root.contains(b)) return;
      set(b.getAttribute("data-v"));
      paint();
    });
    paint();
    return paint;
  }

  function luminance(hex) {
    var c = [1, 3, 5].map(function (i) {
      var v = parseInt(hex.substr(i, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  function renderLookCheck() {
    var warns = [];
    var ratio = (1.05) / (luminance(look.color) + 0.05);
    if (ratio < 7) warns.push("バーの色が薄く、読み取りにくいことがあります。");
    if (look.height < 25) warns.push("高さが低めです。読み取り機によっては読みにくくなります。");
    var notes = [];
    if (look.bg === "clear") notes.push("透明は、白い所に貼るときだけ使ってください。");
    if (look.color !== "#000000") notes.push("迷ったら黒がいちばん確実です。");
    $("monoCheck").className = "mono-check" + (warns.length ? " warn" : "");
    $("monoIcon").textContent = warns.length ? "warning" : "check_circle";
    $("monoTitle").textContent = warns.length ? warns.join(" ") : "白黒の印刷でも読みやすい組み合わせです";
    $("monoNote").textContent = notes.join(" ");
    $("heightVal").textContent = look.height;
  }

  function lookChanged() {
    store(K.look, look);
    renderLookCheck();
    paintLook();
    renderSheet();
    if (settings.mode === "own") refreshOwn();
  }

  var paintModule = bindSeg("segModule", function () { return look.module; }, function (v) { look.module = +v; lookChanged(); });
  var paintColor = bindSeg("segColor", function () { return look.color; }, function (v) { look.color = v; lookChanged(); });
  var paintBg = bindSeg("segBg", function () { return look.bg; }, function (v) { look.bg = v; lookChanged(); });
  var paintPrintSeg = bindSeg("segPrint", function () { return look.print; }, function (v) { look.print = +v; store(K.look, look); paintPrint(); });
  var paintLayout = bindSeg("segLayout", function () { return layoutKey(); }, function (v) { sheet.layouts[mode()] = v; sheetChanged(true); renderTotals(); });
  var paintOwnType = bindSeg("segOwnType", function () { return lists.own.type; }, function (v) { setOwnType(v); });

  function paintPrint() {
    paintPrintSeg();
    var enc = detailEnc();
    if (enc) {
      var p = physMM(enc, look, look.print);
      $("printSizeNote").textContent = "（約 " + p.w.toFixed(1) + "×" + p.h.toFixed(1) + " mm）";
    } else $("printSizeNote").textContent = "";
  }

  function paintLook() {
    paintModule(); paintColor(); paintBg();
    $("heightRange").value = look.height;
    $("showText").checked = !!look.showText;
    $("lookThick").checked = !!look.thick;
    $("lookWide").checked = look.quiet > 1;
    renderLookCheck();
  }

  function paintSheet() {
    paintLayout();
    $("sheetMemo").checked = !!sheet.memo;
    $("sheetBorder").checked = !!sheet.border;
    $("sheetSkip").value = sheet.skip;
  }

  // ============================================================
  // 設定
  // ============================================================
  function renderSettings() {
    $("modeNow").textContent = settings.mode ? MODES[settings.mode].name : "まだ選んでいません";
    if (document.activeElement !== $("shopHead")) $("shopHead").value = lists.shop.head;
    if (document.activeElement !== $("shopNext")) $("shopNext").value = lists.shop.next;
    if (document.activeElement !== $("bihinPrefix")) $("bihinPrefix").value = lists.bihin.prefix;
    if (document.activeElement !== $("bihinNext")) $("bihinNext").value = lists.bihin.next;
    var s = peekNext("shop"), b = peekNext("bihin");
    $("shopNextInfo").textContent = s ? "次に振る番号: " + s.value : "桁あふれです。頭の数字か次の番号を小さくしてください。";
    $("bihinNextInfo").textContent = b ? "次に振る番号: " + b.value : "";
    var bytes = 0;
    try { for (var k in K) if (K.hasOwnProperty(k)) bytes += (localStorage.getItem(K[k]) || "").length; } catch (e) { /* ignore */ }
    $("dataInfo").textContent = "お店 " + lists.shop.items.length + " 品・備品 " + lists.bihin.items.length + " 品・持っている番号 " +
      lists.own.items.length + " 品（約 " + Math.max(1, Math.round(bytes / 1024)) + " KB）。データはこの端末の中だけに残り、外には送りません。";
  }

  // ============================================================
  // 画面の切り替え
  // ============================================================
  function show(name) {
    if (!settings.mode) name = "start";
    if (SCREENS.indexOf(name) === -1) name = "list";
    document.body.setAttribute("data-screen", name);
    document.body.setAttribute("data-mode", mode());
    var title = "";
    each(SCREENS, function (s) {
      var el = $("screen-" + s);
      var on = s === name;
      el.className = "screen" + (on ? " active" : "");
      if (on) title = el.getAttribute("data-title");
    });
    each(qsa(".tabbar a"), function (a) {
      var on = a.getAttribute("data-screen") === name;
      a.className = on ? "active" : "";
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    $("screenName").textContent = title;
    $("startBack").style.display = settings.mode ? "" : "none";
    if (name === "list") renderList();
    if (name === "print") { paintSheet(); renderSheet(); }
    if (name === "settings") renderSettings();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function route() { show((location.hash || "#list").slice(1)); }

  function chooseMode(m) {
    if (!MODES[m]) return;
    settings.mode = m;
    store(K.settings, settings);
    if (location.hash === "#list") route(); else location.hash = "#list";
  }

  // ============================================================
  // 小物: ダイアログ・スナックバー
  // ============================================================
  function openScrim(id) { $(id).className = "scrim open"; }
  function closeScrim(id) { $(id).className = "scrim"; }

  var snackTimer = null, undoFn = null;
  function snack(text, icon, undo) {
    $("snackText").textContent = text;
    $("snackIcon").textContent = icon === "error" ? "error" : (icon || "check");
    undoFn = undo || null;
    $("undoBtn").style.display = undo ? "" : "none";
    $("snackbar").className = "snackbar show";
    clearTimeout(snackTimer);
    snackTimer = setTimeout(function () { $("snackbar").className = "snackbar"; undoFn = null; }, undo ? 5000 : 2400);
  }

  // ============================================================
  // つなぐ
  // ============================================================
  $("modeList").addEventListener("click", function (e) {
    var b = closest(e.target, ".mode-tile");
    if (b) chooseMode(b.getAttribute("data-mode"));
  });
  $("shopNoteOk").onclick = function () { settings.shopNoteSeen = true; store(K.settings, settings); renderList(); };

  $("addBtn").onclick = addAuto;
  $("addName").addEventListener("input", function () { var st = $("addStatus"); if (st.innerHTML) { st.className = "status"; st.innerHTML = ""; } });
  $("addName").addEventListener("keydown", function (e) { if (e.keyCode === 13 && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); addAuto(); } });
  each(["bulkPrefix", "bulkStart", "bulkCount"], function (id) { $(id).addEventListener("input", paintBulk); });
  $("bulkBtn").onclick = addBulk;

  valueInput.addEventListener("input", onOwnValue);
  valueInput.addEventListener("keydown", function (e) { if (e.keyCode === 13) { e.preventDefault(); if (ownCurrent) addOwn(); } });
  $("clearValue").onclick = function () { valueInput.value = ""; onOwnValue(); valueInput.focus(); };
  $("ownName").addEventListener("keydown", function (e) { if (e.keyCode === 13 && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); addOwn(); } });
  $("ownAddBtn").onclick = addOwn;
  $("typeHelpBtn").onclick = function () {
    var el = $("typeHelp");
    el.className = el.className.indexOf("is-hidden") >= 0 ? "notice-body small" : "notice-body small is-hidden";
  };
  $("c39Check").onchange = function () { ownInput.c39check = this.checked; refreshOwn(); };

  $("itemList").addEventListener("click", onListClick);
  $("itemList").addEventListener("input", onListInput);
  $("itemList").addEventListener("focusout", onListBlur);
  $("toPrintBtn").addEventListener("click", function (e) { if (!totals().labels) e.preventDefault(); });
  $("copyBtn").onclick = copyList;
  $("csvBtn").onclick = saveCSV;

  // 1 品の詳しい画面
  $("itemClose").onclick = closeItem;
  $("detailName").addEventListener("input", function () {
    if (!detailItem) return;
    detailItem.name = trim(this.value);
    $("itemTitle").textContent = detailItem.name || "品名なし";
    saveLists();
  });
  qsa(".stepper.big")[0].addEventListener("click", function (e) {
    var step = closest(e.target, ".step");
    if (!step || !detailItem) return;
    detailItem.count = clampInt(detailItem.count + (+step.getAttribute("data-step")), 0, COUNT_MAX, detailItem.count);
    $("detailCount").value = detailItem.count;
    saveLists();
  });
  $("detailCount").addEventListener("input", function () {
    if (!detailItem || this.value === "") return;
    detailItem.count = clampInt(this.value, 0, COUNT_MAX, detailItem.count);
    saveLists();
  });
  $("pngBtn").onclick = savePNG;
  $("shareBtn").onclick = share;
  $("printBtn").onclick = printSingle;
  $("itemDel").onclick = deleteDetail;

  // 刷る
  $("sheetMemo").onchange = function () { sheet.memo = this.checked; sheetChanged(true); };
  $("sheetBorder").onchange = function () { sheet.border = this.checked; sheetChanged(true); };
  $("sheetSkip").addEventListener("input", function () { sheet.skip = Math.max(0, Math.floor(+this.value || 0)); sheetChanged(false); });
  $("sheetPrintBtn").onclick = printSheet;
  $("lookThick").onchange = function () { look.thick = this.checked; lookChanged(); };
  $("lookWide").onchange = function () { look.quiet = this.checked ? 1.5 : 1; lookChanged(); };
  $("heightRange").addEventListener("input", function () { look.height = +this.value; lookChanged(); });
  $("showText").onchange = function () { look.showText = this.checked; lookChanged(); };
  $("resetLook").onclick = function () {
    var keepPrint = look.print;
    look = extend(DEFAULT_LOOK, null);
    look.print = keepPrint;
    lookChanged();
    snack("見た目を最初に戻しました", "restart_alt");
  };

  // 設定
  $("shopHead").addEventListener("input", function () {
    var v = this.value.replace(/[^0-9]/g, "").slice(0, 4);
    if (v) { lists.shop.head = v; saveLists(); }
    renderSettings();
  });
  $("shopHead").addEventListener("blur", function () { this.value = lists.shop.head; });
  $("shopNext").addEventListener("input", function () {
    if (this.value === "") return;
    lists.shop.next = clampInt(this.value, 1, 99999999999, lists.shop.next); saveLists(); renderSettings();
  });
  $("bihinPrefix").addEventListener("input", function () { lists.bihin.prefix = this.value; saveLists(); renderSettings(); });
  $("bihinNext").addEventListener("input", function () {
    if (this.value === "") return;
    lists.bihin.next = clampInt(this.value, 0, 99999999, lists.bihin.next); saveLists(); renderSettings();
  });
  $("wipeBtn").onclick = function () {
    if (!window.confirm("一覧と設定をすべて消します。元に戻せません。よろしいですか？")) return;
    try {
      for (var k in K) if (K.hasOwnProperty(k)) localStorage.removeItem(K[k]);
      each(OLD, function (o) { localStorage.removeItem(o); });
    } catch (e) { /* ignore */ }
    location.hash = "#start";
    location.reload();
  };

  $("imgClose").onclick = function () { closeScrim("imgScrim"); };
  $("textClose").onclick = function () { closeScrim("textScrim"); };
  $("textOut").addEventListener("focus", function () { try { this.select(); } catch (e) { /* ignore */ } });
  each(["itemScrim", "imgScrim", "textScrim"], function (id) {
    $(id).addEventListener("click", function (e) {
      if (e.target !== this) return;
      if (id === "itemScrim") closeItem(); else closeScrim(id);
    });
  });
  $("undoBtn").onclick = function () {
    var f = undoFn;
    undoFn = null;
    $("snackbar").className = "snackbar";
    if (f) f();
  };

  window.addEventListener("hashchange", route);
  window.addEventListener("afterprint", function () { $("printArea").innerHTML = ""; });

  // 初期表示
  if (!savedLists && lists.own.items.length) saveLists();
  valueInput.value = ownInput.value;
  $("ownName").value = ownInput.name || "";
  $("c39Check").checked = !!ownInput.c39check;
  paintLook();
  paintSheet();
  setOwnType(lists.own.type);
  route();

  // オフライン (Service Worker)
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () { /* 失敗しても本体は動く */ });
    });
  }
})();

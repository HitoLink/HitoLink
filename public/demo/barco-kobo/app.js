/* =============================================================
 * バーコ工房 — 数字を入れるだけのバーコードづくり (client-only)
 *
 * 画面は 6 つ (つくる・見た目・保存・まとめ・履歴・設定)。URL の # で切り替える。
 * 符号化は barcode.js (自前・依存 0)、描画は canvas。
 * 保存は localStorage だけ。外部への送信はしない。
 * 古い Safari でも動くよう ES5 の書き方だけを使う
 * (let/const・アロー関数・テンプレート文字列・?. を使わない)。
 * ============================================================= */
(function () {
  "use strict";

  var B = window.BarcoEncoder;
  var K = {
    state: "barco.state.v1",
    look: "barco.look.v1",
    hist: "barco.history.v1",
    settings: "barco.settings.v1",
    sheet: "barco.sheet.v1"
  };
  var DEFAULT_LOOK = { module: 3, height: 50, quiet: 1, showText: true, color: "#000000", bg: "white", print: 1 };
  var DEFAULT_SETTINGS = { defaultType: "ean13", autoKeep: true };
  var DEFAULT_SHEET = { text: "", type: "ean13", layout: "a12", memo: true, border: true, repeat: false, skip: 0 };
  // 見本は架空の値 (JAN は店内用の「2」始まり)
  var EXAMPLES = { ean13: "200123456789", ean8: "2012345", code128: "ITEM-2026-0001", code39: "BIHIN-001" };
  var LABELS = {
    ean13: "数字（12 桁か 13 桁）",
    ean8: "数字（7 桁か 8 桁）",
    code128: "半角の英数字・記号",
    code39: "英大文字・数字と - . $ / + % 空白"
  };
  var SCREENS = ["make", "look", "save", "sheet", "history", "settings"];
  var MODULE_MM = 0.33; // JAN の標準倍率 (100%) の細いバー 1 本の幅
  // A4 の割り付け (mm)。x, y = 左上のラベルの位置、w, h = ラベル 1 片、gx, gy = ラベルの間隔。
  // エーワンの寸法は公式サイトの面付け図から (2026-12-06 確認)
  //   72212 (F12A4-1) https://www.a-one.co.jp/product/search/detail.php?id=72212
  //   72224 (F24A4-3) https://www.a-one.co.jp/product/search/detail.php?id=72224
  //   72244 (F44A4-1) https://www.a-one.co.jp/product/search/detail.php?id=72244
  // 汎用 (12 / 24 / 44) は前からある、余白を決め打ちした割り付け。
  function generic(cols, rows, mx, my) {
    return { cols: cols, rows: rows, x: mx, y: my, w: (210 - mx * 2) / cols, h: (297 - my * 2) / rows, gx: 0, gy: 0, name: "汎用 " + cols * rows + " 面" };
  }
  var LAYOUTS = {
    a12: { cols: 2, rows: 6, x: 18.6, y: 21.2, w: 86.4, h: 42.3, gx: 0, gy: 0, name: "エーワン 72212 など（12 面 86.4×42.3mm）" },
    a24: { cols: 3, rows: 8, x: 6, y: 12.9, w: 66, h: 33.9, gx: 0, gy: 0, name: "エーワン 72224 など（24 面 66×33.9mm）" },
    a44: { cols: 4, rows: 11, x: 8.4, y: 8.8, w: 48.3, h: 25.4, gx: 0, gy: 0, name: "エーワン 72244 など（44 面 48.3×25.4mm）" },
    "12": generic(2, 6, 10, 13),
    "24": generic(3, 8, 8, 13),
    "44": generic(4, 11, 6, 10)
  };
  var HIST_MAX = 300;
  var SHEET_MAX = 300;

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

  var settings = extend(DEFAULT_SETTINGS, load(K.settings, null));
  var look = extend(DEFAULT_LOOK, load(K.look, null));
  var sheet = extend(DEFAULT_SHEET, load(K.sheet, null));
  var hist = load(K.hist, []);
  if (!Array.isArray(hist)) hist = [];
  var state = extend({ type: settings.defaultType, value: "", memo: "", c39check: false }, load(K.state, null));
  if (!B.TYPES[state.type]) state.type = "ean13";

  var current = null; // いまの符号化の結果 (ok のときだけ)

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function each(list, fn) { for (var i = 0; i < list.length; i++) fn(list[i], i); }
  function qsa(sel, root) { return (root || document).querySelectorAll(sel); }

  // ============================================================
  // 描画 (canvas)
  // ============================================================
  function isEan(type) { return type === "ean13" || type === "ean8"; }

  function measure(enc, lk, mw) {
    var ean = isEan(enc.type);
    var n = enc.modules.length;
    var qL = Math.round(enc.quietLeft * lk.quiet) * mw;
    var qR = Math.round(enc.quietRight * lk.quiet) * mw;
    var pad = Math.round(mw * 5);
    var barH = Math.max(8, Math.round(lk.height * mw));
    var font = ean ? Math.round(mw * 9) : Math.max(10, Math.round(mw * 8));
    var showText = !!lk.showText;
    var guardExt = ean && showText ? Math.round(font * 0.55) : 0;
    var textTop = pad + barH + (ean ? Math.round(mw * 1) : Math.round(mw * 2.5));
    var H = showText ? textTop + Math.round(font * 1.05) + pad : pad + barH + guardExt + pad;
    return { mw: mw, n: n, qL: qL, qR: qR, W: qL + n * mw + qR, H: H, top: pad, barH: barH,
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

  // 白黒プリンタ風: しきい値で 2 値にする (プレビューだけ)
  function toMono(canvas) {
    var ctx = canvas.getContext("2d");
    var img;
    try { img = ctx.getImageData(0, 0, canvas.width, canvas.height); } catch (e) { return; }
    var d = img.data;
    for (var p = 0; p < d.length; p += 4) {
      var a = d[p + 3] / 255;
      var lum = (0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]) * a + 255 * (1 - a);
      var v = lum < 128 ? 0 : 255;
      d[p] = d[p + 1] = d[p + 2] = v;
      d[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  function physMM(enc, lk, scale) {
    var L = measure(enc, lk, 1);
    var mm = MODULE_MM * (scale || 1);
    return { w: L.W * mm, h: L.H * mm, module: mm };
  }

  function encodeCurrent() {
    return B.encode(state.type, state.value, { checkChar: state.c39check });
  }

  function lookForSheet() {
    // シートでは白背景で描く (透明だと切り取り線と重なって見にくい)
    var lk = extend(DEFAULT_LOOK, look);
    lk.bg = "white";
    return lk;
  }

  // ============================================================
  // つくる
  // ============================================================
  var valueInput = $("valueInput");
  var memoInput = $("memoInput");
  var statusEl = $("status");
  var previewCanvas = $("previewCanvas");

  function setType(type) {
    if (!B.TYPES[type]) return;
    state.type = type;
    each(qsa(".type-tile"), function (b) {
      var on = b.getAttribute("data-type") === type;
      b.className = "type-tile" + (on ? " active" : "");
      b.setAttribute("aria-checked", on ? "true" : "false");
    });
    $("valueLabel").textContent = LABELS[type];
    valueInput.placeholder = B.TYPES[type].placeholder;
    valueInput.setAttribute("inputmode", isEan(type) ? "numeric" : "text");
    $("c39CheckField").style.display = type === "code39" ? "" : "none";
    refresh();
  }

  function refresh() {
    var r = state.value === "" ? null : encodeCurrent();
    current = r && r.ok ? r : null;
    // status
    statusEl.className = "status";
    statusEl.innerHTML = "";
    valueInput.className = "input input-big tabular";
    if (r && !r.ok) {
      statusEl.className = "status err";
      statusEl.innerHTML = '<span class="material-symbols-rounded size-18" style="vertical-align:-3px">error</span> ' + esc(r.error);
      if (r.suggestion) {
        statusEl.innerHTML += ' <button type="button" class="fix" id="fixBtn">' + esc(r.suggestion.slice(-1)) + " に直す</button>";
        $("fixBtn").onclick = function () { valueInput.value = r.suggestion; onValue(); };
      }
      valueInput.className += " is-error";
    } else if (current) {
      var lines = [];
      each(current.notes, function (n) { lines.push(esc(n)); });
      if (current.type === "code128") lines.push("コードセット " + current.sets + "（自動で一番短くなる組み合わせ）");
      if (isEan(current.type) || current.value !== state.value.replace(/\s/g, "")) {
        lines.push("できあがり: <strong class=\"tabular\">" + esc(current.value) + "</strong>");
      }
      statusEl.className = "status ok";
      statusEl.innerHTML = lines.join("<br />");
    }
    renderPreview(r);
    renderSaveState();
    saveState();
  }

  function renderPreview(r) {
    var empty = $("previewEmpty");
    $("metaType").textContent = B.TYPES[state.type].label;
    if (!current) {
      empty.className = "preview-empty";
      $("previewEmptyText").textContent = r && !r.ok
        ? "入力を直すと、ここにバーコードが出ます。"
        : "数字や文字を入れると、ここにバーコードが出ます。";
      previewCanvas.className = "preview-canvas is-dim";
      // 薄く見本を出しておく
      var ex = B.encode(state.type, EXAMPLES[state.type]);
      if (ex.ok) drawBarcode(previewCanvas, ex, look, look.module);
      $("metaSize").textContent = "";
      return;
    }
    empty.className = "preview-empty is-hidden";
    $("previewStage").className = "preview-stage" + (look.bg === "clear" ? " is-clear" : "");
    previewCanvas.className = "preview-canvas";
    var L = drawBarcode(previewCanvas, current, look, look.module);
    if ($("monoPreview").checked) toMono(previewCanvas);
    var p = physMM(current, look, look.print);
    $("metaSize").textContent = "PNG " + L.W + "×" + L.H + " px ・ 印刷 約 " + p.w.toFixed(1) + "×" + p.h.toFixed(1) + " mm";
  }

  var saveTimer = null;
  function saveState() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { store(K.state, state); }, 250);
  }

  function onValue() {
    state.value = valueInput.value;
    refresh();
  }

  // ============================================================
  // 見た目
  // ============================================================
  function bindSeg(id, get, set) {
    var root = $(id);
    function paint() {
      var v = String(get());
      each(qsa("button", root), function (b) {
        b.className = b.getAttribute("data-v") === v ? "active" : "";
      });
    }
    root.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button") : null;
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
    if (look.quiet < 1) warns.push("左右の余白が足りません。");
    var notes = [];
    if (look.bg === "clear") notes.push("透明は、白い所に貼るときだけ使ってください。色のある紙や写真の上では読めません。");
    if (look.color !== "#000000") notes.push("迷ったら黒がいちばん確実です。");
    var box = $("monoCheck");
    box.className = "mono-check" + (warns.length ? " warn" : "");
    $("monoIcon").textContent = warns.length ? "warning" : "check_circle";
    $("monoTitle").textContent = warns.length ? warns.join(" ") : "白黒の印刷でも読みやすい組み合わせです（コントラスト " + ratio.toFixed(1) + ":1）";
    $("monoNote").textContent = notes.join(" ");
    $("heightVal").textContent = look.height;
  }

  function lookChanged() {
    store(K.look, look);
    renderLookCheck();
    renderPreview(current);
    paintPrint();
  }

  var paintModule = bindSeg("segModule", function () { return look.module; }, function (v) { look.module = +v; lookChanged(); });
  var paintQuiet = bindSeg("segQuiet", function () { return look.quiet; }, function (v) { look.quiet = +v; lookChanged(); });
  var paintColor = bindSeg("segColor", function () { return look.color; }, function (v) { look.color = v; lookChanged(); });
  var paintBg = bindSeg("segBg", function () { return look.bg; }, function (v) { look.bg = v; lookChanged(); });
  var paintPrintSeg = bindSeg("segPrint", function () { return look.print; }, function (v) { look.print = +v; lookChanged(); });

  function paintPrint() {
    paintPrintSeg();
    if (current) {
      var p = physMM(current, look, look.print);
      $("printSizeNote").textContent = "（約 " + p.w.toFixed(1) + "×" + p.h.toFixed(1) + " mm）";
    } else $("printSizeNote").textContent = "";
  }

  function paintLook() {
    paintModule(); paintQuiet(); paintColor(); paintBg(); paintPrint();
    $("heightRange").value = look.height;
    $("showText").checked = !!look.showText;
    renderLookCheck();
  }

  // ============================================================
  // 保存・共有・印刷
  // ============================================================
  function renderSaveState() {
    var dis = !current;
    each(["pngBtn", "shareBtn", "printBtn"], function (id) { $(id).disabled = dis; });
    $("pngDesc").textContent = current ? "画像ファイルにする" : "先に「つくる」で入力";
    var canFiles = false;
    try {
      canFiles = !!(navigator.canShare && typeof File === "function" &&
        navigator.canShare({ files: [new File(["x"], "x.png", { type: "image/png" })] }));
    } catch (e) { canFiles = false; }
    $("shareDesc").textContent = canFiles ? "LINE・メール・写真へ" : "この端末は画像の共有に未対応";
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

  function savePNG() {
    if (!current) return;
    var enc = current;
    var c = renderPNG(enc);
    var a = document.createElement("a");
    if (!("download" in a) || !window.URL || !URL.createObjectURL) { showImageFallback(c); autoKeep(); return; }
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
      autoKeep();
    });
  }

  function share() {
    if (!current) return;
    var enc = current;
    var c = renderPNG(enc);
    canvasToBlob(c, function (blob) {
      var file = null;
      try { file = new File([blob], fileName(enc), { type: "image/png" }); } catch (e) { file = null; }
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: "バーコード " + enc.value }).then(function () {
          autoKeep();
        }, function () { /* 取り消しは何もしない */ });
      } else {
        showImageFallback(c);
        autoKeep();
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
    if (!current) return;
    var c = document.createElement("canvas");
    drawBarcode(c, current, look, 4);
    var p = physMM(current, look, look.print);
    var memo = state.memo ? '<div class="memo">' + esc(state.memo) + "</div>" : "";
    $("printArea").innerHTML = '<div class="print-page print-single"><img src="' + c.toDataURL("image/png") +
      '" style="width:' + p.w.toFixed(2) + 'mm;height:' + p.h.toFixed(2) + 'mm" alt="" />' + memo + "</div>";
    autoKeep();
    printNow();
  }

  // ============================================================
  // A4 ラベルまとめ作り
  // ============================================================
  var sheetInput = $("sheetInput");
  var imgCache = {};

  function parseSheet() {
    var lines = sheet.text.split(/\r?\n/);
    var items = [], errors = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^\s*$/.test(line)) continue;
      var m = line.match(/^([^,\t]*)[,\t](.*)$/);
      var value = m ? m[1] : line;
      var memo = m ? m[2].replace(/^\s+|\s+$/g, "") : "";
      value = value.replace(/^\s+|\s+$/g, "");
      var r = B.encode(sheet.type, value, { checkChar: state.c39check });
      if (r.ok) items.push({ enc: r, memo: memo });
      else errors.push((i + 1) + " 行目「" + value + "」: " + r.error);
      if (items.length >= SHEET_MAX) break;
    }
    return { items: items, errors: errors };
  }

  function cellImage(enc) {
    var key = enc.type + "|" + enc.value + "|" + look.height + "|" + look.quiet + "|" + look.showText + "|" + look.color;
    if (imgCache[key]) return imgCache[key];
    var c = document.createElement("canvas");
    drawBarcode(c, enc, lookForSheet(), 3);
    imgCache[key] = c.toDataURL("image/png");
    return imgCache[key];
  }

  /** シートの割り付けを mm で計算する (プレビューも印刷も同じ値を使う) */
  function planSheet() {
    var parsed = parseSheet();
    var lay = LAYOUTS[sheet.layout] || LAYOUTS.a12;
    var per = lay.cols * lay.rows;
    var cw = lay.w;
    var ch = lay.h;
    var skip = Math.max(0, Math.min(per - 1, Math.floor(+sheet.skip || 0)));
    var list = parsed.items.slice();
    if (sheet.repeat && list.length) {
      var one = list[0];
      list = [];
      for (var f = 0; f < per - skip; f++) list.push(one);
    }
    var slots = [];
    for (var s = 0; s < skip; s++) slots.push(null);
    for (var k = 0; k < list.length; k++) slots.push(list[k]);
    var pages = [];
    for (var p = 0; p * per < slots.length; p++) pages.push(slots.slice(p * per, (p + 1) * per));
    var minModule = Infinity;
    var memoH = sheet.memo ? Math.min(4, ch * 0.18) : 0;
    var cells = pages.map(function (pg) {
      return pg.map(function (item, idx) {
        var col = idx % lay.cols, row = Math.floor(idx / lay.cols);
        var cell = { x: lay.x + col * (cw + lay.gx), y: lay.y + row * (ch + lay.gy), w: cw, h: ch, item: item };
        if (item) {
          var ph = physMM(item.enc, lookForSheet(), 1);
          var scale = Math.min((cw * 0.88) / ph.w, (ch * 0.86 - memoH) / ph.h, 1.5);
          cell.iw = ph.w * scale;
          cell.ih = ph.h * scale;
          cell.module = MODULE_MM * scale;
          if (cell.module < minModule) minModule = cell.module;
        }
        return cell;
      });
    });
    return { parsed: parsed, lay: lay, per: per, pages: cells, count: list.length, minModule: minModule, skip: skip };
  }

  function renderSheet() {
    var plan = planSheet();
    var st = $("sheetStatus");
    var msgs = [];
    if (plan.parsed.errors.length) {
      st.className = "status err";
      var errs = plan.parsed.errors.slice(0, 5).map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("");
      var more = plan.parsed.errors.length > 5 ? "<li>ほか " + (plan.parsed.errors.length - 5) + " 行</li>" : "";
      st.innerHTML = "読めない行は飛ばしました。<ul>" + errs + more + "</ul>";
    } else if (plan.count) {
      st.className = "status ok";
      msgs.push(plan.count + " 枚 ・ A4 " + plan.pages.length + " ページ（" + plan.lay.name + "）");
      if (plan.minModule < 0.25) msgs.push("バーがかなり細くなります（細いバー " + plan.minModule.toFixed(2) + " mm）。面の少ない用紙か、短い値がおすすめです。");
      st.innerHTML = msgs.map(esc).join("<br />");
    } else {
      st.className = "status";
      st.innerHTML = "";
    }
    $("sheetPrintBtn").disabled = !plan.count;
    var wrap = $("sheetPreviewWrap");
    if (!plan.count) {
      wrap.innerHTML = '<div class="empty"><span class="material-symbols-rounded">view_module</span>' +
        "<p>上に 1 行に 1 つずつ入れると、<br />A4 に並べたプレビューが出ます。</p></div>";
      return plan;
    }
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
          html += '<img src="' + cellImage(c.item.enc) + '" style="width:' + (c.iw / c.w * 100) + '%;max-width:none;max-height:none" alt="" />';
          if (sheet.memo && c.item.memo) html += '<span class="memo">' + esc(c.item.memo) + "</span>";
        }
        html += "</div>";
      });
      html += '<span class="a4-page-no">' + (p + 1) + " / " + plan.pages.length + "</span></div></div>";
    }
    if (plan.pages.length > showPages) html += '<p class="sheet-summary">ほか ' + (plan.pages.length - showPages) + " ページ（印刷には全部入ります）</p>";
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

  var paintSheetType = bindSeg("segSheetType", function () { return sheet.type; }, function (v) { sheet.type = v; sheetChanged(true); });
  var paintLayout = bindSeg("segLayout", function () { return sheet.layout; }, function (v) { sheet.layout = v; sheetChanged(true); });

  function paintSheet() {
    paintSheetType(); paintLayout();
    sheetInput.value = sheet.text;
    $("sheetMemo").checked = !!sheet.memo;
    $("sheetBorder").checked = !!sheet.border;
    $("sheetRepeat").checked = !!sheet.repeat;
    $("sheetSkip").value = sheet.skip;
  }

  // ============================================================
  // 履歴
  // ============================================================
  function keep(silent) {
    if (!current) { if (!silent) snack("まだバーコードができていません", "error"); return; }
    var memo = state.memo.replace(/^\s+|\s+$/g, "");
    var found = -1;
    for (var i = 0; i < hist.length; i++) if (hist[i].type === current.type && hist[i].value === current.value) { found = i; break; }
    var item;
    if (found >= 0) {
      item = hist.splice(found, 1)[0];
      if (memo) item.memo = memo;
      item.at = Date.now();
    } else {
      item = { id: uid(), type: current.type, value: current.value, memo: memo, at: Date.now() };
    }
    hist.unshift(item);
    if (hist.length > HIST_MAX) hist.length = HIST_MAX;
    store(K.hist, hist);
    if (!silent) snack(found >= 0 ? "履歴を更新しました" : "履歴に残しました", "bookmark_added");
  }
  function autoKeep() { if (settings.autoKeep) keep(true); }

  function fmtDate(t) {
    var d = new Date(t);
    function z(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "/" + z(d.getMonth() + 1) + "/" + z(d.getDate()) + " " + z(d.getHours()) + ":" + z(d.getMinutes());
  }

  function renderHistory() {
    var q = ($("historySearch").value || "").toLowerCase();
    var list = $("histList");
    list.innerHTML = "";
    var shown = 0;
    each(hist, function (h) {
      if (q && (h.value + " " + (h.memo || "") + " " + B.TYPES[h.type].label).toLowerCase().indexOf(q) === -1) return;
      var enc = B.encode(h.type, h.value, { checkChar: false });
      if (!enc.ok && h.type === "code39") enc = B.encode(h.type, h.value);
      var card = document.createElement("div");
      card.className = "hist-card";
      card.setAttribute("role", "button");
      card.setAttribute("tabindex", "0");
      card.setAttribute("data-id", h.id);
      card.innerHTML =
        '<div class="hist-thumb"></div>' +
        '<div class="hist-body">' +
          '<div class="hist-memo' + (h.memo ? "" : " none") + '">' + esc(h.memo || "メモなし") + "</div>" +
          '<div class="hist-value tabular">' + esc(h.value) + "</div>" +
          '<div class="hist-meta"><span class="chip">' + esc(B.TYPES[h.type].label) + "</span>" + fmtDate(h.at) + "</div>" +
        "</div>" +
        '<div class="hist-actions">' +
          '<button class="icon-btn" data-act="memo" aria-label="メモを変える"><span class="material-symbols-rounded size-20">edit</span></button>' +
          '<button class="icon-btn icon-btn-danger" data-act="del" aria-label="削除"><span class="material-symbols-rounded size-20">delete</span></button>' +
        "</div>";
      if (enc.ok) {
        var c = document.createElement("canvas");
        drawBarcode(c, enc, extend(DEFAULT_LOOK, { height: 40, showText: false, quiet: 1 }), 2);
        card.firstChild.appendChild(c);
      }
      list.appendChild(card);
      shown++;
    });
    $("histEmpty").style.display = hist.length ? "none" : "";
    if (hist.length && !shown) list.innerHTML = '<p class="hint">「' + esc(q) + "」に合うものはありません。</p>";
  }

  var lastDeleted = null;
  function onHistClick(e) {
    var card = e.target.closest ? e.target.closest(".hist-card") : null;
    if (!card) return;
    var id = card.getAttribute("data-id");
    var idx = -1;
    for (var i = 0; i < hist.length; i++) if (hist[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    var btn = e.target.closest("button");
    var act = btn ? btn.getAttribute("data-act") : null;
    if (act === "del") {
      lastDeleted = { item: hist[idx], index: idx };
      hist.splice(idx, 1);
      store(K.hist, hist);
      renderHistory();
      snack("削除しました", "delete", function () {
        if (!lastDeleted) return;
        hist.splice(lastDeleted.index, 0, lastDeleted.item);
        lastDeleted = null;
        store(K.hist, hist);
        renderHistory();
      });
      return;
    }
    if (act === "memo") { openMemo(hist[idx]); return; }
    // 作り直し
    var h = hist[idx];
    state.memo = h.memo || "";
    state.value = h.value;
    if (h.type === "code39") state.c39check = false;
    valueInput.value = h.value;
    memoInput.value = state.memo;
    $("c39Check").checked = state.c39check;
    setType(h.type);
    location.hash = "#make";
  }

  var memoTarget = null;
  function openMemo(item) {
    memoTarget = item;
    $("memoEditLabel").textContent = B.TYPES[item.type].label + " ・ " + item.value;
    $("memoEdit").value = item.memo || "";
    openScrim("memoScrim");
    setTimeout(function () { try { $("memoEdit").focus(); } catch (e) { /* ignore */ } }, 80);
  }

  // ============================================================
  // 設定
  // ============================================================
  var paintDefaultType = bindSeg("segDefaultType", function () { return settings.defaultType; }, function (v) {
    settings.defaultType = v;
    store(K.settings, settings);
    snack("次から " + B.TYPES[v].label + " で始まります", "check");
  });
  function renderSettings() {
    paintDefaultType();
    $("autoKeep").checked = !!settings.autoKeep;
    var bytes = 0;
    try { for (var k in K) if (K.hasOwnProperty(k)) bytes += (localStorage.getItem(K[k]) || "").length; } catch (e) { /* ignore */ }
    $("dataInfo").textContent = "履歴 " + hist.length + " 件（約 " + Math.max(1, Math.round(bytes / 1024)) +
      " KB）。データはこの端末の中だけに保存され、外部には送信されません。";
  }

  // ============================================================
  // 画面の切り替え
  // ============================================================
  function show(name) {
    if (SCREENS.indexOf(name) === -1) name = "make";
    document.body.setAttribute("data-screen", name);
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
    if (name === "sheet") renderSheet();
    if (name === "history") renderHistory();
    if (name === "settings") renderSettings();
    if (name === "save") paintPrint();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function route() { show((location.hash || "#make").slice(1)); }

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
  $("typeGrid").addEventListener("click", function (e) {
    var b = e.target.closest ? e.target.closest(".type-tile") : null;
    if (b) setType(b.getAttribute("data-type"));
  });
  valueInput.addEventListener("input", onValue);
  valueInput.addEventListener("keydown", function (e) { if (e.keyCode === 13) valueInput.blur(); });
  memoInput.addEventListener("input", function () { state.memo = memoInput.value; saveState(); });
  $("clearValue").onclick = function () { valueInput.value = ""; onValue(); valueInput.focus(); };
  $("exampleBtn").onclick = function () { valueInput.value = EXAMPLES[state.type]; onValue(); };
  $("typeHelpBtn").onclick = function () {
    var el = $("typeHelp");
    el.className = el.className.indexOf("is-hidden") >= 0 ? "notice-body" : "notice-body is-hidden";
  };
  $("c39Check").onchange = function () { state.c39check = this.checked; refresh(); };
  $("keepBtn").onclick = function () { keep(false); };
  $("toSaveBtn").onclick = function () { location.hash = "#save"; };
  $("toLookBtn").onclick = function () { location.hash = "#look"; };

  $("heightRange").addEventListener("input", function () { look.height = +this.value; lookChanged(); });
  $("showText").onchange = function () { look.showText = this.checked; lookChanged(); };
  $("monoPreview").onchange = function () { renderPreview(current); };
  $("resetLook").onclick = function () { look = extend(DEFAULT_LOOK, null); store(K.look, look); paintLook(); renderPreview(current); snack("見た目を最初に戻しました", "restart_alt"); };

  $("pngBtn").onclick = savePNG;
  $("shareBtn").onclick = share;
  $("printBtn").onclick = printSingle;
  $("toSheetBtn").onclick = function () { location.hash = "#sheet"; };

  sheetInput.addEventListener("input", function () { sheet.text = sheetInput.value; sheetChanged(false); });
  $("sheetMemo").onchange = function () { sheet.memo = this.checked; sheetChanged(true); };
  $("sheetBorder").onchange = function () { sheet.border = this.checked; sheetChanged(true); };
  $("sheetRepeat").onchange = function () { sheet.repeat = this.checked; sheetChanged(true); };
  $("sheetSkip").addEventListener("input", function () { sheet.skip = Math.max(0, Math.floor(+this.value || 0)); sheetChanged(false); });
  $("sheetPrintBtn").onclick = printSheet;
  $("sheetFromCurrent").onclick = function () {
    if (!current) { snack("「つくる」でバーコードを作ってから足せます", "error"); return; }
    if (!sheet.text.replace(/\s/g, "")) { sheet.type = current.type; paintSheetType(); }
    else if (sheet.type !== current.type) { snack("種類が違います（いま " + B.TYPES[sheet.type].label + "）", "error"); return; }
    var line = current.value + (state.memo ? "," + state.memo : "");
    sheet.text = sheet.text.replace(/\s+$/, "") + (sheet.text.replace(/\s/g, "") ? "\n" : "") + line;
    sheetInput.value = sheet.text;
    sheetChanged(true);
    snack("足しました", "add");
  };

  $("histList").addEventListener("click", onHistClick);
  $("histList").addEventListener("keydown", function (e) { if (e.keyCode === 13) onHistClick(e); });
  $("historySearch").addEventListener("input", renderHistory);
  $("memoClose").onclick = function () { closeScrim("memoScrim"); };
  $("memoSave").onclick = function () {
    if (memoTarget) { memoTarget.memo = $("memoEdit").value.replace(/^\s+|\s+$/g, ""); store(K.hist, hist); }
    closeScrim("memoScrim");
    renderHistory();
    snack("メモを変えました", "edit");
  };
  $("imgClose").onclick = function () { closeScrim("imgScrim"); };
  each(["memoScrim", "imgScrim"], function (id) {
    $(id).addEventListener("click", function (e) { if (e.target === this) closeScrim(id); });
  });

  $("autoKeep").onchange = function () { settings.autoKeep = this.checked; store(K.settings, settings); };
  $("wipeBtn").onclick = function () {
    if (!window.confirm("履歴と設定をすべて消します。元に戻せません。よろしいですか？")) return;
    try { for (var k in K) if (K.hasOwnProperty(k)) localStorage.removeItem(K[k]); } catch (e) { /* ignore */ }
    location.hash = "#make";
    location.reload();
  };

  $("undoBtn").onclick = function () {
    var f = undoFn;
    undoFn = null;
    $("snackbar").className = "snackbar";
    if (f) f();
  };

  window.addEventListener("hashchange", route);
  window.addEventListener("afterprint", function () { $("printArea").innerHTML = ""; });

  // 初期表示
  valueInput.value = state.value;
  memoInput.value = state.memo;
  $("c39Check").checked = !!state.c39check;
  paintLook();
  paintSheet();
  setType(state.type);
  route();

  // オフライン (Service Worker)
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () { /* 失敗しても本体は動く */ });
    });
  }
})();

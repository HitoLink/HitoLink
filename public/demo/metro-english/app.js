(function () {
  "use strict";
  var L = window.MetroLogic, D = window.MetroData;
  var $ = function (id) { return document.getElementById(id); };
  var STORE = "metro-english-v1", QUESTIONS = 20;
  var state = { bpm: 60, kinds: ["past"], sound: true, last: null };
  try { Object.assign(state, JSON.parse(localStorage.getItem(STORE) || "{}")); } catch (e) {}
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify({ bpm: state.bpm, kinds: state.kinds, sound: state.sound, last: state.last })); } catch (e) {}
  }

  /* --- 画面切替 --- */
  function show(name) {
    ["Setup", "Play", "Result"].forEach(function (n) { $("view" + n).classList.toggle("is-hidden", n !== name); });
    window.scrollTo(0, 0);
  }

  /* --- 設定画面 --- */
  function renderSetup() {
    document.querySelectorAll("#bpmSeg .seg-btn").forEach(function (b) {
      var on = +b.dataset.bpm === state.bpm; b.setAttribute("aria-checked", on); b.classList.toggle("is-on", on);
    });
    document.querySelectorAll("#kindChips .chip").forEach(function (c) {
      c.setAttribute("aria-pressed", state.kinds.indexOf(c.dataset.kind) >= 0);
    });
    $("soundIcon").textContent = state.sound ? "volume_up" : "volume_off";
    var lr = $("lastResult");
    if (state.last) {
      lr.textContent = "前回：" + state.last.correct + " / " + state.last.total + " 正解（BPM " + state.last.bpm + "）";
      lr.classList.remove("is-hidden");
    }
  }
  $("bpmSeg").addEventListener("click", function (e) {
    var b = e.target.closest(".seg-btn"); if (!b) return; state.bpm = +b.dataset.bpm; save(); renderSetup();
  });
  $("kindChips").addEventListener("click", function (e) {
    var c = e.target.closest(".chip"); if (!c) return; var k = c.dataset.kind, i = state.kinds.indexOf(k);
    if (i >= 0) { if (state.kinds.length === 1) return snack("1つは選んでください"); state.kinds.splice(i, 1); }
    else state.kinds.push(k);
    save(); renderSetup();
  });
  $("soundToggle").addEventListener("click", function () { state.sound = !state.sound; save(); renderSetup(); });

  var snackT;
  function snack(msg) {
    var s = $("snack"); s.textContent = msg; s.classList.remove("is-hidden");
    clearTimeout(snackT); snackT = setTimeout(function () { s.classList.add("is-hidden"); }, 2000);
  }

  /* --- 拍エンジン（音は Web Audio の時計で正確に。音が出せないときは performance.now で光だけ進む） --- */
  var ctx = null, run = null;
  function nowSec() { return ctx ? ctx.currentTime : performance.now() / 1000; }
  function tick(t, accent) {
    if (!ctx || !state.sound) return;
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = accent ? 1320 : 880; o.type = "square";
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(accent ? 0.25 : 0.14, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.06);
  }

  function startRun(questions) {
    stopRun();
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      // iOS Safari 16.4+: 再生用の音声扱いにして、消音スイッチ（サイレント）でも拍が鳴るようにする
      if (navigator.audioSession) navigator.audioSession.type = "playback";
      if (AC) { ctx = ctx || new AC(); if (ctx.state === "suspended") ctx.resume(); }
    } catch (e) { ctx = null; }
    run = { qs: questions, answers: new Array(questions.length), t0: nowSec() + 0.4, spb: 60 / state.bpm,
            nextBeat: 0, shownQ: -1, shownStep: -99, raf: 0, timer: 0, finished: false };
    $("progress").textContent = "1 / " + questions.length;
    show("Play"); resetStage();
    run.timer = setInterval(schedule, 25); schedule();
    if (state.sound) setTimeout(function () {
      if (run && (!ctx || ctx.state !== "running")) snack("音が出せない端末です。光の点だけで進みます");
    }, 600);
    run.raf = requestAnimationFrame(frame);
  }
  function schedule() {            // 先読みで拍の音を予約
    if (!run) return;
    var total = L.COUNT_IN + run.qs.length * L.BEATS_PER_Q;
    while (run.nextBeat < total && run.t0 + run.nextBeat * run.spb < nowSec() + 0.15) {
      var b = run.nextBeat, head = b < L.COUNT_IN ? b % 4 === 0 : (b - L.COUNT_IN) % 4 === 0;
      tick(run.t0 + b * run.spb, head); run.nextBeat++;
    }
  }
  function stopRun() {
    if (!run) return; clearInterval(run.timer); cancelAnimationFrame(run.raf); run = null;
  }
  function resetStage() {
    $("count").textContent = ""; $("qBox").classList.add("is-hidden"); $("verdict").textContent = "";
    $("verdict").className = "verdict"; setChoices(null); setBeat(-1);
  }
  function setBeat(step) {
    var dots = $("beats").children;
    for (var i = 0; i < 4; i++) dots[i].classList.toggle("is-on", i === step);
  }
  function setChoices(q) {
    var btns = $("choices").children;
    for (var i = 0; i < 3; i++) {
      btns[i].className = "choice"; btns[i].disabled = !q;
      btns[i].textContent = q ? q.choices[i] : "";
    }
  }

  function frame() {
    if (!run) return;
    var p = L.position(nowSec() - run.t0, state.bpm, run.qs.length);
    if (p.phase === "count") {
      var key = -2 - p.beat;
      if (run.shownStep !== key) { run.shownStep = key; $("count").textContent = p.countdown; setBeat(p.beat % 4); }
    } else if (p.phase === "q") {
      if (run.shownQ !== p.q) {                       // 新しい問題
        run.shownQ = p.q; run.shownStep = -1; var q = run.qs[p.q];
        $("count").textContent = ""; $("qBox").classList.remove("is-hidden");
        $("qWord").textContent = q.prompt; $("qAsk").textContent = q.ask;
        $("verdict").textContent = ""; $("verdict").className = "verdict";
        $("progress").textContent = (p.q + 1) + " / " + run.qs.length; setChoices(q);
      }
      if (run.shownStep !== p.step) {
        run.shownStep = p.step; setBeat(p.step);
        if (p.step === 3) reveal(p.q);
      }
    } else if (p.phase === "done" && !run.finished) {
      run.finished = true; finish(); return;
    }
    run.raf = requestAnimationFrame(frame);
  }

  function pick(i) {
    if (!run) return; var qi = run.shownQ; if (qi < 0 || run.shownStep >= 3 || run.answers[qi]) return;
    var q = run.qs[qi]; run.answers[qi] = { choice: q.choices[i] };
    $("choices").children[i].classList.add("is-picked");
    [].forEach.call($("choices").children, function (x) { x.disabled = true; });
  }
  $("choices").addEventListener("pointerdown", function (e) {
    var b = e.target.closest(".choice"); if (b && !b.disabled) { e.preventDefault(); pick(+b.dataset.i); }
  });
  document.addEventListener("keydown", function (e) { if (run && /^[1-3]$/.test(e.key)) pick(+e.key - 1); });

  function reveal(qi) {                               // 4拍目の頭：答え合わせ
    var q = run.qs[qi], a = run.answers[qi], v = $("verdict"), btns = $("choices").children;
    for (var i = 0; i < 3; i++) {
      btns[i].disabled = true;
      if (q.choices[i] === q.answer) btns[i].classList.add("is-correct");
      else if (a && a.choice === q.choices[i]) btns[i].classList.add("is-wrong");
    }
    if (!a) { v.textContent = "おそい… " + q.answer; v.className = "verdict is-late"; }
    else if (a.choice === q.answer) { v.textContent = "○ " + q.answer; v.className = "verdict is-ok"; }
    else { v.textContent = "× " + q.answer; v.className = "verdict is-ng"; }
  }

  function finish() {
    var qs = run.qs, r = L.summarize(qs, run.answers); stopRun();
    state.last = { correct: r.correct, total: r.total, bpm: state.bpm }; save();
    $("scCorrect").textContent = r.correct; $("scTotal").textContent = " / " + r.total;
    $("scLate").textContent = r.late ? "遅れた問題 " + r.late + " 問" : "遅れなし！";
    var ul = $("wrongList"); ul.innerHTML = "";
    r.wrong.forEach(function (w) {
      var li = document.createElement("li"), a = document.createElement("span"), b = document.createElement("span");
      li.className = w.reason === "late" ? "is-late" : "";
      a.className = "w-q"; b.className = "w-a";
      a.textContent = w.q.base + "（" + D.KINDS[w.q.kind].short + "）";
      b.textContent = (w.reason === "late" ? "遅れた　" : "×" + w.picked + "　") + "→ " + w.q.answer;
      li.appendChild(a); li.appendChild(b); ul.appendChild(li);
    });
    $("wrongCard").classList.toggle("is-hidden", !r.wrong.length);
    $("retryWrongBtn").classList.toggle("is-hidden", !r.wrong.length);
    state.wrongQs = r.wrong.map(function (w) { return w.q; });
    show("Result"); renderSetup();
  }

  $("startBtn").addEventListener("click", function () { startRun(L.makeQuestions(state.kinds, QUESTIONS)); });
  $("retryWrongBtn").addEventListener("click", function () {
    var qs = L.shuffle(state.wrongQs || [], Math.random).map(function (q) {
      return Object.assign({}, q, { choices: L.shuffle(q.choices, Math.random) });
    });
    if (qs.length) startRun(qs);
  });
  $("againBtn").addEventListener("click", function () { show("Setup"); });
  $("quitBtn").addEventListener("click", function () { stopRun(); show("Setup"); });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && run) { stopRun(); show("Setup"); snack("画面を離れたので中断しました"); }
  });

  renderSetup();
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(function () {});
})();

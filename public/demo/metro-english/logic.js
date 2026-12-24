/* 出題・拍・採点の純ロジック（画面なし。node でも試験できる） */
(function (root) {
  var D = (typeof module !== "undefined" && module.exports) ? require("./data.js") : root.MetroData;
  var BEATS_PER_Q = 4;   // 4拍で1問：1拍目に出題、2〜3拍で考える、4拍目に答え合わせ
  var COUNT_IN = 8;      // 2小節ぶんのカウント

  function shuffle(a, rng) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* 答えの形の選択肢（正解1＋ひっかけ2＝3択）。ひっかけは「規則変化の誤り」と「別の動詞の同じ形」 */
  function makeChoices(verb, kindKey, rng) {
    var k = D.KINDS[kindKey], answer = verb[k.idx], base = verb[0];
    var wrong = [];
    function add(w) { if (w && w !== answer && w !== base && wrong.indexOf(w) < 0) wrong.push(w); }
    var regular = {
      past: base + (/e$/.test(base) ? "d" : "ed"),
      pp:   base + (/e$/.test(base) ? "d" : "ed"),
      ing:  base + "ing",
      third: base + "s"
    }[kindKey];
    add(regular);
    if (kindKey === "pp" && verb[1] !== answer) add(verb[1]);   // 過去分詞のひっかけに過去形
    if (kindKey === "past" && verb[2] !== answer) add(verb[2]);
    var pool = shuffle(D.VERBS, rng);
    for (var i = 0; i < pool.length && wrong.length < 2; i++) {
      if (pool[i] !== verb) add(pool[i][k.idx]);
    }
    return shuffle([answer].concat(wrong.slice(0, 2)), rng);
  }

  function makeQuestions(kinds, n, rng) {
    rng = rng || Math.random;
    if (!kinds || !kinds.length) kinds = ["past"];
    var all = [];
    kinds.forEach(function (key) {
      D.VERBS.forEach(function (v) {
        // 規則変化で答えが base+ed 等の「易しすぎる」問題も混ぜるが、重複を避けるため同一(動詞,種類)は1回だけ
        all.push({ verb: v, kind: key });
      });
    });
    var picked = shuffle(all, rng).slice(0, n), seenBase = {}, out = [];
    picked.forEach(function (p) {
      var k = D.KINDS[p.kind];
      out.push({
        id: p.verb[0] + ":" + p.kind, base: p.verb[0], kind: p.kind,
        prompt: p.verb[0], ask: k.label, answer: p.verb[k.idx],
        choices: makeChoices(p.verb, p.kind, rng)
      });
    });
    return out;
  }

  /* 経過秒から「いま何問目の何拍目か」。拍は 0 始まり。 */
  function position(elapsedSec, bpm, total) {
    var beat = Math.floor(elapsedSec * bpm / 60);
    if (beat < 0) return { phase: "pre", beat: 0 };
    if (beat < COUNT_IN) return { phase: "count", beat: beat, countdown: COUNT_IN - beat };
    var b = beat - COUNT_IN, q = Math.floor(b / BEATS_PER_Q);
    if (q >= total) return { phase: "done", beat: beat };
    return { phase: "q", beat: beat, q: q, step: b % BEATS_PER_Q };
  }

  /* 結果: answers[i] = {choice, onTime} or null（時間切れ） */
  function summarize(questions, answers) {
    var correct = 0, late = 0, wrong = [];
    questions.forEach(function (q, i) {
      var a = answers[i];
      if (!a) { late++; wrong.push({ q: q, reason: "late", picked: null }); }
      else if (a.choice !== q.answer) wrong.push({ q: q, reason: "wrong", picked: a.choice });
      else correct++;
    });
    return { total: questions.length, correct: correct, late: late, wrong: wrong };
  }

  var api = { BEATS_PER_Q: BEATS_PER_Q, COUNT_IN: COUNT_IN, shuffle: shuffle, makeChoices: makeChoices,
    makeQuestions: makeQuestions, position: position, summarize: summarize };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.MetroLogic = api;
})(typeof self !== "undefined" ? self : this);

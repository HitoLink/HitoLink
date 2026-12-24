/* 動詞データ。[原形, 過去形, 過去分詞, 現在進行形(-ing), 三単現(-s)] */
(function (root) {
  var VERBS = [
    ["go","went","gone","going","goes"],["eat","ate","eaten","eating","eats"],
    ["see","saw","seen","seeing","sees"],["take","took","taken","taking","takes"],
    ["make","made","made","making","makes"],["come","came","come","coming","comes"],
    ["give","gave","given","giving","gives"],["write","wrote","written","writing","writes"],
    ["read","read","read","reading","reads"],["speak","spoke","spoken","speaking","speaks"],
    ["buy","bought","bought","buying","buys"],["bring","brought","brought","bringing","brings"],
    ["think","thought","thought","thinking","thinks"],["teach","taught","taught","teaching","teaches"],
    ["catch","caught","caught","catching","catches"],["know","knew","known","knowing","knows"],
    ["run","ran","run","running","runs"],["begin","began","begun","beginning","begins"],
    ["drink","drank","drunk","drinking","drinks"],["sing","sang","sung","singing","sings"],
    ["swim","swam","swum","swimming","swims"],["drive","drove","driven","driving","drives"],
    ["ride","rode","ridden","riding","rides"],["fly","flew","flown","flying","flies"],
    ["draw","drew","drawn","drawing","draws"],["grow","grew","grown","growing","grows"],
    ["throw","threw","thrown","throwing","throws"],["wear","wore","worn","wearing","wears"],
    ["break","broke","broken","breaking","breaks"],["choose","chose","chosen","choosing","chooses"],
    ["forget","forgot","forgotten","forgetting","forgets"],["get","got","got","getting","gets"],
    ["have","had","had","having","has"],["do","did","done","doing","does"],
    ["say","said","said","saying","says"],["tell","told","told","telling","tells"],
    ["find","found","found","finding","finds"],["leave","left","left","leaving","leaves"],
    ["keep","kept","kept","keeping","keeps"],["feel","felt","felt","feeling","feels"],
    ["meet","met","met","meeting","meets"],["sit","sat","sat","sitting","sits"],
    ["stand","stood","stood","standing","stands"],["sleep","slept","slept","sleeping","sleeps"],
    ["send","sent","sent","sending","sends"],["spend","spent","spent","spending","spends"],
    ["build","built","built","building","builds"],["win","won","won","winning","wins"],
    ["lose","lost","lost","losing","loses"],["hear","heard","heard","hearing","hears"],
    ["pay","paid","paid","paying","pays"],["sell","sold","sold","selling","sells"],
    ["understand","understood","understood","understanding","understands"],
    ["hold","held","held","holding","holds"],["fall","fell","fallen","falling","falls"],
    ["wake","woke","woken","waking","wakes"],["hide","hid","hidden","hiding","hides"],
    ["study","studied","studied","studying","studies"],["play","played","played","playing","plays"],
    ["try","tried","tried","trying","tries"],["stop","stopped","stopped","stopping","stops"]
  ];
  /* 種類: idx は VERBS 内の位置、label は問題文、short は設定画面の名前 */
  var KINDS = {
    past:  { idx: 1, label: "の過去形は？",     short: "過去形" },
    pp:    { idx: 2, label: "の過去分詞は？",   short: "過去分詞" },
    ing:   { idx: 3, label: "の現在進行形は？", short: "現在進行形" },
    third: { idx: 4, label: "の三単現は？",     short: "三単現" }
  };
  var api = { VERBS: VERBS, KINDS: KINDS };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.MetroData = api;
})(typeof self !== "undefined" ? self : this);

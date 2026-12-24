// 量産アプリの掲載データ。1本 = 1オブジェクト。載せる順は配列の順（新しいものを後ろに足す）。
// 型の決まり：company の work/T-1259/量産アプリLP掲載の型.md
export type AppStatus = '公開' | '試作';

export type AppItem = {
  /** 英小文字ハイフン。public/demo/<slug>/ と同じ */
  slug: string;
  /** アプリ名（12字目安） */
  name: string;
  /** 一言（何ができるか。40字まで） */
  tagline: string;
  /** 誰向けか（企画メモの「誰に」を1行で） */
  forWho: string;
  /** public/apps/<slug>.png。スマホ縦の画面1枚 */
  image: string;
  /** 配る URL。www 付き・末尾 /（www なしだとオフラインで開けない） */
  url: string;
  status: AppStatus;
  /** public な repo のときだけ */
  repoUrl?: string;
};

export const apps: AppItem[] = [
  {
    slug: 'metro-english',
    name: 'メトロイングリッシュ',
    tagline: 'メトロノームの拍に合わせて、動詞の形を反射で答える。',
    forWho: '動詞の形を知ってはいるが、とっさに出ない大人・学生向け',
    image: '/apps/metro-english.png',
    url: 'https://www.hitolink-office.com/demo/metro-english/',
    status: '公開',
  },
];

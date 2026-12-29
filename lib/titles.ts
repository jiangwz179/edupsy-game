// 艾瑞克森心理社會發展八階段：經驗值越高，稱號往下一個階段走
export const STAGES = [
  { xp: 0, title: "信任之芽", stage: "信任 vs. 不信任", crisis: "這個群島安全嗎？先答幾題，確認努力會有回應。" },
  { xp: 15, title: "自主小步", stage: "自主 vs. 羞愧懷疑", crisis: "自己選題、自己決定要不要押把握，做錯也沒關係。" },
  { xp: 40, title: "主動探險家", stage: "主動 vs. 內疚", crisis: "主動去攻打、去修村莊，計畫自己的學習路線。" },
  { xp: 80, title: "勤奮工匠", stage: "勤奮 vs. 自卑", crisis: "把一個個理論練熟，累積「我做得到」的成功經驗。" },
  { xp: 140, title: "認同追尋者", stage: "自我認同 vs. 角色混淆", crisis: "找出自己最拿手、最弱的理論，認識學習中的自己。" },
  { xp: 220, title: "親密夥伴", stage: "親密 vs. 孤立", crisis: "和隊友互相修復、互相拉一把，一起守住村莊。" },
  { xp: 320, title: "傳承導師", stage: "生產繁衍 vs. 停滯", crisis: "把會的教給隊友，帶著大家一起進步。" },
  { xp: 450, title: "統整智者", stage: "自我統整 vs. 絕望", crisis: "回顧整片群島，所有理論都整合成自己的東西了。" },
];

export function stageOf(xp: number) {
  let i = 0;
  while (i + 1 < STAGES.length && xp >= STAGES[i + 1].xp) i++;
  const next = STAGES[i + 1];
  return { ...STAGES[i], index: i, next, toNext: next ? next.xp - xp : 0, pct: next ? (xp - STAGES[i].xp) / (next.xp - STAGES[i].xp) : 1 };
}

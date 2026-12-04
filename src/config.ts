export const TILE = 48;
export const COLS = 16;
export const ROWS = 10;
export const WIDTH = COLS * TILE;
export const HEIGHT = ROWS * TILE;

export const MAX_WAVE = 10;

export type Waypoints = [number, number][];

export type Theme = {
  tileA: string; // 바닥 체크무늬 두 색
  tileB: string;
  path: string; // 적이 지나가는 길
  deco: string; // 바닥 장식(꽃, 돌, 눈, 불씨 등) 색
  page: string; // 페이지 배경
  light: boolean; // 밝은 바닥이면 true (설치 미리보기 색을 어둡게)
};

export type StageDef = {
  id: number;
  name: string;
  theme: Theme;
  /** 적이 지나가는 경로(타일 좌표). 꺾이는 지점만 적었습니다. */
  waypoints: Waypoints;
  hpMul: number; // 적 체력 배율
  speedMul: number; // 적 속도 배율
  countMul: number; // 웨이브당 적 수 배율
  startGold: number;
  startLives: number;
  /** 처음 클리어했을 때 받는 💎 (다시 깨면 REPLAY_RATE 만큼) */
  reward: number;
};

export const REPLAY_RATE = 0.5;

/** 하드 모드: 금지 타워에 더해 적도 강해집니다. */
export const HARD = { hp: 1.3, speed: 1.05, count: 1.1, rewardMul: 1.5 };

export function hardStage(stage: StageDef): StageDef {
  return {
    ...stage,
    hpMul: stage.hpMul * HARD.hp,
    speedMul: stage.speedMul * HARD.speed,
    countMul: stage.countMul * HARD.count,
  };
}

export const STAGES: StageDef[] = [
  {
    id: 1, name: "초원 길", theme: { tileA: "#1f3a2a", tileB: "#1b3326", path: "#5b4a32", deco: "#6fbf73", page: "#111418", light: false }, hpMul: 1.0, speedMul: 1.0, countMul: 1.0, startGold: 150, startLives: 20, reward: 30,
    waypoints: [[0, 2], [5, 2], [5, 7], [10, 7], [10, 3], [15, 3]],
  },
  {
    id: 2, name: "구불구불 계곡", theme: { tileA: "#1e3b3d", tileB: "#1a3436", path: "#6b5d4a", deco: "#4f8f94", page: "#0f1819", light: false }, hpMul: 1.08, speedMul: 1.02, countMul: 1.0, startGold: 150, startLives: 20, reward: 40,
    waypoints: [[0, 5], [4, 5], [4, 1], [9, 1], [9, 8], [15, 8]],
  },
  {
    id: 3, name: "사막 협곡", theme: { tileA: "#c9a76a", tileB: "#bf9d60", path: "#7d5f38", deco: "#a58445", page: "#2a2216", light: true }, hpMul: 1.16, speedMul: 1.04, countMul: 1.05, startGold: 150, startLives: 20, reward: 55,
    waypoints: [[0, 1], [7, 1], [7, 8], [11, 8], [11, 2], [15, 2]],
  },
  {
    id: 4, name: "얼음 미로", theme: { tileA: "#cfe3ee", tileB: "#c3dae8", path: "#5f7b96", deco: "#ffffff", page: "#142029", light: true }, hpMul: 1.25, speedMul: 1.06, countMul: 1.1, startGold: 150, startLives: 20, reward: 70,
    waypoints: [[0, 4], [3, 4], [3, 8], [7, 8], [7, 1], [12, 1], [12, 6], [15, 6]],
  },
  {
    id: 5, name: "용암 성채", theme: { tileA: "#2a1616", tileB: "#231212", path: "#4d3535", deco: "#ff6a2b", page: "#1a0d0d", light: false }, hpMul: 1.35, speedMul: 1.08, countMul: 1.15, startGold: 150, startLives: 20, reward: 90,
    waypoints: [[0, 5], [2, 5], [2, 1], [6, 1], [6, 8], [10, 8], [10, 2], [13, 2], [13, 7], [15, 7]],
  },
];

export type TowerKind = "arrow" | "cannon" | "frost" | "laser";

/** 동시에 지을 수 있는 최대 개수 (적혀 있지 않은 타워는 제한 없음) */
export const MAX_BUILD: Partial<Record<TowerKind, number>> = { cannon: 5 };

export type TowerSpec = {
  name: string;
  cost: number;
  range: number;
  cooldown: number; // 초
  damage: number;
  splash: number; // 0이면 단일 대상
  slow: number; // 0~1, 맞은 적의 속도 감소 비율
  color: string;
};

export const TOWERS: Record<TowerKind, TowerSpec> = {
  arrow: { name: "화살탑", cost: 50, range: 120, cooldown: 0.5, damage: 12, splash: 0, slow: 0, color: "#58a6ff" },
  cannon: { name: "대포탑", cost: 75, range: 110, cooldown: 1.2, damage: 36, splash: 55, slow: 0, color: "#f0883e" },
  // 화살탑 기준: 사거리 2배, 가격 3배, 공격력 1.5배
  laser: { name: "레이저탑", cost: 150, range: 240, cooldown: 0.25, damage: 18, splash: 0, slow: 0, color: "#d2a8ff" },
  frost: { name: "냉기탑", cost: 60, range: 100, cooldown: 0.7, damage: 8, splash: 0, slow: 0.5, color: "#7ee3f0" },
};

// ---- 영구 업그레이드 (스테이지 클리어로 얻는 💎로 구매) ----

export type Stat = "damage" | "range" | "speed";
export const STATS: Stat[] = ["damage", "range", "speed"];
export const STAT_LABEL: Record<Stat, string> = {
  damage: "공격력",
  range: "사거리",
  speed: "공격속도",
};
export const MAX_LEVEL = 5;

/** 레벨당 증가율 */
const STAT_STEP: Record<Stat, number> = { damage: 0.1, range: 0.06, speed: 0.08 };
/** 비용 = base * (다음 레벨) */
const STAT_COST_BASE: Record<Stat, number> = { damage: 10, range: 8, speed: 12 };

export type Levels = Record<Stat, number>;
export type Upgrades = Record<TowerKind, Levels>;

export const KINDS = Object.keys(TOWERS) as TowerKind[];

export const emptyUpgrades = (): Upgrades =>
  Object.fromEntries(
    KINDS.map((k) => [k, { damage: 0, range: 0, speed: 0 }]),
  ) as Upgrades;

export function upgradeCost(stat: Stat, level: number): number {
  return STAT_COST_BASE[stat] * (level + 1);
}

/** 업그레이드가 반영된 타워 능력치 */
export function effectiveSpec(kind: TowerKind, lv: Levels): TowerSpec {
  const base = TOWERS[kind];
  return {
    ...base,
    damage: base.damage * (1 + STAT_STEP.damage * lv.damage),
    range: base.range * (1 + STAT_STEP.range * lv.range),
    cooldown: base.cooldown / (1 + STAT_STEP.speed * lv.speed),
  };
}

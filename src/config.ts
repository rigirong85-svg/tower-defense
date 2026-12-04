export const TILE = 48;
export const COLS = 16;
export const ROWS = 10;
export const WIDTH = COLS * TILE;
export const HEIGHT = ROWS * TILE;

/** 적이 지나가는 경로(타일 좌표). 꺾이는 지점만 적었습니다. */
export const WAYPOINTS: [number, number][] = [
  [0, 2],
  [5, 2],
  [5, 7],
  [10, 7],
  [10, 3],
  [15, 3],
];

export const START_LIVES = 20;
export const START_GOLD = 150;
export const MAX_WAVE = 10;

export type TowerKind = "arrow" | "cannon" | "frost" | "laser";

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
  cannon: { name: "대포탑", cost: 100, range: 110, cooldown: 1.2, damage: 30, splash: 55, slow: 0, color: "#f0883e" },
  // 화살탑 기준: 사거리 2배, 가격 3배, 공격력 1.5배
  laser: { name: "레이저탑", cost: 150, range: 240, cooldown: 0.25, damage: 18, splash: 0, slow: 0, color: "#d2a8ff" },
  frost: { name: "냉기탑", cost: 60, range: 100, cooldown: 0.7, damage: 8, splash: 0, slow: 0.5, color: "#7ee3f0" },
};

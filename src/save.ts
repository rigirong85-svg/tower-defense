import { KINDS, MAX_LEVEL, STATS, emptyUpgrades, type TowerKind, type Upgrades } from "./config.ts";

const KEY = "tower-defense:save:v1";

export type Mode = "normal" | "hard";

export type Save = {
  gems: number;
  cleared: number[]; // 일반 모드에서 클리어한 스테이지 id
  upgrades: Upgrades;
  /** 일반 모드에서 타워 종류별로 지은 횟수 (하드 모드에서 금지할 타워를 정하는 기준) */
  buildCounts: Record<TowerKind, number>;
  mode: Mode;
  hard: {
    banned: TowerKind | null; // 하드 모드에서 쓸 수 없는 타워
    cleared: number[];
  };
};

const zeroCounts = () =>
  Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<TowerKind, number>;

const fresh = (): Save => ({
  gems: 0,
  cleared: [],
  upgrades: emptyUpgrades(),
  buildCounts: zeroCounts(),
  mode: "normal",
  hard: { banned: null, cleared: [] },
});

const ids = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : [];

/** 저장된 값이 깨져 있어도 안전하게 읽습니다. */
export function load(): Save {
  const save = fresh();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return save;
    const data = JSON.parse(raw) as Partial<Save>;
    if (typeof data.gems === "number" && data.gems >= 0) save.gems = Math.floor(data.gems);
    save.cleared = ids(data.cleared);
    for (const k of KINDS) {
      const c = data.buildCounts?.[k];
      if (typeof c === "number" && c >= 0) save.buildCounts[k] = Math.floor(c);
    }
    const banned = data.hard?.banned;
    // 대포탑은 하얀 풍선 때문에 금지할 수 없습니다 (이전 버전 저장값 보정).
    if (banned && banned !== "cannon" && KINDS.includes(banned)) save.hard.banned = banned;
    save.hard.cleared = ids(data.hard?.cleared);
    // 하드 모드는 일반 모드를 끝까지 깬 뒤에만 열립니다.
    if (data.mode === "hard" && save.hard.banned) save.mode = "hard";
    for (const k of KINDS) {
      for (const s of STATS) {
        const v = data.upgrades?.[k]?.[s];
        if (typeof v === "number") {
          save.upgrades[k][s] = Math.max(0, Math.min(MAX_LEVEL, Math.floor(v)));
        }
      }
    }
  } catch {
    // 저장소를 못 읽으면 새 게임으로 시작합니다.
  }
  return save;
}

export function write(save: Save) {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    // 저장 실패는 무시합니다 (이번 접속에서만 유지).
  }
}

export function reset(): Save {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
  return fresh();
}

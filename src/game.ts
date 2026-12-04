import {
  COLS,
  HEIGHT,
  KINDS,
  MAX_BUILD,
  MAX_WAVE,
  ROWS,
  TILE,
  TOWERS,
  WIDTH,
  effectiveSpec,
  type StageDef,
  type TowerKind,
  type TowerSpec,
  type Upgrades,
} from "./config.ts";

type Vec = { x: number; y: number };

/** white: 하얀 풍선 — 대포탑으로만 터지고, 터지면 일반 풍선 5개로 쪼개집니다. */
export type EnemyKind = "normal" | "white";

/** 하얀 풍선이 터질 때 나오는 일반 풍선 수 */
export const WHITE_SPLIT = 5;

/** 하얀 풍선이 처음 나오는 웨이브 */
export const WHITE_FIRST_WAVE = 5;

type Enemy = {
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  speed: number;
  reward: number;
  seg: number; // 현재 향하는 경로 지점 인덱스
  slowUntil: number;
  slowFactor: number;
};

type Tower = { col: number; row: number; kind: TowerKind; cooldown: number };

type Bullet = {
  x: number;
  y: number;
  target: Enemy;
  kind: TowerKind;
  done: boolean;
};

export type State = "idle" | "wave" | "won" | "lost";

const center = (col: number, row: number): Vec => ({
  x: col * TILE + TILE / 2,
  y: row * TILE + TILE / 2,
});

export class Game {
  lives: number;
  gold: number;
  wave = 0;
  state: State = "idle";
  selected: TowerKind = "arrow";

  private enemies: Enemy[] = [];
  private towers: Tower[] = [];
  private bullets: Bullet[] = [];
  /** 아직 등장하지 않은 적들 (앞에서부터 나옵니다) */
  private spawnQueue: EnemyKind[] = [];
  private spawnTimer = 0;
  private time = 0;
  private hover: { col: number; row: number } | null = null;

  onChange: () => void = () => {};
  /** 스테이지가 끝났을 때(승리/패배) 한 번 호출됩니다. */
  onEnd: (result: "won" | "lost") => void = () => {};

  private ctx: CanvasRenderingContext2D;
  readonly stage: StageDef;
  readonly banned: TowerKind | null;
  private specs: Record<TowerKind, TowerSpec>;
  private pathPoints: Vec[];
  private pathTiles = new Set<string>();
  /** 스테이지 분위기를 내는 바닥 장식 (스테이지마다 항상 같은 배치) */
  private decor: { x: number; y: number; r: number }[] = [];

  constructor(
    ctx: CanvasRenderingContext2D,
    stage: StageDef,
    upgrades: Upgrades,
    /** 이 판에서 쓸 수 없는 타워 (하드 모드) */
    banned: TowerKind | null = null,
  ) {
    this.ctx = ctx;
    this.banned = banned;
    if (banned === this.selected) this.selected = KINDS.find((k) => k !== banned)!;
    this.stage = stage;
    this.lives = stage.startLives;
    this.gold = stage.startGold;
    this.specs = Object.fromEntries(
      KINDS.map((k) => [k, effectiveSpec(k, upgrades[k])]),
    ) as Record<TowerKind, TowerSpec>;

    const wp = stage.waypoints;
    this.pathPoints = wp.map(([c, r]) => center(c, r));
    for (let i = 0; i < wp.length - 1; i++) {
      const [c1, r1] = wp[i];
      const [c2, r2] = wp[i + 1];
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
        for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
          this.pathTiles.add(`${c},${r}`);
        }
      }
    }
    this.makeDecor();
  }

  private makeDecor() {
    // 시드 고정 난수: 같은 스테이지는 매번 같은 모양
    let seed = this.stage.id * 9973;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        if (this.pathTiles.has(`${c},${r}`)) continue;
        const n = Math.floor(rand() * 3); // 칸마다 0~2개
        for (let i = 0; i < n; i++) {
          this.decor.push({
            x: c * TILE + 6 + rand() * (TILE - 12),
            y: r * TILE + 6 + rand() * (TILE - 12),
            r: 1.5 + rand() * 2,
          });
        }
      }
    }
  }

  /** 업그레이드가 반영된 능력치 */
  spec(kind: TowerKind): TowerSpec {
    return this.specs[kind];
  }

  private end(result: "won" | "lost") {
    this.state = result;
    this.onChange();
    this.onEnd(result);
  }

  startWave() {
    if (this.state !== "idle") return;
    this.wave++;
    this.spawnQueue = this.buildQueue();
    this.spawnTimer = 0;
    this.state = "wave";
    this.onChange();
  }

  /** 웨이브의 등장 순서: 일반 풍선 사이에 하얀 풍선을 고르게 섞습니다. */
  private buildQueue(): EnemyKind[] {
    const total = Math.round((6 + this.wave * 3) * this.stage.countMul);
    const whites = this.wave < WHITE_FIRST_WAVE ? 0 : 1 + Math.floor((this.wave - WHITE_FIRST_WAVE) / 3);
    const queue = new Array<EnemyKind>(total).fill("normal");
    for (let i = 0; i < whites; i++) {
      queue[Math.floor(((i + 1) * total) / (whites + 1))] = "white";
    }
    return queue;
  }

  /** 지금 지어 둔 해당 종류 타워 수 */
  count(kind: TowerKind) {
    return this.towers.filter((t) => t.kind === kind).length;
  }

  /** 개수 제한이 있는 타워인지, 이미 한도까지 지었는지 */
  limit(kind: TowerKind) {
    return MAX_BUILD[kind] ?? null;
  }

  isMaxed(kind: TowerKind) {
    const max = MAX_BUILD[kind];
    return max !== undefined && this.count(kind) >= max;
  }

  /** 이번 웨이브에서 아직 막아야 할 적 수 (미등장 + 필드 위). */
  get remaining() {
    return this.spawnQueue.length + this.enemies.length;
  }

  setHover(col: number | null, row: number | null) {
    this.hover = col === null || row === null ? null : { col, row };
  }

  /** 타워를 지을 수 있으면 짓고 true를 돌려줍니다. */
  build(col: number, row: number): boolean {
    if (this.state === "won" || this.state === "lost") return false;
    if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return false;
    if (this.selected === this.banned) return false;
    if (this.isMaxed(this.selected)) return false;
    if (!this.canBuild(col, row)) return false;
    const spec = TOWERS[this.selected]; // 가격은 업그레이드와 무관
    if (this.gold < spec.cost) return false;
    this.gold -= spec.cost;
    this.towers.push({ col, row, kind: this.selected, cooldown: 0 });
    this.onChange();
    return true;
  }

  private canBuild(col: number, row: number) {
    return (
      !this.pathTiles.has(`${col},${row}`) &&
      !this.towers.some((t) => t.col === col && t.row === row)
    );
  }

  update(dt: number) {
    if (this.state === "won" || this.state === "lost") return;
    this.time += dt;

    // 적 생성
    if (this.spawnQueue.length > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnEnemy(this.spawnQueue.shift()!);
        this.spawnTimer = Math.max(0.35, 1 - this.wave * 0.05);
      }
    }

    // 적 이동
    for (const e of this.enemies) {
      const target = this.pathPoints[e.seg + 1];
      const slowed = this.time < e.slowUntil ? e.slowFactor : 0;
      const step = e.speed * (1 - slowed) * dt;
      const dx = target.x - e.x;
      const dy = target.y - e.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= step) {
        e.x = target.x;
        e.y = target.y;
        e.seg++;
      } else {
        e.x += (dx / dist) * step;
        e.y += (dy / dist) * step;
      }
    }

    // 끝까지 도달한 적: 생명 감소
    const reached = this.enemies.filter((e) => e.seg >= this.pathPoints.length - 1);
    if (reached.length > 0) {
      // 하얀 풍선이 새면 쪼개졌을 때의 풍선 수만큼 생명을 잃는다.
      this.lives -= reached.reduce((sum, e) => sum + (e.kind === "white" ? WHITE_SPLIT : 1), 0);
      this.enemies = this.enemies.filter((e) => e.seg < this.pathPoints.length - 1);
      this.onChange();
      if (this.lives <= 0) {
        this.lives = 0;
        this.end("lost");
        return;
      }
    }

    // 타워 공격
    for (const t of this.towers) {
      t.cooldown -= dt;
      if (t.cooldown > 0) continue;
      const spec = this.specs[t.kind];
      const pos = center(t.col, t.row);
      // 기본: 경로에서 가장 앞서간 적. 대포탑은 사거리 안의 하얀 풍선을 1순위로 노린다.
      let best: Enemy | null = null;
      for (const e of this.enemies) {
        if (e.kind === "white" && t.kind !== "cannon") continue; // 대포탑만 공격 가능
        if (Math.hypot(e.x - pos.x, e.y - pos.y) > spec.range) continue;
        if (!best) {
          best = e;
          continue;
        }
        const preferWhite = t.kind === "cannon" && e.kind !== best.kind;
        if (preferWhite ? e.kind === "white" : e.seg > best.seg) best = e;
      }
      if (best) {
        this.bullets.push({ x: pos.x, y: pos.y, target: best, kind: t.kind, done: false });
        t.cooldown = spec.cooldown;
      }
    }

    // 투사체
    for (const b of this.bullets) {
      const dx = b.target.x - b.x;
      const dy = b.target.y - b.y;
      const dist = Math.hypot(dx, dy);
      const step = 360 * dt;
      if (dist <= step) {
        this.hit(b);
        b.done = true;
      } else {
        b.x += (dx / dist) * step;
        b.y += (dy / dist) * step;
      }
    }
    this.bullets = this.bullets.filter((b) => !b.done);

    // 죽은 적 정리
    const dead = this.enemies.filter((e) => e.hp <= 0);
    if (dead.length > 0) {
      for (const e of dead) this.gold += e.reward;
      this.enemies = this.enemies.filter((e) => e.hp > 0);
      // 하얀 풍선은 터진 자리에서 일반 풍선 5개로 쪼개집니다.
      for (const e of dead) if (e.kind === "white") this.split(e);
      this.onChange();
    }

    // 웨이브 종료
    if (this.state === "wave" && this.spawnQueue.length === 0 && this.enemies.length === 0) {
      if (this.wave >= MAX_WAVE) {
        this.end("won");
        return;
      }
      this.gold += 20 + this.wave * 5;
      this.state = "idle";
      this.onChange();
    }
  }

  private normalHp() {
    return Math.round((30 + this.wave * 18 + this.wave * this.wave * 2) * this.stage.hpMul);
  }

  private spawnEnemy(kind: EnemyKind) {
    // 하얀 풍선 자체는 약하지만, 터지면 일반 풍선 5개가 나온다.
    const hp = kind === "white" ? Math.round(this.normalHp() * 0.6) : this.normalHp();
    this.enemies.push({
      kind,
      x: this.pathPoints[0].x,
      y: this.pathPoints[0].y,
      hp,
      maxHp: hp,
      speed: (55 + this.wave * 3) * this.stage.speedMul,
      reward: (5 + Math.floor(this.wave / 2)) * (kind === "white" ? 2 : 1),
      seg: 0,
      slowUntil: 0,
      slowFactor: 0,
    });
  }

  /** 하얀 풍선이 터진 그 자리에서 일반 풍선 WHITE_SPLIT개를 만듭니다. */
  private split(parent: Enemy) {
    const hp = this.normalHp();
    const baseSpeed = (55 + this.wave * 3) * this.stage.speedMul;
    for (let i = 0; i < WHITE_SPLIT; i++) {
      this.enemies.push({
        kind: "normal",
        // 같은 자리에서 시작하되, 겹쳐 보이지 않게 살짝 흩어 놓습니다.
        x: parent.x + (i - (WHITE_SPLIT - 1) / 2) * 3,
        y: parent.y + (i % 2 === 0 ? -3 : 3),
        hp,
        maxHp: hp,
        // 속도를 조금씩 달리해서 시간이 지나면 자연스럽게 퍼집니다.
        speed: baseSpeed * (0.94 + i * 0.03),
        reward: 5 + Math.floor(this.wave / 2),
        seg: parent.seg,
        slowUntil: 0,
        slowFactor: 0,
      });
    }
  }

  private hit(b: Bullet) {
    const spec = this.specs[b.kind];
    const victims =
      spec.splash > 0
        ? this.enemies.filter(
            (e) => Math.hypot(e.x - b.target.x, e.y - b.target.y) <= spec.splash,
          )
        : [b.target];
    for (const e of victims) {
      e.hp -= spec.damage;
      if (spec.slow > 0) {
        e.slowFactor = spec.slow;
        e.slowUntil = this.time + 1.5;
      }
    }
  }

  draw() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    // 바닥 타일
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const t = this.stage.theme;
        ctx.fillStyle = this.pathTiles.has(`${c},${r}`)
          ? t.path
          : (c + r) % 2 === 0
            ? t.tileA
            : t.tileB;
        ctx.fillRect(c * TILE, r * TILE, TILE, TILE);
      }
    }

    // 바닥 장식
    ctx.fillStyle = this.stage.theme.deco;
    ctx.globalAlpha = 0.55;
    for (const d of this.decor) {
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 설치 미리보기
    if (this.hover && this.canBuild(this.hover.col, this.hover.row)) {
      const spec = this.specs[this.selected];
      const p = center(this.hover.col, this.hover.row);
      ctx.fillStyle = this.stage.theme.light ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.12)";
      ctx.fillRect(this.hover.col * TILE, this.hover.row * TILE, TILE, TILE);
      ctx.strokeStyle =
        this.gold >= spec.cost
          ? this.stage.theme.light
            ? "rgba(0,0,0,0.5)"
            : "rgba(255,255,255,0.5)"
          : "rgba(255,80,80,0.7)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, spec.range, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 타워
    for (const t of this.towers) {
      const p = center(t.col, t.row);
      ctx.fillStyle = this.specs[t.kind].color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, TILE * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#0b0f14";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // 적
    for (const e of this.enemies) {
      const slowed = this.time < e.slowUntil;
      const white = e.kind === "white";
      ctx.fillStyle = white ? "#ffffff" : slowed ? "#7ee3f0" : "#e5534b";
      ctx.beginPath();
      ctx.arc(e.x, e.y, white ? 14 : 12, 0, Math.PI * 2);
      ctx.fill();
      if (white) {
        // 밝은 배경에서도 보이도록 어두운 테두리
        ctx.strokeStyle = "#3b3f45";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      // 체력바
      ctx.fillStyle = "#000";
      ctx.fillRect(e.x - 14, e.y - 20, 28, 4);
      ctx.fillStyle = "#3fb950";
      ctx.fillRect(e.x - 14, e.y - 20, 28 * Math.max(0, e.hp / e.maxHp), 4);
    }

    // 투사체
    for (const b of this.bullets) {
      ctx.fillStyle = this.specs[b.kind].color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

import {
  COLS,
  HEIGHT,
  KINDS,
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

type Enemy = {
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
  private spawnQueue = 0;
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
    this.spawnQueue = Math.round((6 + this.wave * 3) * this.stage.countMul);
    this.spawnTimer = 0;
    this.state = "wave";
    this.onChange();
  }

  /** 이번 웨이브에서 아직 막아야 할 적 수 (미등장 + 필드 위). */
  get remaining() {
    return this.spawnQueue + this.enemies.length;
  }

  setHover(col: number | null, row: number | null) {
    this.hover = col === null || row === null ? null : { col, row };
  }

  /** 타워를 지을 수 있으면 짓고 true를 돌려줍니다. */
  build(col: number, row: number): boolean {
    if (this.state === "won" || this.state === "lost") return false;
    if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return false;
    if (this.selected === this.banned) return false;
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
    if (this.spawnQueue > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnEnemy();
        this.spawnQueue--;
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
      this.lives -= reached.length;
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
      // 경로에서 가장 앞서간 적을 우선 공격
      let best: Enemy | null = null;
      for (const e of this.enemies) {
        if (Math.hypot(e.x - pos.x, e.y - pos.y) > spec.range) continue;
        if (!best || e.seg > best.seg) best = e;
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
      this.onChange();
    }

    // 웨이브 종료
    if (this.state === "wave" && this.spawnQueue === 0 && this.enemies.length === 0) {
      if (this.wave >= MAX_WAVE) {
        this.end("won");
        return;
      }
      this.gold += 20 + this.wave * 5;
      this.state = "idle";
      this.onChange();
    }
  }

  private spawnEnemy() {
    const hp = Math.round((30 + this.wave * 18 + this.wave * this.wave * 2) * this.stage.hpMul);
    this.enemies.push({
      x: this.pathPoints[0].x,
      y: this.pathPoints[0].y,
      hp,
      maxHp: hp,
      speed: (55 + this.wave * 3) * this.stage.speedMul,
      reward: 5 + Math.floor(this.wave / 2),
      seg: 0,
      slowUntil: 0,
      slowFactor: 0,
    });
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
      ctx.fillStyle = slowed ? "#7ee3f0" : "#e5534b";
      ctx.beginPath();
      ctx.arc(e.x, e.y, 12, 0, Math.PI * 2);
      ctx.fill();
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

import {
  COLS,
  HEIGHT,
  MAX_WAVE,
  ROWS,
  START_GOLD,
  START_LIVES,
  TILE,
  TOWERS,
  WAYPOINTS,
  WIDTH,
  type TowerKind,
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

const pathPoints: Vec[] = WAYPOINTS.map(([c, r]) => center(c, r));

/** 경로가 지나가는 타일 집합 (여기엔 타워를 못 짓습니다). */
const pathTiles = new Set<string>();
for (let i = 0; i < WAYPOINTS.length - 1; i++) {
  const [c1, r1] = WAYPOINTS[i];
  const [c2, r2] = WAYPOINTS[i + 1];
  for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
      pathTiles.add(`${c},${r}`);
    }
  }
}

export class Game {
  lives = START_LIVES;
  gold = START_GOLD;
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

  private ctx: CanvasRenderingContext2D;

  constructor(ctx: CanvasRenderingContext2D) {
    this.ctx = ctx;
  }

  reset() {
    this.lives = START_LIVES;
    this.gold = START_GOLD;
    this.wave = 0;
    this.state = "idle";
    this.enemies = [];
    this.towers = [];
    this.bullets = [];
    this.spawnQueue = 0;
    this.onChange();
  }

  startWave() {
    if (this.state !== "idle") return;
    this.wave++;
    this.spawnQueue = 6 + this.wave * 3;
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
    if (!this.canBuild(col, row)) return false;
    const spec = TOWERS[this.selected];
    if (this.gold < spec.cost) return false;
    this.gold -= spec.cost;
    this.towers.push({ col, row, kind: this.selected, cooldown: 0 });
    this.onChange();
    return true;
  }

  private canBuild(col: number, row: number) {
    return (
      !pathTiles.has(`${col},${row}`) &&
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
      const target = pathPoints[e.seg + 1];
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
    const reached = this.enemies.filter((e) => e.seg >= pathPoints.length - 1);
    if (reached.length > 0) {
      this.lives -= reached.length;
      this.enemies = this.enemies.filter((e) => e.seg < pathPoints.length - 1);
      this.onChange();
      if (this.lives <= 0) {
        this.lives = 0;
        this.state = "lost";
        this.onChange();
        return;
      }
    }

    // 타워 공격
    for (const t of this.towers) {
      t.cooldown -= dt;
      if (t.cooldown > 0) continue;
      const spec = TOWERS[t.kind];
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
        this.state = "won";
      } else {
        this.gold += 20 + this.wave * 5;
        this.state = "idle";
      }
      this.onChange();
    }
  }

  private spawnEnemy() {
    const hp = 30 + this.wave * 18 + this.wave * this.wave * 2;
    this.enemies.push({
      x: pathPoints[0].x,
      y: pathPoints[0].y,
      hp,
      maxHp: hp,
      speed: 55 + this.wave * 3,
      reward: 5 + Math.floor(this.wave / 2),
      seg: 0,
      slowUntil: 0,
      slowFactor: 0,
    });
  }

  private hit(b: Bullet) {
    const spec = TOWERS[b.kind];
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
        ctx.fillStyle = pathTiles.has(`${c},${r}`)
          ? "#5b4a32"
          : (c + r) % 2 === 0
            ? "#1f3a2a"
            : "#1b3326";
        ctx.fillRect(c * TILE, r * TILE, TILE, TILE);
      }
    }

    // 설치 미리보기
    if (this.hover && this.canBuild(this.hover.col, this.hover.row)) {
      const spec = TOWERS[this.selected];
      const p = center(this.hover.col, this.hover.row);
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(this.hover.col * TILE, this.hover.row * TILE, TILE, TILE);
      ctx.strokeStyle = this.gold >= spec.cost ? "rgba(255,255,255,0.5)" : "rgba(255,80,80,0.6)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, spec.range, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 타워
    for (const t of this.towers) {
      const p = center(t.col, t.row);
      ctx.fillStyle = TOWERS[t.kind].color;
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
      ctx.fillStyle = TOWERS[b.kind].color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

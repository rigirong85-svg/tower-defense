import * as THREE from "three";
import { COLS, HEIGHT, ROWS, TILE, TOWERS, WIDTH, type TowerKind } from "./config.ts";
import type { Bullet, Enemy, Game, Tower } from "./game.ts";

/** 게임 좌표(픽셀) → 월드 좌표. 한 칸이 월드에서 1입니다. */
const U = 1 / TILE;

const TILT = (68 * Math.PI) / 180; // 카메라가 내려다보는 각도

// ---- 공유 지오메트리 (타일/풍선 등 매번 새로 만들지 않도록) ----
const G = {
  tile: new THREE.BoxGeometry(0.97, 0.2, 0.97),
  balloon: new THREE.SphereGeometry(1, 20, 16),
  knot: new THREE.ConeGeometry(0.06, 0.1, 8),
  string: new THREE.CylinderGeometry(0.008, 0.008, 0.3, 4),
  bullet: new THREE.SphereGeometry(0.09, 10, 8),
  spark: new THREE.SphereGeometry(0.06, 6, 6),
  bar: new THREE.PlaneGeometry(1, 1),
  decor: new THREE.IcosahedronGeometry(1, 0),
};

type TowerView = { group: THREE.Group; turret: THREE.Object3D; spin: THREE.Object3D | null; glow: THREE.Mesh | null };

type EnemyView = {
  group: THREE.Group;
  body: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  fill: THREE.Mesh;
  bar: THREE.Group;
  phase: number;
  color: THREE.Color;
};

type Spark = { mesh: THREE.Mesh; vx: number; vy: number; vz: number; life: number };

const RED = new THREE.Color("#e5534b");
const ICE = new THREE.Color("#7ee3f0");

export class View {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private ray = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private canvas: HTMLCanvasElement;

  // 카메라 상태: 바라보는 지점(look), 기본 거리(맵이 딱 맞는 거리), 확대 배율
  private look = new THREE.Vector3(COLS / 2, 0, ROWS / 2 + 0.3);
  /** 90도 단위 회전 목표(yaw)와, 그쪽으로 부드럽게 따라가는 현재 값 */
  private yawTarget = 0;
  private yawCur = 0;
  /** 정면(0°/180°)과 옆면(90°/270°)에서 맵이 딱 맞는 카메라 거리 */
  private distFront = 20;
  private distSide = 20;
  private zoom = 1;

  private stageGroup = new THREE.Group();
  private towerGroup = new THREE.Group();
  private enemyGroup = new THREE.Group();
  private bulletGroup = new THREE.Group();
  private fxGroup = new THREE.Group();

  private towerViews = new Map<Tower, TowerView>();
  private enemyViews = new Map<Enemy, EnemyView>();
  private bulletViews = new Map<Bullet, THREE.Mesh>();
  private sparks: Spark[] = [];

  private previewTile: THREE.Mesh;
  private previewRing: THREE.Mesh;
  private previewMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false });
  private ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(WIDTH, HEIGHT);
    // 화면이 좁으면 CSS로 줄어들도록 크기를 비율로만 고정
    canvas.style.height = "auto";
    canvas.style.aspectRatio = `${WIDTH} / ${HEIGHT}`;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera(38, WIDTH / HEIGHT, 0.1, 100);
    this.fitCamera();

    // 조명: 하늘빛 + 햇빛(그림자)
    this.scene.add(new THREE.HemisphereLight("#ffffff", "#667080", 2.0));
    const sun = new THREE.DirectionalLight("#ffffff", 2.2);
    sun.position.set(COLS * 0.2, 14, ROWS * 0.1);
    sun.target.position.set(COLS / 2, 0, ROWS / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -COLS * 0.7;
    sc.right = COLS * 0.7;
    sc.top = ROWS * 0.9;
    sc.bottom = -ROWS * 0.9;
    sc.near = 1;
    sc.far = 40;
    this.scene.add(sun, sun.target);

    this.scene.add(this.stageGroup, this.towerGroup, this.enemyGroup, this.bulletGroup, this.fxGroup);

    // 설치 미리보기 (칸 하이라이트 + 사거리 원)
    this.previewTile = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96), this.previewMat);
    this.previewTile.rotation.x = -Math.PI / 2;
    this.previewTile.position.y = 0.02;
    this.previewTile.renderOrder = 5;
    this.previewRing = new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 72), this.ringMat);
    this.previewRing.rotation.x = -Math.PI / 2;
    this.previewRing.position.y = 0.03;
    this.previewRing.renderOrder = 6;
    this.previewTile.visible = false;
    this.previewRing.visible = false;
    this.scene.add(this.previewTile, this.previewRing);
  }

  private dirFor(yaw: number) {
    const h = Math.cos(TILT);
    return new THREE.Vector3(Math.sin(yaw) * h, Math.sin(TILT), Math.cos(yaw) * h);
  }

  /** 주어진 방향에서 맵 네 모서리가 화면에 다 들어올 때까지 카메라를 뒤로 뺍니다. */
  private fitDistance(yaw: number): number {
    const target = new THREE.Vector3(COLS / 2, 0, ROWS / 2 + 0.3);
    const dir = this.dirFor(yaw);
    const corners = [
      [-0.3, 0, -0.3],
      [COLS + 0.3, 0, -0.3],
      [-0.3, 0, ROWS + 0.3],
      [COLS + 0.3, 0, ROWS + 0.3],
      // 타워/풍선이 위로 솟은 높이 여유
      [-0.3, 1.1, -0.3],
      [COLS + 0.3, 1.1, -0.3],
      [-0.3, 1.1, ROWS + 0.3],
      [COLS + 0.3, 1.1, ROWS + 0.3],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
    let d = 8;
    for (; d < 60; d += 0.1) {
      this.camera.position.copy(target).addScaledVector(dir, d);
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      const fits = corners.every((c) => {
        const p = c.clone().project(this.camera);
        return Math.abs(p.x) <= 0.97 && Math.abs(p.y) <= 0.97;
      });
      if (fits) break;
    }
    return d;
  }

  private fitCamera() {
    this.distFront = this.fitDistance(0);
    this.distSide = this.fitDistance(Math.PI / 2);
    this.applyCamera();
  }

  private applyCamera() {
    // 회전 중에는 정면/옆면 거리를 섞어서 맵이 화면 밖으로 잘리지 않게 합니다.
    const t = Math.sin(this.yawCur) ** 2;
    const base = this.distFront * (1 - t) + this.distSide * t;
    this.camera.position
      .copy(this.look)
      .addScaledVector(this.dirFor(this.yawCur), base / this.zoom);
    this.camera.lookAt(this.look);
    this.camera.updateMatrixWorld();
  }

  /** 시계 방향(+1) / 반시계 방향(-1)으로 90도 돌립니다. */
  rotateBy(quarters: number) {
    this.yawTarget += quarters * (Math.PI / 2);
  }

  /** 렌더 때마다 목표 각도로 부드럽게 다가갑니다. */
  private stepRotation() {
    const diff = this.yawTarget - this.yawCur;
    if (Math.abs(diff) < 0.001) {
      if (this.yawCur !== this.yawTarget) {
        this.yawCur = this.yawTarget;
        this.applyCamera();
      }
      return;
    }
    this.yawCur += diff * 0.2;
    this.applyCamera();
  }

  // ---- 확대/축소/이동 ----

  static readonly ZOOM_MIN = 0.6; // 멀리서 보기
  static readonly ZOOM_MAX = 2.6; // 가까이서 보기

  get zoomLevel() {
    return this.zoom;
  }

  /**
   * factor > 1이면 확대, < 1이면 축소.
   * anchor(화면 좌표)를 주면 그 지점이 제자리에 머물도록 확대합니다.
   */
  zoomBy(factor: number, anchor?: { clientX: number; clientY: number }) {
    const before = anchor ? this.groundAtClient(anchor.clientX, anchor.clientY) : null;
    this.zoom = Math.min(View.ZOOM_MAX, Math.max(View.ZOOM_MIN, this.zoom * factor));
    this.applyCamera();
    if (before && anchor) {
      const after = this.groundAtClient(anchor.clientX, anchor.clientY);
      if (after) this.look.add(before.sub(after));
    }
    this.clampLook();
    this.applyCamera();
  }

  private groundAtClient(clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    this.ray.setFromCamera(ndc, this.camera);
    return this.ray.ray.intersectPlane(this.ground, new THREE.Vector3());
  }

  resetView() {
    this.zoom = 1;
    this.yawTarget = 0;
    this.yawCur = 0;
    this.look.set(COLS / 2, 0, ROWS / 2 + 0.3);
    this.applyCamera();
  }

  /** 화면에서 (dx, dy)픽셀만큼 끌었을 때 맵을 그만큼 따라 움직입니다. */
  pan(dx: number, dy: number) {
    const rect = this.canvas.getBoundingClientRect();
    const groundAt = (px: number, py: number) => {
      const ndc = new THREE.Vector2((px / rect.width) * 2 - 1, -((py / rect.height) * 2 - 1));
      this.ray.setFromCamera(ndc, this.camera);
      return this.ray.ray.intersectPlane(this.ground, new THREE.Vector3());
    };
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const a = groundAt(cx, cy);
    const b = groundAt(cx - dx, cy - dy);
    if (!a || !b) return;
    this.look.add(b.sub(a));
    this.clampLook();
    this.applyCamera();
  }

  /** 맵 밖으로 너무 벗어나지 않게 */
  private clampLook() {
    this.look.x = Math.min(COLS, Math.max(0, this.look.x));
    this.look.z = Math.min(ROWS, Math.max(0, this.look.z));
    // 축소 상태(전체가 보이는 상태)에서는 항상 가운데로
    if (this.zoom <= 1) this.look.set(COLS / 2, 0, ROWS / 2 + 0.3);
  }

  /** 화면 좌표 → 타일 좌표 (맵 밖이면 null) */
  pick(clientX: number, clientY: number): { col: number; row: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    this.ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(this.ground, hit)) return null;
    const col = Math.floor(hit.x);
    const row = Math.floor(hit.z);
    if (col < 0 || row < 0 || col >= COLS || row >= ROWS) return null;
    return { col, row };
  }

  // ------------------------------------------------------------------
  // 스테이지 구성 (바닥, 길, 장식)
  // ------------------------------------------------------------------

  setStage(game: Game) {
    this.clearDynamic();
    this.disposeGroup(this.stageGroup);

    const t = game.stage.theme;
    this.scene.background = new THREE.Color(t.page);

    const matA = new THREE.MeshStandardMaterial({ color: t.tileA, roughness: 0.95 });
    const matB = new THREE.MeshStandardMaterial({ color: t.tileB, roughness: 0.95 });
    const matPath = new THREE.MeshStandardMaterial({ color: t.path, roughness: 0.9 });
    const matDeco = new THREE.MeshStandardMaterial({
      color: t.deco,
      roughness: 0.8,
      emissive: game.stage.id === 5 ? t.deco : "#000000", // 용암 불씨는 은은하게 발광
      emissiveIntensity: 0.8,
    });
    this.stageGroup.userData.mats = [matA, matB, matPath, matDeco];

    // 맵을 받치는 판
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(COLS + 0.5, 0.3, ROWS + 0.5),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(t.page).multiplyScalar(0.6), roughness: 1 }),
    );
    base.position.set(COLS / 2, -0.35, ROWS / 2);
    base.receiveShadow = true;
    this.stageGroup.add(base);

    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        const path = game.isPath(c, r);
        const mesh = new THREE.Mesh(G.tile, path ? matPath : (c + r) % 2 === 0 ? matA : matB);
        // 길은 살짝 파인 느낌
        mesh.position.set(c + 0.5, path ? -0.14 : -0.1, r + 0.5);
        mesh.receiveShadow = true;
        this.stageGroup.add(mesh);
      }
    }

    // 장식 (풀, 돌, 눈, 불씨 …)
    for (const d of game.decorList) {
      const m = new THREE.Mesh(G.decor, matDeco);
      const s = d.r * U * 1.1;
      m.scale.set(s, s * 0.8, s);
      m.position.set(d.x * U, s * 0.4, d.y * U);
      m.rotation.y = d.x;
      m.castShadow = true;
      this.stageGroup.add(m);
    }

    // 출발 문 / 도착 성
    const start = game.path[0];
    const end = game.path[game.path.length - 1];
    const portal = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.07, 10, 28),
      new THREE.MeshStandardMaterial({ color: "#3fb950", emissive: "#3fb950", emissiveIntensity: 0.6 }),
    );
    portal.position.set(start.x * U, 0.45, start.y * U);
    portal.rotation.y = Math.PI / 2;
    this.stageGroup.add(portal);

    const castle = new THREE.Group();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.8), new THREE.MeshStandardMaterial({ color: "#b8bcc4", roughness: 0.7 }));
    wall.position.y = 0.25;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.4, 4), new THREE.MeshStandardMaterial({ color: "#d1453b", roughness: 0.6 }));
    roof.position.y = 0.7;
    roof.rotation.y = Math.PI / 4;
    castle.add(wall, roof);
    castle.position.set(end.x * U - 0.05, 0, end.y * U);
    castle.traverse((o) => {
      o.castShadow = true;
    });
    this.stageGroup.add(castle);
  }

  // ------------------------------------------------------------------
  // 매 프레임 그리기
  // ------------------------------------------------------------------

  render(game: Game, dt: number) {
    const now = game.now;
    this.stepRotation();
    this.syncTowers(game, now);
    this.syncEnemies(game, now);
    this.syncBullets(game);
    this.updateSparks(dt);
    this.updatePreview(game);
    this.renderer.render(this.scene, this.camera);
  }

  private syncTowers(game: Game, now: number) {
    for (const t of game.towerList) {
      let v = this.towerViews.get(t);
      if (!v) {
        v = makeTower(t.kind, TOWERS[t.kind].color);
        v.group.position.set(t.col + 0.5, 0, t.row + 0.5);
        this.towerGroup.add(v.group);
        this.towerViews.set(t, v);
      }
      v.turret.rotation.y = -t.angle;
      if (v.spin) v.spin.rotation.y = now * 1.5;
      if (v.glow) {
        const s = 1 + Math.sin(now * 6) * 0.12;
        v.glow.scale.setScalar(s);
      }
    }
  }

  private syncEnemies(game: Game, now: number) {
    const alive = new Set<Enemy>(game.enemyList);

    // 사라진 적 정리 (체력이 0 이하면 터진 것 → 파편 효과)
    for (const [e, v] of this.enemyViews) {
      if (alive.has(e)) continue;
      if (e.hp <= 0) this.burst(v.group.position, v.color, e.kind === "white" ? 14 : 8);
      this.enemyGroup.remove(v.group);
      v.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (m.material as THREE.Material).dispose();
      });
      this.enemyViews.delete(e);
    }

    for (const e of game.enemyList) {
      let v = this.enemyViews.get(e);
      if (!v) {
        v = makeEnemy(e);
        this.enemyGroup.add(v.group);
        this.enemyViews.set(e, v);
      }
      const bob = Math.sin(now * 4 + v.phase) * 0.05;
      v.group.position.set(e.x * U, bob, e.y * U);

      // 색: 느려지면 하늘색 (하얀 풍선은 면역이라 그대로)
      if (e.kind === "normal") {
        const slowed = now < e.slowUntil;
        v.color.copy(slowed ? ICE : RED);
        v.bodyMat.color.copy(v.color);
      }

      // 체력바는 항상 카메라를 향하게
      v.bar.quaternion.copy(this.camera.quaternion);
      const ratio = Math.max(0, e.hp / e.maxHp);
      v.fill.scale.x = Math.max(0.001, 0.46 * ratio);
      v.fill.position.x = -0.23 * (1 - ratio);
    }
  }

  private syncBullets(game: Game) {
    const live = new Set<Bullet>(game.bulletList);
    for (const [b, mesh] of this.bulletViews) {
      if (live.has(b)) continue;
      this.bulletGroup.remove(mesh);
      (mesh.material as THREE.Material).dispose();
      this.bulletViews.delete(b);
    }
    for (const b of game.bulletList) {
      let mesh = this.bulletViews.get(b);
      if (!mesh) {
        const color = TOWERS[b.kind].color;
        mesh = new THREE.Mesh(
          G.bullet,
          new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.2 }),
        );
        if (b.kind === "laser") mesh.scale.set(1.6, 0.7, 0.7);
        if (b.kind === "cannon") mesh.scale.setScalar(1.5);
        this.bulletGroup.add(mesh);
        this.bulletViews.set(b, mesh);
      }
      mesh.position.set(b.x * U, 0.7, b.y * U);
      if (b.kind === "laser") mesh.rotation.y = -Math.atan2(b.target.y - b.y, b.target.x - b.x);
    }
  }

  private updatePreview(game: Game) {
    const p = game.preview();
    this.previewTile.visible = this.previewRing.visible = p !== null;
    if (!p) return;
    const light = game.stage.theme.light;
    const color = p.ok ? (light ? "#000000" : "#ffffff") : "#ff5050";
    this.previewMat.color.set(color);
    this.ringMat.color.set(color);
    this.previewTile.position.x = this.previewRing.position.x = p.col + 0.5;
    this.previewTile.position.z = this.previewRing.position.z = p.row + 0.5;
    this.previewRing.scale.setScalar(p.range * U);
  }

  // ------------------------------------------------------------------
  // 파편 효과
  // ------------------------------------------------------------------

  private burst(pos: THREE.Vector3, color: THREE.Color, n: number) {
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true });
      const mesh = new THREE.Mesh(G.spark, mat);
      mesh.position.set(pos.x, 0.55, pos.z);
      this.fxGroup.add(mesh);
      const a = Math.random() * Math.PI * 2;
      const sp = 0.8 + Math.random() * 1.2;
      this.sparks.push({ mesh, vx: Math.cos(a) * sp, vy: 1.2 + Math.random() * 1.2, vz: Math.sin(a) * sp, life: 0.5 });
    }
  }

  private updateSparks(dt: number) {
    for (const s of this.sparks) {
      s.life -= dt;
      s.vy -= 6 * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, s.life / 0.5);
    }
    this.sparks = this.sparks.filter((s) => {
      if (s.life > 0) return true;
      this.fxGroup.remove(s.mesh);
      (s.mesh.material as THREE.Material).dispose();
      return false;
    });
  }

  // ------------------------------------------------------------------
  // 정리
  // ------------------------------------------------------------------

  /** 스테이지가 바뀔 때 타워/적/탄환/파편을 모두 치웁니다. */
  private clearDynamic() {
    for (const g of [this.towerGroup, this.enemyGroup, this.bulletGroup, this.fxGroup]) this.disposeGroup(g);
    this.towerViews.clear();
    this.enemyViews.clear();
    this.bulletViews.clear();
    this.sparks = [];
    this.previewTile.visible = this.previewRing.visible = false;
  }

  private disposeGroup(group: THREE.Group) {
    const mats = group.userData.mats as THREE.Material[] | undefined;
    mats?.forEach((m) => m.dispose());
    group.userData.mats = undefined;
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      // 공유 지오메트리(G.*)는 지우지 않습니다.
      if (!Object.values(G).includes(m.geometry as never)) m.geometry.dispose();
      // 재질은 전부 이 그룹이 소유합니다 (dispose는 여러 번 불러도 안전).
      (m.material as THREE.Material).dispose();
    });
    group.clear();
  }
}

// ----------------------------------------------------------------------
// 모델 만들기 (이미지 없이 기본 도형으로)
// ----------------------------------------------------------------------

const std = (color: string, opts: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, ...opts });

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, y = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function makeTower(kind: TowerKind, color: string): TowerView {
  const group = new THREE.Group();
  const turret = new THREE.Group();
  let spin: THREE.Object3D | null = null;
  let glow: THREE.Mesh | null = null;

  const stone = std("#3a4048", { roughness: 0.9 });
  const tint = std(color, { roughness: 0.35, metalness: 0.2 });

  switch (kind) {
    case "arrow": {
      group.add(mesh(new THREE.CylinderGeometry(0.34, 0.38, 0.18, 16), stone, 0.09));
      turret.add(mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.5, 12), tint, 0.43));
      turret.add(mesh(new THREE.ConeGeometry(0.26, 0.32, 12), tint, 0.84));
      // 화살촉 방향 표시
      const tip = mesh(new THREE.ConeGeometry(0.06, 0.22, 8), std("#e8eaed"), 0.5);
      tip.rotation.z = -Math.PI / 2;
      tip.position.x = 0.22;
      turret.add(tip);
      break;
    }
    case "cannon": {
      group.add(mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.24, 18), stone, 0.12));
      turret.position.y = 0.42;
      turret.add(mesh(new THREE.SphereGeometry(0.3, 16, 12), tint, 0));
      const barrel = mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.6, 12), std("#2b2f36", { metalness: 0.5, roughness: 0.4 }));
      barrel.rotation.z = Math.PI / 2;
      barrel.position.set(0.3, 0.04, 0);
      turret.add(barrel);
      break;
    }
    case "frost": {
      group.add(mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.2, 6), stone, 0.1));
      const crystal = mesh(
        new THREE.OctahedronGeometry(0.26),
        std(color, { roughness: 0.1, metalness: 0.1, emissive: color, emissiveIntensity: 0.5, transparent: true, opacity: 0.9 }),
        0.66,
      );
      crystal.scale.y = 1.6;
      turret.add(crystal);
      spin = crystal;
      break;
    }
    case "laser": {
      group.add(mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.2, 18), stone, 0.1));
      turret.add(mesh(new THREE.CylinderGeometry(0.1, 0.2, 0.7, 12), std("#2b2f36", { metalness: 0.6, roughness: 0.35 }), 0.55));
      const orb = mesh(
        new THREE.SphereGeometry(0.2, 16, 12),
        std(color, { emissive: color, emissiveIntensity: 1.4, roughness: 0.2 }),
        1.05,
      );
      turret.add(orb);
      glow = orb;
      const ring = mesh(new THREE.TorusGeometry(0.28, 0.025, 8, 24), tint, 0.85);
      ring.rotation.x = Math.PI / 2;
      turret.add(ring);
      spin = ring;
      break;
    }
  }
  group.add(turret);
  return { group, turret, spin, glow };
}

function makeEnemy(e: Enemy): EnemyView {
  const white = e.kind === "white";
  const group = new THREE.Group();
  const color = new THREE.Color(white ? "#ffffff" : "#e5534b");
  const bodyMat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.2,
    metalness: 0,
    emissive: white ? "#444444" : "#000000",
  });
  const radius = white ? 0.34 : 0.28;

  const body = new THREE.Mesh(G.balloon, bodyMat);
  body.scale.set(radius, radius * 1.15, radius);
  body.position.y = 0.58;
  body.castShadow = true;
  group.add(body);

  if (white) {
    // 어두운 배경에서도, 밝은 배경에서도 보이도록 테두리 느낌의 뒷면 구
    const outlineMat = new THREE.MeshBasicMaterial({ color: "#2a2e35", side: THREE.BackSide });
    const outline = new THREE.Mesh(G.balloon, outlineMat);
    outline.scale.set(radius * 1.12, radius * 1.15 * 1.12, radius * 1.12);
    outline.position.y = 0.58;
    outline.userData.own = true;
    group.add(outline);
  }

  const knot = new THREE.Mesh(G.knot, bodyMat);
  knot.rotation.x = Math.PI;
  knot.position.y = 0.58 - radius * 1.15 - 0.03;
  group.add(knot);

  const str = new THREE.Mesh(G.string, new THREE.MeshBasicMaterial({ color: "#d0d4da" }));
  str.position.y = 0.58 - radius * 1.15 - 0.18;
  str.userData.own = true;
  group.add(str);

  // 체력바 (카메라를 향해 서 있음)
  const bar = new THREE.Group();
  bar.position.y = 0.58 + radius * 1.15 + 0.2;
  const bg = new THREE.Mesh(G.bar, new THREE.MeshBasicMaterial({ color: "#000000", depthTest: false }));
  bg.scale.set(0.5, 0.07, 1);
  bg.renderOrder = 10;
  bg.userData.own = true;
  const fill = new THREE.Mesh(G.bar, new THREE.MeshBasicMaterial({ color: "#3fb950", depthTest: false }));
  fill.scale.set(0.46, 0.045, 1);
  fill.position.z = 0.001;
  fill.renderOrder = 11;
  fill.userData.own = true;
  bar.add(bg, fill);
  group.add(bar);

  return { group, body, bodyMat, fill, bar, phase: Math.random() * 6, color };
}

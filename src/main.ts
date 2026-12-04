import "./style.css";
import {
  KINDS,
  MAX_LEVEL,
  MAX_WAVE,
  HARD,
  REPLAY_RATE,
  hardStage,
  STAGES,
  STATS,
  STAT_LABEL,
  TOWERS,
  effectiveSpec,
  upgradeCost,
  type StageDef,
  type Stat,
  type TowerKind,
} from "./config.ts";
import { Game } from "./game.ts";
import { View } from "./render3d.ts";
import * as store from "./save.ts";

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string } = {},
  ...children: Node[]
) {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  node.append(...children);
  return node;
}

let save = store.load();

const menuEl = $("menu");
const shopEl = $("shop");
const playEl = $("play");

const endingEl = $("ending");

type Screen = "menu" | "shop" | "play" | "ending";
function show(screen: Screen) {
  menuEl.hidden = screen !== "menu";
  shopEl.hidden = screen !== "shop";
  playEl.hidden = screen !== "play";
  endingEl.hidden = screen !== "ending";
  // 플레이 중에는 스테이지 분위기에 맞춰 페이지 배경도 바꿉니다.
  if (screen !== "play") document.body.style.background = "";
}

const isHard = () => save.mode === "hard";
/** 현재 모드에서 클리어한 스테이지 */
const clearedIds = () => (isHard() ? save.hard.cleared : save.cleared);
/** 하드 모드는 일반 모드를 끝까지 깬 뒤에 열립니다. */
const hardUnlocked = () => save.cleared.includes(STAGES.length);
const bannedKind = () => (isHard() ? save.hard.banned : null);

/**
 * 일반 모드에서 가장 많이 지은 타워 (동률이면 먼저 나온 타워).
 * 대포탑은 하얀 풍선을 터트릴 유일한 수단이라 금지 대상에서 제외합니다.
 */
function mostUsedKind(): TowerKind {
  const candidates = KINDS.filter((k) => k !== "cannon");
  return candidates.reduce((best, k) => (save.buildCounts[k] > save.buildCounts[best] ? k : best), candidates[0]);
}

function rewardFor(stage: StageDef, first: boolean) {
  const full = Math.round(stage.reward * (isHard() ? HARD.rewardMul : 1));
  return first ? full : Math.floor(full * REPLAY_RATE);
}

/** 지금 도전할 스테이지: 마지막으로 깬 다음 스테이지 (전부 깼으면 마지막 스테이지 반복) */
function nextStage(): StageDef {
  const lastCleared = Math.max(0, ...clearedIds());
  return STAGES[Math.min(lastCleared, STAGES.length - 1)];
}

function stageButtonText(stage: StageDef) {
  return clearedIds().includes(stage.id)
    ? `스테이지 ${stage.id} 다시 도전 (💎 ${rewardFor(stage, false)})`
    : `스테이지 ${stage.id} 시작`;
}

function switchMode(mode: store.Mode) {
  if (mode === "hard") {
    // 금지 타워는 처음 하드 모드에 들어갈 때 한 번 정해서 고정합니다.
    save.hard.banned ??= mostUsedKind();
  }
  save.mode = mode;
  store.write(save);
}

// ------------------------------------------------------------------
// 시작 화면
// ------------------------------------------------------------------

function renderMenu() {
  const stage = nextStage();
  $("menu-gems").textContent = String(save.gems);
  const allCleared = clearedIds().includes(STAGES.length);
  $("next-info").textContent = `${allCleared ? "🏆 모든 스테이지 클리어 · " : ""}${stage.id}. ${stage.name}  ${"★".repeat(stage.id)}${"☆".repeat(STAGES.length - stage.id)}`;

  const modeInfo = $("mode-info");
  modeInfo.classList.toggle("hard", isHard());
  modeInfo.textContent = isHard()
    ? `🔥 하드 모드 · 🚫 ${TOWERS[save.hard.banned!].name} 사용 불가`
    : "일반 모드";
  const toggle = $("toggle-mode");
  toggle.hidden = !hardUnlocked();
  toggle.textContent = isHard() ? "일반 모드로 전환" : "🔥 하드 모드로 전환";
  $("start-stage").textContent = stageButtonText(stage);
  show("menu");
}

$("start-stage").addEventListener("click", () => startStage(nextStage()));
$("toggle-mode").addEventListener("click", () => {
  switchMode(isHard() ? "normal" : "hard");
  renderMenu();
});
$("open-shop").addEventListener("click", () => openShop(null));

$("reset-save").addEventListener("click", () => {
  if (confirm("클리어 기록, 💎, 업그레이드가 모두 사라집니다. 초기화할까요?")) {
    save = store.reset();
    renderMenu();
  }
});

// ------------------------------------------------------------------
// 상점
// ------------------------------------------------------------------

/** banner가 있으면 방금 클리어한 보상을 위에 보여줍니다. */
function openShop(banner: string | null) {
  const bannerEl = $("reward-banner");
  bannerEl.hidden = banner === null;
  if (banner !== null) bannerEl.textContent = banner;
  renderShop();
  show("shop");
}

function renderShop() {
  $("gems").textContent = String(save.gems);
  $("shop-next").textContent = stageButtonText(nextStage());

  const upEl = $("upgrades");
  upEl.replaceChildren();
  for (const kind of KINDS) {
    const levels = save.upgrades[kind];
    const spec = effectiveSpec(kind, levels);
    const base = TOWERS[kind];
    const dot = el("span", { className: "dot" });
    dot.style.background = base.color;
    const card = el("div", { className: "upgrade-card" }, el("h3", {}, dot, el("span", { text: base.name })));

    for (const stat of STATS) {
      const lv = levels[stat];
      const maxed = lv >= MAX_LEVEL;
      const cost = upgradeCost(stat, lv);
      const value =
        stat === "damage"
          ? `${spec.damage.toFixed(1)}`
          : stat === "range"
            ? `${Math.round(spec.range)}`
            : `${(1 / spec.cooldown).toFixed(2)}/초`;
      const btn = el("button", { text: maxed ? "MAX" : `💎 ${cost}` });
      btn.disabled = maxed || save.gems < cost;
      btn.addEventListener("click", () => buyUpgrade(kind, stat));
      card.append(
        el(
          "div",
          { className: "upgrade-row" },
          el("span", { text: STAT_LABEL[stat] }),
          el("span", { className: "value", text: `Lv ${lv}/${MAX_LEVEL} · ${value}` }),
          btn,
        ),
      );
    }
    upEl.append(card);
  }
}

$("shop-next").addEventListener("click", () => startStage(nextStage()));

function buyUpgrade(kind: TowerKind, stat: Stat) {
  const lv = save.upgrades[kind][stat];
  if (lv >= MAX_LEVEL) return;
  const cost = upgradeCost(stat, lv);
  if (save.gems < cost) return;
  save.gems -= cost;
  save.upgrades[kind][stat] = lv + 1;
  store.write(save);
  renderShop();
}

$("reset-save").addEventListener("click", () => {
  if (confirm("클리어 기록, 💎, 업그레이드가 모두 사라집니다. 초기화할까요?")) {
    save = store.reset();
    renderMenu();
  }
});

// ------------------------------------------------------------------
// 플레이
// ------------------------------------------------------------------

const canvas = $<HTMLCanvasElement>("game");
// 3D 그리기는 View가 맡습니다. WebGL을 못 쓰는 환경이면 안내만 띄웁니다.
let view: View | null = null;
try {
  view = new View(canvas);
} catch {
  document.getElementById("message")!.textContent =
    "이 브라우저에서는 3D 그래픽(WebGL)을 쓸 수 없어요.";
}

const towersEl = $("towers");
const startBtn = $<HTMLButtonElement>("start-wave");
const speedsEl = $("speeds");
const message = $("message");
const remainingEl = $("remaining");
$("max-wave").textContent = String(MAX_WAVE);

let game: Game | null = null;
let speed = 1;
let earned = 0;
let firstClear = false;
let towerButtons = new Map<TowerKind, HTMLButtonElement>();

function startStage(stage: StageDef) {
  earned = 0;
  firstClear = false;
  game = new Game(isHard() ? hardStage(stage) : stage, save.upgrades, bannedKind());
  game.onChange = renderHud;
  view?.setStage(game);
  view?.resetView();
  game.onEnd = (result) => {
    if (result !== "won") return;
    const first = !clearedIds().includes(stage.id);
    firstClear = first;
    earned = rewardFor(stage, first);
    save.gems += earned;
    if (first) clearedIds().push(stage.id);
    store.write(save);
  };

  $("stage-name").textContent = `${isHard() ? "🔥 하드 · " : ""}스테이지 ${stage.id} · ${stage.name}`;
  buildTowerButtons(game);
  document.body.style.background = stage.theme.page;
  show("play");
  renderHud();
}

function buildTowerButtons(g: Game) {
  towersEl.replaceChildren();
  towerButtons = new Map();
  for (const kind of KINDS) {
    const banned = g.banned === kind;
    const btn = el("button", { text: `${banned ? "🚫 " : ""}${TOWERS[kind].name} (${TOWERS[kind].cost})` });
    btn.disabled = banned;
    btn.addEventListener("click", () => {
      g.selected = kind;
      renderHud();
    });
    towersEl.append(btn);
    towerButtons.set(kind, btn);
  }
}

function backToMenu() {
  game = null;
  renderMenu();
}

function renderHud() {
  if (!game) return;
  $("lives").textContent = String(game.lives);
  $("gold").textContent = String(game.gold);
  $("wave").textContent = String(game.wave);

  for (const [kind, btn] of towerButtons) {
    btn.classList.toggle("selected", game.selected === kind);
    const limit = game.limit(kind);
    btn.textContent =
      `${game.banned === kind ? "🚫 " : ""}${TOWERS[kind].name} (${TOWERS[kind].cost})` +
      (limit !== null ? ` ${game.count(kind)}/${limit}` : "");
    btn.disabled = game.banned === kind || game.isMaxed(kind) || game.gold < TOWERS[kind].cost;
  }

  if (game.state === "won") {
    message.textContent = `🎉 승리! 💎 ${earned} 획득`;
    startBtn.textContent = "상점으로";
    startBtn.disabled = false;
  } else if (game.state === "lost") {
    message.textContent = "💀 패배... 다시 도전해 보세요.";
    startBtn.textContent = "다시 도전";
    startBtn.disabled = false;
  } else {
    message.textContent = "";
    startBtn.textContent = game.wave === 0 ? "웨이브 시작" : "다음 웨이브";
    startBtn.disabled = game.state === "wave";
  }
}

startBtn.addEventListener("click", () => {
  if (!game) return;
  if (game.state === "won") goToShopAfterWin(game.stage);
  // game.stage는 하드 모드 배율이 이미 곱해진 사본이라, 원본 스테이지로 다시 시작합니다.
  else if (game.state === "lost") startStage(STAGES.find((st) => st.id === game!.stage.id)!);
  else game.startWave();
});

function goToShopAfterWin(stage: StageDef) {
  game = null;
  // 마지막 스테이지를 처음 깼으면 엔딩, 그 외에는 상점
  if (stage.id === STAGES.length && firstClear) {
    const hard = isHard();
    $("ending-title").textContent = hard ? "🔥 하드 모드 클리어!" : "🏆 게임 클리어!";
    $("ending-text").textContent = hard
      ? `${TOWERS[save.hard.banned!].name} 없이 모든 스테이지를 막아냈어요. 진정한 고수!`
      : "스테이지 5개를 모두 막아냈어요. 수고하셨습니다!";
    $("ending-reward").textContent = `💎 ${earned} 획득`;
    // 일반 모드 엔딩에서만 하드 모드 도전을 권합니다.
    const hardBtn = $("ending-hard");
    hardBtn.hidden = hard;
    hardBtn.textContent = `🔥 하드 모드 도전 (${TOWERS[save.hard.banned ?? mostUsedKind()].name} 사용 불가)`;
    show("ending");
    return;
  }
  openShop(`🎉 스테이지 ${stage.id} 클리어! 💎 ${earned} 획득`);
}

$("ending-hard").addEventListener("click", () => {
  switchMode("hard");
  renderMenu();
});
$("ending-shop").addEventListener("click", () => openShop(null));
$("ending-menu").addEventListener("click", renderMenu);

const SPEEDS = [1, 2, 5];
const speedButtons = new Map<number, HTMLButtonElement>();
for (const n of SPEEDS) {
  const btn = el("button", { text: `${n}배속` });
  btn.addEventListener("click", () => {
    speed = n;
    renderSpeed();
  });
  speedsEl.append(btn);
  speedButtons.set(n, btn);
}
function renderSpeed() {
  for (const [n, btn] of speedButtons) btn.classList.toggle("selected", n === speed);
}
renderSpeed();

$("back").addEventListener("click", () => {
  if (game && game.state === "wave" && !confirm("진행 중인 스테이지를 포기하고 메뉴로 갈까요?")) return;
  backToMenu();
});

// 드래그로 화면 이동 (조금이라도 끌었으면 클릭으로 치지 않음)
let drag: { x: number; y: number; moved: number } | null = null;

canvas.addEventListener("pointerdown", (e) => {
  drag = { x: e.clientX, y: e.clientY, moved: 0 };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointerup", (e) => {
  const wasDrag = drag !== null && drag.moved > 5;
  drag = null;
  if (wasDrag) return;
  const tile = view?.pick(e.clientX, e.clientY);
  if (!tile) return;
  if (game?.build(tile.col, tile.row) && !isHard()) {
    // 일반 모드에서 가장 많이 쓴 타워를 하드 모드 금지 대상으로 삼기 위해 센다.
    save.buildCounts[game.selected]++;
    store.write(save);
  }
});
canvas.addEventListener("pointermove", (e) => {
  if (drag) {
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.moved > 5) view?.pan(dx, dy);
  }
  const tile = view?.pick(e.clientX, e.clientY);
  game?.setHover(tile?.col ?? null, tile?.row ?? null);
});

// 마우스 휠로 확대/축소
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    view?.zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e); // 마우스 위치 기준
  },
  { passive: false },
);

$("zoom-in").addEventListener("click", () => view?.zoomBy(1.3));
$("zoom-out").addEventListener("click", () => view?.zoomBy(1 / 1.3));
$("rotate-left").addEventListener("click", () => view?.rotateBy(-1));
$("rotate-right").addEventListener("click", () => view?.rotateBy(1));
$("zoom-reset").addEventListener("click", () => view?.resetView());
canvas.addEventListener("mouseleave", () => game?.setHover(null, null));

let last = performance.now();
function loop(now: number) {
  // 탭이 백그라운드였다가 돌아올 때 한 번에 튀지 않도록 dt 상한
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (game) {
    // 배속은 시간 간격을 키우지 않고 업데이트를 여러 번 돌려서 처리합니다.
    for (let i = 0; i < speed; i++) game.update(dt);
    remainingEl.textContent = String(game.remaining);
    view?.render(game, dt * speed);
  }
  requestAnimationFrame(loop);
}

renderMenu();
requestAnimationFrame(loop);

// 관리자 패널은 로컬 개발 서버(npm run dev)에서만 나타납니다.
if (import.meta.env.DEV) {
  // 브라우저 콘솔/자동 테스트에서 게임 상태를 들여다볼 수 있게 노출 (배포 빌드에는 없음)
  Object.defineProperty(window, "__td", { get: () => ({ game, view }) });
  void import("./admin.ts").then((m) =>
    m.initAdmin({
      startStage,
      currentStage: () => game?.stage ?? null,
      addGems: (n) => {
        save.gems += n;
        store.write(save);
        if (!shopEl.hidden) renderShop();
        if (!menuEl.hidden) renderMenu();
      },
      toggleHard: () => {
        switchMode(isHard() ? "normal" : "hard");
        if (!game) renderMenu();
        else alert(`${isHard() ? "하드" : "일반"} 모드로 전환했어요. 다음 스테이지 시작부터 적용됩니다.`);
      },
      addGold: (n) => {
        if (!game) return;
        game.gold += n;
        renderHud();
      },
    }),
  );
}

import "./style.css";
import { HEIGHT, MAX_WAVE, TILE, TOWERS, WIDTH, type TowerKind } from "./config.ts";
import { Game } from "./game.ts";

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>("game");
canvas.width = WIDTH;
canvas.height = HEIGHT;

const game = new Game(canvas.getContext("2d")!);

const towersEl = $("towers");
const startBtn = $<HTMLButtonElement>("start-wave");
const speedBtn = $<HTMLButtonElement>("speed");
const message = $("message");
const remainingEl = $("remaining");

let speed = 1;

$("max-wave").textContent = String(MAX_WAVE);

const towerButtons = new Map<TowerKind, HTMLButtonElement>();
for (const kind of Object.keys(TOWERS) as TowerKind[]) {
  const spec = TOWERS[kind];
  const btn = document.createElement("button");
  btn.textContent = `${spec.name} (${spec.cost})`;
  btn.addEventListener("click", () => {
    game.selected = kind;
    renderHud();
  });
  towersEl.append(btn);
  towerButtons.set(kind, btn);
}

function renderHud() {
  $("lives").textContent = String(game.lives);
  $("gold").textContent = String(game.gold);
  $("wave").textContent = String(game.wave);

  for (const [kind, btn] of towerButtons) {
    btn.classList.toggle("selected", game.selected === kind);
    btn.disabled = game.gold < TOWERS[kind].cost;
  }

  if (game.state === "won") {
    message.textContent = "🎉 승리! 모든 웨이브를 막아냈어요.";
    startBtn.textContent = "다시 시작";
    startBtn.disabled = false;
  } else if (game.state === "lost") {
    message.textContent = "💀 패배... 다시 도전해 보세요.";
    startBtn.textContent = "다시 시작";
    startBtn.disabled = false;
  } else {
    message.textContent = "";
    startBtn.textContent = game.wave === 0 ? "웨이브 시작" : "다음 웨이브";
    startBtn.disabled = game.state === "wave";
  }
}

game.onChange = renderHud;

function renderSpeed() {
  speedBtn.textContent = speed === 1 ? "⏩ 2배속" : "▶️ 1배속";
  speedBtn.classList.toggle("selected", speed === 2);
}
speedBtn.addEventListener("click", () => {
  speed = speed === 1 ? 2 : 1;
  renderSpeed();
});
renderSpeed();

startBtn.addEventListener("click", () => {
  if (game.state === "won" || game.state === "lost") game.reset();
  else game.startWave();
});

function tileAt(e: MouseEvent) {
  const rect = canvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * WIDTH;
  const y = ((e.clientY - rect.top) / rect.height) * HEIGHT;
  return { col: Math.floor(x / TILE), row: Math.floor(y / TILE) };
}

canvas.addEventListener("click", (e) => {
  const { col, row } = tileAt(e);
  game.build(col, row);
});
canvas.addEventListener("mousemove", (e) => {
  const { col, row } = tileAt(e);
  game.setHover(col, row);
});
canvas.addEventListener("mouseleave", () => game.setHover(null, null));

let last = performance.now();
function loop(now: number) {
  // 탭이 백그라운드였다가 돌아올 때 한 번에 튀지 않도록 dt 상한
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  // 배속은 시간 간격을 키우지 않고 업데이트를 여러 번 돌려서 처리합니다.
  for (let i = 0; i < speed; i++) game.update(dt);
  remainingEl.textContent = String(game.remaining);
  game.draw();
  requestAnimationFrame(loop);
}
renderHud();
requestAnimationFrame(loop);

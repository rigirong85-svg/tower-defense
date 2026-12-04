import { STAGES, type StageDef } from "./config.ts";

/** 개발용 관리자 패널. main.ts에서 import.meta.env.DEV일 때만 불러오므로 배포 빌드에는 포함되지 않습니다. */
export type AdminApi = {
  startStage: (stage: StageDef) => void;
  /** 지금 플레이 중인 스테이지 (없으면 null) */
  currentStage: () => StageDef | null;
  addGems: (n: number) => void;
  addGold: (n: number) => void;
  /** 일반 ↔ 하드 모드 전환 (클리어 조건 무시) */
  toggleHard: () => void;
};

export function initAdmin(api: AdminApi) {
  const panel = document.createElement("div");
  panel.id = "admin";
  panel.innerHTML = `
    <button id="admin-toggle">🛠 관리자</button>
    <div id="admin-panel" hidden>
      <strong>관리자 (로컬 전용)</strong>
      <button id="admin-next">⏭ 다음 스테이지로</button>
      <div class="admin-row" id="admin-stages"></div>
      <button id="admin-hard">🔥 하드/일반 모드 전환</button>
      <div class="admin-row">
        <button id="admin-gems">💎 +100</button>
        <button id="admin-gold">💰 +500</button>
      </div>
    </div>`;
  document.body.append(panel);

  const $ = <T extends HTMLElement>(id: string) => panel.querySelector<T>(`#${id}`)!;
  const box = $("admin-panel");
  $("admin-toggle").addEventListener("click", () => {
    box.hidden = !box.hidden;
  });

  // 다음 스테이지: 플레이 중이면 그 다음, 아니면 1스테이지. 클리어 기록은 건드리지 않습니다.
  $("admin-next").addEventListener("click", () => {
    const cur = api.currentStage();
    const next = cur ? STAGES[cur.id] : STAGES[0];
    if (next) api.startStage(next);
    else alert("마지막 스테이지입니다.");
  });

  for (const stage of STAGES) {
    const b = document.createElement("button");
    b.textContent = `S${stage.id}`;
    b.title = stage.name;
    b.addEventListener("click", () => api.startStage(stage));
    $("admin-stages").append(b);
  }

  $("admin-hard").addEventListener("click", () => api.toggleHard());
  $("admin-gems").addEventListener("click", () => api.addGems(100));
  $("admin-gold").addEventListener("click", () => api.addGold(500));
}

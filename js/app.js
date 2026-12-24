// PC QUEST — browser front-end. Single-page vanilla JS; all game logic lives in core.js.
import {
  APP_VERSION,
  CaseSession,
  calculateSettlement,
  caseStatus,
  fileBaseName,
  fileDirName,
  isCaseUnlocked,
  levelTitle,
  nextCaseAfter,
  nextPlayableCase,
  normalizeSave,
  recordCaseCompletion,
  xpToNext,
} from "./core.js";
import { AudioManager } from "./audio.js";
import { adaptCatalog } from "./catalog.js";
import { esc, fmtTime, starsHTML, toast, showModal, confirmDialog } from "./ui.js";
import {
  WORLD,
  WORLD_REGIONS,
  WORLD_ROUTE,
  configureWorldCatalog,
  regionById,
  regionForCase,
} from "./world.js";

const SAVE_KEY = "pc_quest_web_save_v1";
const APPS = [
  { id: "task_manager", title: "任务管理器", icon: "📊" },
  { id: "file_explorer", title: "文件资源管理器", icon: "📁" },
  { id: "system_settings", title: "系统设置", icon: "⚙️" },
  { id: "event_log", title: "系统日志", icon: "🖥️" },
  { id: "device_manager", title: "设备管理器", icon: "🧩" },
  { id: "disk_management", title: "磁盘管理", icon: "💽" },
  { id: "network_settings", title: "网络设置", icon: "🌐" },
  { id: "software_manager", title: "软件管理", icon: "🗂️" },
  { id: "security_center", title: "安全中心", icon: "🛡️" },
  { id: "terminal", title: "命令终端", icon: "⌨️" },
  { id: "verify_center", title: "验证与结算", icon: "✅" },
];

const state = {
  screen: "loading",
  loading: true,
  error: null,
  cases: [],
  tools: [],
  toolsById: {},
  initialTools: [],
  save: normalizeSave(null),
  selectedCaseId: null,
  selectedRegionId: null,
  caseData: null,
  session: null,
  settlement: null,
  activeApp: null,
  mobileView: "desktop",
  panelTab: "clues",
  fileDir: null,
  fileSelected: null,
  diskScan: null,
  sysTab: "startup",
  logFilter: "all",
  diagCause: null,
  diagEvidence: new Set(),
  selectedRepair: null,
  feedback: { diagnosis: null, repair: null, verification: null },
  term: { dir: "/", lines: [], history: [], histIndex: 0 },
  rebooting: false,
  clockTimer: null,
};

let audio = null;
const screenEl = document.getElementById("screen");

// ------------------------------------------------------------------ helpers

function caseById(id) {
  return state.cases.find((c) => c.id === id) || null;
}

function unlockedTools() {
  const earned = new Set([
    ...state.initialTools,
    ...((state.save.player && state.save.player.unlocked_tools) || []),
  ]);
  return [...earned];
}

function toolsUnlocked(toolId) {
  return unlockedTools().includes(toolId);
}

function isAppUnlocked(appId) {
  if (appId === "verify_center") return true;
  if (APPS.some((a) => a.id === appId)) {
    if (!state.toolsById[appId]) return true;
    return toolsUnlocked(appId);
  }
  return false;
}

function appMeta(appId) {
  return APPS.find((a) => a.id === appId) || { id: appId, title: appId, icon: "▫" };
}

function toolName(id) {
  return (state.toolsById[id] && state.toolsById[id].name) || id;
}

function toolLockHint(toolId) {
  const info = state.toolsById[toolId];
  if (!info) return "尚未解锁";
  if (info.unlock_hint) return info.unlock_hint;
  return "继续调查以解锁";
}

function availableCoins() {
  if (!state.session) return (state.save.player && state.save.player.coins) || 0;
  return Math.max(0, ((state.save.player && state.save.player.coins) || 0) - state.session.coins_spent);
}

function playSfx(name) {
  if (audio) audio.playSfx(name);
}

function setAmbient(name) {
  if (audio) audio.setAmbient(name);
}

function saveNow() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state.save));
  } catch (err) {
    console.warn("保存失败", err);
  }
}

function readSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.warn("读取存档失败", err);
    return null;
  }
}

function tagHTML(text, cls = "") {
  return `<span class="tag ${cls}">${esc(text)}</span>`;
}

function emptyStateHTML(glyph, text) {
  return `<div class="empty-state"><div class="empty-glyph">${glyph}</div><div>${text}</div></div>`;
}

// ------------------------------------------------------------------ world map helpers

function describeUnlockReason(c, fallback) {
  if (c && c.requires_case && !state.save.progress.cases[c.requires_case]?.cleared) {
    const previous = caseById(c.requires_case);
    return `需先通关「${previous?.title || c.requires_case}」`;
  }
  const missingRegion = (c?.catalog?.required_region_ids || []).find((regionId) => {
    const region = WORLD_REGIONS.find((item) => item.catalogRegionId === regionId);
    if (!region) return true;
    return !(region.levels || [])
      .filter((level) => level.caseId && caseById(level.caseId)?.catalog?.region_id === regionId)
      .every((level) => Boolean(state.save.progress.cases[level.caseId]?.cleared));
  });
  if (missingRegion) {
    const region = WORLD_REGIONS.find((item) => item.catalogRegionId === missingRegion);
    return `需先通关「${region?.name || missingRegion}」`;
  }
  const missing = (c?.required_tools || []).filter((id) => !toolsUnlocked(id));
  if (missing.length) return `需要工具：${missing.map((id) => toolName(id)).join("、")}`;
  return fallback || "尚未解锁";
}

function regionView(region, clearedCases, totalCases) {
  const levels = (region.levels || [])
    .map((level, index) => {
      if (level.caseId) {
        const c = caseById(level.caseId);
        if (!c) return null;
        const [unlocked, reason] = isCaseUnlocked(c, state.save, state.initialTools);
        const entry = state.save.progress.cases[c.id] || {};
        const inProgress = state.save.progress.current_case === c.id;
        const status = entry.cleared ? "cleared" : unlocked ? "available" : "locked";
        return {
          ...level,
          index,
          kind: "case",
          caseData: c,
          entry,
          unlocked,
          inProgress,
          status,
          lockReason: unlocked ? "" : describeUnlockReason(c, reason),
        };
      }
      return {
        ...level,
        index,
        kind: "placeholder",
        unlocked: false,
        status: level.comingSoon ? "coming" : "locked",
        lockReason: level.unlockText || "尚未开放",
      };
    })
    .filter(Boolean);
  const caseLevels = levels.filter((level) => level.kind === "case");
  const catalogLevels = caseLevels.filter((level) => level.caseData.catalog?.region_id === region.catalogRegionId);
  const progressionLevels = catalogLevels.length ? catalogLevels : caseLevels;
  const allCleared = progressionLevels.length > 0 && progressionLevels.every((level) => level.status === "cleared");
  const anyAvailable = progressionLevels.some((level) => level.status === "available");
  const allGameCleared = totalCases > 0 && clearedCases >= totalCases;
  let status = "locked";
  let statusText = "尚未解锁";
  let statusIcon = "🔒";
  let unlockReason = region.unlockText || "满足解锁条件后开放。";

  if (region.unlockCondition?.type === "all_cases") {
    if (allGameCleared) {
      status = "coming";
      statusText = "即将开放";
      statusIcon = "✦";
      unlockReason = region.unlockCondition.afterText || "前置条件已完成，敬请期待。";
    } else {
      unlockReason = `${region.unlockCondition.text || "完成前置关卡后解锁"}（已通关 ${clearedCases} / ${totalCases}）`;
    }
  } else if (allCleared) {
    status = "cleared";
    statusText = "已通关";
    statusIcon = "✓";
    unlockReason = "区域探索完成，可随时重玩关卡提升星级。";
  } else if (anyAvailable) {
    status = "available";
    statusText = "可探索";
    statusIcon = "!";
    unlockReason = "区域已解锁，选择关卡即可进入调查。";
  }

  return {
    region,
    levels,
    caseLevels,
    status,
    statusText,
    statusIcon,
    unlockReason,
    allCleared,
    allGameCleared,
    clearedCount: progressionLevels.filter((level) => level.status === "cleared").length,
    caseCount: progressionLevels.length,
    classicCount: caseLevels.length - progressionLevels.length,
    nextCase: progressionLevels.find((level) => level.status === "available")?.caseData || null,
  };
}

function selectedRegionOrDefault() {
  const selected = regionById(state.selectedRegionId);
  if (selected) return selected;
  const current = state.save.progress.current_case ? caseById(state.save.progress.current_case) : null;
  const next = nextPlayableCase(state.cases, state.save, state.initialTools);
  return regionForCase(current?.id) || regionForCase(next?.id) || WORLD_REGIONS[0];
}

// Each region is one keyboard and touch target, with an illustration and a banner.
function guildIcon(name) {
  const art = {
    lock: '<rect x="5" y="10" width="14" height="11" rx="2" fill="currentColor"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path stroke="var(--seal,#4b3322)" d="M12 14v3"/>',
    flag: '<path d="M5 22V3m0 1c6-5 8 5 15 0v10c-6 5-9-5-15 0Z" fill="currentColor"/>',
    done: '<path d="m4 12 6 6L21 6" stroke-width="3"/>',
    book: '<path d="M12 6Q7 2 2 4v15q5-2 10 1 5-3 10-1V4q-5-2-10 2v14"/>',
    help: '<circle cx="12" cy="12" r="9.5"/><path d="M9 9a3 3 0 1 1 5 2.2c-1.4 1-2 1.5-2 3M12 17h.01"/>',
    gear: '<path d="m10 2-.6 2.4-2.1.9L5 4.1 2.8 7l1.5 2-.6 2.2L1.8 13l1.1 3.2 2.6.1L7 18l.1 2.6 3.3 1.1 1.6-2 2.2-.2 2 1.4 2.9-2.1-.8-2.6 1.1-1.9 2.5-.7V10l-2.4-.7-1.1-2 .9-2.3-2.8-2-2.1 1-2-.4L12.1 2Z"/><circle cx="12" cy="12" r="3.8"/>',
    star: '<path fill="currentColor" d="m12 2 3 6.5 7 1-5 5 1.1 7L12 18l-6.1 3.5 1.1-7-5-5 7-1Z"/>',
    coin: '<circle cx="12" cy="12" r="10" fill="#d89330"/><circle cx="12" cy="12" r="7.3"/><path fill="currentColor" d="M12 7 15 12 12 17 9 12Z"/>',
    tools: '<path d="m4 3 3 1.5 1 2.8 9 9 2-1.1 3 4-3 3-4-3 1.1-2-9-9-2.8-1L2 4.8Z" fill="#dec187"/><path d="M21 5.8 17.4 9 15 8.8 14 6.2l3.2-3.6a5.8 5.8 0 0 0-7 7.3L2.7 17.4a2.8 2.8 0 1 0 4 4l7.6-7.6A5.8 5.8 0 0 0 21 5.8Z" fill="#f7d690" stroke="#493a28"/><circle cx="5.2" cy="19" r=".65" stroke="#493a28"/>',
    arrow: '<path d="M3 12h17m-7-7 7 7-7 7"/>',
    map: '<path d="M2 5 8 3l8 2 6-2v16l-6 2-8-2-6 2Zm6-2v16m8-14v16"/>',
  };
  return `<svg class="guild-icon" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round" fill="none">${art[name]}</svg>`;
}

function worldRegionNodeHTML(view, index, selectedId) {
  const r = view.region;
  const icon = view.allCleared ? 'done' : view.status === 'available' ? 'flag' : 'lock';
  return `<button type="button" data-action="select-region" data-id="${r.id}" class="atlas-place world-region-node ${view.status}" aria-label="区域 ${index+1}，${esc(r.name)}，${esc(view.statusText)}" aria-pressed="${selectedId===r.id}" aria-controls="region-description" style="--px:${r.x}%;--py:${r.y}%;--mw:${r.mapWidth}%;--mh:${r.mapHeight}%;--mx:${r.mobileX}%;--my:${r.mobileY}%">
    <img src="art/${r.id}.webp" alt="" draggable="false" class="island">
    <span class="atlas-scroll"><span class="seal">${guildIcon(icon)}</span>${esc(r.name)}</span>
  </button>`;
}

function worldDetailHTML(view, index) {
  const {region:r, caseLevels, status, unlockReason} = view;
  const first = caseLevels.find(l=>l.inProgress && l.unlocked) || caseLevels.find(l=>l.status==='available') || caseLevels[0];
  const level = first?.caseData;
  const locked = status==='locked' || status==='coming';
  const challenge = level ? level.title : view.levels[0]?.title || '新的委托';
  const label = first?.inProgress ? '继续调查' : first?.entry.cleared ? '再次挑战' : '开始探索';
  const rank = Math.min(5, Math.max(1, r.difficulty));
  return `<section id="region-description" class="atlas-detail world-detail ${status}" aria-labelledby="island-name" tabindex="-1">
    <div class="vista" data-land="${r.id}"><img alt="" src="art/${r.id}.webp"><div class="vista-tab">区域 ${String(index+1).padStart(2,'0')}</div></div>
    <div class="log-body">
      <div class="place-title"><h2 id="island-name">${esc(r.name)}</h2><span>${guildIcon(locked?'lock':view.allCleared?'done':'flag')}${esc(view.statusText)}</span></div>
      <div class="rank">难度 <span role="img" aria-label="${rank} 星，最高 5 星">${Array.from({length:5},(_,i)=>'<i class="'+(i<rank?'lit':'')+'">'+guildIcon('star')+'</i>').join('')}</span></div>
      <p class="story">${esc(r.description)}</p>
      <div class="job-heading">${guildIcon('book')} 维修委托 <small>${view.caseCount ? view.clearedCount+' / '+view.caseCount : '筹备中'}</small></div>
      <div class="job-slip">
        <strong>${esc(challenge)}</strong>
        <p>${esc(level?.subtitle || '终极试炼关卡正在筹备中。')}</p>
        ${level ? `<div class="payout">首通奖励 <b>${guildIcon('coin')} ${level.reward.coins}</b><b>+${level.reward.xp} XP</b></div>` : ''}
      </div>
      ${caseLevels.length>1 ? '<div class="world-level-list">'+caseLevels.map(worldLevelCardHTML).join('')+'</div>' : ''}
      ${locked?`<div class="lock-note">${guildIcon('lock')}${esc(unlockReason)}</div>`: `<button type="button" class="embark" data-action="select-case" data-id="${level.id}">${label} ${guildIcon('arrow')}</button>`}
      <button type="button" class="map-return" data-action="focus-map">${guildIcon('map')} 返回地图</button>
    </div>
  </section>`;
}

function worldRoutes() {
  const regions = WORLD_ROUTE.map(regionById).filter(Boolean);
  return ['wide','narrow'].map(size=>{
    const pts=regions.map(r=>size==='wide'?[r.x*10,r.y*7]:[r.mobileX*10,r.mobileY*7]);
    const path=pts.map(([x,y],i)=>{
      if(!i) return 'M'+x+' '+y;
      const [a,b]=pts[i-1];
      const curve=size==='narrow'?0:(i%2?1:-1)*58;
      return 'Q'+((a+x)/2)+' '+((b+y)/2+curve)+' '+x+' '+y;
    }).join(' ');
    return `<svg class="sea-path ${size}" viewBox="0 0 1000 700" preserveAspectRatio="none" aria-hidden="true"><path d="${path}" fill="none" vector-effect="non-scaling-stroke" stroke="#795131" stroke-linecap="round" stroke-width="2.5" stroke-dasharray="3 7"/></svg>`;
  }).join('');
}
function worldLevelCardHTML(level) {
  if (level.kind === "case") {
    const c = level.caseData;
    const entry = level.entry || {};
    const meta =
      level.status === "locked"
        ? `🔒 ${level.lockReason}`
        : level.inProgress
          ? "调查中 · 点击继续"
          : entry.cleared
            ? `已通关 · 最佳 ${entry.stars || 0} 星 / ${entry.best_score || 0} 分`
            : `🪙 ${c.reward?.coins || 0} · +${c.reward?.xp || 0} XP`;
    return `<button class="world-level-card ${level.status}" type="button" data-action="select-case" data-id="${esc(c.id)}" aria-disabled="${level.status === "locked"}">
      <span class="world-level-num">${String(level.index + 1).padStart(2, "0")}</span>
      <span class="world-level-info">
        <span class="world-level-top"><span class="world-level-name">${esc(c.title)}</span><span class="world-level-stars">${starsHTML(entry.stars || 0, 3)}</span></span>
        <span class="world-level-sub">${esc(c.subtitle || "")}</span>
        <span class="world-level-meta">${esc(meta)}</span>
      </span>
      <span class="world-level-go" aria-hidden="true">${level.status === "locked" ? "🔒" : "▶"}</span>
    </button>`;
  }
  return `<button class="world-level-card coming" type="button" data-action="coming-soon" aria-disabled="true">
    <span class="world-level-num">${String(level.index + 1).padStart(2, "0")}</span>
    <span class="world-level-info">
      <span class="world-level-top"><span class="world-level-name">${esc(level.title || "新的关卡")}</span><span class="world-level-stars">${"★".repeat(level.difficulty || 5)}</span></span>
      <span class="world-level-sub">${esc(level.unlockText || "正在筹备新的挑战")}</span>
      <span class="world-level-meta">${esc(level.icon || "🐉")} 终局内容制作中</span>
    </span>
    <span class="world-level-go" aria-hidden="true">✦</span>
  </button>`;
}

function feedbackHTML(fb) {
  if (!fb) return "";
  const steps = (fb.steps || [])
    .map(
      (st) =>
        `<div style="margin-top:4px;color:${st.ok ? "#bff3cf" : "#ffc5cc"}">${st.ok ? "✓" : "✕"} ${esc(st.message)}</div>`,
    )
    .join("");
  return `<div class="feedback ${fb.kind || ""}">${fb.text ? `<div>${esc(fb.text)}</div>` : ""}${steps}</div>`;
}

function markClueButton(clueId, label = "标记线索") {
  if (!clueId) return "";
  const collected = state.session && state.session.isClueCollected(clueId);
  return `<button class="btn btn-small ${collected ? "btn-ghost" : "btn-soft"}" type="button" data-action="mark-clue" data-id="${esc(clueId)}" ${collected ? "disabled" : ""}>${collected ? "✓ 已记录" : label}</button>`;
}

function normalizePath(currentDir, target) {
  let raw = String(target == null ? "" : target).trim().replace(/\\/g, "/");
  if (!raw) return currentDir;
  let combined;
  if (/^[A-Za-z]:\//.test(raw) || raw.startsWith("/")) {
    combined = raw;
  } else {
    combined = (currentDir === "/" ? "" : currentDir) + "/" + raw;
  }
  let prefix = "";
  const dm = combined.match(/^([A-Za-z]:)(\/.*)?$/);
  if (dm) {
    prefix = dm[1];
    combined = dm[2] || "/";
  }
  const parts = [];
  for (const piece of combined.split("/")) {
    if (!piece || piece === ".") continue;
    if (piece === "..") {
      parts.pop();
      continue;
    }
    parts.push(piece);
  }
  const tail = parts.join("/");
  return prefix ? `${prefix}/${tail}` : `/${tail}`;
}

function visibleFilesInDir(dir) {
  const pc = state.session.pc;
  return pc.files
    .filter((f) => fileDirName(f.path) === dir)
    .filter((f) => pc.revealed || !f.hidden)
    .filter((f) => !f.deleted || f.backed_up)
    .sort((a, b) => {
      if (Boolean(a.deleted) !== Boolean(b.deleted)) return a.deleted ? 1 : -1;
      return fileBaseName(a.path).localeCompare(fileBaseName(b.path));
    });
}

function fileFlagsHTML(f) {
  const tags = [];
  if (f.critical) tags.push(tagHTML("关键客户文件", "tag-amber"));
  if (f.suspicious) tags.push(tagHTML("可疑", "tag-red"));
  if (f.hidden) tags.push(tagHTML("隐藏", "tag-purple"));
  if (f.deleted && f.backed_up) tags.push(tagHTML("已删除·有备份", "tag-cyan"));
  else if (f.deleted) tags.push(tagHTML("已删除", "tag-red"));
  if (f.quarantined) tags.push(tagHTML("已隔离", "tag-purple"));
  if (f.encrypted) tags.push(tagHTML("已加密锁定", "tag-red"));
  return tags.join("");
}

function metricCard(label, valueText, pct, tone) {
  const width = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  return `<div class="metric-card"><div class="metric-top"><span>${esc(label)}</span><span class="metric-val">${esc(valueText)}</span></div><div class="meter"><i class="${tone || ""}" style="width:${width}%"></i></div></div>`;
}

function usageTone(v) {
  return v >= 85 ? "bad" : v >= 60 ? "warn" : "";
}

function healthTone(v) {
  return v >= 80 ? "good" : v >= 55 ? "warn" : "bad";
}

function metricsGridHTML(m) {
  return `<div class="metric-grid">
    ${metricCard("CPU", `${Math.round(m.cpu)}%`, m.cpu, usageTone(m.cpu))}
    ${metricCard("内存", `${Math.round(m.memory)}%`, m.memory, usageTone(m.memory))}
    ${metricCard("磁盘占用", `${Math.round(m.disk)}%`, m.disk, usageTone(m.disk))}
    ${metricCard("网络负载", `${Math.round(m.network)}%`, m.network, usageTone(m.network))}
    ${metricCard("安全评分", `${Math.round(m.security)}`, m.security, healthTone(m.security))}
    ${metricCard("数据完整性", `${Math.round(m.data_integrity)}%`, m.data_integrity, healthTone(m.data_integrity))}
  </div>`;
}

function sectionTitle(text) {
  return `<div class="section-title">${esc(text)}</div>`;
}

function levelChipHTML() {
  const p = state.save.player;
  const need = xpToNext(p.level);
  const pct = need > 0 ? Math.min(100, Math.round((p.xp / need) * 100)) : 0;
  return `<div class="level-chip"><div class="level-badge">${p.level}</div><div class="level-info"><div class="level-name">${esc(levelTitle(p.level))}</div><div class="level-xp">${p.xp} / ${need} XP</div><div class="xp-track"><i style="width:${pct}%"></i></div></div></div>`;
}

function screenHead(leftHtml, extra = "") {
  return `<div class="screen-head"><div class="screen-head-left">${leftHtml}</div>${extra || `<div class="player-bar">${levelChipHTML()}</div>`}</div>`;
}

// ------------------------------------------------------------------ reset / flow

function resetCaseUi() {
  state.activeApp = null;
  state.mobileView = "desktop";
  state.panelTab = "clues";
  state.fileDir = null;
  state.fileSelected = null;
  state.diskScan = null;
  state.sysTab = "startup";
  state.logFilter = "all";
  state.diagCause = null;
  state.diagEvidence = new Set();
  state.selectedRepair = null;
  state.feedback = { diagnosis: null, repair: null, verification: null };
  state.term = {
    dir: "/",
    lines: [{ text: "PC QUEST 安全沙盒终端\n输入 help 查看可用命令。", cls: "dim" }],
    history: [],
    histIndex: 0,
  };
  state.rebooting = false;
  state.settlement = null;
}

function startCase(caseId) {
  const c = caseById(caseId);
  if (!c) {
    toast("未找到该案件", "warn");
    return;
  }
  const [unlocked, reason] = isCaseUnlocked(c, state.save, state.initialTools);
  if (!unlocked) {
    toast("该案件尚未解锁：" + reason, "warn");
    return;
  }
  state.selectedCaseId = c.id;
  state.caseData = c;
  state.session = new CaseSession(c, unlockedTools());
  resetCaseUi();
  state.save.progress.current_case = c.id;
  saveNow();
  state.screen = "desktop";
  render();
  setActiveMobileViewAttr();
  setAmbient("ambient_desktop");
}

function continueGame() {
  let c = null;
  if (state.save.progress.current_case) {
    const saved = caseById(state.save.progress.current_case);
    if (saved && isCaseUnlocked(saved, state.save, state.initialTools)[0]) c = saved;
  }
  if (!c) c = nextPlayableCase(state.cases, state.save, state.initialTools);
  if (!c) {
    toast("暂无可进行的案件", "info");
    return;
  }
  state.selectedCaseId = c.id;
  state.caseData = c;
  state.screen = "briefing";
  render();
}

function leaveCase() {
  state.session = null;
  state.caseData = null;
  state.activeApp = null;
  state.selectedRepair = null;
  state.settlement = null;
  state.save.progress.current_case = null;
  saveNow();
  state.screen = "menu";
  render();
  setAmbient("ambient_lobby");
}

async function confirmLeaveCase() {
  if (!state.session) {
    leaveCase();
    return;
  }
  const ok = await confirmDialog({
    title: "返回世界地图",
    bodyHtml:
      "<p>离开后，本关当前调查进度不会保留，需要重新开始本关。</p><p class='muted'>可在关卡结算后继续挑战更高评价，或探索其他区域。</p>",
    confirmLabel: "返回世界地图",
    cancelLabel: "继续调查",
    danger: true,
  });
  if (ok) leaveCase();
}

function finalizeCase() {
  const s = state.session;
  if (!s || !s.verification_passed || !state.caseData) return;
  const settlement = calculateSettlement(s, state.caseData);
  const spent = s.coins_spent || 0;
  const coinsBefore = (state.save.player && state.save.player.coins) || 0;
  state.save.player.coins = Math.max(0, coinsBefore - spent);
  const record = recordCaseCompletion(state.save, state.caseData, settlement);
  state.save.progress.current_case = null;
  saveNow();
  state.settlement = {
    settlement,
    record,
    caseData: state.caseData,
    coinsBefore,
    coinsAfter: state.save.player.coins,
    spent,
  };
  state.session = null;
  state.caseData = null;
  state.activeApp = null;
  state.rebooting = false;
  state.screen = "settlement";
  render();
  setAmbient("ambient_lobby");
  playSfx("settlement_star");
  if (record && record.levelsGained > 0) {
    window.setTimeout(() => playSfx("level_up"), 350);
  }
}

// ------------------------------------------------------------------ dialogs

function openHelp() {
  showModal({
    title: "玩法说明",
    wide: true,
    bodyHtml: `
      <div class="briefing-section"><p class="muted">你是一名虚拟 IT 安全调查员。每个案件都在一台独立的虚拟电脑沙盒中进行：调查 → 诊断 → 维修 → 重启 → 健康自检 → 提交结算。</p></div>
      <div class="briefing-section"><div class="section-title">调查</div><p>打开桌面应用查看进程、文件、系统设置、事件日志。遇到可疑条目时，用“标记线索”把它记入手上的线索板。关键线索是支撑诊断的证据。</p></div>
      <div class="briefing-section"><div class="section-title">诊断</div><p>在“诊断”页选择一个主故障原因，并勾选已收集的支撑证据。归因错误或证据不足都会增加失误，影响评分。</p></div>
      <div class="briefing-section"><div class="section-title">维修与验证</div><p>诊断成立后才能执行维修方案。方案会消耗金币并修改虚拟系统，部分方案有副作用。维修后必须重启虚拟电脑，再执行健康自检；全部自检通过才能提交结算。</p></div>
      <div class="briefing-section"><div class="section-title">评分</div><p>评分取决于用时、失误、验证次数与案情抉择。每关最多 3 星，结算后解锁新的工具与后续案件。</p></div>
    `,
    actions: [{ label: "明白了", kind: "btn-primary" }],
  });
}

function openSettings() {
  const s = state.save.settings;
  const rangeHtml = (id, label, value) => `
    <div class="field">
      <div class="field-head"><label for="${id}">${label}</label><strong id="${id}-val">${value}</strong></div>
      <input id="${id}" type="range" min="0" max="100" value="${value}">
    </div>`;
  const bodyHtml = `
    ${rangeHtml("set-master", "主音量", s.master_volume)}
    ${rangeHtml("set-sfx", "音效音量", s.sfx_volume)}
    ${rangeHtml("set-ambient", "环境音量", s.ambient_volume)}
    ${rangeHtml("set-textspeed", "文字速度", s.text_speed)}
    <p class="muted" style="font-size:11.5px;line-height:1.6">文字速度设置会随存档保存；浏览器音频需要首次点击页面后才能播放。</p>
    <div class="switch-row"><span>静音</span><input id="set-muted" type="checkbox" ${s.muted ? "checked" : ""}></div>
    <div class="switch-row"><span>全屏模式</span><input id="set-fullscreen" type="checkbox" ${s.fullscreen ? "checked" : ""}></div>
    <div class="btn-row" style="margin-top:10px"><button type="button" id="test-sfx" class="btn btn-ghost btn-small">试听音效</button></div>
  `;
  showModal({
    title: "设置",
    bodyHtml,
    onOpen: ({ overlay }) => {
      for (const id of ["set-master", "set-sfx", "set-ambient", "set-textspeed"]) {
        const input = overlay.querySelector("#" + id);
        const val = overlay.querySelector("#" + id + "-val");
        if (input && val) input.addEventListener("input", () => (val.textContent = input.value));
      }
      overlay.querySelector("#test-sfx")?.addEventListener("click", () => {
        if (audio) audio.unlock();
        playSfx("ui_click");
      });
    },
    actions: [
      {
        label: "保存设置",
        kind: "btn-primary",
        onClick: ({ overlay }) => {
          const get = (id) => Number(overlay.querySelector("#" + id)?.value || 0);
          const clamp = (v) => Math.max(0, Math.min(100, Math.trunc(Number.isFinite(v) ? v : 0)));
          const next = {
            master_volume: clamp(get("set-master")),
            sfx_volume: clamp(get("set-sfx")),
            ambient_volume: clamp(get("set-ambient")),
            text_speed: clamp(get("set-textspeed")),
            muted: Boolean(overlay.querySelector("#set-muted")?.checked),
            fullscreen: Boolean(overlay.querySelector("#set-fullscreen")?.checked),
          };
          state.save.settings = { ...state.save.settings, ...next };
          saveNow();
          if (audio) audio.applySettings(state.save.settings);
          applyFullscreen(next.fullscreen);
          toast("设置已保存", "success");
        },
      },
      { label: "取消", kind: "btn-ghost" },
    ],
  });
}

async function applyFullscreen(want) {
  try {
    if (want && !document.fullscreenElement) {
      if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    } else if (!want && document.fullscreenElement) {
      if (document.exitFullscreen) await document.exitFullscreen();
    }
  } catch (err) {
    console.warn("全屏切换失败", err);
    if (want) toast("浏览器未允许自动进入全屏，请使用浏览器全屏菜单", "warn");
  }
}

async function resetGameSave() {
  const ok = await confirmDialog({
    title: "重置存档",
    bodyHtml:
      "<p>将清除全部通关记录、星级、金币、等级与已解锁工具，并恢复到初始状态。</p><p class='muted'>该操作不可撤销。</p>",
    confirmLabel: "重置存档",
    cancelLabel: "取消",
    danger: true,
  });
  if (!ok) return;
  state.save = normalizeSave(null, state.cases);
  saveNow();
  if (audio) audio.applySettings(state.save.settings);
  state.screen = "menu";
  render();
  toast("存档已重置", "success");
}

// ------------------------------------------------------------------ menu / cases / briefing

function menuHTML() {
  const {player,progress}=state.save;
  const cleared=state.cases.filter(c=>progress.cases[c.id]?.cleared).length;
  const views=WORLD_REGIONS.map(r=>regionView(r,cleared,state.cases.length));
  if(!regionById(state.selectedRegionId)) state.selectedRegionId=selectedRegionOrDefault().id;
  const selectedId=state.selectedRegionId;
  const idx=views.findIndex(v=>v.region.id===selectedId);
  const stars=Object.values(progress.cases).reduce((sum,c)=>sum+(c.stars||0),0);
  return `<div class="screen atlas">
    <header class="guild-bar">
      <div class="quest-brand"><span class="crest">${guildIcon('tools')}</span><strong>PC <em>QUEST</em></strong></div>
      <div class="guild-profile"><b>Lv. ${player.level}</b><span>${esc(levelTitle(player.level))}</span><small>${player.xp} / ${xpToNext(player.level)} XP</small></div>
      <div class="guild-totals"><span aria-label="金币 ${player.coins}">${guildIcon('coin')} ${player.coins}</span><span aria-label="星星 ${stars}">${guildIcon('star')} ${stars}</span></div>
      <nav aria-label="游戏菜单">${[['menu-cases','book','关卡档案'],['menu-help','help','玩法说明'],['open-settings','gear','设置']].map(([action,icon,text])=>`<button type="button" data-action="${action}" aria-label="${text}">${guildIcon(icon)}<span>${text}</span></button>`).join('')}</nav>
    </header>
    <main class="expedition">
      <section class="atlas-chart" aria-label="世界地图">
        <div class="ink-title"><span>第 一 章</span><h1>${WORLD.name}</h1></div>
        <img class="rose" src="art/compass.webp" alt="">
        ${worldRoutes()}
        <div class="places" role="group" aria-label="选择要探索的区域">${views.map((v,i)=>worldRegionNodeHTML(v,i,selectedId)).join('')}</div>
        <span class="gilt-edge" aria-hidden="true"></span>
      </section>
      <aside class="logbook">
        ${worldDetailHTML(views[idx],idx)}
        <footer class="guild-foot"><span>通关进度 <b>${cleared} / ${state.cases.length}</b></span><button type="button" data-action="menu-reset">重置存档</button></footer>
      </aside>
    </main>
  </div>`;
}

function casesHTML() {
  const cleared = state.cases.filter((c) => state.save.progress.cases[c.id]?.cleared).length;
  const views = WORLD_REGIONS.map((region) => regionView(region, cleared, state.cases.length));
  const regions = views
    .map((view, index) => {
      const region = view.region;
      const pips = "★".repeat(Math.max(1, Math.min(5, region.difficulty || 1)));
      return `<section class="archive-region ${view.status}" style="--region-accent:${esc(region.accent || "#ffd15c")}">
        <div class="archive-region-head">
          <span class="archive-region-icon" aria-hidden="true">${esc(region.icon || "✦")}</span>
          <div class="archive-region-titles">
            <div class="archive-region-kicker">区域 ${index + 1} · 难度 ${pips}</div>
            <h2>${esc(region.name)}</h2>
            <div class="archive-region-tagline">${esc(region.tagline || "")}</div>
          </div>
          <span class="world-status-badge ${view.status}">${view.statusIcon} ${esc(view.statusText)}</span>
        </div>
        <div class="archive-region-note">${esc(view.unlockReason)}</div>
        <div class="world-level-list">${view.levels.map(worldLevelCardHTML).join("") || `<div class="muted">新的关卡正在路上。</div>`}</div>
      </section>`;
    })
    .join("");
  return `
    <div class="screen sub-screen archive-screen">
      <div class="sub-wrap archive-wrap">
        ${screenHead(`<button class="btn btn-ghost btn-small" type="button" data-action="back-menu">← 世界地图</button><div><div class="screen-title">关卡档案</div><div class="screen-sub">已通关 ${cleared} / ${state.cases.length} 个关卡 · 每个区域都有独立的关卡、难度与解锁条件</div></div>`)}
        <div class="archive-regions">${regions}</div>
      </div>
    </div>`;
}

function briefingHTML() {
  const c = state.caseData && state.caseData.id === state.selectedCaseId ? state.caseData : caseById(state.selectedCaseId);
  if (!c) return casesHTML();
  const [unlocked, reason] = isCaseUnlocked(c, state.save, state.initialTools);
  if (!unlocked) return casesHTML();
  const client = c.client || {};
  const brief = c.briefing || {};
  const dialogues = (brief.dialogues || [])
    .map((d, i) => {
      const isClient = d.role === client.name || d.role === "客户" || i === 0;
      return `<div class="dialogue ${isClient ? "" : "player"}"><div class="avatar">${isClient ? esc(client.avatar || "👤") : "🔧"}</div><div class="dialogue-bubble"><div class="dialogue-role">${esc(d.role || (isClient ? "客户" : "维修师"))}</div><div>${esc(d.text || "")}</div></div></div>`;
    })
    .join("");
  const symptoms = (brief.symptoms || []).map((x) => `<li>${esc(x)}</li>`).join("");
  const reqTools = (c.required_tools || [])
    .map((id) => {
      const info = state.toolsById[id] || { name: id, icon: "▫" };
      const held = toolsUnlocked(id);
      return `<div class="tool-item"><div class="tool-ico">${esc(info.icon || "▫")}</div><div><strong>${esc(info.name || id)}</strong><div class="muted" style="font-size:11px">${held ? "已解锁" : `尚未解锁 · ${esc(toolLockHint(id))}`}</div></div></div>`;
    })
    .join("");
  const entry = state.save.progress.cases[c.id] || {};
  const resume = state.save.progress.current_case === c.id;
  return `
    <div class="screen sub-screen">
      <div class="sub-wrap">
        ${screenHead(`<button class="btn btn-ghost btn-small" data-action="back-cases">← 关卡档案</button><div><div class="screen-title">${esc(c.code || c.id)} · ${esc(c.title)}</div><div class="screen-sub">${esc(c.subtitle || "")}</div></div>`)}
        <div class="briefing-layout">
          <div class="briefing-main">
            <div class="briefing-hero"><div class="avatar large">${esc(client.avatar || "👤")}</div><div class="briefing-hero-text"><div class="eyebrow">委托客户 · ${esc(client.code || "客户")}</div><div class="briefing-title">${esc(client.name || "未知客户")} 的紧急求助</div><div class="briefing-sub">${esc(client.role || "")}</div></div></div>
            <div class="briefing-section"><div class="section-title">背景</div><p>${esc(brief.background || "")}</p></div>
            ${brief.complaint ? `<div class="briefing-section"><div class="section-title">客户描述</div><div class="goal-box"><div class="goal-mark">“</div><p>${esc(brief.complaint)}</p></div></div>` : ""}
            ${symptoms ? `<div class="briefing-section"><div class="section-title">异常现象</div><ul class="symptom-list">${symptoms}</ul></div>` : ""}
            ${dialogues ? `<div class="briefing-section"><div class="section-title">现场对话</div><div class="dialogue-list">${dialogues}</div></div>` : ""}
          </div>
          <div class="briefing-side">
            <div class="panel"><div class="panel-pad">
              <div class="section-title">案件信息</div>
              <div class="kv-list">
                <div class="kv-row"><span class="k">案件编号</span><span class="v">${esc(c.code || c.id)}</span></div>
                <div class="kv-row"><span class="k">难度</span><span class="v">${esc("★".repeat(Math.max(1, Math.min(5, c.difficulty || 1))))}</span></div>
                <div class="kv-row"><span class="k">线索数量</span><span class="v">${(c.clues || []).length} 条</span></div>
                <div class="kv-row"><span class="k">最佳记录</span><span class="v">${entry.cleared ? `${entry.stars || 0} 星 · ${entry.best_score || 0} 分` : "尚无记录"}</span></div>
                <div class="kv-row"><span class="k">金币</span><span class="v">${(state.save.player && state.save.player.coins) || 0}</span></div>
                <div class="kv-row"><span class="k">等级</span><span class="v">${state.save.player.level} · ${esc(levelTitle(state.save.player.level))}</span></div>
              </div>
              <div class="goal-box"><div class="goal-mark">◎</div><p>${esc(brief.goal || "查明故障主因，完成维修并使系统通过健康自检。")}</p></div>
            </div></div>
            ${reqTools ? `<div class="panel"><div class="panel-pad"><div class="section-title">可用工具</div><div class="tool-list">${reqTools}</div></div></div>` : ""}
            <div class="briefing-actions">
              <button class="btn btn-primary btn-block" data-action="start-case" data-id="${esc(c.id)}">${resume ? "继续调查（重新进入本关）" : "开始调查"}</button>
              <button class="btn btn-ghost btn-block" data-action="back-cases">返回关卡档案</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}

// ------------------------------------------------------------------ desktop frame

function desktopIconsHTML() {
  return APPS.map((app) => {
    const info = state.toolsById[app.id];
    const unlocked = isAppUnlocked(app.id);
    const icon = unlocked ? (info && info.icon) || app.icon : "🔒";
    const title = info && info.description ? info.description : app.title;
    const hint = !unlocked ? ` title="未解锁：${esc(toolLockHint(app.id))}"` : ` title="${esc(title)}"`;
    return `<button class="app-icon ${state.activeApp === app.id ? "active" : ""}" type="button" data-action="app-open" data-id="${app.id}" ${unlocked ? "" : "disabled"} style="${unlocked ? "" : "opacity:.42;filter:saturate(.35);"}">
      <span class="app-icon-glyph">${esc(icon)}</span><span class="app-icon-label">${esc(app.title)}</span>
    </button>`;
  }).join("");
}

function feedbackHTMLFor(kind) {
  return feedbackHTML(state.feedback[kind]);
}

function catalogClueWorkspaceHTML(appId) {
  const caseData = state.caseData;
  if (!caseData?.catalog?.region_id) return "";
  const clues = (caseData.clues || []).filter((clue) => clue.app === appId);
  const cards = clues.map((clue) => {
    const collected = state.session?.isClueCollected(clue.id);
    return `<article class="catalog-clue-card ${collected ? "collected" : ""}">
      <div class="catalog-clue-card-head"><strong>${esc(clue.title || clue.id)}</strong><span>${collected ? "已记录" : "可调查"}</span></div>
      <div class="catalog-clue-source">${esc(clue.source || "本关模拟资料")}</div>
      <p>${esc(clue.text || "")}</p>
      <button class="btn btn-small ${collected ? "btn-ghost" : "btn-soft"}" type="button" data-action="mark-clue" data-id="${esc(clue.id)}" ${collected ? "disabled" : ""} aria-pressed="${collected ? "true" : "false"}">${collected ? "线索已收集" : "记录这条线索"}</button>
    </article>`;
  }).join("");
  return `<section class="catalog-clue-workspace" aria-label="本关模拟调查线索">
    <div class="catalog-clue-heading"><div><h3>本关调查线索</h3><p>仅呈现游戏内模拟资料，收集后会进入证据板。</p></div><span>${clues.length} 条</span></div>
    ${cards ? `<div class="catalog-clue-list">${cards}</div>` : `<div class="simulated-data-note">本案没有分配到此工具的线索。虚拟资料不会读取或修改真实电脑。</div>`}
  </section>`;
}

function appWindowHTML() {
  const app = appMeta(state.activeApp);
  if (!isAppUnlocked(app.id)) return idleHTML();
  const s = state.session;
  if (!s) return idleHTML();
  const pc = s.pc;
  const m = pc.metrics();
  let body = "";
  let sub = "虚拟沙盒";
  let terminalClass = "";
  switch (app.id) {
    case "task_manager":
      body = taskManagerHTML();
      sub = `${m.alive_processes} 个进程运行中`;
      break;
    case "file_explorer":
      body = fileExplorerHTML();
      sub = pc.owner ? `${pc.owner} · ${pc.files.filter((f) => !f.deleted || f.backed_up).length} 个文件` : "浏览、读取、备份与隔离文件";
      break;
    case "system_settings":
      body = systemSettingsHTML();
      sub = "启动项 · 服务 · 计划任务 · 网络 · 系统";
      break;
    case "event_log":
      body = eventLogHTML();
      sub = `${pc.logs.length} 条事件日志`;
      break;
    case "terminal":
      body = terminalHTML();
      sub = "安全沙盒命令行";
      terminalClass = ' style="padding:0;overflow:hidden;display:flex"';
      break;
    case "verify_center":
      body = verifyCenterHTML();
      sub = s.verification_passed ? "自检已通过，可提交结算" : s.repair_done ? "等待自检确认" : "查看系统健康与验收进度";
      break;
    default:
      body = `<div class="simulated-data-note">${esc(app.title)}仅显示本关配置的游戏模拟资料，不会连接真实 Windows 设备。</div>`;
      sub = "本关虚拟调查工具";
  }
  body += catalogClueWorkspaceHTML(app.id);
  return `<div class="app-window">
    <div class="window-titlebar">
      <div class="window-title-left"><div class="window-glyph">${esc((state.toolsById[app.id] && state.toolsById[app.id].icon) || app.icon)}</div><div><div class="window-title">${esc(app.title)}</div><div class="window-sub">${esc(sub)}</div></div></div>
      <button class="window-close" type="button" data-action="app-close" aria-label="关闭窗口">✕</button>
    </div>
    <div class="window-body"${terminalClass}>${body}</div>
  </div>`;
}

function idleHTML() {
  const c = state.caseData || {};
  const m = state.session.pc.metrics();
  const brief = c.briefing || {};
  return `<div class="desktop-idle">
    <div class="eyebrow">${esc(c.code || "CASE")} · 虚拟现场</div>
    <h2>${esc(c.title || "调查进行中")}</h2>
    <p>${esc(brief.goal || "点击上方应用图标开始排查。")}</p>
    <div class="desktop-idle-kpis">
      <div class="idle-kpi"><strong>${Math.round(m.cpu)}%</strong><span>CPU</span></div>
      <div class="idle-kpi"><strong>${Math.round(m.memory)}%</strong><span>内存</span></div>
      <div class="idle-kpi"><strong>${Math.round(m.disk)}%</strong><span>磁盘</span></div>
      <div class="idle-kpi"><strong>${Math.round(m.security)}</strong><span>安全评分</span></div>
      <div class="idle-kpi"><strong>${Math.round(m.data_integrity)}%</strong><span>数据完整性</span></div>
    </div>
    <div class="hint-strip">💡 先看任务管理器、文件资源管理器与系统设置，把可疑条目标记成线索，再到右侧“诊断”提交主因与证据。</div>
    <div class="hint-strip">🔒 部分应用与深度排查工具会随着案件推进解锁。</div>
  </div>`;
}

function mobileNavHTML() {
  const view = state.mobileView;
  const tab = state.panelTab;
  const clueCount = state.session ? state.session.collectedClues.length : 0;
  const items = [
    { id: "desktop", icon: "🖥️", label: "桌面", active: view === "desktop" },
    { id: "clues", icon: "🧩", label: `线索${clueCount ? " " + clueCount : ""}`, active: view === "panel" && tab === "clues" },
    { id: "diagnosis", icon: "🩺", label: "诊断", active: view === "panel" && tab === "diagnosis" },
    { id: "repair", icon: "🛠️", label: "维修", active: view === "panel" && tab === "repair" },
  ];
  return `<div class="mobile-nav">${items
    .map(
      (it) =>
        `<button class="mobile-nav-btn ${it.active ? "active" : ""}" type="button" data-action="mobile-view" data-id="${it.id}"><span class="mn-ico">${it.icon}</span><span>${esc(it.label)}</span></button>`,
    )
    .join("")}</div>`;
}

function desktopHTML() {
  const s = state.session;
  const c = state.caseData;
  if (!s || !c) return menuHTML();
  return `<div class="desktop-screen screen">
    <div class="desktop-topbar">
      <div class="desktop-topbar-left">
        <div class="brand"><div class="brand-glyph">PC</div><div class="brand-name">PC QUEST</div></div>
        <div class="desktop-case"><div class="desktop-case-code">${esc(c.code || c.id)} · 虚拟现场</div><div class="desktop-case-title">${esc(c.title)}</div></div>
      </div>
      <div class="desktop-topbar-right">
        <span class="top-pill coin"><span class="tp-label">金币</span><strong>${availableCoins()}</strong></span>
        <span class="top-pill clock"><span class="tp-label">用时</span><strong id="case-clock">${fmtTime(s.elapsedSeconds())}</strong></span>
        <button class="btn btn-ghost btn-small" type="button" data-action="desktop-back">← 世界地图</button>
      </div>
    </div>
    <div class="desktop-main">
      <div class="desktop-surface">
        <div class="desktop-icons">${desktopIconsHTML()}</div>
        <div class="window-slot">${state.activeApp ? appWindowHTML() : idleHTML()}</div>
      </div>
      ${sidePanelsHTML()}
    </div>
    ${mobileNavHTML()}
  </div>`;
}

// ------------------------------------------------------------------ task manager

function taskManagerHTML() {
  const s = state.session;
  const pc = s.pc;
  const m = pc.metrics();
  const procs = pc.visibleProcesses().filter((p) => p.alive).sort((a, b) => (b.cpu || 0) - (a.cpu || 0));
  const canAnalyze = toolsUnlocked("startup_analyzer");
  const analyzeBtn = `<button class="btn btn-small ${canAnalyze && !pc.revealed ? "btn-primary" : "btn-ghost"}" type="button" data-action="task-analyze" ${!canAnalyze || pc.revealed ? "disabled" : ""}>${pc.revealed ? "✓ 已完成深度分析" : "🔍 深度分析"}</button>`;
  return `
    <div class="btn-row" style="justify-content:space-between;align-items:center;margin-bottom:10px">
      <div class="status-strip">
        <span class="pill"><span class="pill-label">进程</span><strong>${m.alive_processes}</strong></span>
        <span class="pill"><span class="pill-label">CPU</span><strong>${Math.round(m.cpu)}%</strong></span>
        <span class="pill"><span class="pill-label">内存</span><strong>${Math.round(m.memory)}%</strong></span>
      </div>
      ${analyzeBtn}
    </div>
    ${!canAnalyze ? `<div class="hint-strip">🔒 启动项深度分析尚未解锁：${esc(toolLockHint("startup_analyzer"))}。完成后可揭示隐藏的进程、服务与计划任务。</div>` : ""}
    ${pc.revealed ? `<div class="hint-strip">✓ 深度分析已揭示全部隐藏条目与文件。</div>` : ""}
    <div class="proc-list">
      ${procs
        .map(
          (p) => `<div class="proc-card ${p.suspicious ? "suspicious" : ""}">
            <div class="proc-head"><span class="proc-name">${esc(p.name)}</span><div class="tags">${p.suspicious ? tagHTML("可疑", "tag-red") : ""}${!p.signed ? tagHTML("未签名", "tag-amber") : ""}${p.protected ? tagHTML("受保护", "tag-purple") : ""}${p.hidden && pc.revealed ? tagHTML("隐藏进程", "tag-purple") : ""}</div></div>
            <div class="proc-meta"><span>PID ${p.pid}</span><span>CPU ${Math.round(p.cpu || 0)}%</span><span>内存 ${Math.round(p.memory_mb || 0)} MB</span><span>${p.signed ? "已签名" : "未签名"}</span></div>
            <div class="proc-meta"><span>${esc(p.company || "未知发布者")}</span><span>${esc(p.path || "路径未知")}</span></div>
            ${p.description ? `<div class="sys-desc">${esc(p.description)}</div>` : ""}
            <div class="proc-row-actions">${markClueButton(p.clue_id)}<button class="btn btn-ghost btn-small" type="button" data-action="kill-process" data-id="${p.pid}">结束进程</button></div>
          </div>`,
        )
        .join("") || emptyStateHTML("📊", "当前没有正在运行的进程。")}
    </div>`;
}

// ------------------------------------------------------------------ file explorer

function fileExplorerHTML() {
  const pc = state.session.pc;
  const dirs = pc.directories();
  if (!state.fileDir || !dirs.includes(state.fileDir)) {
    const def = `C:/Users/${pc.owner}/Desktop`;
    if (dirs.includes(def)) state.fileDir = def;
    else state.fileDir = dirs.find((d) => /Desktop|桌面/i.test(d)) || dirs[0] || "/";
  }
  const files = visibleFilesInDir(state.fileDir);
  if (!state.fileSelected || !files.some((f) => f.path === state.fileSelected)) {
    state.fileSelected = files.length ? files[0].path : null;
  }
  const selected = files.find((f) => f.path === state.fileSelected) || null;
  const options = dirs.map((d) => `<option value="${esc(d)}" ${d === state.fileDir ? "selected" : ""}>${esc(d)}</option>`).join("");
  const items = files
    .map(
      (f) => `<button class="file-item ${f.path === state.fileSelected ? "selected" : ""}" type="button" data-action="file-select" data-id="${esc(f.path)}"><span class="file-item-name">${f.deleted ? "🗑 " : ""}${esc(fileBaseName(f.path))}</span><span class="file-item-sub">${esc(f.kind || "文件")} · ${f.size_kb ?? 0} KB${f.deleted ? " · 已删除" : ""}</span>${fileFlagsHTML(f) ? `<div class="tags">${fileFlagsHTML(f)}</div>` : ""}</button>`,
    )
    .join("");
  let detail = emptyStateHTML("📄", "这个目录里没有可显示的文件。");
  if (selected) {
    const f = selected;
    const content = f.encrypted
      ? "🔒 此文件已被加密锁定，当前无法读取内容。恢复文件或解除锁定后再尝试。"
      : f.content || "(空文件)";
    const canBackup = !f.backed_up;
    const canDelete = !f.deleted;
    const canRestore = Boolean(f.deleted || f.quarantined);
    detail = `<div class="file-detail">
      <h4>${esc(fileBaseName(f.path))}</h4>
      <div class="proc-meta"><span>${esc(f.kind || "文件")}</span><span>${f.size_kb ?? 0} KB</span><span>${f.system ? "系统文件" : "用户文件"}</span></div>
      <div class="tags">${fileFlagsHTML(f)}</div>
      <pre class="content-pre">${esc(content)}</pre>
      <div class="file-actions">
        ${markClueButton(f.clue_id)}
        <button class="btn btn-ghost btn-small" type="button" data-action="file-backup" data-id="${esc(f.path)}" ${canBackup ? "" : "disabled"}>${f.backed_up ? "已有备份" : "备份"}</button>
        <button class="btn btn-ghost btn-small" type="button" data-action="file-delete" data-id="${esc(f.path)}" ${canDelete ? "" : "disabled"}>${f.deleted ? "已删除" : "删除"}</button>
        <button class="btn btn-ghost btn-small" type="button" data-action="file-restore" data-id="${esc(f.path)}" ${canRestore ? "" : "disabled"}>${f.quarantined ? "恢复文件" : "恢复"}</button>
      </div>
    </div>`;
  }
  return `
    <div class="btn-row" style="align-items:center;margin-bottom:10px">
      <label for="file-dir" class="muted" style="font-size:12px">当前目录</label>
      <select id="file-dir" class="select-box" style="flex:1;min-width:220px">${options}</select>
    </div>
    ${!pc.revealed ? `<div class="hint-strip">🔒 隐藏文件需要“启动项深度分析”揭示后才会显示。</div>` : ""}
    <div class="file-layout">
      <div class="file-list">${items || emptyStateHTML("📁", "目录为空。")}</div>
      ${detail}
    </div>`;
}

// ------------------------------------------------------------------ system settings

function sysTabsHTML() {
  const tabs = [
    ["startup", "启动项"],
    ["services", "服务"],
    ["tasks", "计划任务"],
    ["network", "网络"],
    ["system", "系统"],
  ];
  return `<div class="app-tabs">${tabs
    .map(
      ([id, label]) =>
        `<button class="tab-btn ${state.sysTab === id ? "active" : ""}" type="button" data-action="sys-tab" data-id="${id}">${label}</button>`,
    )
    .join("")}</div>`;
}

function systemSettingsHTML() {
  const s = state.session;
  const pc = s.pc;
  const canAnalyze = toolsUnlocked("startup_analyzer");
  const analyzeBtn = `<button class="btn btn-small ${canAnalyze && !pc.revealed ? "btn-primary" : "btn-ghost"}" type="button" data-action="sys-analyze" ${!canAnalyze || pc.revealed ? "disabled" : ""}>${pc.revealed ? "✓ 已完成深度分析" : "🔍 深度分析"}</button>`;
  let body = "";
  if (state.sysTab === "startup") {
    const rows = (pc.startup || []).filter((it) => pc.revealed || !it.hidden);
    body = rows.length
      ? `<div class="sys-list">${rows
          .map(
            (it) => `<div class="sys-card ${it.suspicious ? "suspicious" : ""}">
              <div class="sys-head"><div class="sys-title">${esc(it.name)}</div><div class="tags">${it.suspicious ? tagHTML("可疑", "tag-red") : ""}${it.hidden && pc.revealed ? tagHTML("隐藏", "tag-purple") : ""}${it.enabled ? tagHTML("启用", "tag-amber") : tagHTML("已禁用", "tag-green")}</div></div>
              <div class="code-line">${esc(it.command || "")}</div>
              ${it.description ? `<div class="sys-desc">${esc(it.description)}</div>` : ""}
              <div class="proc-row-actions">${markClueButton(it.clue_id)}<button class="btn btn-ghost btn-small" type="button" data-action="sys-disable-startup" data-id="${esc(it.id)}" ${it.enabled ? "" : "disabled"}>${it.enabled ? "禁用启动项" : "已禁用"}</button></div>
            </div>`,
          )
          .join("")}</div>`
      : emptyStateHTML("🚀", "没有可显示的启动项。");
  } else if (state.sysTab === "services") {
    const rows = (pc.services || []).filter((it) => pc.revealed || !it.hidden);
    body = rows.length
      ? `<div class="sys-list">${rows
          .map(
            (it) => `<div class="sys-card ${it.suspicious ? "suspicious" : ""}">
              <div class="sys-head"><div class="sys-title">${esc(it.display_name || it.name)}</div><div class="tags">${it.suspicious ? tagHTML("可疑", "tag-red") : ""}${it.hidden && pc.revealed ? tagHTML("隐藏", "tag-purple") : ""}${it.status === "running" ? tagHTML("运行中", "tag-amber") : tagHTML("已停止", "tag-green")}</div></div>
              <div class="code-line">${esc(it.name)} · ${esc(it.binary_path || "")}</div>
              ${it.description ? `<div class="sys-desc">${esc(it.description)}</div>` : ""}
              <div class="proc-row-actions">${markClueButton(it.clue_id)}<button class="btn btn-ghost btn-small" type="button" data-action="sys-stop-service" data-id="${esc(it.name)}" ${it.status === "running" ? "" : "disabled"}>${it.status === "running" ? "停止服务" : "已停止"}</button></div>
            </div>`,
          )
          .join("")}</div>`
      : emptyStateHTML("⚙️", "没有可显示的服务。");
  } else if (state.sysTab === "tasks") {
    const rows = (pc.scheduled_tasks || []).filter((it) => pc.revealed || !it.hidden);
    body = rows.length
      ? `<div class="sys-list">${rows
          .map(
            (it) => `<div class="sys-card ${it.suspicious ? "suspicious" : ""}">
              <div class="sys-head"><div class="sys-title">${esc(it.name)}</div><div class="tags">${it.suspicious ? tagHTML("可疑", "tag-red") : ""}${it.hidden && pc.revealed ? tagHTML("隐藏", "tag-purple") : ""}${it.enabled ? tagHTML("启用", "tag-amber") : tagHTML("已禁用", "tag-green")}</div></div>
              <div class="code-line">触发：${esc(it.trigger || "—")}<br>动作：${esc(it.action || "—")}</div>
              <div class="proc-row-actions">${markClueButton(it.clue_id)}<button class="btn btn-ghost btn-small" type="button" data-action="sys-delete-task" data-id="${esc(it.id)}" ${it.enabled ? "" : "disabled"}>${it.enabled ? "移除计划任务" : "已禁用"}</button></div>
            </div>`,
          )
          .join("")}</div>`
      : emptyStateHTML("⏰", "没有可显示的计划任务。");
  } else if (state.sysTab === "network") {
    const net = pc.network || {};
    const hasMonitor = toolsUnlocked("network_monitor");
    const conns = hasMonitor ? pc.runningConnections() : [];
    const connsHtml = hasMonitor
      ? conns.length
        ? conns
            .map(
              (conn) => `<div class="sys-card ${conn.suspicious ? "suspicious" : ""}">
                <div class="sys-head"><div class="sys-title">${esc(conn.process || "未知进程")} <span class="muted">(PID ${conn.pid})</span></div><div class="tags">${conn.suspicious ? tagHTML("异常外联", "tag-red") : tagHTML(conn.state || "连接", "tag-cyan")}</div></div>
                <div class="code-line">${esc(conn.protocol || "TCP")} ${esc(conn.local || "")} → ${esc(conn.remote || "")}:${conn.port}</div>
                <div class="proc-row-actions">${markClueButton(conn.clue_id)}</div>
              </div>`,
            )
            .join("")
        : emptyStateHTML("🌐", "当前没有活动网络连接。")
      : `<div class="hint-strip">🔒 网络与端口监控尚未解锁：${esc(toolLockHint("network_monitor"))}。解锁后可查看实时连接、端口占用与异常外联。</div>`;
    body = `
      <div class="sys-card">
        <div class="sys-head"><div class="sys-title">系统代理与 DNS</div><div class="tags">${net.proxy_enabled ? tagHTML("代理已启用", "tag-amber") : tagHTML("直连", "tag-green")}</div></div>
        <div class="code-line">系统代理：${net.proxy_enabled ? esc(net.proxy_server) : "未启用（直连）"}<br>DNS 服务器：${esc((net.dns || []).join("、") || "未配置")}<br>默认 DNS：${esc((net.default_dns || []).join("、"))}</div>
        <div class="proc-row-actions">
          ${markClueButton(pc.proxy_clue_id)}
          <button class="btn btn-ghost btn-small" type="button" data-action="sys-reset-proxy" ${net.proxy_enabled ? "" : "disabled"}>关闭系统代理</button>
          <button class="btn btn-ghost btn-small" type="button" data-action="sys-flush-dns">刷新 DNS</button>
        </div>
      </div>
      ${sectionTitle("实时网络连接")}
      <div class="sys-list">${connsHtml}</div>`;
  } else {
    const m = pc.metrics();
    body = `
      <div class="sys-card">
        <div class="sys-head"><div class="sys-title">${esc(pc.owner || "用户")} 的电脑</div><div class="tags">${tagHTML("虚拟沙盒", "tag-cyan")}</div></div>
        <div class="code-line">系统：${esc(pc.os || "PC QUEST OS")} · C 盘可用空间：${(Math.round((pc.disk_free_mb || 0) / 102.4) / 10).toFixed(1)} GB<br>进程 ${m.alive_processes} 个 · 安全评分 ${Math.round(m.security)} · 数据完整性 ${Math.round(m.data_integrity)}%</div>
      </div>
      ${metricsGridHTML(m)}
      <div class="sys-card">
        <div class="sys-head"><div class="sys-title">磁盘与缓存</div></div>
        <div class="code-line">${esc(state.diskScan || "尚未执行磁盘扫描。")}</div>
        <div class="proc-row-actions">
          ${markClueButton(pc.disk_clue_id)}
          <button class="btn btn-ghost btn-small" type="button" data-action="sys-scan-disk">磁盘扫描</button>
          <button class="btn btn-ghost btn-small" type="button" data-action="sys-clean-cache">清理临时缓存</button>
        </div>
      </div>`;
  }
  return `
    <div class="btn-row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
      <div class="status-strip"><span class="pill"><span class="pill-label">C 盘</span><strong>${Math.round(((pc.disk_free_mb || 0) / (pc.disk_total_mb || 1)) * 100)}% 可用</strong></span></div>
      ${analyzeBtn}
    </div>
    ${!canAnalyze ? `<div class="hint-strip">🔒 ${esc(toolLockHint("startup_analyzer"))}</div>` : ""}
    ${pc.revealed ? `<div class="hint-strip">✓ 隐藏的进程、服务、启动项、任务与文件已揭示。</div>` : ""}
    ${sysTabsHTML()}
    ${body}`;
}

// ------------------------------------------------------------------ event log

function eventLogHTML() {
  const pc = state.session.pc;
  const normalizeLevel = (level) => {
    const s = String(level || "");
    if (/错误|error|严重|critical/i.test(s)) return "error";
    if (/警告|warn/i.test(s)) return "warning";
    return "info";
  };
  const labelOf = (kind) => (kind === "error" ? "错误" : kind === "warning" ? "警告" : "信息");
  const counts = { all: pc.logs.length, info: 0, warning: 0, error: 0 };
  for (const log of pc.logs) counts[normalizeLevel(log.level)] += 1;
  const filters = [
    ["all", "全部"],
    ["info", "信息"],
    ["warning", "警告"],
    ["error", "错误"],
  ];
  const logs = pc.logs.filter((log) => state.logFilter === "all" || normalizeLevel(log.level) === state.logFilter);
  const items = logs
    .map((log) => {
      const kind = normalizeLevel(log.level);
      return `<div class="log-line"><div class="log-time">${esc(log.time || log.timestamp || "—")}</div><div class="log-level ${kind}">${esc(labelOf(kind))}</div><div class="log-msg"><div>${esc(log.message || log.text || "")}</div><div class="log-source">来源：${esc(log.source || "系统")}</div>${log.clue_id ? `<div class="log-mark">${markClueButton(log.clue_id)}</div>` : ""}</div></div>`;
    })
    .join("");
  return `
    <div class="btn-row" style="margin-bottom:10px">
      ${filters
        .map(
          ([id, label]) =>
            `<button class="tab-btn ${state.logFilter === id ? "active" : ""}" type="button" data-action="log-filter" data-id="${id}">${label} ${counts[id]}</button>`,
        )
        .join("")}
    </div>
    <div class="log-list">${items || emptyStateHTML("📜", "没有符合筛选条件的日志。")}</div>`;
}

// ------------------------------------------------------------------ terminal

function terminalHTML() {
  const t = state.term;
  const lines = t.lines
    .map((line) => `<div class="term-line ${esc(line.cls || "")}">${esc(line.text || "")}</div>`)
    .join("");
  return `<div class="terminal">
    <div class="terminal-output" id="term-output">${lines}</div>
    <form class="terminal-form" id="term-form" autocomplete="off">
      <span class="term-prompt">${esc(t.dir)}&gt;</span>
      <input class="terminal-input" id="term-input" type="text" placeholder="输入 help 查看命令" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="终端命令">
    </form>
  </div>`;
}

function termPush(text, cls = "") {
  state.term.lines.push({ text, cls });
}

function runTerminalCommand(command) {
  const s = state.session;
  if (!s) return;
  const raw = String(command || "").trim();
  if (!raw) return;
  state.term.history.push(raw);
  state.term.histIndex = state.term.history.length;
  state.term.lines.push({ text: `${state.term.dir}> ${raw}`, cls: "cmd" });
  const parts = raw.split(/\s+/);
  const cmd = (parts[0] || "").toLowerCase();
  const arg = raw.replace(/^\S+\s*/, "").trim();
  const pc = s.pc;

  if (cmd === "help" || cmd === "?") {
    termPush(
      "可用命令：\n  help                 显示本帮助\n  dir [路径] / ls [路径] 列出目录中的文件\n  cd <目录>           切换当前目录\n  pwd                  显示当前目录\n  cat <文件> / type <文件> 读取文件内容（自动记录文件线索）\n  ps                   列出进程\n  ping <主机>          测试网络连通性\n  netstat              查看活动网络连接\n  scan                 扫描可疑进程、启动项、服务、任务与外联\n  restore <文件>       从备份恢复文件\n  clear / cls          清空终端",
      "dim",
    );
  } else if (cmd === "pwd") {
    termPush(state.term.dir);
  } else if (cmd === "cd") {
    const target = normalizePath(state.term.dir, arg || "/");
    const dirs = pc.directories();
    if (dirs.includes(target) || target === "/" || target === "C:/") {
      state.term.dir = target;
      termPush(`已切换到 ${target}`, "ok");
    } else {
      termPush(`找不到目录：${target}`, "err");
    }
  } else if (cmd === "dir" || cmd === "ls") {
    const target = normalizePath(state.term.dir, arg);
    if (!pc.directories().includes(target)) {
      termPush(`找不到目录：${target}`, "err");
    } else {
      const files = pc.files
        .filter((f) => fileDirName(f.path) === target)
        .filter((f) => pc.revealed || !f.hidden)
        .filter((f) => !f.deleted || f.backed_up);
      termPush(`目录 ${target} 的内容（${files.length} 个文件）：`);
      if (!files.length) termPush("  (空)", "dim");
      for (const f of files) {
        const flags = [];
        if (f.deleted) flags.push("已删除");
        if (f.deleted && f.backed_up) flags.push("有备份");
        if (f.hidden) flags.push("隐藏");
        termPush(`  ${f.deleted ? "[已删除] " : ""}${fileBaseName(f.path)}${flags.length ? "  [" + flags.join(",") + "]" : ""}`);
      }
    }
  } else if (cmd === "cat" || cmd === "type") {
    if (!arg) {
      termPush("用法：cat <文件路径>", "err");
    } else {
      const target = normalizePath(state.term.dir, arg);
      const f =
        pc.files.find((x) => x.path.toLowerCase() === target.toLowerCase()) ||
        pc.files.find((x) => fileBaseName(x.path).toLowerCase() === arg.toLowerCase());
      if (!f) {
        termPush(`找不到文件：${arg}`, "err");
      } else if (f.deleted && !f.backed_up) {
        termPush("文件已删除且没有备份，无法读取。", "err");
      } else if (f.hidden && !pc.revealed) {
        termPush("找不到文件。", "err");
      } else {
        termPush(`--- ${f.path} ---`, "dim");
        termPush(f.encrypted ? "🔒 此文件已被加密锁定，当前无法读取内容。" : f.content || "(空文件)");
        if (f.clue_id) {
          const { clue, added } = collectClue(f.clue_id, { renderNow: false, silent: true });
          if (clue && added) termPush(`[已记录线索] ${clue.title}`, "ok");
        }
      }
    }
  } else if (cmd === "ps") {
    const procs = pc.visibleProcesses().filter((p) => p.alive).sort((a, b) => (b.cpu || 0) - (a.cpu || 0));
    termPush(`PID      CPU    内存(MB)  进程`);
    for (const p of procs) {
      termPush(
        `${String(p.pid).padEnd(8)} ${String(Math.round(p.cpu || 0) + "%").padEnd(6)} ${String(Math.round(p.memory_mb || 0)).padEnd(9)} ${p.name}${p.suspicious ? " [可疑]" : ""}`,
        p.suspicious ? "warn" : "",
      );
    }
    termPush(`共 ${procs.length} 个进程。`, "dim");
  } else if (cmd === "ping") {
    const host = arg || "localhost";
    const conns = pc.runningConnections();
    const match = conns.find((c) => (c.remote || "").toLowerCase().includes(host.toLowerCase()) || (c.process || "").toLowerCase().includes(host.toLowerCase()));
    if (/^(localhost|127\.0\.0\.1)$/i.test(host)) {
      termPush(`正在 Ping ${host} [127.0.0.1] 具有 32 字节的数据:`);
      for (let i = 0; i < 3; i += 1) termPush("来自 127.0.0.1 的回复: 字节=32 时间<1ms TTL=128", "ok");
    } else if (match) {
      termPush(`正在 Ping ${match.remote} [${match.remote}] 具有 32 字节的数据:`);
      termPush(`来自 ${match.remote} 的回复: 字节=32 时间=${match.suspicious ? 287 : 24}ms TTL=54`, match.suspicious ? "warn" : "ok");
      termPush(`提示：${match.process} (PID ${match.pid}) 与该远端存在连接。`, "dim");
    } else {
      termPush(`正在 Ping ${host} ...`, "dim");
      termPush("请求超时。", "err");
    }
  } else if (cmd === "netstat") {
    const conns = pc.runningConnections();
    termPush("活动连接：");
    termPush("协议   本地地址                 远程地址                 端口   状态        进程(PID)");
    for (const c of conns) {
      termPush(
        `${String(c.protocol || "TCP").padEnd(6)} ${String(c.local || "").padEnd(24)} ${String(c.remote || "").padEnd(24)} ${String(c.port).padEnd(6)} ${String(c.state || "").padEnd(11)} ${c.process}(${c.pid})${c.suspicious ? " [异常]" : ""}`,
        c.suspicious ? "warn" : "",
      );
    }
    if (!conns.length) termPush("  (无活动连接)", "dim");
    const net = pc.network || {};
    termPush(`系统代理：${net.proxy_enabled ? net.proxy_server : "未启用"}`, net.proxy_enabled ? "warn" : "dim");
    termPush(`DNS：${(net.dns || []).join("、")}`, "dim");
  } else if (cmd === "scan") {
    s.scan_used = true;
    playSfx("clue_found");
    const findings = pc.scanFindings();
    termPush("开始安全扫描...", "dim");
    if (!findings.length) termPush("未发现明显可疑项。", "ok");
    else {
      for (const line of findings) termPush(`[!] ${line}`, "warn");
      termPush(`扫描完成：发现 ${findings.length} 条可疑项。请结合日志与文件进一步判断。`, "warn");
    }
  } else if (cmd === "restore") {
    if (!arg) termPush("用法：restore <文件路径>", "err");
    else {
      const target = normalizePath(state.term.dir, arg);
      const f = pc.files.find((x) => x.path === target || fileBaseName(x.path).toLowerCase() === arg.toLowerCase());
      if (!f) termPush(`找不到文件：${arg}`, "err");
      else {
        const [ok, msg] = pc.restoreFile(f.path);
        termPush(msg || (ok ? "文件已恢复。" : "无法恢复该文件。"), ok ? "ok" : "warn");
        if (ok) playSfx("repair_done");
      }
    }
  } else if (cmd === "clear" || cmd === "cls") {
    state.term.lines = [];
  } else if (cmd === "echo") {
    termPush(arg);
  } else {
    termPush(`未知命令：${parts[0]}。输入 help 查看可用命令。`, "err");
    playSfx("error_alert");
  }
  if (cmd !== "clear" && cmd !== "cls") {
    // Trim very long terminal scrollback to keep the DOM light.
    if (state.term.lines.length > 500) state.term.lines = state.term.lines.slice(-400);
  }
  renderDesktop();
  scrollTerminalToBottom();
}

function scrollTerminalToBottom() {
  if (state.activeApp !== "terminal") return;
  window.requestAnimationFrame(() => {
    const out = document.getElementById("term-output");
    if (out) out.scrollTop = out.scrollHeight;
    const input = document.getElementById("term-input");
    if (input) input.focus({ preventScroll: true });
  });
}

// ------------------------------------------------------------------ verify center

function verifyCenterHTML() {
  const s = state.session;
  const m = s.pc.metrics();
  const steps = [
    { label: "诊断成立", done: s.diagnosis_correct, detail: s.diagnosis_correct ? "主故障原因已确认" : "尚未确认诊断" },
    { label: "执行维修", done: s.repair_done, detail: s.last_repair ? `最近方案：${s.repair(s.last_repair)?.name || s.last_repair}` : "尚未执行维修方案" },
    { label: "修复后重启", done: s.reboot_after_repair, detail: s.reboot_count ? `已重启 ${s.reboot_count} 次` : "尚未重启" },
    { label: "健康自检通过", done: s.verification_passed, detail: `已执行自检 ${s.verification_runs} 次` },
  ];
  const stepHTML = steps
    .map(
      (st) =>
        `<div class="check-row ${st.done ? "pass" : "fail"}"><span class="check-mark">${st.done ? "✓" : "○"}</span><span class="check-label">${esc(st.label)}</span><span class="check-detail">${esc(st.detail)}</span></div>`,
    )
    .join("");
  let verifyChecks = "";
  const checks = (s.verification_result && s.verification_result.checks) || [];
  if (checks.length) {
    verifyChecks = `${sectionTitle("自检项目")}<div class="check-list">${checks
      .map(
        (ch) =>
          `<div class="check-row ${ch.passed ? "pass" : "fail"}"><span class="check-mark">${ch.passed ? "✓" : "✕"}</span><span class="check-label">${esc(ch.label || ch.type)}</span><span class="check-detail">${esc(ch.detail || "")}</span></div>`,
      )
      .join("")}</div>`;
  }
  const hint = !s.repair_done
    ? "先提交诊断并执行维修方案，然后重启虚拟电脑并完成健康自检。"
    : !s.reboot_after_repair
      ? "维修已完成。请重启虚拟电脑，让变更生效后再执行健康自检。"
      : !s.verification_passed
        ? "重启已完成，可以执行健康自检。"
        : "所有自检项目均已通过，可以提交结算。";
  const canVerify = s.repair_done && s.reboot_after_repair && !s.verification_passed && !state.rebooting;
  return `
    <div class="hint-strip">${esc(hint)}</div>
    <div class="check-list">${stepHTML}</div>
    ${feedbackHTML(state.feedback.verification)}
    <div class="btn-row" style="margin:10px 0">
      <button class="btn btn-soft btn-small" type="button" data-action="verify-reboot" ${state.rebooting ? "disabled" : ""}>${state.rebooting ? "重启中…" : "重启虚拟电脑"}</button>
      <button class="btn btn-primary btn-small" type="button" data-action="verify-run" ${canVerify ? "" : "disabled"}>执行健康自检</button>
      <button class="btn ${s.verification_passed ? "btn-primary" : "btn-ghost"} btn-small" type="button" data-action="verify-settle" ${s.verification_passed ? "" : "disabled"}>提交结算</button>
    </div>
    ${verifyChecks}
    ${sectionTitle("系统指标")}
    ${metricsGridHTML(m)}`;
}

// ------------------------------------------------------------------ side panels

function sidePanelsHTML() {
  const s = state.session;
  const tabs = [
    ["clues", "线索"],
    ["diagnosis", "诊断"],
    ["repair", "维修"],
  ];
  let body = "";
  if (state.panelTab === "diagnosis") body = diagnosisPanelHTML();
  else if (state.panelTab === "repair") body = workOrderPanelHTML();
  else body = cluesPanelHTML();
  return `<div class="side-panels">
    <div class="panel-tabs">${tabs
      .map(
        ([id, label]) =>
          `<button class="panel-tab ${state.panelTab === id ? "active" : ""}" type="button" data-action="panel-tab" data-id="${id}">${label}</button>`,
      )
      .join("")}</div>
    <div class="panel-body">${body}</div>
  </div>`;
}

function cluesPanelHTML() {
  const s = state.session;
  const [got, total] = s.keyClueCount();
  const clues = s.collectedClueObjects();
  const cards = clues
    .map(
      (c) => `<div class="clue-card ${c.is_key !== false ? "key" : ""}">
        <div class="clue-head"><div class="clue-title">${esc(c.title || c.id)}</div><div class="tags">${c.is_key !== false ? tagHTML("关键", "tag-amber") : tagHTML("参考", "tag-cyan")}</div></div>
        <div class="clue-source">来源：${esc(c.source || "现场调查")}</div>
        <div class="clue-text">${esc(c.text || "")}</div>
        <div class="tags" style="margin-top:6px">${(c.tags || []).map((t) => tagHTML(t, "tag-cyan")).join("")}</div>
      </div>`,
    )
    .join("");
  return `
    <div class="status-strip" style="margin-bottom:10px">
      <span class="pill"><span class="pill-label">关键线索</span><strong>${got} / ${total}</strong></span>
      <span class="pill"><span class="pill-label">已记录</span><strong>${s.collectedClues.length} / ${s.totalClueCount()}</strong></span>
    </div>
    ${cards || emptyStateHTML("🧩", "还没有记录线索。在应用里查看可疑条目并点击“标记线索”，它们会出现在这里。")}
    <div class="status-strip" style="margin-top:10px">
      <span class="pill ${s.diagnosis_correct ? "" : ""}"><span class="pill-label">诊断</span>${s.diagnosis_correct ? "✓" : "…"}</span>
      <span class="pill"><span class="pill-label">维修</span>${s.repair_done ? "✓" : "…"}</span>
      <span class="pill"><span class="pill-label">验证</span>${s.verification_passed ? "✓" : "…"}</span>
    </div>`;
}

function diagnosisPanelHTML() {
  const s = state.session;
  const c = state.caseData;
  if (s.diagnosis_correct) {
    const cause = s.cause(s.diagnosis_cause);
    return `
      <div class="status-strip" style="margin-bottom:10px">
        <span class="pill"><span class="pill-label">诊断尝试</span><strong>${s.diagnosis_attempts}</strong></span>
        <span class="pill"><span class="pill-label">误诊</span><strong>${s.wrong_diagnoses}</strong></span>
      </div>
      <div class="feedback ok"><div>✓ 诊断已确认：${esc(cause?.label || s.diagnosis_cause || "—")}</div>${cause?.description ? `<div style="margin-top:6px">${esc(cause.description)}</div>` : ""}<div style="margin-top:6px">诊断证据：${s.diagnosis_evidence.length ? esc(s.diagnosis_evidence.map((id) => s.clue(id)?.title || id).join("、")) : "（未单独提交证据字段）"}</div></div>
      <div class="hint-strip" style="margin-top:10px">诊断已成立，请在“维修”页选择并执行维修方案。</div>`;
  }
  const causes = c.causes || [];
  const clues = s.collectedClueObjects();
  const causeRadios = causes
    .map(
      (cause) => `<label class="radio-card ${state.diagCause === cause.id ? "selected" : ""}"><input type="radio" name="diag-cause" value="${esc(cause.id)}" ${state.diagCause === cause.id ? "checked" : ""}><span class="radio-card-body"><span class="radio-card-title">${esc(cause.label || cause.id)}</span>${cause.description ? `<span class="radio-card-desc">${esc(cause.description)}</span>` : ""}</span></label>`,
    )
    .join("");
  const evidenceItems = clues
    .map(
      (clue) => `<label class="check-item"><input type="checkbox" name="diag-evidence" value="${esc(clue.id)}" ${state.diagEvidence.has(clue.id) ? "checked" : ""}><span><strong>${esc(clue.title || clue.id)}</strong>${clue.is_key !== false ? " <span class=\"tag tag-amber\">关键</span>" : ""}<br><span class="muted">${esc(clue.source || "")}</span></span></label>`,
    )
    .join("");
  return `
    <div class="status-strip" style="margin-bottom:10px">
      <span class="pill"><span class="pill-label">诊断尝试</span><strong>${s.diagnosis_attempts}</strong></span>
      <span class="pill"><span class="pill-label">误诊</span><strong>${s.wrong_diagnoses}</strong></span>
    </div>
    ${sectionTitle("故障主因")}
    ${causeRadios ? `<div class="radio-list">${causeRadios}</div>` : emptyStateHTML("🩺", "本案没有可诊断的故障原因。")}
    ${sectionTitle("支撑证据（只显示已收集的线索）")}
    ${evidenceItems ? `<div class="evidence-grid">${evidenceItems}</div>` : emptyStateHTML("🔍", "还没有收集到线索。请先到应用里调查并标记。")}
    <div style="margin-top:10px">${feedbackHTML(state.feedback.diagnosis)}</div>
    <button class="btn btn-primary btn-block" style="margin-top:10px" type="button" data-action="diag-submit">提交诊断</button>`;
}

function workOrderPanelHTML() {
  const s = state.session;
  const c = state.caseData;
  if (!s.diagnosis_correct) {
    return emptyStateHTML("🛠️", "诊断被采纳后才能制定并执行维修方案。请先到“诊断”页提交主因与证据。");
  }
  const coins = availableCoins();
  const repairs = c.repairs || [];
  const cards = repairs
    .map((rep) => {
      const cost = parseInt(rep.cost_coins || 0, 10) || 0;
      const missing = (rep.requires_tools || []).filter((t) => !s.unlockedTools.has(t));
      const missingEvidence = (rep.required_evidence || []).filter((id) => !s.isClueCollected(id));
      const selected = state.selectedRepair === rep.id;
      const disabled = s.verification_passed || missing.length > 0 || missingEvidence.length > 0;
      return `<button class="repair-card ${selected ? "selected" : ""}" type="button" data-action="repair-select" data-id="${esc(rep.id)}" ${disabled ? "disabled" : ""}>
        <div class="repair-title-row"><span class="repair-title">${esc(rep.name || rep.id)}</span><span class="repair-cost">${rep.risky ? "⚠ " : ""}${cost} 金币</span></div>
        ${rep.description ? `<div class="repair-desc">${esc(rep.description)}</div>` : ""}
        <div class="repair-meta">${esc(rep.category || "方案")} · 数据保留 ${esc(rep.data_retention ?? "—")} · 彻底性 ${esc(rep.thoroughness ?? "—")}${rep.duration_sec ? ` · 耗时 ${rep.duration_sec} 秒` : ""}</div>
        ${rep.risky ? `<div class="feedback warn" style="margin-top:6px">⚠ 高风险方案：可能导致数据丢失或系统不稳定。</div>` : ""}
        ${rep.warning ? `<div class="repair-desc">提示：${esc(rep.warning)}</div>` : ""}
        ${missing.length ? `<div class="repair-meta" style="color:var(--red)">需要工具：${esc(missing.map(toolName).join("、"))}（尚未解锁）</div>` : ""}
        ${missingEvidence.length ? `<div class="repair-meta" style="color:var(--amber)">需先收集：${esc(missingEvidence.map((id) => s.clue(id)?.title || id).join("、"))}</div>` : ""}
      </button>`;
    })
    .join("");
  const chosen = state.selectedRepair ? s.repair(state.selectedRepair) : null;
  const chosenMissingEvidence = chosen ? (chosen.required_evidence || []).some((id) => !s.isClueCollected(id)) : false;
  const chosenMissingTools = chosen ? !s.repairToolOk(chosen) : false;
  const executeDisabled = !chosen || s.verification_passed || chosenMissingEvidence || chosenMissingTools;
  const history = (s.repair_history || []).map((id) => s.repair(id)?.name || id);
  let choices = "";
  if (c.choices && c.choices.length) {
    choices = `${sectionTitle("案情抉择")}${c.choices
      .map((ch) => {
        const chosenId = s.choices[ch.id];
        const options = ch.options || [];
        if (chosenId) {
          const opt = options.find((o) => o.id === chosenId);
          return `<div class="choice-card"><div class="choice-question">${esc(ch.prompt || ch.title || "")}</div><div class="feedback ${opt && opt.good === false ? "warn" : "ok"}">已选择：${esc(opt?.label || chosenId)}<div style="margin-top:4px">${esc(opt?.reply || "")}</div></div></div>`;
        }
        return `<div class="choice-card"><div class="choice-question">${esc(ch.prompt || ch.title || "")}</div>${options
          .map(
            (opt) =>
              `<button class="choice-option" type="button" data-action="choice-select" data-id="${esc(ch.id)}" data-opt="${esc(opt.id)}">${esc(opt.label || opt.id)}</button>`,
          )
          .join("")}</div>`;
      })
      .join("")}`;
  }
  return `
    <div class="status-strip" style="margin-bottom:10px">
      <span class="pill"><span class="pill-label">可用金币</span><strong>${coins}</strong></span>
      <span class="pill"><span class="pill-label">已花费</span><strong>${s.coins_spent}</strong></span>
      <span class="pill"><span class="pill-label">维修次数</span><strong>${s.repair_attempts}</strong></span>
    </div>
    ${sectionTitle("维修方案")}
    ${s.verification_passed ? `<div class="feedback ok">系统自检已全部通过。可以提交结算（或继续探索其他方案）。</div>` : ""}
    ${repairs.length ? cards : emptyStateHTML("🛠️", "本案没有维修方案。")}
    <div style="margin-top:8px">${feedbackHTML(state.feedback.repair)}</div>
    ${chosen ? `<div class="hint-strip" style="margin-top:8px">已选择：${esc(chosen.name || chosen.id)}（${parseInt(chosen.cost_coins || 0, 10) || 0} 金币）</div>` : `<div class="hint-strip" style="margin-top:8px">选择一个维修方案后，再点击下方按钮执行。</div>`}
    <button class="btn btn-primary btn-block" style="margin-top:8px" type="button" data-action="repair-execute" ${executeDisabled ? "disabled" : ""}>执行所选维修方案</button>
    ${history.length ? `<div class="hint-strip" style="margin-top:8px">已执行过的方案：${esc(history.join("、"))}</div>` : ""}
    ${choices}`;
}

// ------------------------------------------------------------------ settlement

function settlementHTML() {
  const info = state.settlement;
  if (!info) return menuHTML();
  const { settlement, record, caseData, coinsBefore, coinsAfter, spent } = info;
  const breakdownRows = (settlement.breakdown || []).map((row) => {
    const delta = Number(row.delta || row.points || 0);
    return `<div class="breakdown-row"><div><div class="breakdown-label">${esc(row.label || row.name || "")}</div>${row.detail ? `<div class="breakdown-detail">${esc(row.detail)}</div>` : ""}</div><div class="breakdown-delta ${delta < 0 ? "neg" : ""}">${delta > 0 ? "+" : ""}${delta}</div></div>`;
  });
  const stars = Math.max(0, Math.min(3, settlement.stars || 0));
  const starHtml = [0, 1, 2].map((i) => `<span class="${i < stars ? "on" : "off"}">${i < stars ? "★" : "☆"}</span>`).join("");
  const score = Math.round(settlement.score || 0);
  const next = nextCaseAfter(caseData.id, state.cases, state.save, state.initialTools);
  const coinsGain = record?.coins ?? 0;
  const xpGain = record?.xp ?? 0;
  const levelAfter = record?.levelAfter ?? state.save.player.level;
  const newTools = (record?.unlockedTools || []).map(toolName);
  const learning = caseData.catalog?.learning || {};
  const lessonPoints = (learning.key_points || []).map((point) => `<li>${esc(point)}</li>`).join("");
  const wrongActions = (caseData.catalog?.wrong_actions || []).map((item) => `<li><strong>${esc(item.name || item.id || "操作提醒")}</strong>${item.feedback ? `：${esc(item.feedback)}` : ""}</li>`).join("");
  const realWorldNote = learning.real_world_note ? `<p class="catalog-real-world-note">${esc(learning.real_world_note)}</p>` : "";
  const lessonReview = caseData.catalog ? `<section class="catalog-lesson-review"><h2>维修知识复盘</h2>${lessonPoints ? `<ul>${lessonPoints}</ul>` : ""}${wrongActions ? `<h3>操作提醒</h3><ul>${wrongActions}</ul>` : ""}${realWorldNote}</section>` : "";
  return `<div class="screen sub-screen"><div class="settle-wrap"><div class="settle-card">
    <div class="eyebrow">${esc(caseData.code || caseData.id)} · 案件结算</div>
    <div class="settle-stars">${starHtml}</div>
    <div class="settle-score"><small>总分</small> ${score}</div>
    <div class="settle-comment">${esc(settlement.comment || (stars >= 3 ? "无懈可击的排查：证据链、维修方案与验证流程全部到位。" : "案件已解决。复盘失误记录，下一次可以拿到更高评价。"))}</div>
    <div class="settle-grid">
      <div class="panel"><div class="panel-pad">
        ${sectionTitle("评分明细")}
        <div class="breakdown-list">${breakdownRows || `<div class="muted">本关评分：${score}</div>`}</div>
        <div class="breakdown-row" style="border-top:1px solid var(--line);margin-top:6px"><div class="breakdown-label">最终得分</div><div class="breakdown-delta">${score}</div></div>
      </div></div>
      <div class="reward-side">
        <div class="panel"><div class="panel-pad">
          ${sectionTitle("本关奖励")}
          <div class="kv-list">
            <div class="kv-row"><span class="k">通关金币</span><span class="v">+${coinsGain} · 当前 ${coinsAfter}</span></div>
            <div class="kv-row"><span class="k">维修花费</span><span class="v">-${spent}</span></div>
            <div class="kv-row"><span class="k">经验值</span><span class="v">+${xpGain}</span></div>
            <div class="kv-row"><span class="k">调查员等级</span><span class="v">${levelAfter} · ${esc(levelTitle(levelAfter))}</span></div>
          </div>
          ${record?.levelsGained > 0 ? `<div class="feedback ok">升级！你已晋升为 ${esc(levelTitle(record.level))}。</div>` : ""}
          ${newTools.length ? `<div class="hint-strip" style="margin-top:8px">🔓 解锁工具：${esc(newTools.join("、"))}</div>` : ""}
          ${record?.badge ? `<div class="feedback ok" style="margin-top:8px">获得称号：${esc(record.badge)}</div>` : ""}
          <div class="hint-strip" style="margin-top:8px">金币结算：${coinsBefore} − ${spent}（维修花费） + ${coinsGain}（通关奖励） = ${coinsAfter}</div>
        </div></div>
        <div class="settle-actions">
          ${next ? `<button class="btn btn-primary btn-block" type="button" data-action="settle-next" data-id="${esc(next.id)}">下一关卡：${esc(next.title)}</button>` : `<button class="btn btn-primary btn-block" type="button" data-action="settle-cases">查看关卡档案</button>`}
          <button class="btn btn-ghost btn-block" type="button" data-action="settle-replay" data-id="${esc(caseData.id)}">重玩本案</button>
          <button class="btn btn-ghost btn-block" type="button" data-action="settle-cases">返回关卡档案</button>
        </div>
      </div>
      ${lessonReview}
    </div>
  </div></div></div>`;
}

// ------------------------------------------------------------------ actions

function collectClue(clueId, { renderNow = true, silent = false } = {}) {
  const s = state.session;
  if (!s || !clueId) return { clue: null, added: false };
  const { clue, added } = s.markClue(clueId);
  if (!clue) {
    if (!silent) toast("未找到该线索", "warn");
    return { clue, added: false };
  }
  if (added) {
    playSfx("clue_found");
    if (!silent) toast(`已记录线索：${clue.title}`, "success");
  } else if (!silent) {
    toast("这条线索已经记录过了", "info");
  }
  if (renderNow && state.screen === "desktop") render();
  return { clue, added };
}

async function handleAction(action, el) {
  const id = el.dataset.id;
  const opt = el.dataset.opt;
  const s = state.session;

  if (action === "menu-continue") return continueGame();
  if (action === "menu-cases") {
    state.screen = "cases";
    render();
    return;
  }
  if (action === "menu-help") return openHelp();
  if (action === "menu-settings" || action === "open-settings") return openSettings();
  if (action === "menu-reset") return resetGameSave();
  if (action === "back-menu") {
    state.screen = "menu";
    render();
    return;
  }
  if (action === "back-cases") {
    state.screen = "cases";
    render();
    return;
  }
  if (action === 'focus-map') {
    document.querySelector('.atlas-place[aria-pressed="true"]')?.focus({preventScroll:true});
    window.scrollTo(0,0);
    return;
  }
  if (action === 'select-region') {
    if (!regionById(id)) return;
    state.selectedRegionId = id;
    const places = document.querySelectorAll('.atlas-place');
    places.forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.id===id)));
    const selected = WORLD_REGIONS.findIndex(r=>r.id===id);
    const cleared = state.cases.filter(c=>state.save.progress.cases[c.id]?.cleared).length;
    const view = regionView(WORLD_REGIONS[selected],cleared,state.cases.length);
    const detail = document.getElementById('region-description');
    detail.outerHTML = worldDetailHTML(view,selected);
    const next = document.getElementById('region-description');
    if (window.matchMedia('(max-width: 900px)').matches) {
      next.focus({preventScroll:true});
      next.scrollIntoView({block:'nearest'});
    } else {
      next.closest('.logbook').scrollTop=0;
    }
    return;
  }
  if (action === "coming-soon") {
    toast("终极维修试炼正在铸造中，敬请期待", "info");
    return;
  }
  if (action === "select-case") {
    const c = caseById(id);
    if (!c) return;
    const [unlocked] = isCaseUnlocked(c, state.save, state.initialTools);
    if (!unlocked) {
      toast("该案件尚未解锁", "warn");
      return;
    }
    state.selectedCaseId = c.id;
    state.caseData = c;
    state.selectedRegionId = (regionForCase(c.id) || {}).id || state.selectedRegionId;
    state.screen = "briefing";
    render();
    return;
  }
  if (action === "start-case") {
    startCase(id || state.selectedCaseId);
    return;
  }
  // Settlement navigation remains available after finalizeCase ends the session.
  if (action === "settle-next" || action === "settle-replay") {
    startCase(id);
    return;
  }
  if (action === "settle-cases") {
    state.screen = "cases";
    render();
    return;
  }
  if (action === "reload-page") {
    window.location.reload();
    return;
  }
  if (action === "desktop-back") return confirmLeaveCase();
  if (action === "panel-tab") {
    state.panelTab = id;
    render();
    return;
  }
  if (action === "mobile-view") {
    if (id === "desktop") {
      state.mobileView = "desktop";
    } else {
      state.mobileView = "panel";
      state.panelTab = id;
    }
    setActiveMobileViewAttr();
    render();
    return;
  }
  if (!s) return;
  if (action === "mark-clue") {
    collectClue(id);
    return;
  }
  if (action === "app-open") {
    if (!isAppUnlocked(id)) {
      toast("该应用尚未解锁：" + toolLockHint(id), "warn");
      return;
    }
    state.activeApp = id;
    playSfx("window_open");
    render();
    if (id === "terminal") scrollTerminalToBottom();
    return;
  }
  if (action === "app-close") {
    playSfx("window_close");
    state.activeApp = null;
    render();
    return;
  }
  if (action === "task-analyze" || action === "sys-analyze") {
    if (!toolsUnlocked("startup_analyzer")) {
      toast("启动项深度分析尚未解锁：" + toolLockHint("startup_analyzer"), "warn");
      return;
    }
    s.pc.revealHidden();
    playSfx("clue_found");
    toast("深度分析完成：隐藏的进程、服务、启动项、计划任务与文件已揭示", "success");
    render();
    return;
  }
  if (action === "kill-process") {
    const pid = Number(id);
    const proc = s.pc.processes.find((p) => p.pid === pid);
    if (!proc) return;
    const ok = await confirmDialog({
      title: "结束进程",
      bodyHtml: `<p>确定要结束 <strong>${esc(proc.name)}</strong>（PID ${proc.pid}）吗？</p>${proc.protected ? `<p class="muted">该进程受系统保护，结束后可能自动恢复。</p>` : ""}`,
      confirmLabel: "结束进程",
      danger: true,
    });
    if (!ok) return;
    const [done, msg] = s.pc.endProcess(pid);
    if (done) {
      playSfx("repair_done");
      toast(msg || "进程已结束", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "无法结束该进程", "warn");
    }
    render();
    return;
  }
  if (action === "file-select") {
    state.fileSelected = id;
    render();
    return;
  }
  if (action === "file-backup" || action === "file-delete" || action === "file-restore") {
    const f = s.pc.findFile(id);
    if (!f) return;
    if (action === "file-delete") {
      const ok = await confirmDialog({
        title: "删除文件",
        bodyHtml: `<p>确定要删除 <strong>${esc(fileBaseName(f.path))}</strong> 吗？</p>${f.critical ? `<p class="muted">这是一个关键客户文件，删除前请确认已有备份。</p>` : ""}${f.encrypted ? `<p class="muted">该文件当前处于加密锁定状态。</p>` : ""}`,
        confirmLabel: "删除文件",
        danger: true,
      });
      if (!ok) return;
    }
    let res;
    if (action === "file-backup") res = s.pc.backupFile(id);
    else if (action === "file-delete") res = s.pc.deleteFile(id);
    else res = s.pc.restoreFile(id);
    const [done, msg] = res;
    if (done) {
      playSfx("repair_done");
      toast(msg || "操作完成", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "操作失败", "warn");
    }
    render();
    return;
  }
  if (action === "sys-tab") {
    state.sysTab = id;
    render();
    return;
  }
  if (action === "sys-disable-startup") {
    const item = (s.pc.startup || []).find((x) => x.id === id);
    if (!item) return;
    const ok = await confirmDialog({
      title: "禁用启动项",
      bodyHtml: `<p>确定要禁用启动项 <strong>${esc(item.name)}</strong> 吗？</p><p class="muted">${esc(item.command || "")}</p>`,
      confirmLabel: "禁用启动项",
      danger: item.suspicious,
    });
    if (!ok) return;
    const [done, msg] = s.pc.disableStartup(id);
    if (done) {
      playSfx("repair_done");
      toast(msg || "启动项已禁用", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "无法禁用该启动项", "warn");
    }
    render();
    return;
  }
  if (action === "sys-stop-service") {
    const svc = (s.pc.services || []).find((x) => x.name === id);
    if (!svc) return;
    const ok = await confirmDialog({
      title: "停止服务",
      bodyHtml: `<p>确定要停止服务 <strong>${esc(svc.display_name || svc.name)}</strong> 吗？</p><p class="muted">${esc(svc.binary_path || "")}</p>`,
      confirmLabel: "停止服务",
      danger: svc.suspicious,
    });
    if (!ok) return;
    const [done, msg] = s.pc.disableService(id);
    if (done) {
      playSfx("repair_done");
      toast(msg || "服务已停止", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "无法停止该服务", "warn");
    }
    render();
    return;
  }
  if (action === "sys-delete-task") {
    const task = (s.pc.scheduled_tasks || []).find((x) => x.id === id);
    if (!task) return;
    const ok = await confirmDialog({
      title: "移除计划任务",
      bodyHtml: `<p>确定要移除计划任务 <strong>${esc(task.name)}</strong> 吗？</p><p class="muted">${esc(task.action || "")}</p>`,
      confirmLabel: "移除计划任务",
      danger: task.suspicious,
    });
    if (!ok) return;
    const [done, msg] = s.pc.deleteTask(id);
    if (done) {
      playSfx("repair_done");
      toast(msg || "计划任务已移除", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "无法移除计划任务", "warn");
    }
    render();
    return;
  }
  if (action === "sys-reset-proxy") {
    const [done, msg] = s.pc.resetProxy();
    if (done) {
      playSfx("repair_done");
      toast(msg || "系统代理已关闭", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "操作失败", "warn");
    }
    render();
    return;
  }
  if (action === "sys-flush-dns") {
    const [done, msg] = s.pc.flushDns();
    if (done) {
      playSfx("repair_done");
      toast(msg || "DNS 已恢复", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "DNS 刷新失败", "warn");
    }
    render();
    return;
  }
  if (action === "sys-clean-cache") {
    const ok = await confirmDialog({
      title: "清理临时缓存",
      bodyHtml: "<p>确定要清理虚拟系统中的临时缓存吗？这会释放磁盘空间，但可能删除部分临时文件。</p>",
      confirmLabel: "清理缓存",
    });
    if (!ok) return;
    const [done, msg] = s.pc.cleanCache();
    if (done) {
      playSfx("repair_done");
      toast(msg || "缓存已清理", "success");
    } else {
      playSfx("error_alert");
      toast(msg || "缓存清理失败", "warn");
    }
    render();
    return;
  }
  if (action === "sys-scan-disk") {
    const diskClue = s.pc.disk_clue_id ? s.clue(s.pc.disk_clue_id) : null;
    if (diskClue) {
      state.diskScan = diskClue.text || diskClue.title || "磁盘扫描完成。";
      playSfx("clue_found");
      toast("磁盘扫描完成，发现可疑占用：" + (diskClue.title || "请查看扫描结果"), "success");
    } else {
      state.diskScan = `磁盘扫描完成：C 盘已用 ${Math.round(s.pc.disk_usage_percent)}%，临时缓存占用约 ${(s.pc.cache_mb / 1024).toFixed(1)} GB。`;
      playSfx("ui_click");
      toast("磁盘扫描完成", "info");
    }
    render();
    return;
  }
  if (action === "log-filter") {
    state.logFilter = id;
    render();
    return;
  }
  if (action === "diag-submit") {
    if (s.diagnosis_correct) return;
    const causeId = state.diagCause;
    if (!causeId) {
      toast("请先选择一个主故障原因", "warn");
      return;
    }
    const evidence = [...state.diagEvidence].filter((cid) => s.isClueCollected(cid));
    const res = s.submitDiagnosis(causeId, evidence);
    if (res.ok) {
      state.feedback.diagnosis = { kind: "ok", text: res.message };
      playSfx("diagnosis_ok");
      toast(res.message, "success");
      state.panelTab = "repair";
    } else {
      state.feedback.diagnosis = { kind: "bad", text: res.message };
      playSfx("diagnosis_wrong");
      toast(res.message, "warn");
    }
    render();
    return;
  }
  if (action === "repair-select") {
    if (s.verification_passed) return;
    state.selectedRepair = state.selectedRepair === id ? null : id;
    render();
    return;
  }
  if (action === "repair-execute") {
    if (!state.selectedRepair) {
      toast("请先选择一个维修方案", "warn");
      return;
    }
    if (s.verification_passed) {
      toast("系统自检已通过，无需继续维修", "info");
      return;
    }
    const res = s.executeRepair(state.selectedRepair, availableCoins());
    if (res.ok) {
      playSfx("repair_start");
      window.setTimeout(() => {
        if (state.session === s) playSfx("repair_done");
      }, 450);
      state.feedback.repair = { kind: "ok", text: res.message, steps: res.steps || [] };
      state.feedback.verification = null;
      toast(res.message, "success");
      state.selectedRepair = null;
    } else {
      playSfx("error_alert");
      state.feedback.repair = { kind: "bad", text: res.message };
      toast(res.message, "warn");
    }
    render();
    return;
  }
  if (action === "choice-select") {
    if (!s.diagnosis_correct) return;
    const res = s.chooseOption(id, opt);
    if (res.ok) {
      playSfx("ui_click");
      toast(res.message, res.option?.good === false ? "warn" : "success");
      render();
    } else {
      toast(res.message, "warn");
    }
    return;
  }
  if (action === "verify-reboot") {
    if (state.rebooting) return;
    state.rebooting = true;
    playSfx("reboot_down");
    state.feedback.verification = null;
    render();
    const current = s;
    window.setTimeout(() => {
      if (state.session !== current) return;
      const info = current.reboot();
      state.rebooting = false;
      playSfx("reboot_up");
      const bits = [];
      if (info?.spawned?.length) bits.push(`被重启复活的异常项：${info.spawned.join("、")}`);
      if (info?.encrypted?.length) bits.push(`被加密的文件：${info.encrypted.join("、")}`);
      if (info?.message) bits.push(info.message);
      if (!bits.length) bits.push("虚拟电脑已重启。");
      toast(bits.join("；"), info?.spawned?.length || info?.encrypted?.length ? "warn" : "success", 4200);
      render();
    }, 850);
    return;
  }
  if (action === "verify-run") {
    const res = s.runVerification();
    if (res.passed) {
      playSfx("verify_pass");
      state.feedback.verification = { kind: "ok", text: res.message };
      toast(res.message, "success");
    } else {
      playSfx("verify_fail");
      state.feedback.verification = { kind: "bad", text: res.message };
      toast(res.message, "warn");
    }
    render();
    return;
  }
  if (action === "verify-settle") {
    finalizeCase();
    return;
  }
}

// ------------------------------------------------------------------ rendering

function setActiveMobileViewAttr() {
  document.body.dataset.mobileView = state.mobileView;
  document.body.classList.toggle("in-desktop", state.screen === "desktop");
}

function render() {
  stopClock();
  let html = "";
  if (state.loading) {
    html = `<div class="screen sub-screen"><div class="sub-wrap"><div class="panel panel-pad"><div class="eyebrow">PC QUEST</div><h2>正在加载案件档案...</h2><p class="muted">正在读取本地案件数据与工具配置。</p></div></div></div>`;
  } else if (state.error) {
    html = `<div class="screen sub-screen"><div class="sub-wrap"><div class="panel panel-pad"><div class="eyebrow">加载失败</div><h2>无法打开 PC QUEST</h2><p>${esc(state.error)}</p><button class="btn btn-primary" type="button" data-action="reload-page">重新加载</button></div></div></div>`;
  } else if (state.screen === "menu") {
    html = menuHTML();
  } else if (state.screen === "cases") {
    html = casesHTML();
  } else if (state.screen === "briefing") {
    html = briefingHTML();
  } else if (state.screen === "desktop") {
    html = desktopHTML();
  } else if (state.screen === "settlement") {
    html = settlementHTML();
  } else {
    html = menuHTML();
  }
  if (screenEl.dataset.screen !== state.screen) window.scrollTo(0,0);
  screenEl.dataset.screen = state.screen;
  screenEl.innerHTML = html;
  setActiveMobileViewAttr();
  if (state.screen === "desktop") {
    startClock();
    if (state.activeApp === "terminal") scrollTerminalToBottom();
  }
  if (state.screen === "desktop") {
    if (state.mobileView === "panel") setAmbient("ambient_desktop");
  } else if (state.screen === "menu" || state.screen === "cases" || state.screen === "briefing" || state.screen === "settlement") {
    setAmbient("ambient_lobby");
  }
}

function startClock() {
  stopClock();
  if (!state.session) return;
  state.clockTimer = window.setInterval(() => {
    const el = document.getElementById("case-clock");
    if (el && state.session) el.textContent = fmtTime(state.session.elapsedSeconds());
  }, 1000);
}

function stopClock() {
  if (state.clockTimer !== null) {
    window.clearInterval(state.clockTimer);
    state.clockTimer = null;
  }
}

// ------------------------------------------------------------------ events

screenEl.addEventListener("click", async (event) => {
  const el = event.target.closest("[data-action]");
  if (!el || el.disabled) return;
  if (audio) audio.unlock();
  const action = el.dataset.action;
  if (action && action !== "mark-clue") playSfx("ui_click");
  try {
    await handleAction(action, el);
  } catch (err) {
    console.error("操作失败", err);
    toast("操作出现异常，请重试", "warn");
  }
});

screenEl.addEventListener("change", (event) => {
  const el = event.target;
  if (!el) return;
  if (el.name === "diag-cause") {
    state.diagCause = el.value;
    screenEl.querySelectorAll('input[name="diag-cause"]').forEach((radio) => {
      const card = radio.closest(".radio-card");
      if (card) card.classList.toggle("selected", radio.checked);
    });
    return;
  }
  if (el.name === "diag-evidence") {
    if (el.checked) state.diagEvidence.add(el.value);
    else state.diagEvidence.delete(el.value);
    return;
  }
  if (!el.id) return;
  if (el.id === "file-dir") {
    state.fileDir = el.value;
    state.fileSelected = null;
    render();
    return;
  }
});

screenEl.addEventListener("submit", (event) => {
  if (event.target && event.target.id === "term-form") {
    event.preventDefault();
    const input = event.target.querySelector("#term-input");
    if (!input) return;
    const command = input.value;
    input.value = "";
    if (audio) audio.unlock();
    playSfx("terminal_key");
    runTerminalCommand(command);
  }
});

document.addEventListener("keydown", (event) => {
  const input = event.target;
  if (!input || !input.classList || !input.classList.contains("terminal-input")) return;
  if (!state.session) return;
  if (event.key === "ArrowUp") {
    event.preventDefault();
    const h = state.term.history;
    if (!h.length) return;
    state.term.histIndex = Math.max(0, Math.min(h.length - 1, state.term.histIndex - 1));
    input.value = h[state.term.histIndex] || "";
    window.setTimeout(() => input.setSelectionRange(input.value.length, input.value.length), 0);
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    const h = state.term.history;
    if (state.term.histIndex < h.length - 1) {
      state.term.histIndex += 1;
      input.value = h[state.term.histIndex] || "";
    } else {
      state.term.histIndex = h.length;
      input.value = "";
    }
    window.setTimeout(() => input.setSelectionRange(input.value.length, input.value.length), 0);
  }
});

// Show a small hover cue sound on desktop icons and buttons without fighting clicks.
screenEl.addEventListener("pointerover", (event) => {
  const el = event.target.closest(".app-icon, .btn, .menu-btn");
  if (!el || el.disabled) return;
  if (!el.dataset.hoverSfx) {
    el.dataset.hoverSfx = "1";
    if (audio) audio.unlock();
    playSfx("ui_hover");
  }
});

window.addEventListener("beforeunload", () => {
  if (state.session && state.save && state.save.progress) {
    state.save.progress.current_case = state.caseData ? state.caseData.id : null;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state.save));
    } catch (err) {
      /* ignore */
    }
  }
});

// ------------------------------------------------------------------ boot

async function boot() {
  render();
  if (location.protocol !== "file:" && "serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("./sw.js");
    } catch (err) {
      console.warn("Service Worker 注册失败", err);
    }
  }
  try {
    const loadData = async (name) => {
      if (window.PCQUEST_DATA) return window.PCQUEST_DATA[name];
      const response = await fetch(`./data/${name}.json`);
      if (!response.ok) throw new Error(`游戏资料加载失败（${response.status}）`);
      const payload = await response.json();
      return name === 'catalog' ? payload : Array.isArray(payload) ? payload : payload?.[name];
    };
    const [classicCases, tools, rawCatalog] = await Promise.all([
      loadData('cases'),
      loadData('tools'),
      loadData('catalog'),
    ]);
    if (!Array.isArray(classicCases) || !classicCases.length || !Array.isArray(tools) || !tools.length) {
      throw new Error('经典案件或工具数据格式不正确');
    }
    const catalog = adaptCatalog(rawCatalog);
    const regionGateByClassicCase = {
      case_03: "SF-015",
      case_04: "HM-020",
      case_02: "NM-018",
      case_05: "SM-020",
    };
    const compatibleClassicCases = classicCases.map((caseData) => {
      const gate = regionGateByClassicCase[caseData.id];
      return gate ? { ...caseData, requires_cases: [...new Set([...(caseData.requires_cases || []), gate])] } : caseData;
    });
    const catalogIds = new Set(catalog.cases.map((caseData) => caseData.id));
    const duplicate = compatibleClassicCases.find((caseData) => catalogIds.has(caseData.id));
    if (duplicate) throw new Error(`案例 ID 与经典关卡重复：${duplicate.id}`);
    state.cases = [...compatibleClassicCases, ...catalog.cases].sort((a, b) => (a.order || 0) - (b.order || 0));
    configureWorldCatalog(catalog.regions, catalog.cases, compatibleClassicCases);
    state.tools = tools;
    state.toolsById = Object.fromEntries(state.tools.map((t) => [t.id, t]));
    state.initialTools = state.tools.filter((t) => t.initial).map((t) => t.id);
    state.save = normalizeSave(readSave(), state.cases);
    audio = new AudioManager();
    audio.applySettings(state.save.settings);
    state.loading = false;
    state.error = null;
    state.screen = "menu";
    saveNow();
  } catch (err) {
    console.error(err);
    state.loading = false;
    state.error = err && err.message ? err.message : String(err);
  }
  render();
}

boot();

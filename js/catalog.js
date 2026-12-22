// Adapts the shared desktop repair catalog to the browser game's case contract.
const EXPECTED_REGION_COUNTS = {
  system_forest: 15,
  hardware_city: 20,
  network_ocean: 18,
  software_maze: 20,
  virus_castle: 18,
  final_trial: 15,
};

const DIFFICULTY_LEVELS = { 基础: 1, 进阶: 3, 综合挑战: 5 };
const REGION_APPS = {
  system_forest: ["system_settings", "task_manager", "event_log", "system_settings"],
  hardware_city: ["device_manager", "disk_management", "event_log", "device_manager"],
  network_ocean: ["network_settings", "event_log", "system_settings", "network_settings"],
  software_maze: ["software_manager", "file_explorer", "event_log", "software_manager"],
  virus_castle: ["security_center", "task_manager", "file_explorer", "security_center"],
  final_trial: ["device_manager", "event_log", "network_settings", "security_center"],
};
const SOURCE_APP_HINTS = [
  [["任务管理器", "process", "进程"], "task_manager"],
  [["设备管理器", "device", "设备"], "device_manager"],
  [["网络", "network", "dns", "代理"], "network_settings"],
  [["安全中心", "defender", "security", "病毒"], "security_center"],
  [["磁盘管理", "disk", "磁盘", "存储"], "disk_management"],
  [["软件管理", "software", "程序列表", "应用管理"], "software_manager"],
  [["资源管理器", "文件", "file explorer"], "file_explorer"],
  [["事件查看器", "系统日志", "日志", "event log"], "event_log"],
  [["windows 设置", "系统设置", "设置"], "system_settings"],
];

function list(value) {
  return Array.isArray(value) ? value : [];
}

function text(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function appForClue(regionId, source, index) {
  const normalized = source.toLocaleLowerCase();
  for (const [hints, appId] of SOURCE_APP_HINTS) {
    if (hints.some((hint) => normalized.includes(hint.toLocaleLowerCase()))) return appId;
  }
  const choices = REGION_APPS[regionId] || REGION_APPS.final_trial;
  return choices[index % choices.length];
}

export function validateCatalog(data) {
  const errors = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) return ["案例库根节点必须是对象"];
  const regions = list(data.regions);
  const cases = list(data.cases);
  if (regions.length !== 6) errors.push(`区域数量应为 6，实际为 ${regions.length}`);
  if (cases.length !== 106) errors.push(`案例数量应为 106，实际为 ${cases.length}`);

  const regionIds = new Set();
  const regionCases = new Map();
  for (const [index, region] of regions.entries()) {
    if (!region || typeof region.id !== "string" || !region.id) {
      errors.push(`区域 ${index + 1} 缺少有效 ID`);
      continue;
    }
    if (regionIds.has(region.id)) errors.push(`区域 ID 重复：${region.id}`);
    regionIds.add(region.id);
    const ids = list(region.case_ids);
    const expected = EXPECTED_REGION_COUNTS[region.id];
    if (expected === undefined) errors.push(`未知区域 ID：${region.id}`);
    else if (ids.length !== expected) errors.push(`区域 ${region.id} 应有 ${expected} 个案例，实际为 ${ids.length}`);
    if (new Set(ids).size !== ids.length) errors.push(`区域 ${region.id} 的案例 ID 有重复`);
    regionCases.set(region.id, ids);
  }

  const casesById = new Map();
  for (const [index, item] of cases.entries()) {
    if (!item || typeof item.id !== "string" || !item.id) {
      errors.push(`案例 ${index + 1} 缺少有效 ID`);
      continue;
    }
    if (casesById.has(item.id)) errors.push(`案例 ID 重复：${item.id}`);
    casesById.set(item.id, item);
  }
  for (const [regionId, ids] of regionCases) {
    for (const id of ids) {
      if (!casesById.has(id)) errors.push(`区域 ${regionId} 引用了不存在的案例：${id}`);
      else if (casesById.get(id).region_id !== regionId) errors.push(`案例 ${id} 的区域 ID 与区域目录不一致`);
    }
  }
  if (new Set([...regionCases.values()].flat()).size !== casesById.size) {
    errors.push("区域目录未完整且唯一地引用全部案例");
  }

  const clueIds = new Set();
  const caseClues = new Map();
  for (const item of cases) {
    if (!item || typeof item.id !== "string") continue;
    const local = new Set();
    for (const clue of list(item.evidence)) {
      if (!clue || typeof clue.id !== "string" || !clue.id) {
        errors.push(`案例 ${item.id} 存在线索缺少 ID`);
        continue;
      }
      if (local.has(clue.id) || clueIds.has(clue.id)) errors.push(`线索 ID 重复：${clue.id}`);
      local.add(clue.id);
      clueIds.add(clue.id);
      if (!text(clue.name) || !text(clue.description)) errors.push(`线索 ${clue.id} 缺少名称或说明`);
    }
    caseClues.set(item.id, local);
    const refs = [];
    for (const cause of list(item.possible_causes)) refs.push(...list(cause?.evidence_ids));
    for (const step of list(item.repair_plan?.steps)) refs.push(...list(step?.required_evidence));
    for (const ref of refs) if (!local.has(ref)) errors.push(`案例 ${item.id} 引用了不存在的本案线索：${ref}`);
    if (!text(item.title) || !text(item.user_report) || !list(item.repair_plan?.steps).length) {
      errors.push(`案例 ${item.id} 的剧情、报障或维修步骤不完整`);
    }
  }
  const clueCount = [...caseClues.values()].reduce((sum, clues) => sum + clues.size, 0);
  if (clueCount !== 331) errors.push(`线索数量应为 331，实际为 ${clueCount}`);
  return errors;
}

function adaptCase(region, sourceCase, regionIndex, regionCaseIds, previousRegion) {
  const caseId = sourceCase.id;
  const sourceClues = list(sourceCase.evidence);
  const clues = sourceClues.map((item, index) => {
    const source = text(item.source);
    const description = text(item.description);
    const reveals = text(item.reveals);
    const clueText = !reveals || description.includes(reveals) ? description : `${description}\n${reveals}`;
    return {
      id: item.id,
      title: text(item.name, item.id),
      source: source || "现场调查",
      text: clueText,
      tags: list(item.tags),
      is_key: item.required !== false,
      app: appForClue(region.id, source, index),
    };
  });

  const causes = list(sourceCase.possible_causes).map((cause, index) => ({
    id: text(cause.id, `${caseId.toLowerCase()}_cause_${index + 1}`),
    label: text(cause.name, "候选故障原因"),
    description: text(cause.description),
    required_clues: list(cause.evidence_ids).length ? [...cause.evidence_ids] : [clues[0]?.id].filter(Boolean),
    correct: index === 0,
    authored_confirmed: Boolean(cause.is_confirmed),
  }));
  if (!causes.length) {
    causes.push({
      id: `${caseId.toLowerCase()}_cause`,
      label: "综合排查方向",
      description: text(sourceCase.diagnosis?.root_cause, "结合全部线索进行综合诊断。"),
      required_clues: clues.map((clue) => clue.id),
      correct: true,
      authored_confirmed: false,
    });
  }

  const rawSteps = list(sourceCase.repair_plan?.steps);
  const repairs = rawSteps.map((step, index) => {
    const actionType = text(step.action_type, "repair");
    const risk = text(step.risk, "low");
    return {
      id: step.id,
      name: text(step.name, step.id),
      description: text(step.description, "在本关虚拟电脑中记录维修动作。"),
      category: { inspect: "检查", diagnose: "诊断", repair: "维修", verify: "复测" }[actionType] || "维修",
      required_evidence: list(step.required_evidence),
      requires_tools: [],
      cost_coins: 0,
      duration_sec: 0,
      data_retention: 100,
      thoroughness: 100,
      risky: risk === "high",
      warning: ["medium", "high"].includes(risk) ? `风险等级：${risk}` : "",
      steps: [{ op: "record_simulated_action", target: step.id }],
      catalog_action_type: actionType,
      catalog_step_index: index,
    };
  });

  const unlock = sourceCase.unlock && typeof sourceCase.unlock === "object" ? sourceCase.unlock : {};
  const levelNumber = Number(sourceCase.level_number) || 1;
  let requiresCase = null;
  if (unlock.requires_previous_case && levelNumber > 1) requiresCase = regionCaseIds[levelNumber - 2] || null;
  else if (levelNumber === 1 && previousRegion) requiresCase = previousRegion.case_ids.at(-1) || null;

  const story = sourceCase.story && typeof sourceCase.story === "object" ? sourceCase.story : {};
  const reward = sourceCase.rewards && typeof sourceCase.rewards === "object" ? sourceCase.rewards : {};
  const requiredSteps = rawSteps.map((step) => step.id);
  const requiredRegions = unlock.requires_region_clear
    ? Object.keys(EXPECTED_REGION_COUNTS).filter((regionId) => regionId !== region.id)
    : [];
  const appIds = [...new Set(clues.map((clue) => clue.app))];

  return {
    id: caseId,
    order: 10000 + regionIndex * 100 + levelNumber,
    code: caseId,
    title: text(sourceCase.title, caseId),
    subtitle: text(sourceCase.user_report),
    difficulty: DIFFICULTY_LEVELS[text(sourceCase.difficulty)] || 2,
    client: { name: "维修委托人", role: text(region.name, "PC QUEST"), organization: "PC QUEST 虚拟维修委托" },
    briefing: {
      complaint: text(sourceCase.user_report),
      goal: text(story.mission_brief, "在虚拟电脑中收集线索并完成安全维修。"),
      opening: text(story.intro),
      completion: text(story.completion_text, "维修验证通过。"),
      symptoms: list(sourceCase.symptoms),
      diagnosis_steps: list(sourceCase.diagnosis?.steps),
    },
    requires_case: requiresCase,
    required_tools: [],
    reward: {
      coins: Number(reward.coins) || 0,
      xp: Number(reward.xp) || 0,
      first_clear_bonus: Number(reward.first_clear_bonus) || 0,
      badge: text(reward.badge),
      unlock_tools: [],
    },
    pc: {
      os: "Windows 虚拟沙盒",
      owner: "维修委托人",
      disk_total_mb: 256000,
      disk_used_mb: 120000,
      cache_mb: 0,
      memory_total_mb: 16384,
      update_status: "仅供本关调查的模拟状态",
      processes: [], files: [], startup: [], services: [], scheduled_tasks: [], logs: [], network: {},
    },
    clues,
    causes,
    repairs,
    verification: {
      description: text(sourceCase.repair_plan?.verification?.description, "完成本关全部维修步骤后，执行虚拟系统自检。"),
      checks: [{
        id: "catalog_steps_complete",
        type: "case_steps_complete",
        steps: requiredSteps,
        label: "本关维修步骤完成",
        hint: "完成全部已解锁的虚拟维修步骤后重新启动并自检。",
      }],
    },
    catalog: {
      region_id: region.id,
      region_name: text(region.name),
      region_icon: text(region.icon),
      region_order: regionIndex,
      level_number: levelNumber,
      difficulty_label: text(sourceCase.difficulty),
      estimated_minutes: Number(sourceCase.estimated_minutes) || 0,
      required_region_ids: requiredRegions,
      app_ids: appIds,
      required_step_ids: requiredSteps,
      status: text(sourceCase.status, "planned"),
      learning: sourceCase.learning || {},
      safety: sourceCase.safety || {},
      wrong_actions: list(sourceCase.wrong_actions),
      diagnosis: sourceCase.diagnosis || {},
    },
  };
}

export function adaptCatalog(data) {
  const errors = validateCatalog(data);
  if (errors.length) throw new Error(`维修案例库校验失败：\n${errors.slice(0, 12).map((error) => `- ${error}`).join("\n")}`);
  const regionsById = new Map(data.regions.map((region) => [region.id, region]));
  const casesById = new Map(data.cases.map((item) => [item.id, item]));
  const cases = [];
  for (const [regionIndex, region] of data.regions.entries()) {
    const previousRegion = regionIndex ? data.regions[regionIndex - 1] : null;
    for (const id of region.case_ids) {
      cases.push(adaptCase(region, casesById.get(id), regionIndex, region.case_ids, previousRegion));
    }
  }
  return { regions: [...regionsById.values()], cases };
}

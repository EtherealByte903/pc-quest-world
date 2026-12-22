// 世界地图的数据定义。
// 每个区域都拥有自己的关卡列表、难度和解锁条件入口；
// 新增关卡时只需在对应区域的 levels 中添加数据，地图与侧栏会自动生成。
// x / y 为区域在地图画布中的百分比坐标（0-100）。

export const WORLD = {
  title: "PC QUEST",
  name: "故障群岛",
  chapter: "第一章 · 故障群岛的黎明",
  description: "故障群岛的六个区域正在失去平衡。拿起你的工具箱，沿着探索之路逐一修复它们。",
};

export const WORLD_REGIONS = [
  {
    id: "forest",
    name: "系统故障森林",
    icon: "🌲",
    theme: "forest",
    accent: "#65d87c",
    x: 17, y: 32, mapWidth: 28, mapHeight: 46,
    mobileX: 25, mobileY: 22,
    difficulty: 1,
    tagline: "开机迟缓 · 系统卡顿",
    description:
      "森林里的新笔记本一开机就卡住了。检查启动项和磁盘空间，找出拖慢系统的元凶。",
    levels: [{ caseId: "case_01" }],
  },
  {
    id: "hardware",
    name: "硬件机械城",
    icon: "⚙️",
    theme: "hardware",
    accent: "#ffb44f",
    x: 50, y: 18, mapWidth: 29, mapHeight: 31,
    mobileX: 68, mobileY: 22,
    difficulty: 2,
    tagline: "蓝屏 · 硬件告警",
    description:
      "齿轮与蒸汽轰鸣的机械之城。蓝屏、过热与硬件告警在这里此起彼伏，每一声异响都可能指向真正的故障源。",
    unlockText: "通关「系统故障森林」后解锁",
    levels: [{ caseId: "case_03" }],
  },
  {
    id: "network",
    name: "网络迷雾海域",
    icon: "🌊",
    theme: "network",
    accent: "#49c9eb",
    x: 83, y: 32, mapWidth: 26, mapHeight: 42,
    mobileX: 25, mobileY: 51,
    difficulty: 3,
    tagline: "断网 · DNS 劫持",
    description:
      "迷雾笼罩的数据海域，DNS、代理与内网连接在浪涛中若隐若现。识破劫持航线的暗礁，才能重新连上远方。",
    unlockText: "通关「硬件机械城」后解锁",
    levels: [{ caseId: "case_04" }],
  },
  {
    id: "software",
    name: "软件迷宫",
    icon: "📚",
    theme: "maze",
    accent: "#b18cff",
    x: 50, y: 51, mapWidth: 26, mapHeight: 31,
    mobileX: 68, mobileY: 51,
    difficulty: 4,
    tagline: "弹窗 · 顽固软件",
    description:
      "层层嵌套的软件迷宫，弹窗、广告与来路不明的插件在转角的墙壁后偷笑。找到入口，别让它们复活。",
    unlockText: "通关「网络迷雾海域」后解锁",
    levels: [{ caseId: "case_02" }],
  },
  {
    id: "virus",
    name: "病毒黑暗之城",
    icon: "🏰",
    theme: "virus",
    accent: "#ff5d7d",
    x: 77, y: 77, mapWidth: 31, mapHeight: 34,
    mobileX: 25, mobileY: 80,
    difficulty: 5,
    tagline: "隐藏进程 · 加密倒计时",
    description:
      "被恶意代码占据的黑暗之城。隐藏进程、伪造服务与加密倒计时藏在城墙阴影下，这是与病毒的正面交锋。",
    unlockText: "通关「软件迷宫」后解锁",
    levels: [{ caseId: "case_05" }],
  },
  {
    id: "trial",
    name: "终极维修试炼",
    icon: "🐉",
    theme: "trial",
    accent: "#ffd15c",
    x: 23, y: 77, mapWidth: 33, mapHeight: 34,
    mobileX: 68, mobileY: 80,
    difficulty: 5,
    tagline: "修复者之冠",
    description:
      "故障群岛最深处的试炼场。只有集齐全部维修技艺的修复师，才能唤醒沉睡的巨龙，赢得修复者之冠。",
    unlockText: "完成病毒黑暗之城的主线关卡后解锁",
    levels: [],
  },
];

const CATALOG_REGION_TO_WORLD = {
  system_forest: "forest",
  hardware_city: "hardware",
  network_ocean: "network",
  software_maze: "software",
  virus_castle: "virus",
  final_trial: "trial",
};

const LEGACY_CASES_BY_REGION = {
  forest: ["case_01"],
  hardware: ["case_03"],
  network: ["case_04"],
  software: ["case_02"],
  virus: ["case_05"],
  trial: [],
};

export function configureWorldCatalog(catalogRegions, catalogCases, legacyCases = []) {
  const regionsById = new Map((catalogRegions || []).map((region) => [region.id, region]));
  const casesById = new Map((catalogCases || []).map((caseData) => [caseData.id, caseData]));
  for (const region of WORLD_REGIONS) {
    const catalogRegionId = Object.keys(CATALOG_REGION_TO_WORLD).find(
      (id) => CATALOG_REGION_TO_WORLD[id] === region.id,
    );
    const catalogRegion = regionsById.get(catalogRegionId);
    const catalogLevels = catalogRegion
      ? (catalogRegion.case_ids || []).filter((id) => casesById.has(id)).map((caseId) => ({ caseId }))
      : [];
    const legacyLevels = (LEGACY_CASES_BY_REGION[region.id] || [])
      .filter((id) => legacyCases.some((caseData) => caseData.id === id))
      .map((caseId) => ({ caseId, classic: true }));
    region.catalogRegionId = catalogRegionId || null;
    region.levels = [...catalogLevels, ...legacyLevels];
  }
  return WORLD_REGIONS;
}

export const WORLD_ROUTE = ["forest", "hardware", "network", "software", "virus", "trial"];

export function regionForCase(caseId) {
  if (!caseId) return null;
  return (
    WORLD_REGIONS.find((region) => (region.levels || []).some((level) => level.caseId === caseId)) ||
    null
  );
}

export function regionById(id) {
  return WORLD_REGIONS.find((region) => region.id === id) || null;
}

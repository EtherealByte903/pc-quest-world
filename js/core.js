// PC QUEST web core: pure game logic, no DOM/network dependencies.
// Ported from core/simulation.py, core/deduction.py and core/save_manager.py.

export const APP_VERSION = "0.2.0";
export const SAVE_VERSION = 1;
// The desktop prototype starts at 0 coins while every complete repair costs
// coins, which makes the first case impossible to finish. The web build gives
// the player a transparent starter fund instead.
export const STARTING_COINS = 100;

export const LEVEL_TITLES = [
  "见习维修师",
  "初级维修师",
  "资深技师",
  "系统专家",
  "首席工程师",
  "传奇维修师",
];

export const DEFAULT_SETTINGS = {
  master_volume: 70,
  sfx_volume: 70,
  ambient_volume: 50,
  muted: false,
  fullscreen: false,
  text_speed: 60,
};

export function deepClone(value) {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function str(value, fallback = "") {
  return value === null || value === undefined ? fallback : String(value);
}

function round1(value) {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export function fileBaseName(path) {
  const clean = str(path).replace(/\/+$/, "");
  const index = clean.lastIndexOf("/");
  return index >= 0 ? clean.slice(index + 1) : clean;
}

export function fileDirName(path) {
  const clean = str(path).replace(/\/+$/, "");
  const index = clean.lastIndexOf("/");
  return index > 0 ? clean.slice(0, index) : "/";
}

function normalizeProcess(raw) {
  const data = raw || {};
  return {
    pid: num(data.pid),
    name: str(data.name),
    cpu: num(data.cpu),
    memory_mb: num(data.memory_mb),
    disk_mb: num(data.disk_mb),
    signed: data.signed !== false,
    path: str(data.path),
    company: str(data.company),
    suspicious: Boolean(data.suspicious),
    hidden: Boolean(data.hidden),
    clue_id: data.clue_id || null,
    description: str(data.description),
    alive: true,
  };
}

function normalizeFile(raw) {
  const data = raw || {};
  return {
    path: str(data.path),
    kind: str(data.kind, "text"),
    size_kb: num(data.size_kb, 1),
    hidden: Boolean(data.hidden),
    critical: Boolean(data.critical),
    suspicious: Boolean(data.suspicious),
    clue_id: data.clue_id || null,
    content: str(data.content),
    encrypted: Boolean(data.encrypted),
    quarantined: Boolean(data.quarantined),
    deleted: Boolean(data.deleted),
    backed_up: Boolean(data.backed_up),
    cache: Boolean(data.cache),
    system: Boolean(data.system),
  };
}

function normalizeStartup(raw) {
  const data = raw || {};
  return {
    id: str(data.id),
    name: str(data.name),
    command: str(data.command),
    publisher: str(data.publisher),
    enabled: data.enabled !== false,
    suspicious: Boolean(data.suspicious),
    hidden: Boolean(data.hidden),
    clue_id: data.clue_id || null,
    spawn_process: str(data.spawn_process),
    spawn_file: str(data.spawn_file),
  };
}

function normalizeService(raw) {
  const data = raw || {};
  return {
    name: str(data.name),
    display_name: str(data.display_name),
    status: str(data.status, "running"),
    startup_type: str(data.startup_type, "自动"),
    binary_path: str(data.binary_path),
    description: str(data.description),
    suspicious: Boolean(data.suspicious),
    hidden: Boolean(data.hidden),
    clue_id: data.clue_id || null,
    spawn_process: str(data.spawn_process),
    spawn_file: str(data.spawn_file),
  };
}

function normalizeTask(raw) {
  const data = raw || {};
  return {
    id: str(data.id),
    name: str(data.name),
    trigger: str(data.trigger),
    action: str(data.action),
    enabled: data.enabled !== false,
    suspicious: Boolean(data.suspicious),
    hidden: Boolean(data.hidden),
    clue_id: data.clue_id || null,
    spawn_process: str(data.spawn_process),
    spawn_file: str(data.spawn_file),
    encrypt_targets: Array.isArray(data.encrypt_targets) ? [...data.encrypt_targets] : [],
  };
}

function normalizeConnection(raw) {
  const data = raw || {};
  return {
    protocol: str(data.protocol, "TCP"),
    local: str(data.local),
    remote: str(data.remote),
    port: num(data.port),
    state: str(data.state, "ESTABLISHED"),
    process: str(data.process),
    pid: num(data.pid),
    suspicious: Boolean(data.suspicious),
    clue_id: data.clue_id || null,
  };
}

function normalizeLog(raw) {
  const data = raw || {};
  return {
    time: str(data.time),
    level: str(data.level, "信息"),
    source: str(data.source),
    message: str(data.message),
    clue_id: data.clue_id || null,
  };
}

export class VirtualPC {
  constructor(pcData = {}) {
    this.os = str(pcData.os, "Windows 11 虚拟沙盒");
    this.owner = str(pcData.owner, "客户");
    this.disk_total_mb = num(pcData.disk_total_mb, 256000);
    this.disk_used_mb = num(pcData.disk_used_mb, 120000);
    this.cache_mb = num(pcData.cache_mb);
    this.memory_total_mb = num(pcData.memory_total_mb, 16384);
    this.update_status = str(pcData.update_status, "系统更新已暂停");
    this.processes = (pcData.processes || []).map(normalizeProcess);
    this._process_templates = (pcData.processes || []).map(normalizeProcess);
    this.files = (pcData.files || []).map(normalizeFile);
    this.startup = (pcData.startup || []).map(normalizeStartup);
    this.services = (pcData.services || []).map(normalizeService);
    this.scheduled_tasks = (pcData.scheduled_tasks || []).map(normalizeTask);
    this.logs = (pcData.logs || []).map(normalizeLog);
    const network = pcData.network || {};
    const dns = Array.isArray(network.dns) ? [...network.dns] : [];
    this.network = {
      proxy_enabled: Boolean(network.proxy_enabled),
      proxy_server: str(network.proxy_server),
      dns,
      default_dns: Array.isArray(network.default_dns) ? [...network.default_dns] : [...dns],
      connections: (network.connections || []).map(normalizeConnection),
    };
    this.disk_clue_id = pcData.disk_clue_id || null;
    this.proxy_clue_id = pcData.proxy_clue_id || null;
    this.revealed = false;
    this.reboot_count = 0;
    this.last_reboot_info = {};
    this.simulated_actions = [];
  }

  get disk_free_mb() {
    return Math.max(0, this.disk_total_mb - this.disk_used_mb);
  }

  get disk_usage_percent() {
    if (this.disk_total_mb <= 0) return 0;
    return Math.max(0, Math.min(100, (this.disk_used_mb / this.disk_total_mb) * 100));
  }

  visibleProcesses() {
    return this.processes.filter((p) => this.revealed || !p.hidden);
  }

  aliveProcesses() {
    return this.processes.filter((p) => p.alive);
  }

  findProcess(target) {
    const key = String(target);
    return this.processes.find((p) => p.alive && (p.name === key || String(p.pid) === key)) || null;
  }

  findFile(path) {
    return this.files.find((f) => f.path === path) || null;
  }

  visibleFiles(directory, showHidden = false) {
    return this.files.filter(
      (f) => !f.deleted && fileDirName(f.path) === directory && (!f.hidden || showHidden),
    );
  }

  directories() {
    const dirs = new Set(["/"]);
    for (const file of this.files) {
      let dir = fileDirName(file.path);
      while (dir && !dirs.has(dir)) {
        dirs.add(dir);
        const parent = fileDirName(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }
    return [...dirs].sort();
  }

  runningConnections() {
    const alive = new Set(this.aliveProcesses().map((p) => p.name));
    return this.network.connections.filter((c) => alive.has(c.process));
  }

  isSpawnFileAvailable(path) {
    if (!path) return true;
    const file = this.findFile(path);
    if (!file) return true;
    return !(file.deleted || file.quarantined);
  }

  securityScore() {
    let score = 100;
    for (const p of this.processes) if (p.alive && p.suspicious) score -= 12;
    for (const s of this.startup) if (s.enabled && s.suspicious) score -= 8;
    for (const svc of this.services) {
      if (svc.status === "running" && svc.suspicious) score -= 10;
    }
    for (const task of this.scheduled_tasks) if (task.enabled && task.suspicious) score -= 6;
    if (this.network.proxy_enabled) score -= 15;
    for (const conn of this.runningConnections()) if (conn.suspicious) score -= 6;
    for (const file of this.files) if (file.encrypted && !file.deleted) score -= 10;
    return Math.max(0, Math.min(100, score));
  }

  dataIntegrity() {
    let score = 100;
    for (const file of this.files) {
      if (!file.critical) continue;
      if (file.deleted) score -= file.backed_up ? 10 : 50;
      else if (file.encrypted) score -= 40;
    }
    return Math.max(0, Math.min(100, score));
  }

  metrics() {
    const alive = this.aliveProcesses();
    const cpu = Math.min(100, alive.reduce((sum, p) => sum + Math.max(0, p.cpu), 0));
    const mem =
      this.memory_total_mb > 0
        ? Math.min(
            100,
            (alive.reduce((sum, p) => sum + Math.max(0, p.memory_mb), 0) /
              this.memory_total_mb) *
              100,
          )
        : 0;
    const conns = this.runningConnections();
    const network = Math.min(
      100,
      conns.length * 6 + conns.reduce((sum, c) => sum + (c.suspicious ? 18 : 0), 0),
    );
    return {
      cpu: round1(cpu),
      memory: round1(mem),
      disk: round1(this.disk_usage_percent),
      network: round1(network),
      security: round1(this.securityScore()),
      data_integrity: round1(this.dataIntegrity()),
      disk_free_mb: round1(this.disk_free_mb),
      alive_processes: alive.length,
    };
  }

  revealHidden() {
    this.revealed = true;
  }

  endProcess(target) {
    const proc = this.findProcess(target);
    if (!proc) return [false, `未找到正在运行的进程：${target}`];
    proc.alive = false;
    return [true, `已结束进程 ${proc.name}（PID ${proc.pid}）`];
  }

  disableStartup(itemId) {
    for (const item of this.startup) {
      if (item.id !== itemId) continue;
      if (!item.enabled) return [false, `启动项已处于禁用状态：${item.name}`];
      item.enabled = false;
      return [true, `已禁用启动项：${item.name}`];
    }
    return [false, `未找到启动项：${itemId}`];
  }

  disableService(name) {
    for (const svc of this.services) {
      if (svc.name !== name) continue;
      if (svc.status !== "running") {
        return [false, `服务未在运行：${svc.display_name || svc.name}`];
      }
      svc.status = "stopped";
      return [true, `已停止并禁用服务：${svc.display_name || svc.name}`];
    }
    return [false, `未找到服务：${name}`];
  }

  deleteTask(taskId) {
    for (const task of this.scheduled_tasks) {
      if (task.id !== taskId) continue;
      if (!task.enabled) return [false, `计划任务已禁用：${task.name}`];
      task.enabled = false;
      return [true, `已删除计划任务：${task.name}`];
    }
    return [false, `未找到计划任务：${taskId}`];
  }

  quarantineFile(path) {
    const file = this.findFile(path);
    if (!file) return [false, `文件不存在：${path}`];
    if (file.deleted) return [false, `文件已删除：${fileBaseName(file.path)}`];
    if (file.quarantined) return [false, `文件已在隔离区：${fileBaseName(file.path)}`];
    file.quarantined = true;
    return [true, `已隔离文件：${fileBaseName(file.path)}`];
  }

  deleteFile(path) {
    const file = this.findFile(path);
    if (!file) return [false, `文件不存在：${path}`];
    if (file.deleted) return [false, `文件已删除：${fileBaseName(file.path)}`];
    file.deleted = true;
    let extra = "";
    if (file.critical) {
      extra = file.backed_up ? "（可从备份恢复）" : "（关键客户文件！）";
    }
    return [true, `已删除文件：${fileBaseName(file.path)}${extra}`];
  }

  restoreFile(path) {
    const file = this.findFile(path);
    if (!file) return [false, `文件不存在：${path}`];
    if (file.quarantined) {
      file.quarantined = false;
      return [true, `已从隔离区恢复：${fileBaseName(file.path)}`];
    }
    if (file.deleted && file.backed_up) {
      file.deleted = false;
      return [true, `已从备份恢复：${fileBaseName(file.path)}`];
    }
    if (file.deleted) return [false, `文件没有可用备份，无法恢复：${fileBaseName(file.path)}`];
    return [false, `文件未被隔离或删除：${fileBaseName(file.path)}`];
  }

  backupFile(path) {
    const file = this.findFile(path);
    if (!file) return [false, `文件不存在：${path}`];
    if (file.deleted) return [false, `文件已删除，无法备份：${fileBaseName(file.path)}`];
    if (file.backed_up) return [false, `文件已备份：${fileBaseName(file.path)}`];
    file.backed_up = true;
    return [true, `已备份文件：${fileBaseName(file.path)}`];
  }

  wipeUserData() {
    const removed = [];
    for (const file of this.files) {
      if (file.critical && !file.deleted && !file.backed_up) {
        file.deleted = true;
        removed.push(fileBaseName(file.path));
      }
    }
    if (removed.length) {
      return [true, `恢复出厂设置：客户数据已清空（${removed.join("、")}）`];
    }
    return [true, "恢复出厂设置完成，未发现未备份的关键文件"];
  }

  decryptFiles() {
    let count = 0;
    for (const file of this.files) {
      if (file.encrypted && !file.deleted) {
        file.encrypted = false;
        count += 1;
      }
    }
    return [true, count ? `已解密 ${count} 个文件` : "没有需要解密的文件"];
  }

  resetProxy() {
    if (!this.network.proxy_enabled && !this.network.proxy_server) {
      return [false, "系统代理当前已是正常状态"];
    }
    this.network.proxy_enabled = false;
    this.network.proxy_server = "";
    return [true, "已关闭系统代理并恢复为直连"];
  }

  flushDns() {
    if (JSON.stringify(this.network.dns) === JSON.stringify(this.network.default_dns)) {
      return [false, "DNS 缓存已是正常配置"];
    }
    this.network.dns = [...this.network.default_dns];
    return [true, `已刷新 DNS 缓存并恢复默认 DNS：${this.network.dns.join("、")}`];
  }

  cleanCache() {
    const removed = [];
    for (const file of this.files) {
      if (file.cache && !file.deleted) {
        file.deleted = true;
        removed.push(fileBaseName(file.path));
      }
    }
    if (this.cache_mb <= 0 && !removed.length) return [false, "没有可清理的缓存文件"];
    const amount = this.cache_mb;
    this.disk_used_mb = Math.max(0, this.disk_used_mb - this.cache_mb);
    this.cache_mb = 0;
    if (amount > 0) {
      return [
        true,
        `已清理临时缓存 ${(amount / 1024).toFixed(1)} GB` +
          (removed.length ? `（${removed.length} 个缓存文件）` : ""),
      ];
    }
    return [true, `已清理 ${removed.length} 个缓存文件`];
  }

  applyStep(op, target = null) {
    switch (op) {
      case "record_simulated_action": {
        const actionId = String(target ?? "");
        if (!actionId) return [false, "虚拟维修步骤缺少操作 ID"];
        if (!this.simulated_actions.includes(actionId)) this.simulated_actions.push(actionId);
        return [true, `已记录模拟维修步骤：${actionId}`];
      }
      case "end_process":
        return this.endProcess(target);
      case "disable_startup":
        return this.disableStartup(String(target ?? ""));
      case "disable_service":
        return this.disableService(String(target ?? ""));
      case "delete_task":
        return this.deleteTask(String(target ?? ""));
      case "quarantine_file":
        return this.quarantineFile(String(target ?? ""));
      case "delete_file":
        return this.deleteFile(String(target ?? ""));
      case "restore_file":
        return this.restoreFile(String(target ?? ""));
      case "backup_file":
        return this.backupFile(String(target ?? ""));
      case "wipe_user_data":
        return this.wipeUserData();
      case "decrypt_files":
        return this.decryptFiles();
      case "reset_proxy":
        return this.resetProxy();
      case "flush_dns":
        return this.flushDns();
      case "clean_cache":
        return this.cleanCache();
      default:
        return [false, `未知操作：${op}`];
    }
  }

  _nextPid() {
    return Math.max(0, ...this.processes.map((p) => p.pid)) + 1;
  }

  reboot() {
    const spawnNames = new Set();
    for (const item of this.startup) {
      if (item.enabled && item.spawn_process && this.isSpawnFileAvailable(item.spawn_file)) {
        spawnNames.add(item.spawn_process);
      }
    }
    for (const svc of this.services) {
      if (
        svc.status === "running" &&
        svc.spawn_process &&
        this.isSpawnFileAvailable(svc.spawn_file)
      ) {
        spawnNames.add(svc.spawn_process);
      }
    }
    const activeTasks = [];
    for (const task of this.scheduled_tasks) {
      if (task.enabled && this.isSpawnFileAvailable(task.spawn_file)) {
        activeTasks.push(task);
        if (task.spawn_process) spawnNames.add(task.spawn_process);
      }
    }

    const newProcesses = [];
    for (const tpl of this._process_templates) {
      const proc = deepClone(tpl);
      if (proc.suspicious && !spawnNames.has(proc.name)) continue;
      proc.alive = true;
      newProcesses.push(proc);
    }
    const knownNames = new Set(newProcesses.map((p) => p.name));
    const oldMaxPid = Math.max(0, ...this.processes.map((p) => p.pid));
    let nextPid = oldMaxPid + 1;
    for (const name of [...spawnNames].filter((n) => !knownNames.has(n)).sort()) {
      newProcesses.push(
        normalizeProcess({
          pid: nextPid++,
          name,
          cpu: 2,
          memory_mb: 60,
          signed: false,
          path: "",
          suspicious: true,
          alive: true,
        }),
      );
    }
    this.processes = newProcesses;

    const encrypted = [];
    for (const task of activeTasks) {
      for (const path of task.encrypt_targets || []) {
        const file = this.findFile(path);
        if (file && !file.deleted && !file.quarantined && !file.encrypted) {
          file.encrypted = true;
          encrypted.push(fileBaseName(file.path));
        }
      }
    }
    this.reboot_count += 1;
    this.last_reboot_info = { spawned: [...spawnNames].filter((n) => !knownNames.has(n)).sort(), encrypted };
    return this.last_reboot_info;
  }

  evaluateCheck(check) {
    const type = check.type;
    if (type === "case_steps_complete") {
      const missing = (check.steps || []).filter((stepId) => !this.simulated_actions.includes(stepId));
      return missing.length
        ? [false, `还有 ${missing.length} 个虚拟维修步骤未完成`]
        : [true, "本关虚拟维修步骤已全部完成"];
    }
    if (type === "process_absent") {
      const name = check.process;
      const alive = this.processes.find((p) => p.alive && p.name === name);
      if (alive) return [false, `进程 ${name} 仍在运行（PID ${alive.pid}）`];
      return [true, `进程 ${name} 已不存在`];
    }
    if (type === "startup_disabled") {
      const item = this.startup.find((s) => s.id === check.item);
      if (!item) return [true, "启动项已移除"];
      if (item.enabled) return [false, `启动项仍处于启用状态：${item.name}`];
      return [true, `启动项已禁用：${item.name}`];
    }
    if (type === "service_absent") {
      const svc = this.services.find((s) => s.name === check.service);
      if (!svc || svc.status !== "running") return [true, "可疑服务未在运行"];
      return [false, `服务仍在运行：${svc.display_name || svc.name}`];
    }
    if (type === "task_disabled") {
      const task = this.scheduled_tasks.find((t) => t.id === check.task);
      if (!task) return [true, "计划任务已移除"];
      if (task.enabled) return [false, `计划任务仍处于启用状态：${task.name}`];
      return [true, `计划任务已禁用：${task.name}`];
    }
    if (type === "proxy_clean") {
      if (this.network.proxy_enabled) {
        return [false, `系统代理仍开启：${this.network.proxy_server}`];
      }
      return [true, "系统代理已关闭"];
    }
    if (type === "dns_restored") {
      if (JSON.stringify(this.network.dns) !== JSON.stringify(this.network.default_dns)) {
        return [false, `DNS 配置仍被篡改：${this.network.dns.join("、")}`];
      }
      return [true, "DNS 已恢复默认配置"];
    }
    if (type === "disk_free_above") {
      const value = num(check.value);
      if (this.disk_free_mb >= value) {
        return [true, `C 盘可用空间 ${(this.disk_free_mb / 1024).toFixed(1)} GB，达到要求`];
      }
      return [false, `C 盘可用空间仅 ${(this.disk_free_mb / 1024).toFixed(1)} GB，低于要求`];
    }
    if (type === "security_at_least") {
      const value = num(check.value);
      if (this.securityScore() >= value) {
        return [true, `安全评分 ${Math.round(this.securityScore())}，达到要求`];
      }
      return [
        false,
        `安全评分仅 ${Math.round(this.securityScore())}，低于要求 ${Math.round(value)}`,
      ];
    }
    if (type === "file_exists") {
      const file = this.findFile(str(check.path));
      if (!file) return [false, "文件不存在"];
      if (file.deleted && file.backed_up) {
        return [true, `文件 ${fileBaseName(file.path)} 已删除，但可从备份恢复`];
      }
      if (file.deleted) return [false, `关键文件已丢失：${fileBaseName(file.path)}`];
      return [true, `文件完好：${fileBaseName(file.path)}`];
    }
    if (type === "file_absent") {
      const file = this.findFile(str(check.path));
      if (file && !file.deleted && !file.quarantined) {
        return [false, `可疑文件仍存在：${fileBaseName(file.path)}`];
      }
      return [true, "可疑文件已清除/隔离"];
    }
    if (type === "no_encrypted_files") {
      const locked = this.files
        .filter((f) => f.encrypted && !f.deleted)
        .map((f) => fileBaseName(f.path));
      if (locked.length) return [false, `文件仍处于加密锁定状态：${locked.join("、")}`];
      return [true, "没有文件被加密锁定"];
    }
    if (type === "bad_connection_absent") {
      const bad = this.runningConnections().find((c) => c.suspicious);
      if (bad) return [false, `存在异常外联：${bad.remote}:${bad.port}`];
      return [true, "未发现异常外联连接"];
    }
    if (type === "data_integrity_at_least") {
      const value = num(check.value);
      if (this.dataIntegrity() >= value) {
        return [true, `数据完整性 ${Math.round(this.dataIntegrity())}%，达到要求`];
      }
      return [
        false,
        `数据完整性仅 ${Math.round(this.dataIntegrity())}%，低于要求 ${Math.round(value)}`,
      ];
    }
    return [false, `未知检查类型：${type}`];
  }

  scanFindings() {
    const findings = [];
    for (const p of this.processes) {
      if (p.alive && p.suspicious) {
        findings.push(`可疑进程 ${p.name} (PID ${p.pid}) — ${p.path || "路径未知"}`);
      }
    }
    for (const s of this.startup) {
      if (s.enabled && s.suspicious) findings.push(`可疑启动项 ${s.name} — ${s.command}`);
    }
    for (const svc of this.services) {
      if (svc.status === "running" && svc.suspicious) {
        findings.push(`可疑服务 ${svc.display_name || svc.name} — ${svc.binary_path}`);
      }
    }
    for (const task of this.scheduled_tasks) {
      if (task.enabled && task.suspicious) {
        findings.push(`可疑计划任务 ${task.name} — ${task.trigger} → ${task.action}`);
      }
    }
    for (const conn of this.runningConnections()) {
      if (conn.suspicious) {
        findings.push(
          `异常外联 ${conn.process} → ${conn.remote}:${conn.port} [${conn.state}]`,
        );
      }
    }
    return findings;
  }
}

function nowSeconds() {
  return Date.now() / 1000;
}

export class CaseSession {
  constructor(caseData, unlockedTools = []) {
    this.case = caseData;
    this.pc = new VirtualPC(caseData.pc || {});
    this.unlockedTools = new Set(unlockedTools || []);
    this.collectedClues = [];
    this.diagnosis_correct = false;
    this.diagnosis_cause = null;
    this.diagnosis_evidence = [];
    this.diagnosis_attempts = 0;
    this.wrong_diagnoses = 0;
    this.mistakes = 0;
    this.mistake_log = [];
    this.repair_attempts = 0;
    this.repair_done = false;
    this.last_repair = null;
    this.repair_history = [];
    this.coins_spent = 0;
    this.reboot_count = 0;
    this.reboot_after_repair = false;
    this.verification_runs = 0;
    this.verification_passed = false;
    this.verification_result = null;
    this.scan_used = false;
    this.choices = {};
    this.choice_penalties = 0;
    this.started_at = nowSeconds();
    this.finished_at = null;
  }

  clue(clueId) {
    return (this.case.clues || []).find((c) => c.id === clueId) || null;
  }

  cause(causeId) {
    return (this.case.causes || []).find((c) => c.id === causeId) || null;
  }

  repair(repairId) {
    return (this.case.repairs || []).find((r) => r.id === repairId) || null;
  }

  markClue(clueId) {
    const clue = this.clue(clueId);
    if (!clue) return { clue: null, added: false };
    if (this.collectedClues.includes(clueId)) return { clue, added: false };
    this.collectedClues.push(clueId);
    return { clue, added: true };
  }

  isClueCollected(clueId) {
    return Boolean(clueId) && this.collectedClues.includes(clueId);
  }

  collectedClueObjects() {
    return (this.case.clues || []).filter((c) => this.collectedClues.includes(c.id));
  }

  keyClueCount() {
    const key = (this.case.clues || []).filter((c) => c.is_key !== false);
    return [key.filter((c) => this.collectedClues.includes(c.id)).length, key.length];
  }

  totalClueCount() {
    return (this.case.clues || []).length;
  }

  recordMistake(kind, detail) {
    this.mistakes += 1;
    this.mistake_log.push({
      kind,
      detail,
      elapsed: round1(nowSeconds() - this.started_at),
    });
  }

  submitDiagnosis(causeId, evidenceIds = []) {
    const cause = this.cause(causeId);
    if (!cause) return { ok: false, message: "请选择一个主故障原因。" };
    if (this.diagnosis_correct) {
      return { ok: true, already: true, message: "诊断已确认，可以开始选择维修方案。" };
    }
    this.diagnosis_attempts += 1;
    const evidence = evidenceIds.filter((id) => this.collectedClues.includes(id));
    const required = cause.required_clues || [];
    if (cause.correct && required.every((id) => evidence.includes(id))) {
      this.diagnosis_correct = true;
      this.diagnosis_cause = causeId;
      this.diagnosis_evidence = evidence;
      return {
        ok: true,
        message: "诊断成立：证据链完整，主故障原因与现象吻合。现在可以制定维修方案。",
      };
    }
    this.wrong_diagnoses += 1;
    this.recordMistake("误诊", `提交了不成立的诊断：${cause.label || causeId}`);
    if (!cause.correct) {
      return {
        ok: false,
        message:
          "归因偏差：所选原因无法完整解释现有故障现象。建议重新审视异常条目之间的关联。",
      };
    }
    const missing = required.filter((id) => !evidence.includes(id));
    return {
      ok: false,
      message: `证据链不完整：还缺少 ${missing.length} 条关键证据支撑该判断。请继续调查并标记可疑条目。`,
    };
  }

  repairToolOk(repair) {
    return (repair.requires_tools || []).every((tool) => this.unlockedTools.has(tool));
  }

  executeRepair(repairId, playerCoins) {
    if (!this.diagnosis_correct) {
      return { ok: false, message: "请先提交故障诊断，诊断被采纳后才能执行维修方案。" };
    }
    const repair = this.repair(repairId);
    if (!repair) return { ok: false, message: "未找到该维修方案。" };
    const missingEvidence = (repair.required_evidence || []).filter((id) => !this.isClueCollected(id));
    if (missingEvidence.length) {
      return {
        ok: false,
        missingEvidence,
        message: `证据不足：请先收集 ${missingEvidence.length} 条维修所需线索。`,
      };
    }
    const cost = parseInt(repair.cost_coins || 0, 10) || 0;
    if (cost > playerCoins) return { ok: false, message: `金币不足：该方案需要 ${cost} 金币。` };
    if (!this.repairToolOk(repair)) {
      return {
        ok: false,
        message: `工具未解锁：需要 ${(repair.requires_tools || []).join("、")}。`,
      };
    }
    this.repair_attempts += 1;
    this.coins_spent += cost;
    const results = [];
    for (const step of repair.steps || []) {
      const [ok, message] = this.pc.applyStep(String(step.op), step.target);
      results.push({ ok, message });
    }
    if (repair.risky) {
      this.recordMistake("危险操作", `执行了高风险方案：${repair.name || repairId}`);
    }
    this.repair_done = true;
    this.last_repair = repairId;
    this.repair_history.push(repairId);
    this.reboot_after_repair = false;
    this.verification_passed = false;
    this.verification_result = null;
    return {
      ok: true,
      spent: cost,
      repair,
      steps: results,
      message: `已执行维修方案：${repair.name || repairId}`,
    };
  }

  reboot() {
    const info = this.pc.reboot();
    this.reboot_count += 1;
    if (this.repair_done) this.reboot_after_repair = true;
    return info;
  }

  runVerification() {
    this.verification_runs += 1;
    const base = { passed: false, ready: false, metrics: this.pc.metrics(), rebooted: false, checks: [] };
    if (!this.repair_done) {
      return { ...base, need_repair: true, message: "尚未执行任何维修方案，请先完成维修。" };
    }
    if (!this.reboot_after_repair) {
      return {
        ...base,
        need_reboot: true,
        message: "维修后必须重启系统并重新自检，才能确认症状是否彻底消失。",
      };
    }
    let allOk = true;
    const checks = [];
    for (const check of this.case.verification?.checks || []) {
      const [passed, detail] = this.pc.evaluateCheck(check);
      allOk = allOk && passed;
      checks.push({
        id: check.id || check.type || "",
        type: check.type || "",
        label: check.label || check.type || "",
        hint: check.hint || "",
        passed,
        detail,
      });
    }
    const result = {
      passed: allOk,
      ready: true,
      rebooted: true,
      message: allOk
        ? "系统自检全部通过，故障已彻底排除。"
        : "系统自检未通过：部分症状仍然存在或出现了新问题。",
      checks,
      metrics: this.pc.metrics(),
    };
    this.verification_result = result;
    if (allOk) {
      this.verification_passed = true;
      if (this.finished_at === null) this.finished_at = nowSeconds();
    } else {
      this.recordMistake(
        "验证失败",
        `健康自检未通过：${checks
          .filter((c) => !c.passed)
          .map((c) => c.detail)
          .join("；")
          .slice(0, 160)}`,
      );
    }
    return result;
  }

  chooseOption(choiceId, optionId) {
    const choice = (this.case.choices || []).find((c) => c.id === choiceId);
    if (!choice) return { ok: false, message: "未找到该案情抉择。" };
    if (Object.prototype.hasOwnProperty.call(this.choices, choiceId)) {
      return { ok: false, message: "该抉择已经做出，无法更改。" };
    }
    const option = (choice.options || []).find((o) => o.id === optionId);
    if (!option) return { ok: false, message: "无效的选项。" };
    this.choices[choiceId] = optionId;
    if (!option.good) this.choice_penalties += 1;
    return { ok: true, message: option.reply || "已记录你的选择。", option };
  }

  elapsedSeconds() {
    const end = this.finished_at === null ? nowSeconds() : this.finished_at;
    return Math.max(0, end - this.started_at);
  }
}

export function calculateSettlement(session, caseData) {
  const elapsed = session.elapsedSeconds();
  const breakdown = [];
  let score = 100;
  const add = (label, delta, detail) => {
    score += delta;
    breakdown.push({ label, delta: round1(delta), detail });
  };

  const diagPenalty = session.wrong_diagnoses * 10;
  add(
    "诊断准确率",
    -diagPenalty,
    session.wrong_diagnoses
      ? `误诊 ${session.wrong_diagnoses} 次（每次 -10）`
      : "一次命中，证据链成立",
  );

  const extraRepairs = Math.max(0, session.repair_attempts - 1);
  const repairPenalty = extraRepairs * 5;
  add(
    "返工次数",
    -repairPenalty,
    extraRepairs ? `额外返工 ${extraRepairs} 次（每次 -5）` : "一次修复到位",
  );

  const failedVerifies = session.mistake_log.filter((m) => m.kind === "验证失败").length;
  const verifyPenalty = failedVerifies * 6;
  add(
    "验证通过率",
    -verifyPenalty,
    failedVerifies ? `验证失败 ${failedVerifies} 次（每次 -6）` : "首次自检即通过",
  );

  const integrity = session.pc.dataIntegrity();
  const dataPenalty = round1((100 - integrity) * 0.3);
  add("客户数据保全", -dataPenalty, `数据完整性 ${Math.round(integrity)}%`);

  const choicePenalty = session.choice_penalties * 5;
  add(
    "案情抉择",
    -choicePenalty,
    session.choice_penalties === 0
      ? "处置决策得当"
      : `存在 ${session.choice_penalties} 次欠妥的处置决策（每次 -5）`,
  );

  const over = Math.max(0, elapsed - 600);
  let timePenalty = 0;
  if (over > 0) timePenalty = Math.min(10, Math.floor(over / 120) + 1);
  const minutes = Math.floor(elapsed / 60);
  const seconds = Math.floor(elapsed % 60);
  add(
    "处置效率",
    -timePenalty,
    `用时 ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` +
      (timePenalty ? `，超出 10 分钟（-${timePenalty}）` : ""),
  );

  score = round1(Math.max(0, Math.min(100, score)));
  let stars = 1;
  let comment = "故障勉强排除。误诊、返工或数据损失拉低了评价，建议重玩本案优化流程。";
  if (score >= 85) {
    stars = 3;
    comment = "教科书级的排查与修复：证据链完整，客户数据毫发无损。";
  } else if (score >= 65) {
    stars = 2;
    comment =
      "故障已排除，但过程仍有可改进之处。复盘证据链和操作节奏可以拿到更高评价。";
  }
  return {
    score,
    stars,
    elapsed: round1(elapsed),
    data_integrity: round1(integrity),
    breakdown,
    comment,
    mistakes: session.mistakes,
    wrong_diagnoses: session.wrong_diagnoses,
    verify_passed: session.verification_passed,
    case_id: caseData.id,
  };
}

// ------------------------------------------------------------------ save system
export function defaultCaseEntry() {
  return { cleared: false, stars: 0, best_score: 0, best_time: 0, completions: 0 };
}

export function defaultSave() {
  return {
    save_version: SAVE_VERSION,
    app_version: APP_VERSION,
    settings: deepClone(DEFAULT_SETTINGS),
    player: { level: 1, xp: 0, coins: STARTING_COINS, total_stars: 0, unlocked_tools: [], badges: [] },
    progress: { current_case: null, cases: {} },
    stats: { total_mistakes: 0, total_play_seconds: 0 },
  };
}

export function xpToNext(level) {
  return 100 + (Math.max(1, level) - 1) * 60;
}

export function levelTitle(level) {
  return LEVEL_TITLES[Math.min(Math.max(0, level - 1), LEVEL_TITLES.length - 1)];
}

function mergeDeep(defaultValue, loaded) {
  if (isObject(defaultValue)) {
    if (!isObject(loaded)) return deepClone(defaultValue);
    const merged = { ...loaded };
    for (const key of Object.keys(defaultValue)) {
      if (Object.prototype.hasOwnProperty.call(loaded, key)) {
        merged[key] = mergeDeep(defaultValue[key], loaded[key]);
      } else {
        merged[key] = deepClone(defaultValue[key]);
      }
    }
    return merged;
  }
  if (Array.isArray(defaultValue)) return Array.isArray(loaded) ? loaded : deepClone(defaultValue);
  if (typeof defaultValue === "boolean") return typeof loaded === "boolean" ? loaded : defaultValue;
  if (typeof defaultValue === "number") {
    return typeof loaded === "number" && Number.isFinite(loaded) ? loaded : defaultValue;
  }
  if (typeof defaultValue === "string") return typeof loaded === "string" ? loaded : defaultValue;
  return loaded === null || loaded === undefined ? deepClone(defaultValue) : loaded;
}

export function clampInt(value, fallback, lo, hi) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(lo, Math.min(hi, Math.trunc(value)));
}

export function normalizeSave(raw, cases = null) {
  let data;
  if (isObject(raw)) {
    data = mergeDeep(defaultSave(), raw);
  } else {
    data = defaultSave();
  }

  if (!isObject(data.settings)) data.settings = deepClone(DEFAULT_SETTINGS);
  for (const key of ["master_volume", "sfx_volume", "ambient_volume"]) {
    data.settings[key] = clampInt(data.settings[key], DEFAULT_SETTINGS[key], 0, 100);
  }
  data.settings.text_speed = clampInt(
    data.settings.text_speed,
    DEFAULT_SETTINGS.text_speed,
    0,
    100,
  );
  for (const key of ["muted", "fullscreen"]) {
    if (typeof data.settings[key] !== "boolean") data.settings[key] = DEFAULT_SETTINGS[key];
  }

  if (!isObject(data.player)) data.player = deepClone(defaultSave().player);
  data.player.level = Math.max(1, clampInt(data.player.level, 1, 1, 999));
  data.player.xp = clampInt(data.player.xp, 0, 0, 1e9);
  data.player.coins = clampInt(data.player.coins, 0, 0, 1e9);
  let tools = data.player.unlocked_tools;
  if (!Array.isArray(tools)) tools = [];
  const seen = [];
  for (const tool of tools) {
    if (typeof tool === "string" && tool && !seen.includes(tool)) seen.push(tool);
  }
  data.player.unlocked_tools = seen;
  if (!Array.isArray(data.player.badges)) data.player.badges = [];
  data.player.badges = [...new Set(data.player.badges.filter((badge) => typeof badge === "string" && badge.trim()))];

  if (!isObject(data.progress)) data.progress = { current_case: null, cases: {} };
  if (typeof data.progress.current_case !== "string" || !data.progress.current_case) {
    data.progress.current_case = null;
  }
  if (!isObject(data.progress.cases)) data.progress.cases = {};
  for (const [cid, entry] of Object.entries(data.progress.cases)) {
    if (!isObject(entry)) {
      data.progress.cases[cid] = defaultCaseEntry();
      continue;
    }
    entry.cleared = Boolean(entry.cleared);
    entry.stars = clampInt(entry.stars, 0, 0, 3);
    for (const key of ["best_score", "best_time"]) {
      if (typeof entry[key] !== "number" || !Number.isFinite(entry[key])) entry[key] = 0;
    }
    entry.completions = clampInt(entry.completions, 0, 0, 1e9);
  }

  if (Array.isArray(cases)) {
    for (const c of cases) {
      if (!data.progress.cases[c.id]) data.progress.cases[c.id] = defaultCaseEntry();
    }
    data.player.total_stars = cases.reduce(
      (sum, c) => sum + (data.progress.cases[c.id]?.stars || 0),
      0,
    );
  } else {
    data.player.total_stars = Object.values(data.progress.cases).reduce(
      (sum, e) => sum + (isObject(e) ? e.stars || 0 : 0),
      0,
    );
  }

  if (!isObject(data.stats)) data.stats = { total_mistakes: 0, total_play_seconds: 0 };
  data.stats.total_mistakes = clampInt(data.stats.total_mistakes, 0, 0, 1e9);
  if (
    typeof data.stats.total_play_seconds !== "number" ||
    !Number.isFinite(data.stats.total_play_seconds)
  ) {
    data.stats.total_play_seconds = 0;
  }
  data.save_version = SAVE_VERSION;
  data.app_version = APP_VERSION;
  return data;
}

export function isCaseUnlocked(caseData, save, initialTools = []) {
  const entries = save?.progress?.cases || {};
  const requirements = [...new Set([caseData.requires_case, ...(caseData.requires_cases || [])].filter(Boolean))];
  const missingCase = requirements.find((id) => !entries[id]?.cleared);
  if (missingCase) return [false, `需先通关前置案件 ${missingCase}`];
  const earned = new Set([
    ...(save?.player?.unlocked_tools || []),
    ...(initialTools || []),
  ]);
  const missing = (caseData.required_tools || []).filter((tool) => !earned.has(tool));
  if (missing.length) return [false, `需要工具：${missing.join("、")}`];
  return [true, ""];
}

export function caseStatus(caseData, save, initialTools = []) {
  const entry = save?.progress?.cases?.[caseData.id] || {};
  if (entry.cleared) return "completed";
  const [unlocked] = isCaseUnlocked(caseData, save, initialTools);
  return unlocked ? "unlocked" : "locked";
}

export function nextPlayableCase(cases, save, initialTools = []) {
  let fallback = null;
  const entries = save?.progress?.cases || {};
  for (const c of cases) {
    const [unlocked] = isCaseUnlocked(c, save, initialTools);
    if (!unlocked) continue;
    if (!fallback) fallback = c;
    if (!entries[c.id]?.cleared) return c;
  }
  return fallback;
}

export function nextCaseAfter(caseId, cases, save, initialTools = []) {
  const idx = cases.findIndex((c) => c.id === caseId);
  if (idx < 0) return null;
  for (const c of cases.slice(idx + 1)) {
    const [unlocked] = isCaseUnlocked(c, save, initialTools);
    if (unlocked) return c;
  }
  return null;
}

export function recordCaseCompletion(save, caseData, settlement) {
  const player = save.player || (save.player = {});
  if (!save.progress) save.progress = { current_case: null, cases: {} };
  if (!save.progress.cases) save.progress.cases = {};
  const entries = save.progress.cases;
  if (!entries[caseData.id]) entries[caseData.id] = defaultCaseEntry();
  const entry = entries[caseData.id];
  const firstClear = !entry.cleared;

  const reward = caseData.reward || {};
  const baseCoins = parseInt(reward.coins || 0, 10) || 0;
  const clearBonus = parseInt(reward.first_clear_bonus || 0, 10) || 0;
  const baseXp = parseInt(reward.xp || 0, 10) || 0;
  const coinsGain = firstClear ? baseCoins + clearBonus : Math.round(baseCoins * 0.3);
  const xpGain = firstClear ? baseXp : Math.round(baseXp * 0.2);
  const badge = typeof reward.badge === "string" ? reward.badge.trim() : "";
  if (!Array.isArray(player.badges)) player.badges = [];
  if (firstClear && badge && !player.badges.includes(badge)) player.badges.push(badge);

  const newTools = [];
  if (!Array.isArray(player.unlocked_tools)) player.unlocked_tools = [];
  for (const tool of reward.unlock_tools || []) {
    if (!player.unlocked_tools.includes(tool)) {
      player.unlocked_tools.push(tool);
      newTools.push(tool);
    }
  }

  const stars = clampInt(settlement.stars, 1, 1, 3);
  const oldStars = entry.stars || 0;
  const starsImproved = stars > oldStars;
  entry.stars = Math.max(oldStars, stars);
  entry.cleared = true;
  entry.completions = (entry.completions || 0) + 1;
  if (settlement.score > (entry.best_score || 0)) entry.best_score = settlement.score;
  const elapsed = settlement.elapsed || 0;
  if (!entry.best_time || (elapsed && elapsed < entry.best_time)) entry.best_time = elapsed;
  entry.last_cleared_at = new Date().toISOString();

  const levelBefore = player.level || 1;
  player.coins = (player.coins || 0) + coinsGain;
  let xp = (player.xp || 0) + xpGain;
  let level = levelBefore;
  while (xp >= xpToNext(level)) {
    xp -= xpToNext(level);
    level += 1;
  }
  player.xp = xp;
  player.level = level;
  player.total_stars = Object.values(entries).reduce(
    (sum, e) => sum + (e.stars || 0),
    0,
  );

  if (!save.stats) save.stats = { total_mistakes: 0, total_play_seconds: 0 };
  save.stats.total_mistakes = (save.stats.total_mistakes || 0) + (settlement.mistakes || 0);
  save.stats.total_play_seconds =
    (save.stats.total_play_seconds || 0) + (settlement.elapsed || 0);

  return {
    firstClear,
    coins: coinsGain,
    xp: xpGain,
    levelBefore,
    levelAfter: level,
    levelsGained: level - levelBefore,
    unlockedTools: newTools,
    badge: firstClear ? badge : "",
    firstClearBonus: firstClear ? clearBonus : 0,
    stars: entry.stars,
    starsImproved,
  };
}

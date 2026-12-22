// Browser audio: same semantic event names as core/audio.py, with silent
// fallback, 80ms per-event throttling and looped ambient tracks.
import { DEFAULT_SETTINGS } from "./core.js";

export const SFX_FILES = {
  ui_hover: "ui_hover.wav",
  ui_click: "ui_click.wav",
  window_open: "window_open.wav",
  window_close: "window_close.wav",
  clue_found: "clue_found.wav",
  terminal_key: "terminal_key.wav",
  error_alert: "error_alert.wav",
  diagnosis_ok: "diagnosis_ok.wav",
  diagnosis_wrong: "diagnosis_wrong.wav",
  repair_start: "repair_start.wav",
  repair_done: "repair_done.wav",
  reboot_down: "reboot_down.wav",
  reboot_up: "reboot_up.wav",
  verify_pass: "verify_pass.wav",
  verify_fail: "verify_fail.wav",
  settlement_star: "settlement_star.wav",
  level_up: "level_up.wav",
};

export const AMBIENT_FILES = {
  ambient_lobby: "ambient_lobby.wav",
  ambient_desktop: "ambient_desktop.wav",
  ambient_stress_test: "ambient_stress_test.wav",
};

export const MIN_COOLDOWN_MS = 80;

export class AudioManager {
  constructor(baseUrl = "./audio/") {
    this.baseUrl = baseUrl;
    this.settings = { ...DEFAULT_SETTINGS };
    this.effects = new Map();
    this.lastPlayed = new Map();
    this.ambientEl = null;
    this.currentAmbient = null;
    this.unlocked = false;
    this.failed = new Set();
  }

  applySettings(settings = {}) {
    this.settings = { ...this.settings, ...settings };
    if (this.ambientEl) {
      const level = this.ambientLevel();
      this.ambientEl.volume = level;
      this.ambientEl.muted = this.settings.muted;
      if (this.unlocked && level > 0 && this.ambientEl.paused) {
        this.ambientEl.play().catch(() => {});
      } else if (level <= 0 && !this.ambientEl.paused) {
        this.ambientEl.pause();
      }
    }
  }

  sfxLevel() {
    if (this.settings.muted) return 0;
    return (this.settings.master_volume / 100) * (this.settings.sfx_volume / 100);
  }

  ambientLevel() {
    if (this.settings.muted) return 0;
    return (this.settings.master_volume / 100) * (this.settings.ambient_volume / 100);
  }

  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    if (this.ambientEl && this.ambientLevel() > 0 && this.ambientEl.paused) {
      this.ambientEl.play().catch(() => {});
    }
  }

  playSfx(eventName) {
    if (!SFX_FILES[eventName] || this.sfxLevel() <= 0) return;
    const now = performance.now();
    const last = this.lastPlayed.get(eventName) || 0;
    if (now - last < MIN_COOLDOWN_MS) return;
    this.lastPlayed.set(eventName, now);
    try {
      let audio = this.effects.get(eventName);
      if (!audio) {
        audio = new Audio(`${this.baseUrl}${SFX_FILES[eventName]}`);
        audio.preload = "auto";
        this.effects.set(eventName, audio);
      }
      audio.volume = this.sfxLevel();
      audio.currentTime = 0;
      audio.play().catch(() => {
        this.failed.add(eventName);
      });
    } catch {
      this.failed.add(eventName);
    }
  }

  setAmbient(name) {
    if (!AMBIENT_FILES[name] || name === this.currentAmbient) {
      this.applySettings(this.settings);
      return;
    }
    this.currentAmbient = name;
    if (this.ambientEl) this.ambientEl.pause();
    try {
      this.ambientEl = new Audio(`${this.baseUrl}${AMBIENT_FILES[name]}`);
      this.ambientEl.loop = true;
      this.ambientEl.preload = "auto";
      this.ambientEl.volume = this.ambientLevel();
      if (this.unlocked && this.ambientLevel() > 0) {
        this.ambientEl.play().catch(() => {
          this.failed.add(name);
        });
      }
    } catch {
      this.failed.add(name);
    }
  }

  stopAmbient() {
    this.currentAmbient = null;
    if (this.ambientEl) {
      this.ambientEl.pause();
      this.ambientEl = null;
    }
  }
}

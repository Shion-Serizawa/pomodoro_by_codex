export {};

declare global {
  interface WakeLockSentinel extends EventTarget {
    released: boolean;
    release(): Promise<void>;
  }

  interface Navigator {
    wakeLock?: {
      request(type: "screen"): Promise<WakeLockSentinel>;
    };
  }

  interface BeforeInstallPromptEvent extends Event {
    prompt(): Promise<void>;
    readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  }
}

type Phase = "idle" | "focus" | "break" | "long_break";

type TickHandler = (ms: number) => void;
type DoneHandler = () => void;

interface TimerCallbacks {
  onTick: TickHandler;
  onDone: DoneHandler;
}

interface SettingsV1 {
  workMin: number;
  breakMin: number;
  longBreakMin: number;
  cyclesPerLong: number;
  autoStartNext: boolean;
  useWakeLock: boolean;
}

class Timer {
  #endAt = 0;
  #remaining = 0;
  #running = false;
  #id: number | null = null;
  #callbacks: TimerCallbacks | null = null;

  start(ms: number, onTick: TickHandler, onDone: DoneHandler) {
    this.stop();
    this.#callbacks = { onTick, onDone };
    this.#remaining = ms;
    this.#endAt = Date.now() + ms;
    this.#running = true;
    this.#tick();
  }

  pause() {
    if (!this.#running) return;
    this.#remaining = Math.max(0, this.#endAt - Date.now());
    this.#running = false;
    if (this.#id !== null) {
      clearTimeout(this.#id);
      this.#id = null;
    }
    this.#callbacks?.onTick(this.#remaining);
  }

  resume() {
    if (this.#running || !this.#remaining || !this.#callbacks) return;
    const { onTick, onDone } = this.#callbacks;
    this.start(this.#remaining, onTick, onDone);
  }

  stop() {
    this.#running = false;
    if (this.#id !== null) {
      clearTimeout(this.#id);
      this.#id = null;
    }
    this.#remaining = 0;
  }

  get remaining() {
    if (this.#running) {
      return Math.max(0, this.#endAt - Date.now());
    }
    return this.#remaining;
  }

  get running() {
    return this.#running;
  }

  #tick() {
    if (!this.#callbacks) return;
    const left = Math.max(0, this.#endAt - Date.now());
    this.#callbacks.onTick(left);
    if (left <= 0) {
      this.#running = false;
      this.#remaining = 0;
      this.#callbacks.onDone();
      return;
    }
    const delay = left < 1_000 ? 100 : 250;
    this.#id = setTimeout(() => this.#tick(), delay) as unknown as number;
  }
}

const STORAGE_KEY = "pomodoro:v1:settings";
const DEFAULT_SETTINGS: SettingsV1 = {
  workMin: 25,
  breakMin: 5,
  longBreakMin: 15,
  cyclesPerLong: 4,
  autoStartNext: false,
  useWakeLock: false,
};

const settingsForm = document.getElementById("settingsForm") as HTMLFormElement;
const workInput = document.getElementById("workLength") as HTMLInputElement;
const breakInput = document.getElementById("breakLength") as HTMLInputElement;
const longBreakInput = document.getElementById("longBreakLength") as HTMLInputElement;
const cyclesInput = document.getElementById("cyclesPerLong") as HTMLInputElement;
const autoStartToggle = document.getElementById("autoStartToggle") as HTMLInputElement;
const wakeLockToggle = document.getElementById("wakeLockToggle") as HTMLInputElement;

const startButton = document.getElementById("startButton") as HTMLButtonElement;
const pauseButton = document.getElementById("pauseButton") as HTMLButtonElement;
const resumeButton = document.getElementById("resumeButton") as HTMLButtonElement;
const resetButton = document.getElementById("resetButton") as HTMLButtonElement;

const stateLabel = document.getElementById("timerState") as HTMLParagraphElement;
const timeDisplay = document.getElementById("timeDisplay") as HTMLParagraphElement;
const cycleInfo = document.getElementById("cycleInfo") as HTMLParagraphElement;

const overlay = document.getElementById("overlay") as HTMLElement;
const overlayTitle = document.getElementById("overlayTitle") as HTMLElement;
const overlayMessage = document.getElementById("overlayMessage") as HTMLElement;
const overlayPrimary = document.getElementById("overlayPrimary") as HTMLButtonElement;
const overlaySecondary = document.getElementById("overlaySecondary") as HTMLButtonElement;
const toastTemplate = document.getElementById("toastTemplate") as HTMLTemplateElement;
const installButton = document.getElementById("installButton") as HTMLButtonElement;
const fullscreenButton = document.getElementById("fullscreenButton") as HTMLButtonElement;

const timer = new Timer();
let settings = loadSettings();
let currentPhase: Phase = "idle";
let completedFocusCycles = 0;
let pendingNextPhase: Phase | null = null;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let wakeLock: WakeLockSentinel | null = null;

function loadSettings(): SettingsV1 {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SettingsV1>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (error) {
    console.warn("Failed to load settings", error);
    return { ...DEFAULT_SETTINGS };
  }
}

function persistSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function initSettingsForm() {
  workInput.value = String(settings.workMin);
  breakInput.value = String(settings.breakMin);
  longBreakInput.value = String(settings.longBreakMin);
  cyclesInput.value = String(settings.cyclesPerLong);
  autoStartToggle.checked = settings.autoStartNext;
  wakeLockToggle.checked = settings.useWakeLock;

  if (!("wakeLock" in navigator)) {
    wakeLockToggle.disabled = true;
    wakeLockToggle.checked = false;
    settings.useWakeLock = false;
  }
}

function msFromMinutes(minutes: number) {
  return minutes * 60 * 1000;
}

function formatTime(ms: number) {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
}

function phaseLabel(phase: Phase) {
  switch (phase) {
    case "focus":
      return "作業";
    case "break":
      return "休憩";
    case "long_break":
      return "長休憩";
    default:
      return "待機";
  }
}

function updateTimeDisplay(ms: number) {
  const safeMs = Math.max(0, ms);
  const formatted = formatTime(safeMs);
  timeDisplay.textContent = formatted;
  const minutes = Math.floor(safeMs / 60000);
  const seconds = Math.floor((safeMs % 60000) / 1000);
  timeDisplay.setAttribute("aria-label", `残り${minutes}分${seconds}秒`);
  document.title = currentPhase === "idle"
    ? "Pomodoro Timer"
    : `${formatted} • ${phaseLabel(currentPhase)}`;
}

function cycleSummary() {
  if (currentPhase === "focus") {
    const remainingToLong = settings.cyclesPerLong -
      (completedFocusCycles % settings.cyclesPerLong);
    return `サイクル ${
      completedFocusCycles + 1
    } / ${settings.cyclesPerLong}（長休憩まであと${remainingToLong}回）`;
  }
  if (completedFocusCycles === 0) {
    return "サイクルはまだ開始していません";
  }
  const remainder = settings.cyclesPerLong -
    (completedFocusCycles % settings.cyclesPerLong || settings.cyclesPerLong);
  return `完了サイクル: ${completedFocusCycles}（長休憩まであと${remainder}回）`;
}

function updateStateUI() {
  stateLabel.textContent = phaseLabel(currentPhase);
  startButton.disabled = currentPhase !== "idle";
  pauseButton.disabled = currentPhase === "idle" || !timer.running;
  resumeButton.disabled = currentPhase === "idle" || timer.running || timer.remaining <= 0;
  resetButton.disabled = currentPhase === "idle" && !timer.running;
  cycleInfo.textContent = cycleSummary();
}

function getPhaseDuration(phase: Phase) {
  switch (phase) {
    case "focus":
      return msFromMinutes(settings.workMin);
    case "break":
      return msFromMinutes(settings.breakMin);
    case "long_break":
      return msFromMinutes(settings.longBreakMin);
    default:
      return 0;
  }
}

function startPhase(phase: Phase) {
  currentPhase = phase;
  pendingNextPhase = null;
  hideOverlay();
  const duration = getPhaseDuration(phase);
  if (duration <= 0) {
    updateTimeDisplay(0);
    updateStateUI();
    return;
  }
  timer.start(duration, updateTimeDisplay, handlePhaseComplete);
  updateStateUI();
  announce(`「${phaseLabel(phase)}」を開始しました`);
  if (settings.useWakeLock) {
    void acquireWakeLock();
  } else {
    releaseWakeLock();
  }
}

function handlePhaseComplete() {
  if (currentPhase === "focus") {
    completedFocusCycles += 1;
  }
  const nextPhase = decideNextPhase();
  pendingNextPhase = nextPhase;
  notifyPhaseCompletion(currentPhase, nextPhase);
  releaseWakeLock();

  if (settings.autoStartNext) {
    showToast(`${phaseLabel(currentPhase)}が終了しました。${phaseLabel(nextPhase)}を開始します。`);
    startPhase(nextPhase);
    return;
  }
  showOverlay(nextPhase);
}

function decideNextPhase(): Phase {
  if (currentPhase === "focus") {
    if (settings.cyclesPerLong > 0 && completedFocusCycles % settings.cyclesPerLong === 0) {
      return "long_break";
    }
    return "break";
  }
  return "focus";
}

function showOverlay(nextPhase: Phase) {
  overlay.removeAttribute("hidden");
  switch (nextPhase) {
    case "break":
      overlayTitle.textContent = "お疲れさま！";
      overlayMessage.textContent = `${settings.breakMin}分の休憩を取りましょう。`;
      overlayPrimary.textContent = "休憩を開始";
      overlaySecondary.textContent = "スキップ";
      break;
    case "long_break":
      overlayTitle.textContent = "長休憩の時間です";
      overlayMessage.textContent = `${settings.longBreakMin}分しっかり休みましょう。`;
      overlayPrimary.textContent = "長休憩を開始";
      overlaySecondary.textContent = "スキップ";
      break;
    default:
      overlayTitle.textContent = "再開しましょう";
      overlayMessage.textContent = "次の作業サイクルを始めます。";
      overlayPrimary.textContent = "作業を再開";
      overlaySecondary.textContent = "あとで";
      break;
  }
  overlayPrimary.focus();
}

function hideOverlay() {
  if (!overlay.hasAttribute("hidden")) {
    overlay.setAttribute("hidden", "true");
  }
}

async function requestFullscreen() {
  if (document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen();
  } catch (error) {
    console.warn("Fullscreen request rejected", error);
  }
}

function handleStart() {
  // 開始時は全画面を要求しない
  void requestNotificationPermission();
  completedFocusCycles = 0;
  startPhase("focus");
}

function handlePause() {
  timer.pause();
  updateStateUI();
}

function handleResume() {
  timer.resume();
  updateStateUI();
}

function handleReset() {
  timer.stop();
  currentPhase = "idle";
  pendingNextPhase = null;
  completedFocusCycles = 0;
  updateTimeDisplay(msFromMinutes(settings.workMin));
  updateStateUI();
  document.title = "Pomodoro Timer";
  releaseWakeLock();
}

function saveSettingsFromForm() {
  const values = new FormData(settingsForm);
  const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
  settings = {
    workMin: clamp(Number(values.get("work")) || DEFAULT_SETTINGS.workMin, 1, 180),
    breakMin: clamp(Number(values.get("break")) || DEFAULT_SETTINGS.breakMin, 1, 60),
    longBreakMin: clamp(Number(values.get("longBreak")) || DEFAULT_SETTINGS.longBreakMin, 1, 60),
    cyclesPerLong: clamp(
      Number(values.get("cyclesPerLong")) || DEFAULT_SETTINGS.cyclesPerLong,
      1,
      12,
    ),
    autoStartNext: autoStartToggle.checked,
    useWakeLock: wakeLockToggle.checked && "wakeLock" in navigator,
  };
  persistSettings();
  if (currentPhase === "idle") {
    updateTimeDisplay(msFromMinutes(settings.workMin));
  }
  if (settings.useWakeLock && timer.running) {
    void acquireWakeLock();
  } else if (!settings.useWakeLock) {
    releaseWakeLock();
  }
  updateStateUI();
}

function showToast(message: string, duration = 3000) {
  const templateNode = toastTemplate.content.firstElementChild;
  if (!templateNode) return;
  const toast = templateNode.cloneNode(true) as HTMLElement;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("fade-out");
    toast.addEventListener("animationend", () => toast.remove(), { once: true });
  }, duration);
}

function announce(message: string) {
  const liveRegion = document.createElement("div");
  liveRegion.setAttribute("role", "status");
  liveRegion.setAttribute("aria-live", "polite");
  liveRegion.className = "sr-only";
  liveRegion.textContent = message;
  document.body.appendChild(liveRegion);
  setTimeout(() => liveRegion.remove(), 1000);
}

async function requestNotificationPermission() {
  if (!("Notification" in globalThis)) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  const result = await Notification.requestPermission();
  return result === "granted";
}

function notifyPhaseCompletion(current: Phase, next: Phase) {
  if (!("Notification" in globalThis) || Notification.permission !== "granted") {
    return;
  }
  new Notification(`${phaseLabel(current)}が終了`, {
    body: `${phaseLabel(next)}を開始する準備ができました`,
    tag: "pomodoro-phase",
  });
}

async function acquireWakeLock() {
  if (!("wakeLock" in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock!.request("screen");
    wakeLock.addEventListener("release", () => {
      if (settings.useWakeLock && timer.running) {
        void acquireWakeLock();
      }
    }, { once: true });
  } catch (error) {
    console.warn("Wake Lock unavailable", error);
    showToast("Wake Lockを取得できませんでした", 4000);
  }
}

function releaseWakeLock() {
  if (!wakeLock) return;
  wakeLock.release().catch((error) => {
    console.warn("Failed to release Wake Lock", error);
  });
  wakeLock = null;
}

function registerWakeLockVisibilityHandler() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && settings.useWakeLock && timer.running) {
      void acquireWakeLock();
    }
  });
}

function registerShortcuts() {
  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
      return;
    }
    if (event.code === "Space") {
      event.preventDefault();
      if (timer.running) {
        handlePause();
      } else if (currentPhase !== "idle" && timer.remaining > 0) {
        handleResume();
      } else {
        handleStart();
      }
    }
    if (event.code === "Enter" && !overlay.hasAttribute("hidden")) {
      event.preventDefault();
      overlayPrimary.click();
    }
    if (event.code === "Escape" && !overlay.hasAttribute("hidden")) {
      event.preventDefault();
      overlaySecondary.click();
    }
  });
}

function initInstallPrompt() {
  globalThis.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    installButton.hidden = false;
  });

  installButton.addEventListener("click", async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      showToast("インストールを開始しました");
    }
    deferredPrompt = null;
    installButton.hidden = true;
  });
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.warn("Service worker registration failed", error);
    });
  }
}

function initOverlayActions() {
  overlayPrimary.addEventListener("click", () => {
    if (!pendingNextPhase) return;
    startPhase(pendingNextPhase);
  });

  overlaySecondary.addEventListener("click", () => {
    hideOverlay();
    const next = pendingNextPhase;
    pendingNextPhase = null;
    if (next === "focus") {
      currentPhase = "idle";
      updateTimeDisplay(msFromMinutes(settings.workMin));
      updateStateUI();
      document.title = "Pomodoro Timer";
      return;
    }
    startPhase("focus");
  });
}

function bindEvents() {
  startButton.addEventListener("click", handleStart);
  pauseButton.addEventListener("click", handlePause);
  resumeButton.addEventListener("click", handleResume);
  resetButton.addEventListener("click", handleReset);
  settingsForm.addEventListener("change", saveSettingsFromForm);
  settingsForm.addEventListener("input", (event) => {
    const target = event.target as HTMLInputElement;
    if (target && target.validity.valid) {
      saveSettingsFromForm();
    }
  });
}

function bindFullscreenControl() {
  const syncLabel = () => {
    const isFull = !!document.fullscreenElement;
    fullscreenButton.textContent = isFull ? "全画面終了" : "全画面";
    fullscreenButton.setAttribute("aria-pressed", String(isFull));
    fullscreenButton.setAttribute("aria-label", isFull ? "全画面を終了" : "全画面にする");
  };
  syncLabel();

  fullscreenButton.addEventListener("click", async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (e) {
      console.warn("Fullscreen toggle failed", e);
      showToast("全画面の切り替えに失敗しました");
    } finally {
      syncLabel();
    }
  });

  document.addEventListener("fullscreenchange", syncLabel);
}

function init() {
  initSettingsForm();
  bindEvents();
  initOverlayActions();
  registerShortcuts();
  bindFullscreenControl();
  registerWakeLockVisibilityHandler();
  initInstallPrompt();
  registerServiceWorker();
  updateTimeDisplay(msFromMinutes(settings.workMin));
  updateStateUI();
}

init();

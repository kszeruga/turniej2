import { db, ref, onValue, serverNow } from "./firebase-common.js";

const timerEl = document.querySelector("#timer");
const timerStatusEl = document.querySelector("#timerStatus");
const messageRegion = document.querySelector("#messageRegion");
const messageText = document.querySelector("#messageText");
const connectionStatus = document.querySelector("#connectionStatus");
const eventTitle = document.querySelector("#eventTitle");
const footerLogo = document.querySelector("#footerLogo");
const footerEl = document.querySelector(".display-footer");
const defaultTitle = eventTitle.textContent;
const defaultLogo = footerLogo.getAttribute("src");
const timerRegion = document.querySelector(".timer-region");
const timerId = timerIdFromPath();
const timerStatePath = timerId ? `tournament/timers/${timerId}` : "tournament/state";

const TIMER_DEFAULTS = {
  durationMs: 300000,
  remainingMs: 300000,
  endsAt: null,
  running: false
};

const SHARED_DEFAULTS = {
  title: "",
  titleScale: 100,
  message: "",
  messageScale: 100,
  messageVisible: false,
  timerVisible: true,
  footerLogo: ""
};

let sharedState = null;
let timerState = null;
let connected = false;

onValue(ref(db, ".info/connected"), snapshot => {
  connected = snapshot.val() === true;
  connectionStatus.textContent = connected ? "Połączono" : "Brak połączenia — oczekiwanie na synchronizację";
  connectionStatus.classList.toggle("offline", !connected);
}, () => {
  connectionStatus.textContent = "Nie można połączyć się z Firebase";
  connectionStatus.classList.add("offline");
});

onValue(stateRef(), snapshot => {
  sharedState = snapshot.val() || null;
  if (!timerId) timerState = sharedState;
  renderScreen();
}, error => {
  connectionStatus.textContent = "Błąd odczytu: " + error.message;
  connectionStatus.classList.add("offline");
});

if (timerId) {
  onValue(ref(db, timerStatePath), snapshot => {
    timerState = snapshot.val() || null;
    renderScreen();
  }, error => {
    connectionStatus.textContent = "Błąd odczytu: " + error.message;
    connectionStatus.classList.add("offline");
  });
}

function renderScreen() {
  const shared = {
    ...SHARED_DEFAULTS,
    ...(sharedState || {})
  };

  timerRegion.hidden = shared.timerVisible === false;
  messageRegion.hidden = !(shared.messageVisible && shared.message && shared.message.trim());
  messageText.textContent = shared.message || "";
  eventTitle.textContent = shared.title && shared.title.trim() ? shared.title : defaultTitle;
  document.documentElement.style.setProperty("--title-scale", scaleOf(shared.titleScale));
  document.documentElement.style.setProperty("--message-scale", scaleOf(shared.messageScale));

  const hasCustomLogo = typeof shared.footerLogo === "string" && shared.footerLogo.startsWith("data:image/");
  const logo = hasCustomLogo ? shared.footerLogo : defaultLogo;
  footerEl.hidden = !logo;
  if (footerLogo.getAttribute("src") !== logo) footerLogo.src = logo;

  if (!timerState) {
    timerEl.textContent = "--:--";
    timerStatusEl.textContent = timerId ? "Oczekiwanie na konfigurację timera" : "Oczekiwanie na konfigurację";
    return;
  }

  const timer = normalizeTimer(timerState);

  renderTimer(timer);
}

function stateRef() {
  return ref(db, "tournament/state");
}

function normalizeTimer(value) {
  const timer = value || {};
  return {
    ...TIMER_DEFAULTS,
    ...timer,
    durationMs: Math.max(1000, Number(timer.durationMs) || TIMER_DEFAULTS.durationMs),
    remainingMs: Math.max(0, Number(timer.remainingMs) || TIMER_DEFAULTS.remainingMs),
    endsAt: Number.isFinite(Number(timer.endsAt)) ? Number(timer.endsAt) : null,
    running: timer.running === true
  };
}

function scaleOf(value) {
  const percent = Number(value);
  return Number.isFinite(percent) ? Math.min(300, Math.max(25, percent)) / 100 : 1;
}

function getRemainingMs(timer) {
  if (!timer) return 0;
  if (timer.running && Number.isFinite(timer.endsAt)) {
    return Math.max(0, timer.endsAt - serverNow());
  }
  return Math.max(0, Number(timer.remainingMs) || 0);
}

function renderTimer(timer = normalizeTimer(timerState)) {
  if (!timer) return;
  const totalSeconds = Math.ceil(getRemainingMs(timer) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  timerEl.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  if (timer.running && totalSeconds > 0) {
    timerStatusEl.textContent = "ODLICZANIE";
  } else if (totalSeconds === 0) {
    timerStatusEl.textContent = "KONIEC CZASU";
  } else {
    timerStatusEl.textContent = "PAUZA";
  }
}
setInterval(() => renderTimer(), 200);

function timerIdFromPath() {
  const match = window.location.pathname.match(/\/timer\/([^/]+)\/?$/i);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

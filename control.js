import { db, auth, stateRef, ref, onValue, set, update, serverTimestamp, serverNow } from "./firebase-common.js";
import {
  signInWithEmailAndPassword, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";

const $ = id => document.getElementById(id);
const DEFAULT_TIMER_ID = "default";
const loginPanel = $("loginPanel");
const controlPanel = $("controlPanel");
const loginError = $("loginError");
const actionStatus = $("actionStatus");
const timersList = $("timersList");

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

let state = null;
let timers = {};
let stopStateListener = null;
let stopTimersListener = null;

$("logoPickButton").addEventListener("click", () => $("logoFile").click());

function say(message, isError = false) {
  actionStatus.textContent = message;
  actionStatus.classList.toggle("error", isError);
}

function normalizeTimer(raw, fallbackLabel = "") {
  const timer = raw || {};
  return {
    label: typeof timer.label === "string" ? timer.label : fallbackLabel,
    durationMs: Math.max(1000, Number(timer.durationMs) || TIMER_DEFAULTS.durationMs),
    remainingMs: Math.max(0, Number(timer.remainingMs) || TIMER_DEFAULTS.remainingMs),
    endsAt: Number.isFinite(Number(timer.endsAt)) ? Number(timer.endsAt) : null,
    running: timer.running === true
  };
}

function currentSharedState() {
  const current = state || {};
  return {
    ...SHARED_DEFAULTS,
    ...current
  };
}

function timerIds() {
  return [DEFAULT_TIMER_ID, ...Object.keys(timers).sort((a, b) => timerLabelFor(a).localeCompare(timerLabelFor(b), "pl"))];
}

function timerLabelFor(timerId) {
  if (timerId === DEFAULT_TIMER_ID) return "Domyślny timer";
  const value = (timers[timerId]?.label || "").trim();
  return value || `Timer ${timerId}`;
}

function timerState(timerId) {
  if (timerId === DEFAULT_TIMER_ID) return normalizeTimer(state, "Domyślny timer");
  return normalizeTimer(timers[timerId], timerLabelFor(timerId));
}

function appBaseUrl() {
  return new URL("./", window.location.href);
}

function displayUrlFor(timerId) {
  if (timerId === DEFAULT_TIMER_ID) return new URL("index.html", appBaseUrl()).href;
  return new URL(`timer/${encodeURIComponent(timerId)}`, appBaseUrl()).href;
}

function timerRef(timerId) {
  return timerId === DEFAULT_TIMER_ID ? stateRef : ref(db, `tournament/timers/${timerId}`);
}

function renderSharedForms() {
  const shared = currentSharedState();
  $("titleInput").value = shared.title || "";
  $("titleScale").value = shared.titleScale || 100;
  $("messageInput").value = shared.message || "";
  $("messageScale").value = shared.messageScale || 100;
  $("messageVisible").checked = !!shared.messageVisible;
  $("timerVisible").checked = shared.timerVisible !== false;
}

function formatTime(ms) {
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function remainingMsForTimer(timerId) {
  const timer = timerState(timerId);
  if (timer.running && Number.isFinite(timer.endsAt)) return Math.max(0, timer.endsAt - serverNow());
  return Math.max(0, Number(timer.remainingMs) || 0);
}

function statusForTimer(timerId) {
  const timer = timerState(timerId);
  const totalSeconds = Math.ceil(remainingMsForTimer(timerId) / 1000);
  if (timer.running && totalSeconds > 0) return "ODLICZANIE";
  if (totalSeconds === 0) return "KONIEC CZASU";
  return "PAUZA";
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderTimersList() {
  const rows = timerIds().map(timerId => {
    const timer = timerState(timerId);
    const durationSeconds = Math.floor(timer.durationMs / 1000);
    const minutes = Math.floor(durationSeconds / 60);
    const seconds = durationSeconds % 60;
    const isDefault = timerId === DEFAULT_TIMER_ID;
    return `
      <article class="timer-card" data-timer-id="${escapeHtml(timerId)}">
        <div class="timer-card-header">
          <h3>${escapeHtml(timerLabelFor(timerId))}</h3>
          <a class="secondary-button" href="${escapeHtml(displayUrlFor(timerId))}" target="_blank" rel="noopener">Otwórz ekran</a>
        </div>
        <p class="muted small">URL: ${escapeHtml(displayUrlFor(timerId))}</p>
        ${isDefault ? "" : `
        <form class="stack timer-rename-form" data-action="rename-timer">
          <label>Nazwa timera</label>
          <input name="label" type="text" maxlength="120" value="${escapeHtml(timer.label || "")}" required>
          <div class="button-row">
            <button class="secondary-button" type="submit">Zapisz nazwę</button>
            <button class="danger-button" data-action="delete-timer" type="button">Usuń timer</button>
          </div>
        </form>`}
        <div class="timer-preview timer-card-preview" data-role="preview">--:--</div>
        <div class="timer-status" data-role="status">PAUZA</div>
        <form class="duration-form" data-action="set-duration">
          <div class="field">
            <label>Minuty</label>
            <input name="minutes" type="number" min="0" max="999" value="${minutes}" required>
          </div>
          <div class="field">
            <label>Sekundy</label>
            <input name="seconds" type="number" min="0" max="59" value="${seconds}" required>
          </div>
          <button class="secondary-button" type="submit">Ustaw czas</button>
        </form>
        <div class="button-row">
          <button class="primary-button" data-action="start-timer" type="button">Start / wznów</button>
          <button class="secondary-button" data-action="pause-timer" type="button">Pauza</button>
          <button class="danger-button" data-action="reset-timer" type="button">Reset</button>
        </div>
      </article>
    `;
  });
  timersList.innerHTML = rows.join("");
  renderLivePreviews();
}

function renderLivePreviews() {
  for (const card of timersList.querySelectorAll(".timer-card")) {
    const timerId = card.getAttribute("data-timer-id") || DEFAULT_TIMER_ID;
    const previewEl = card.querySelector('[data-role="preview"]');
    const statusEl = card.querySelector('[data-role="status"]');
    if (!previewEl || !statusEl) continue;
    previewEl.textContent = formatTime(remainingMsForTimer(timerId));
    statusEl.textContent = statusForTimer(timerId);
  }
}

setInterval(renderLivePreviews, 200);

function readDurationPair(minutes, seconds) {
  const m = Number(minutes);
  const s = Number(seconds);
  if (!Number.isInteger(m) || m < 0 || m > 999 || !Number.isInteger(s) || s < 0 || s > 59 || (m === 0 && s === 0)) {
    return null;
  }
  return (m * 60 + s) * 1000;
}

function timerPatchFor(timerId, patch) {
  if (timerId === DEFAULT_TIMER_ID) {
    return patch;
  }
  const allowed = {
    label: patch.label,
    durationMs: patch.durationMs,
    remainingMs: patch.remainingMs,
    endsAt: patch.endsAt,
    running: patch.running,
    updatedAt: patch.updatedAt
  };
  return Object.fromEntries(Object.entries(allowed).filter(([, value]) => value !== undefined));
}

async function saveTimerPatch(timerId, patch, message) {
  try {
    await update(timerRef(timerId), timerPatchFor(timerId, { ...patch, updatedAt: serverTimestamp() }));
    say(message);
  } catch (error) {
    say("Nie udało się zapisać: " + error.message, true);
  }
}

async function saveSharedPatch(patch, message) {
  try {
    await update(stateRef, { ...patch, updatedAt: serverTimestamp() });
    say(message);
  } catch (error) {
    say("Nie udało się zapisać: " + error.message, true);
  }
}

function slugify(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function nextTimerId(label, existingIds) {
  const base = slugify(label) || "timer";
  let candidate = base;
  let suffix = 2;
  while (existingIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

async function setTimerDuration(timerId, durationMs) {
  await saveTimerPatch(timerId, {
    durationMs,
    remainingMs: durationMs,
    endsAt: null,
    running: false
  }, `Ustawiono czas: ${timerLabelFor(timerId)}.`);
}

async function startTimer(timerId) {
  const remaining = remainingMsForTimer(timerId);
  if (remaining <= 0) {
    say(`Timer ${timerLabelFor(timerId)} doszedł do zera.`, true);
    return;
  }
  await saveTimerPatch(timerId, {
    remainingMs: remaining,
    endsAt: serverNow() + remaining,
    running: true
  }, `Uruchomiono: ${timerLabelFor(timerId)}.`);
}

async function pauseTimer(timerId) {
  await saveTimerPatch(timerId, {
    remainingMs: remainingMsForTimer(timerId),
    endsAt: null,
    running: false
  }, `Wstrzymano: ${timerLabelFor(timerId)}.`);
}

async function resetTimer(timerId) {
  const timer = timerState(timerId);
  await saveTimerPatch(timerId, {
    remainingMs: timer.durationMs,
    endsAt: null,
    running: false
  }, `Zresetowano: ${timerLabelFor(timerId)}.`);
}

async function forAllTimers(action, successMessage) {
  try {
    await Promise.all(timerIds().map(action));
    say(successMessage);
  } catch (error) {
    say("Nie udało się wykonać operacji: " + error.message, true);
  }
}

$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  loginError.textContent = "";
  try {
    await signInWithEmailAndPassword(auth, $("email").value.trim(), $("password").value);
  } catch (error) {
    loginError.textContent = readableAuthError(error);
  }
});

$("logoutButton").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, user => {
  loginPanel.hidden = !!user;
  controlPanel.hidden = !user;
  if (!user) {
    if (stopStateListener) stopStateListener();
    if (stopTimersListener) stopTimersListener();
    stopStateListener = null;
    stopTimersListener = null;
    state = null;
    timers = {};
    renderTimersList();
    return;
  }

  $("signedInAs").textContent = user.email || "Zalogowano";
  if (stopStateListener) stopStateListener();
  if (stopTimersListener) stopTimersListener();

  stopStateListener = onValue(stateRef, snapshot => {
    state = snapshot.val() || {};
    renderSharedForms();
    renderTimersList();
  }, error => say("Nie udało się odczytać stanu: " + error.message, true));

  stopTimersListener = onValue(ref(db, "tournament/timers"), snapshot => {
    timers = snapshot.val() || {};
    renderTimersList();
  }, error => say("Nie udało się odczytać listy timerów: " + error.message, true));
});

$("createTimerForm").addEventListener("submit", async event => {
  event.preventDefault();
  const label = $("newTimerLabel").value.trim();
  if (!label) {
    say("Podaj nazwę nowego timera.", true);
    return;
  }
  const id = nextTimerId(label, new Set(Object.keys(timers)));
  try {
    await update(ref(db, `tournament/timers/${id}`), {
      label,
      ...TIMER_DEFAULTS,
      updatedAt: serverTimestamp()
    });
    $("newTimerLabel").value = "";
    say(`Utworzono timer: ${label}.`);
  } catch (error) {
    say("Nie udało się utworzyć timera: " + error.message, true);
  }
});

timersList.addEventListener("submit", async event => {
  const card = event.target.closest(".timer-card");
  if (!card) return;
  const timerId = card.getAttribute("data-timer-id");
  if (!timerId) return;

  if (event.target.matches('[data-action="set-duration"]')) {
    event.preventDefault();
    const formData = new FormData(event.target);
    const durationMs = readDurationPair(formData.get("minutes"), formData.get("seconds"));
    if (!durationMs) {
      say("Podaj czas większy od zera (sekundy 0–59).", true);
      return;
    }
    await setTimerDuration(timerId, durationMs);
    return;
  }

  if (event.target.matches('[data-action="rename-timer"]')) {
    event.preventDefault();
    const formData = new FormData(event.target);
    const label = String(formData.get("label") || "").trim();
    if (!label) {
      say("Podaj nazwę timera.", true);
      return;
    }
    await saveTimerPatch(timerId, { label }, `Zmieniono nazwę: ${label}.`);
  }
});

timersList.addEventListener("click", async event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const card = button.closest(".timer-card");
  if (!card) return;
  const timerId = card.getAttribute("data-timer-id");
  if (!timerId) return;

  const action = button.getAttribute("data-action");
  if (action === "start-timer") await startTimer(timerId);
  if (action === "pause-timer") await pauseTimer(timerId);
  if (action === "reset-timer") await resetTimer(timerId);
  if (action === "delete-timer") {
    const label = timerLabelFor(timerId);
    if (!window.confirm(`Usunąć timer "${label}"?`)) return;
    try {
      await set(timerRef(timerId), null);
      say(`Usunięto: ${label}.`);
    } catch (error) {
      say("Nie udało się usunąć timera: " + error.message, true);
    }
  }
});

$("allTimersForm").addEventListener("submit", async event => {
  event.preventDefault();
  const durationMs = readDurationPair($("allDurationMinutes").value, $("allDurationSeconds").value);
  if (!durationMs) {
    say("Podaj czas większy od zera (sekundy 0–59).", true);
    return;
  }
  await forAllTimers(async timerId => {
    await update(timerRef(timerId), timerPatchFor(timerId, {
      durationMs,
      remainingMs: durationMs,
      endsAt: null,
      running: false,
      updatedAt: serverTimestamp()
    }));
  }, "Ustawiono czas dla wszystkich timerów.");
});

$("allStartButton").addEventListener("click", async () => {
  await forAllTimers(async timerId => {
    const remaining = remainingMsForTimer(timerId);
    if (remaining <= 0) return;
    await update(timerRef(timerId), timerPatchFor(timerId, {
      remainingMs: remaining,
      endsAt: serverNow() + remaining,
      running: true,
      updatedAt: serverTimestamp()
    }));
  }, "Uruchomiono wszystkie timery.");
});

$("allPauseButton").addEventListener("click", async () => {
  await forAllTimers(async timerId => {
    await update(timerRef(timerId), timerPatchFor(timerId, {
      remainingMs: remainingMsForTimer(timerId),
      endsAt: null,
      running: false,
      updatedAt: serverTimestamp()
    }));
  }, "Wstrzymano wszystkie timery.");
});

$("allResetButton").addEventListener("click", async () => {
  await forAllTimers(async timerId => {
    const timer = timerState(timerId);
    await update(timerRef(timerId), timerPatchFor(timerId, {
      remainingMs: timer.durationMs,
      endsAt: null,
      running: false,
      updatedAt: serverTimestamp()
    }));
  }, "Zresetowano wszystkie timery.");
});

$("messageForm").addEventListener("submit", async event => {
  event.preventDefault();
  await saveSharedPatch({
    message: $("messageInput").value,
    messageScale: readScale("messageScale"),
    messageVisible: $("messageVisible").checked
  }, "Zapisano komunikat (wspólny). ");
});

function readScale(id) {
  const value = Math.round(Number($(id).value));
  return Number.isFinite(value) ? Math.min(300, Math.max(25, value)) : 100;
}

$("titleForm").addEventListener("submit", async event => {
  event.preventDefault();
  await saveSharedPatch({
    title: $("titleInput").value.trim(),
    titleScale: readScale("titleScale")
  }, "Zapisano tytuł (wspólny).");
});

const MAX_LOGO_FILE_BYTES = 10 * 1024 * 1024;
const MAX_LOGO_WIDTH = 1500;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Nie można odczytać obrazu.")); };
    img.src = url;
  });
}

$("logoFile").addEventListener("change", async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    say("Wybrany plik nie jest obrazem.", true);
    input.value = "";
    return;
  }
  if (file.size > MAX_LOGO_FILE_BYTES) {
    say("Obraz jest za duży (maks. 10 MB).", true);
    input.value = "";
    return;
  }
  try {
    const img = await loadImage(file);
    const ratio = Math.min(1, MAX_LOGO_WIDTH / img.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    await saveSharedPatch({ footerLogo: canvas.toDataURL("image/png") }, "Zapisano grafikę (wspólną).");
  } catch (error) {
    say(error.message, true);
  }
  input.value = "";
});

$("logoResetButton").addEventListener("click", async () => {
  await saveSharedPatch({ footerLogo: "" }, "Usunięto grafikę.");
});

$("saveVisibilityButton").addEventListener("click", async () => {
  await saveSharedPatch({ timerVisible: $("timerVisible").checked }, "Zapisano widoczność timera (wspólną).");
});

function readableAuthError(error) {
  const code = error?.code || "";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    return "Nieprawidłowy e-mail lub hasło.";
  }
  if (code.includes("too-many-requests")) return "Za dużo prób. Spróbuj później.";
  if (code.includes("unauthorized-domain")) return "Ta domena nie jest dozwolona w Firebase Authentication.";
  return "Logowanie nie powiodło się: " + (error.message || code);
}

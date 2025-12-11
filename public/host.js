// host.js
const socket = io();

const $ = (id) => document.getElementById(id);
const toastEl = $("toast");

let roomCode = null;
let betDeadline = null;
let timerInterval = null;

// Toast helper
let toastTimeout = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.classList.add("hidden");
  }, 2500);
}

// CREATE ROOM
$("create-room-btn").addEventListener("click", () => {
  socket.emit("host:createRoom", {}, (res) => {
    if (!res.success) {
      showToast(res.error || "Error creating room.");
      return;
    }
    roomCode = res.code;
    enterHostMode(res.code);
  });
});

// JOIN EXISTING ROOM (optional)
$("join-room-btn").addEventListener("click", () => {
  const code = $("join-code-input").value.trim().toUpperCase();
  if (!code) {
    return showToast("Enter a room code.");
  }
  socket.emit("host:joinRoom", { code }, (res) => {
    if (!res.success) {
      showToast(res.error || "Error joining room.");
      return;
    }
    roomCode = code;
    enterHostMode(code, res.state);
  });
});

function enterHostMode(code, state) {
  $("room-setup-card").classList.add("hidden");
  $("host-main-card").classList.remove("hidden");
  $("question-card").classList.remove("hidden");
  $("resolve-card").classList.remove("hidden");
  $("leaderboard-card").classList.remove("hidden");
  $("room-code-label").textContent = code;

  if (state) {
    $("round-label").textContent = state.round || 0;
    renderPlayers(Object.values(state.players || {}));
    if (state.players) {
      renderLeaderboard(Object.values(state.players));
    }
    if (state.betDeadline && state.question) {
      betDeadline = state.betDeadline;
      startTimer();
    }
  }
}

// RESET GAME
$("reset-game-btn").addEventListener("click", () => {
  if (!roomCode) return;
  if (!confirm("Reset scores and rounds? Players will stay in the room.")) return;
  socket.emit("host:resetGame", { code: roomCode }, (res) => {
    if (!res.success) {
      return showToast(res.error || "Error resetting game.");
    }
    $("round-label").textContent = "0";
    $("host-timer").textContent = "--";
    betDeadline = null;
    stopTimer();
    renderPlayers(Object.values(res.players || {}));
    renderLeaderboard(Object.values(res.players || {}));
    showToast("Game reset.");
  });
});

// START ROUND
$("start-round-btn").addEventListener("click", () => {
  if (!roomCode) return;

  const questionText = $("question-input").value;
  const optionA = $("option-a-input").value;
  const optionB = $("option-b-input").value;
  const optionC = $("option-c-input").value;
  const timeLimitSec = parseInt($("time-limit-input").value, 10) || 30;

  socket.emit(
    "host:startRound",
    { code: roomCode, questionText, optionA, optionB, optionC, timeLimitSec },
    (res) => {
      if (!res.success) {
        return showToast(res.error || "Error starting round.");
      }
      $("round-label").textContent = res.round;
      betDeadline = res.betDeadline;
      startTimer();
      $("correct-option-select").value = "";
      $("bet-summary").textContent = "";
      showToast("Round started.");
    }
  );
});

// RESOLVE ROUND
$("resolve-btn").addEventListener("click", () => {
  if (!roomCode) return;
  const correctOption = $("correct-option-select").value;
  if (!correctOption) return showToast("Select the correct option.");

  socket.emit(
    "host:resolveRound",
    { code: roomCode, correctOption },
    (res) => {
      if (!res.success) {
        return showToast(res.error || "Error resolving round.");
      }
      betDeadline = null;
      stopTimer();
      renderLeaderboard(res.players || []);
      showToast(`Round resolved. Correct: ${correctOption}`);
    }
  );
});

// Socket events from server
socket.on("room:updatePlayers", (players) => {
  renderPlayers(players);
  renderLeaderboard(players);
});

socket.on("round:started", ({ round, betDeadline: deadline, question }) => {
  $("round-label").textContent = round;
  betDeadline = deadline;
  startTimer();
});

socket.on("round:betUpdate", ({ betsCount, totalBets }) => {
  const { A = 0, B = 0, C = 0 } = betsCount || {};
  $("bet-summary").textContent = `Bets this round – A: ${A}, B: ${B}, C: ${C} (total: ${totalBets})`;
});

socket.on("round:resolved", ({ players }) => {
  betDeadline = null;
  stopTimer();
  renderLeaderboard(players || []);
});

socket.on("game:reset", ({ players, round }) => {
  $("round-label").textContent = round || 0;
  renderPlayers(Object.values(players || {}));
  renderLeaderboard(Object.values(players || {}));
  betDeadline = null;
  stopTimer();
});

socket.on("host:disconnected", () => {
  // Not really used on host side, more for players
});

function renderPlayers(players) {
  const container = $("players-list");
  container.innerHTML = "";
  (players || []).forEach((p) => {
    const div = document.createElement("div");
    div.className = "player-pill";
    div.textContent = `${p.name} (${p.score} pts)`;
    container.appendChild(div);
  });
}

function renderLeaderboard(players) {
  const container = $("leaderboard");
  container.innerHTML = "";
  if (!players || !players.length) {
    container.textContent = "No players yet.";
    return;
  }
  const sorted = [...players].sort((a, b) => b.score - a.score);
  sorted.forEach((p, idx) => {
    const card = document.createElement("div");
    card.className = "lb-card";
    if (idx === 0) card.classList.add("first");

    const rank = document.createElement("div");
    rank.className = "lb-rank";
    rank.textContent = `#${idx + 1}`;

    const name = document.createElement("div");
    name.className = "lb-name";
    name.textContent = p.name;

    const score = document.createElement("div");
    score.className = "lb-score";
    score.innerHTML = `Points: <span>${p.score}</span>`;

    card.appendChild(rank);
    card.appendChild(name);
    card.appendChild(score);
    container.appendChild(card);
  });
}

// TIMER
function startTimer() {
  stopTimer();
  if (!betDeadline) {
    $("host-timer").textContent = "--";
    return;
  }
  updateTimer();
  timerInterval = setInterval(updateTimer, 250);
}

function stopTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
  $("host-timer").textContent = "--";
  $("host-timer").classList.remove("timer-warning", "timer-danger");
}

function updateTimer() {
  if (!betDeadline) return;
  const now = Date.now();
  let remaining = Math.max(0, Math.floor((betDeadline - now) / 1000));
  $("host-timer").textContent = `${remaining}s`;

  $("host-timer").classList.remove("timer-warning", "timer-danger");
  if (remaining <= 5) {
    $("host-timer").classList.add("timer-danger");
  } else if (remaining <= 10) {
    $("host-timer").classList.add("timer-warning");
  }

  if (remaining <= 0) {
    // Time-up; stop but don't clear yet to show 0
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

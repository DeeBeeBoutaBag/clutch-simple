// player.js
const socket = io();
const $ = (id) => document.getElementById(id);
const toastEl = $("toast");

let roomCode = null;
let betDeadline = null;
let timerInterval = null;
let myPlayerId = null;
let myScore = 1000;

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

// JOIN
$("join-btn").addEventListener("click", () => {
  const code = $("room-code-input").value.trim().toUpperCase();
  const name = $("player-name-input").value.trim();
  if (!code || !name) {
    return showToast("Enter code and name.");
  }

  socket.emit("player:joinRoom", { code, name }, (res) => {
    if (!res.success) {
      return showToast(res.error || "Unable to join room.");
    }
    roomCode = res.code;
    myPlayerId = res.playerId;
    $("join-card").classList.add("hidden");
    $("player-main-card").classList.remove("hidden");
    $("player-room-code").textContent = roomCode;
    $("player-name-label").textContent = name;
    if (res.players && res.players[myPlayerId]) {
      myScore = res.players[myPlayerId].score;
    }
    updateScoreLabel(myScore);
    renderLeaderboard(Object.values(res.players || {}));

    if (res.question) {
      renderQuestion(res.question);
    }
    if (res.betDeadline) {
      betDeadline = res.betDeadline;
      startTimer();
    }
  });
});

// SUBMIT BET
$("submit-bet-btn").addEventListener("click", () => {
  if (!roomCode) return;
  const choice = $("choice-select").value;
  const amount = parseInt($("bet-input").value, 10);

  socket.emit("player:bet", { code: roomCode, choice, amount }, (res) => {
    if (!res.success) {
      return showToast(res.error || "Error placing bet.");
    }
    $("bet-status").textContent = `Bet locked: ${amount} on ${choice}`;
    showToast("Bet submitted.");
  });
});

// Socket events
socket.on("round:started", ({ round, betDeadline: deadline, question }) => {
  betDeadline = deadline;
  renderQuestion(question);
  $("bet-status").textContent = "";
  $("choice-select").value = "";
  $("bet-input").value = "";
  startTimer();
});

socket.on("round:resolved", ({ correctOption, results, players }) => {
  betDeadline = null;
  stopTimer();
  renderLeaderboard(players || []);

  const myResult = (results || []).find((r) => r.playerId === myPlayerId);
  if (myResult) {
    myScore = myResult.newScore;
    updateScoreLabel(myScore);
    $("bet-status").textContent = `Round result: ${myResult.delta >= 0 ? "+" : ""}${
      myResult.delta
    } points. New score: ${myScore}. Correct answer: ${correctOption}`;
  } else {
    $("bet-status").textContent = `You didn't bet this round. Correct answer: ${correctOption}`;
  }
});

socket.on("room:updatePlayers", (players) => {
  renderLeaderboard(players || []);
  const me = (players || []).find((p) => p.id === myPlayerId);
  if (me) {
    myScore = me.score;
    updateScoreLabel(myScore);
  }
});

socket.on("game:reset", ({ players, round }) => {
  renderLeaderboard(Object.values(players || {}));
  const me = (players || []).find((p) => p.id === myPlayerId);
  if (me) {
    myScore = me.score;
    updateScoreLabel(myScore);
  }
  betDeadline = null;
  stopTimer();
  $("bet-status").textContent = "Game reset. Back to 1000.";
  $("question-text").textContent = "Waiting for host to start a round...";
  $("question-options").innerHTML = "";
});

socket.on("host:disconnected", () => {
  showToast("Host disconnected. Game may end or restart soon.");
});

// RENDER HELPERS
function renderQuestion(question) {
  if (!question) {
    $("question-text").textContent = "Waiting for host to start a round...";
    $("question-options").innerHTML = "";
    return;
  }
  $("question-text").textContent = question.text;
  const list = $("question-options");
  list.innerHTML = "";
  Object.entries(question.options || {}).forEach(([key, text]) => {
    if (!text) return;
    const li = document.createElement("li");
    li.textContent = `${key}) ${text}`;
    list.appendChild(li);
  });
}

function renderLeaderboard(players) {
  const container = $("player-leaderboard");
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
    if (p.id === myPlayerId) {
      card.style.borderColor = "#22c55e";
    }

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

function updateScoreLabel(score) {
  $("player-score-label").textContent = `Score: ${score}`;
}

// TIMER
function startTimer() {
  stopTimer();
  if (!betDeadline) {
    $("player-timer").textContent = "--";
    return;
  }
  updateTimer();
  timerInterval = setInterval(updateTimer, 250);
}

function stopTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = null;
  $("player-timer").textContent = "--";
  $("player-timer").classList.remove("timer-warning", "timer-danger");
}

function updateTimer() {
  if (!betDeadline) return;
  const now = Date.now();
  let remaining = Math.max(0, Math.floor((betDeadline - now) / 1000));
  $("player-timer").textContent = `${remaining}s`;

  $("player-timer").classList.remove("timer-warning", "timer-danger");
  if (remaining <= 5) {
    $("player-timer").classList.add("timer-danger");
  } else if (remaining <= 10) {
    $("player-timer").classList.add("timer-warning");
  }

  if (remaining <= 0) {
    clearInterval(timerInterval);
    timerInterval = null;
    $("bet-status").textContent =
      $("bet-status").textContent || "Time's up – bets are closed.";
  }
}

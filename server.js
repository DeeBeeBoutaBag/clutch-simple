// server.js
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*"
  }
});

app.use(express.static(path.join(__dirname, "public")));

// Optional: satisfy Chrome DevTools probe to avoid 404 in console
app.get("/.well-known/appspecific/com.chrome.devtools.json", (req, res) => {
  res.status(204).end(); // 204 No Content
});


const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
// Game rooms in memory
// rooms[code] = {
//   code,
//   hostId,
//   round: 0,
//   phase: "lobby" | "betting" | "resolved",
//   betDeadline: null (timestamp ms),
//   question: null or { text, options: {A,B,C} },
//   players: {
//     socketId: { id, name, score, joinedAt }
//   },
//   bets: {
//     socketId: { choice, amount }
//   }
// }
const rooms = {};

function generateCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) {
    code += letters[Math.floor(Math.random() * letters.length)];
  }
  return code;
}

function getRoomForSocket(socket) {
  const roomCode = socket.data.roomCode;
  if (!roomCode) return null;
  return rooms[roomCode] || null;
}

io.on("connection", (socket) => {
  console.log("New socket connected:", socket.id);

  // Host creates room
  socket.on("host:createRoom", (_, cb) => {
    let code;
    do {
      code = generateCode();
    } while (rooms[code]);

    rooms[code] = {
      code,
      hostId: socket.id,
      round: 0,
      phase: "lobby",
      betDeadline: null,
      question: null,
      players: {},
      bets: {}
    };

    socket.join(code);
    socket.data.role = "host";
    socket.data.roomCode = code;

    console.log("Room created:", code);
    if (cb) cb({ success: true, code });
  });

  // Host reconnect / join existing room (optional)
  socket.on("host:joinRoom", ({ code }, cb) => {
    const room = rooms[code];
    if (!room) {
      return cb && cb({ success: false, error: "Room not found." });
    }
    room.hostId = socket.id;
    socket.join(code);
    socket.data.role = "host";
    socket.data.roomCode = code;

    cb && cb({
      success: true,
      code,
      state: {
        round: room.round,
        phase: room.phase,
        betDeadline: room.betDeadline,
        question: room.question,
        players: room.players
      }
    });
  });

  // Player joins room
  socket.on("player:joinRoom", ({ code, name }, cb) => {
    code = (code || "").toUpperCase();
    const room = rooms[code];
    if (!room) {
      return cb && cb({ success: false, error: "Room code not found." });
    }
    const trimmedName = (name || "").trim();
    if (!trimmedName) {
      return cb && cb({ success: false, error: "Name is required." });
    }

    socket.join(code);
    socket.data.role = "player";
    socket.data.roomCode = code;

    room.players[socket.id] = {
      id: socket.id,
      name: trimmedName,
      score: 1000,
      joinedAt: Date.now()
    };

    console.log(`Player ${trimmedName} joined room ${code}`);

    // Notify host + others
    io.to(code).emit("room:updatePlayers", Object.values(room.players));

    cb &&
      cb({
        success: true,
        code,
        playerId: socket.id,
        round: room.round,
        phase: room.phase,
        betDeadline: room.betDeadline,
        question: room.question,
        players: room.players
      });
  });

  // Host starts a new round
  socket.on(
    "host:startRound",
    ({ code, questionText, optionA, optionB, optionC, timeLimitSec }, cb) => {
      const room = rooms[code];
      if (!room) {
        return cb && cb({ success: false, error: "Room not found." });
      }
      if (socket.id !== room.hostId) {
        return cb && cb({ success: false, error: "Not host of this room." });
      }

      questionText = (questionText || "").trim();
      optionA = (optionA || "").trim();
      optionB = (optionB || "").trim();
      optionC = (optionC || "").trim();

      if (!questionText || !optionA || !optionB) {
        return cb &&
          cb({
            success: false,
            error: "Question, A, and B are required."
          });
      }

      const duration =
        typeof timeLimitSec === "number" && timeLimitSec > 0
          ? timeLimitSec
          : 30;

      room.round += 1;
      room.phase = "betting";
      room.betDeadline = Date.now() + duration * 1000;
      room.question = {
        text: questionText,
        options: { A: optionA, B: optionB, C: optionC || null }
      };
      room.bets = {}; // reset bets

      io.to(code).emit("round:started", {
        round: room.round,
        betDeadline: room.betDeadline,
        question: room.question
      });

      cb &&
        cb({
          success: true,
          round: room.round,
          betDeadline: room.betDeadline
        });
    }
  );

  // Player submits bet
  socket.on("player:bet", ({ code, choice, amount }, cb) => {
    const room = rooms[code];
    if (!room) {
      return cb && cb({ success: false, error: "Room not found." });
    }
    const player = room.players[socket.id];
    if (!player) {
      return cb && cb({ success: false, error: "Player not in room." });
    }
    if (room.phase !== "betting") {
      return cb && cb({ success: false, error: "Betting is closed." });
    }
    if (!room.betDeadline || Date.now() > room.betDeadline) {
      return cb && cb({ success: false, error: "Time is up." });
    }

    choice = (choice || "").toUpperCase();
    if (!["A", "B", "C"].includes(choice)) {
      return cb && cb({ success: false, error: "Invalid choice." });
    }
    amount = parseInt(amount, 10);
    if (!Number.isFinite(amount) || amount <= 0) {
      return cb && cb({ success: false, error: "Bet must be positive." });
    }
    if (amount > player.score) {
      return cb &&
        cb({ success: false, error: "Bet cannot exceed current score." });
    }

    // Save / overwrite bet for this round
    room.bets[socket.id] = { choice, amount };

    cb && cb({ success: true });

    // Optionally notify host about current bet counts
    const betSummary = Object.values(room.bets).reduce(
      (acc, b) => {
        acc[b.choice] = (acc[b.choice] || 0) + 1;
        return acc;
      },
      { A: 0, B: 0, C: 0 }
    );

    io.to(room.hostId).emit("round:betUpdate", {
      betsCount: betSummary,
      totalBets: Object.keys(room.bets).length
    });
  });

  // Host resolves the round
  socket.on("host:resolveRound", ({ code, correctOption }, cb) => {
    const room = rooms[code];
    if (!room) {
      return cb && cb({ success: false, error: "Room not found." });
    }
    if (socket.id !== room.hostId) {
      return cb && cb({ success: false, error: "Not host of this room." });
    }
    if (room.phase !== "betting") {
      return cb &&
        cb({ success: false, error: "Round is not in betting phase." });
    }

    correctOption = (correctOption || "").toUpperCase();
    if (!["A", "B", "C"].includes(correctOption)) {
      return cb && cb({ success: false, error: "Invalid correct option." });
    }

    const results = [];
    Object.entries(room.bets).forEach(([playerId, bet]) => {
      const player = room.players[playerId];
      if (!player) return;
      const { choice, amount } = bet;
      let delta = 0;
      if (choice === correctOption) {
        player.score += amount;
        delta = amount;
      } else {
        player.score -= amount;
        delta = -amount;
      }
      results.push({
        playerId,
        name: player.name,
        choice,
        amount,
        delta,
        newScore: player.score
      });
    });

    room.phase = "resolved";
    room.betDeadline = null;

    // Sort players by score
    const sortedPlayers = Object.values(room.players).sort(
      (a, b) => b.score - a.score
    );

    io.to(code).emit("round:resolved", {
      correctOption,
      results,
      players: sortedPlayers
    });

    cb &&
      cb({
        success: true,
        correctOption,
        results,
        players: sortedPlayers
      });
  });

  // Host requests a reset (keep players, reset points)
  socket.on("host:resetGame", ({ code }, cb) => {
    const room = rooms[code];
    if (!room) {
      return cb && cb({ success: false, error: "Room not found." });
    }
    if (socket.id !== room.hostId) {
      return cb && cb({ success: false, error: "Not host of this room." });
    }

    room.round = 0;
    room.phase = "lobby";
    room.betDeadline = null;
    room.question = null;
    room.bets = {};
    Object.values(room.players).forEach((p) => {
      p.score = 1000;
    });

    io.to(code).emit("game:reset", {
      round: room.round,
      phase: room.phase,
      players: room.players
    });

    cb && cb({ success: true });
  });

  // Cleanup on disconnect
  socket.on("disconnect", () => {
    console.log("Socket disconnected:", socket.id);
    const room = getRoomForSocket(socket);
    if (!room) return;

    if (socket.id === room.hostId) {
      // If host disconnects, keep room for now but notify players
      io.to(room.code).emit("host:disconnected");
      return;
    }

    // Player disconnects
    if (room.players[socket.id]) {
      delete room.players[socket.id];
      io.to(room.code).emit(
        "room:updatePlayers",
        Object.values(room.players)
      );
    }

    // If room empty (no players and no host), delete
    const hostStillHere = Array.from(io.sockets.adapter.rooms.get(room.code) || []).includes(
      room.hostId
    );
    if (!hostStillHere && Object.keys(room.players).length === 0) {
      console.log("Deleting empty room:", room.code);
      delete rooms[room.code];
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

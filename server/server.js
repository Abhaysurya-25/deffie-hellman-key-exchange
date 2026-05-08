const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();
app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "http://localhost:5173",
    methods: ["GET", "POST"]
  }
});

// 🔥 GLOBAL STORAGE (IMPORTANT)
let users = {};       // socket.id → username
let publicKeys = {};  // socket.id → publicKey

io.on("connection", (socket) => {

  console.log("User connected:", socket.id);

  // ✅ USER JOIN
  socket.on("join", (username) => {
    socket.username = username;
    users[socket.id] = username;

    io.emit("user_list", users);
  });

  // ✅ PUBLIC KEY EXCHANGE (Diffie-Hellman)
  socket.on("send_public_key", (data) => {
    publicKeys[socket.id] = data.publicKey;

    // send existing keys to new user
    Object.keys(publicKeys).forEach((id) => {
      if (id !== socket.id) {
        socket.emit("receive_public_key", {
          id,
          publicKey: publicKeys[id]
        });
      }
    });

    // broadcast new key to others
    socket.broadcast.emit("receive_public_key", {
      id: socket.id,
      publicKey: data.publicKey
    });
  });

  // ✅ CHAT REQUEST
  socket.on("chat_request", ({ to }) => {
    io.to(to).emit("chat_request", {
      from: socket.id,
      username: socket.username
    });
  });

  // ✅ ACCEPT REQUEST → CREATE ROOM
  socket.on("accept_request", ({ to }) => {
    const roomId = [socket.id, to].sort().join("_");

    socket.join(roomId);
    io.sockets.sockets.get(to)?.join(roomId);

    io.to(roomId).emit("chat_started", {
      roomId,
      users: [socket.id, to]
    });
  });

  // ✅ PRIVATE MESSAGE (ENCRYPTED)
  socket.on("private_message", (data) => {
    io.to(data.roomId).emit("receive_message", {
      senderId: socket.id,
      user: socket.username,
      cipher: data.cipher,
      iv: data.iv
    });
  });

  // ✅ DISCONNECT CLEANUP
  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);

    delete users[socket.id];
    delete publicKeys[socket.id]; // 🔥 IMPORTANT

    io.emit("user_list", users);
  });
});

server.listen(5000, () => {
  console.log("Server running on http://localhost:5000");
});
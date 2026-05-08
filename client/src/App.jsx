import { useState, useEffect, useRef } from "react";
import io from "socket.io-client";
import {
  generateKeyPair,
  exportPublicKey,
  importPublicKey,
  deriveSharedKey
} from "./crypto/dh";
import {
  encryptMessage,
  decryptMessage
} from "./crypto/encryption";

const socket = io("http://localhost:5000");

function App() {
  const [username, setUsername] = useState("");
  const [joined, setJoined] = useState(false);
  const [message, setMessage] = useState("");
  const [chat, setChat] = useState([]);
  const [users, setUsers] = useState({});
  const [roomId, setRoomId] = useState(null);
  const [activeUser, setActiveUser] = useState(null);
  const [activeUsername, setActiveUsername] = useState(null);

  const [keyPair, setKeyPair] = useState(null);
  const [sharedKeys, setSharedKeys] = useState({});

  // Incoming chat request: { from: socketId, username: string }
  const [incomingRequest, setIncomingRequest] = useState(null);
  // Status: idle | waiting | chatting
  const [chatStatus, setChatStatus] = useState("idle");

  // Refs to avoid stale closures in socket handlers
  const activeUserRef = useRef(null);
  const sharedKeysRef = useRef({});
  const usersRef = useRef({});

  // Keep refs in sync with state
  useEffect(() => { activeUserRef.current = activeUser; }, [activeUser]);
  useEffect(() => { sharedKeysRef.current = sharedKeys; }, [sharedKeys]);
  useEffect(() => { usersRef.current = users; }, [users]);

  // ── JOIN ───────────────────────────────────────────────────────────────────
  const joinChat = async () => {
    if (username.trim() === "") return;

    socket.emit("join", username);

    const kp = await generateKeyPair();
    setKeyPair(kp);

    const pubKey = await exportPublicKey(kp.publicKey);
    socket.emit("send_public_key", {
      publicKey: Array.from(new Uint8Array(pubKey))
    });

    setJoined(true);
  };

  // ── SEND MESSAGE ───────────────────────────────────────────────────────────
  const sendMessage = async () => {
    if (!roomId || !activeUser || !message.trim()) return;

    const key = sharedKeys[activeUser];
    if (!key) {
      alert("Encryption key not ready yet. Please wait a moment.");
      return;
    }

    console.log("%c--- Sending Encrypted Message ---", "color: #a855f7; font-weight: bold;");
    console.log("Plaintext:", message);

    const encrypted = await encryptMessage(key, message);

    console.log("Ciphertext (Array):", encrypted.cipher);
    console.log("IV (Initialization Vector):", encrypted.iv);

    socket.emit("private_message", {
      roomId,
      to: activeUser,
      cipher: encrypted.cipher,
      iv: encrypted.iv
    });

    setChat((prev) => [...prev, { user: username, text: message, self: true }]);
    console.log("%c---------------------------------", "color: #a855f7; font-weight: bold;");
    setMessage("");
  };

  // ── SEND CHAT REQUEST ──────────────────────────────────────────────────────
  const sendRequest = (toId) => {
    socket.emit("chat_request", { to: toId });
    setChatStatus("waiting");
  };

  // ── ACCEPT INCOMING REQUEST ────────────────────────────────────────────────
  const acceptRequest = () => {
    if (!incomingRequest) return;
    socket.emit("accept_request", { to: incomingRequest.from });
    setIncomingRequest(null);
  };

  // ── DECLINE INCOMING REQUEST ───────────────────────────────────────────────
  const declineRequest = () => {
    setIncomingRequest(null);
  };

  // ── SOCKET LISTENERS ───────────────────────────────────────────────────────

  // DH public key exchange
  useEffect(() => {
    if (!keyPair) return;

    const handlePublicKey = async (data) => {
      try {
        const otherPublicKey = await importPublicKey(new Uint8Array(data.publicKey));
        const sharedKey = await deriveSharedKey(keyPair.privateKey, otherPublicKey);
        setSharedKeys((prev) => ({ ...prev, [data.id]: sharedKey }));
        
        console.log("%c🔑 Shared Key Derived!", "color: #22c55e; font-weight: bold;");
        console.log("Shared key generated with User ID:", data.id);
        console.log("This key is now used for AES-GCM encryption/decryption.");
      } catch (err) {
        console.error("Key exchange error:", err);
      }
    };

    socket.on("receive_public_key", handlePublicKey);
    return () => socket.off("receive_public_key", handlePublicKey);
  }, [keyPair]);

  // Incoming messages — uses refs so handler is only registered once
  useEffect(() => {
    const handleMessage = async (data) => {
      try {
        if (data.senderId === socket.id) return;
        if (data.senderId !== activeUserRef.current) return;

        const sharedKey = sharedKeysRef.current[data.senderId];
        if (!sharedKey) return;

        console.log("%c--- Receiving Encrypted Message ---", "color: #6366f1; font-weight: bold;");
        console.log("Received Ciphertext:", data.cipher);
        console.log("Received IV:", data.iv);

        const decryptedText = await decryptMessage(sharedKey, data.cipher, data.iv);

        console.log("Decrypted Plaintext:", decryptedText);

        setChat((prev) => [
          ...prev,
          { user: data.user, text: decryptedText, self: false, cipher: data.cipher }
        ]);
        console.log("%c-----------------------------------", "color: #6366f1; font-weight: bold;");
      } catch (err) {
        console.error("Decryption error:", err);
      }
    };

    socket.on("receive_message", handleMessage);
    return () => socket.off("receive_message", handleMessage);
  }, []);

  // Online user list
  useEffect(() => {
    const handleUserList = (data) => setUsers(data);
    socket.on("user_list", handleUserList);
    return () => socket.off("user_list", handleUserList);
  }, []);

  // Incoming chat request — show in-app notification instead of confirm()
  useEffect(() => {
    const handleChatRequest = (data) => {
      setIncomingRequest({ from: data.from, username: data.username });
    };

    socket.on("chat_request", handleChatRequest);
    return () => socket.off("chat_request", handleChatRequest);
  }, []);

  // Chat room established
  useEffect(() => {
    const handleChatStarted = (data) => {
      const otherId = data.users.find((id) => id !== socket.id);
      const otherName = usersRef.current[otherId] || otherId;

      setRoomId(data.roomId);
      setActiveUser(otherId);
      setActiveUsername(otherName);
      setChat([]);
      setChatStatus("chatting");
    };

    socket.on("chat_started", handleChatStarted);
    return () => socket.off("chat_started", handleChatStarted);
  }, []);

  // Enter key to send
  const handleKeyDown = (e) => {
    if (e.key === "Enter") sendMessage();
  };

  // ── RENDER ─────────────────────────────────────────────────────────────────
  return (
    <div style={styles.page}>
      {!joined ? (
        // ── LOGIN ────────────────────────────────────────────────────────────
        <div style={styles.card}>
          <h2 style={styles.title}>🔐 SecureChat</h2>
          <p style={styles.subtitle}>End-to-end encrypted via Diffie-Hellman</p>
          <input
            style={styles.input}
            placeholder="Enter your username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && joinChat()}
          />
          <button style={styles.btnPrimary} onClick={joinChat}>Join Chat</button>
        </div>
      ) : (
        // ── MAIN UI ──────────────────────────────────────────────────────────
        <div style={styles.layout}>

          {/* ── SIDEBAR: user list ─────────────────────────────────────── */}
          <div style={styles.sidebar}>
            <div style={styles.sidebarHeader}>
              <span style={styles.avatar}>👤</span>
              <span style={styles.myName}>{username}</span>
              <span style={styles.onlineDot} title="Online" />
            </div>

            <h3 style={styles.sidebarTitle}>Online Users</h3>

            {Object.entries(users).map(([id, name]) => {
              const isMe = id === socket.id;
              const isActive = id === activeUser;
              return (
                <div
                  key={id}
                  style={{
                    ...styles.userRow,
                    ...(isActive ? styles.userRowActive : {}),
                    ...(isMe ? styles.userRowMe : {})
                  }}
                >
                  <span style={styles.userDot} />
                  <span style={styles.userName}>{name}{isMe ? " (you)" : ""}</span>
                  {!isMe && chatStatus !== "chatting" && (
                    <button
                      style={styles.chatBtn}
                      onClick={() => sendRequest(id)}
                    >
                      Chat
                    </button>
                  )}
                  {!isMe && isActive && (
                    <span style={styles.activeTag}>Active</span>
                  )}
                </div>
              );
            })}
          </div>

          {/* ── MAIN: chat area ────────────────────────────────────────── */}
          <div style={styles.chatArea}>

            {/* Incoming request banner */}
            {incomingRequest && (
              <div style={styles.requestBanner}>
                <span>💬 <b>{incomingRequest.username}</b> wants to chat with you</span>
                <div style={styles.requestBtns}>
                  <button style={styles.btnAccept} onClick={acceptRequest}>Accept</button>
                  <button style={styles.btnDecline} onClick={declineRequest}>Decline</button>
                </div>
              </div>
            )}

            {/* Chat header */}
            <div style={styles.chatHeader}>
              {activeUsername
                ? <>🔒 Chatting with <b>{activeUsername}</b></>
                : chatStatus === "waiting"
                  ? "⏳ Waiting for the other user to accept..."
                  : "Select a user to start chatting"}
            </div>

            {/* Messages */}
            <div style={styles.messages}>
              {chat.length === 0 && roomId && (
                <p style={styles.emptyChat}>No messages yet. Say hello! 👋</p>
              )}
              {chat.map((msg, i) => (
                <div
                  key={i}
                  style={{
                    ...styles.msgBubble,
                    ...(msg.self ? styles.msgSelf : styles.msgOther)
                  }}
                >
                  {!msg.self && <span style={styles.msgUser}>{msg.user}</span>}
                  <span>{msg.text}</span>
                  {msg.cipher && (
                    <span style={styles.cipherBadge} title={JSON.stringify(msg.cipher)}>
                      🔐 encrypted
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Input */}
            <div style={styles.inputRow}>
              <input
                style={styles.msgInput}
                placeholder={roomId ? "Type a message..." : "Start a chat first..."}
                value={message}
                disabled={!roomId}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={handleKeyDown}
              />
              <button
                style={{ ...styles.btnPrimary, ...((!roomId || !message.trim()) ? styles.btnDisabled : {}) }}
                disabled={!roomId || !message.trim()}
                onClick={sendMessage}
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── STYLES ───────────────────────────────────────────────────────────────────
const styles = {
  page: {
    minHeight: "100vh",
    background: "linear-gradient(135deg, #0f0c29, #302b63, #24243e)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontFamily: "'Segoe UI', sans-serif",
    color: "#fff"
  },
  card: {
    background: "rgba(255,255,255,0.07)",
    backdropFilter: "blur(12px)",
    borderRadius: "16px",
    border: "1px solid rgba(255,255,255,0.15)",
    padding: "40px",
    display: "flex",
    flexDirection: "column",
    gap: "16px",
    minWidth: "320px",
    textAlign: "center"
  },
  title: { margin: 0, fontSize: "1.8rem" },
  subtitle: { margin: 0, opacity: 0.6, fontSize: "0.9rem" },
  input: {
    padding: "10px 14px",
    borderRadius: "8px",
    border: "1px solid rgba(255,255,255,0.2)",
    background: "rgba(255,255,255,0.1)",
    color: "#fff",
    fontSize: "1rem",
    outline: "none"
  },
  btnPrimary: {
    padding: "10px 20px",
    borderRadius: "8px",
    border: "none",
    background: "linear-gradient(90deg, #a855f7, #6366f1)",
    color: "#fff",
    fontWeight: "600",
    cursor: "pointer",
    fontSize: "0.95rem"
  },
  btnDisabled: { opacity: 0.4, cursor: "not-allowed" },
  layout: {
    display: "flex",
    width: "900px",
    height: "600px",
    background: "rgba(255,255,255,0.05)",
    backdropFilter: "blur(16px)",
    borderRadius: "20px",
    border: "1px solid rgba(255,255,255,0.12)",
    overflow: "hidden"
  },
  sidebar: {
    width: "240px",
    borderRight: "1px solid rgba(255,255,255,0.1)",
    display: "flex",
    flexDirection: "column",
    padding: "16px",
    gap: "8px"
  },
  sidebarHeader: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 0 12px",
    borderBottom: "1px solid rgba(255,255,255,0.1)",
    marginBottom: "8px"
  },
  avatar: { fontSize: "1.2rem" },
  myName: { fontWeight: "700", flex: 1 },
  onlineDot: {
    width: "8px", height: "8px",
    borderRadius: "50%", background: "#22c55e"
  },
  sidebarTitle: {
    margin: "0 0 6px",
    fontSize: "0.75rem",
    textTransform: "uppercase",
    letterSpacing: "1px",
    opacity: 0.5
  },
  userRow: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 10px",
    borderRadius: "10px",
    transition: "background 0.2s"
  },
  userRowActive: { background: "rgba(168,85,247,0.2)", border: "1px solid rgba(168,85,247,0.4)" },
  userRowMe: { opacity: 0.55 },
  userDot: {
    width: "7px", height: "7px",
    borderRadius: "50%", background: "#22c55e", flexShrink: 0
  },
  userName: { flex: 1, fontSize: "0.9rem" },
  chatBtn: {
    padding: "3px 10px",
    borderRadius: "6px",
    border: "1px solid rgba(168,85,247,0.6)",
    background: "rgba(168,85,247,0.15)",
    color: "#c084fc",
    cursor: "pointer",
    fontSize: "0.78rem",
    fontWeight: "600"
  },
  activeTag: {
    fontSize: "0.7rem",
    background: "rgba(34,197,94,0.2)",
    color: "#86efac",
    padding: "2px 8px",
    borderRadius: "20px"
  },
  chatArea: {
    flex: 1,
    display: "flex",
    flexDirection: "column"
  },
  requestBanner: {
    background: "rgba(168,85,247,0.25)",
    border: "1px solid rgba(168,85,247,0.5)",
    padding: "12px 16px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    fontSize: "0.9rem"
  },
  requestBtns: { display: "flex", gap: "8px" },
  btnAccept: {
    padding: "6px 16px",
    borderRadius: "6px",
    border: "none",
    background: "#22c55e",
    color: "#fff",
    fontWeight: "600",
    cursor: "pointer"
  },
  btnDecline: {
    padding: "6px 16px",
    borderRadius: "6px",
    border: "none",
    background: "#ef4444",
    color: "#fff",
    fontWeight: "600",
    cursor: "pointer"
  },
  chatHeader: {
    padding: "16px 20px",
    borderBottom: "1px solid rgba(255,255,255,0.08)",
    fontSize: "0.9rem",
    opacity: 0.8
  },
  messages: {
    flex: 1,
    overflowY: "auto",
    padding: "16px 20px",
    display: "flex",
    flexDirection: "column",
    gap: "10px"
  },
  emptyChat: { opacity: 0.4, textAlign: "center", marginTop: "40px" },
  msgBubble: {
    maxWidth: "70%",
    padding: "10px 14px",
    borderRadius: "14px",
    fontSize: "0.9rem",
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    wordBreak: "break-word"
  },
  msgSelf: {
    alignSelf: "flex-end",
    background: "linear-gradient(135deg, #a855f7, #6366f1)",
    borderBottomRightRadius: "4px"
  },
  msgOther: {
    alignSelf: "flex-start",
    background: "rgba(255,255,255,0.1)",
    border: "1px solid rgba(255,255,255,0.1)",
    borderBottomLeftRadius: "4px"
  },
  msgUser: { fontSize: "0.75rem", opacity: 0.7, fontWeight: "600" },
  cipherBadge: { fontSize: "0.65rem", opacity: 0.5 },
  inputRow: {
    display: "flex",
    gap: "10px",
    padding: "16px",
    borderTop: "1px solid rgba(255,255,255,0.08)"
  },
  msgInput: {
    flex: 1,
    padding: "10px 14px",
    borderRadius: "10px",
    border: "1px solid rgba(255,255,255,0.15)",
    background: "rgba(255,255,255,0.07)",
    color: "#fff",
    fontSize: "0.95rem",
    outline: "none"
  }
};

export default App;
// Encrypt message
export async function encryptMessage(sharedKey, message) {
  const encoder = new TextEncoder();
  const data = encoder.encode(message);

  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await window.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv
    },
    sharedKey,
    data
  );

  return {
    cipher: Array.from(new Uint8Array(encrypted)),
    iv: Array.from(iv)
  };
}

// Decrypt message
export async function decryptMessage(sharedKey, cipher, iv) {
  const decrypted = await window.crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv)
    },
    sharedKey,
    new Uint8Array(cipher)
  );

  const decoder = new TextDecoder();
  return decoder.decode(decrypted);
}
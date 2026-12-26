// MDG Site: the phone's own crypto (20 Dec), with the browser's WebCrypto only. The same steps as the office app's
// cloud_crypto.py (seal_to_phone, seal_blob, open_blob, sign_in_key); tests/test_site_sync.py runs both against
// each other. The phone's private key is made here and can't be read out of the browser (non-extractable).
(function (root) {
  "use strict";
  const subtle = (root.crypto || require("crypto").webcrypto).subtle;
  const getRandom = n => (root.crypto || require("crypto").webcrypto).getRandomValues(new Uint8Array(n));
  const enc = new TextEncoder();
  const JOB_MAGIC = new Uint8Array([77, 68, 71, 74, 79, 66, 0, 1]);        // "MDGJOB\0\1"
  const RESULTS_MAGIC = new Uint8Array([77, 68, 71, 82, 69, 83, 0, 1]);    // "MDGRES\0\1"
  const SIGN_IN_ROUNDS = 600000;

  function b64(bytes) {
    let s = "";
    const b = new Uint8Array(bytes);
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(text) {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function join(...parts) {
    const n = parts.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(n);
    let i = 0;
    for (const p of parts) { out.set(p, i); i += p.length; }
    return out;
  }
  function hex(bytes) { return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join(""); }

  // what the server gets instead of the password (the password also stays off the server's records)
  async function signInKey(password, login) {
    const base = await subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    const salt = enc.encode("mdg-cloud sign-in v1|" + String(login).trim().toLowerCase());
    const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: SIGN_IN_ROUNDS },
                                         base, 256);
    return "k1$" + hex(bits);
  }

  // how strong a new password must be: the same rules as the office app and the server (which can't check, as it
  // never sees the password)
  const COMMON = new Set(["password1234", "123456789012", "qwertyuiopas", "passwordpassword", "letmeinletmein",
    "iloveyou1234", "administrator", "welcome12345", "changeme1234", "firealarm123", "mdgsoftware1"]);
  function passwordProblem(password, login, name) {
    if (password.length < 12) return "Use at least 12 characters (a few words together is easy to remember).";
    if (password.length > 200) return "That password is too long.";
    const low = password.toLowerCase();
    if (COMMON.has(low) || new Set(low).size < 5) return "That password is too easy to guess.";
    for (const part of [String(login || "").split("@")[0].toLowerCase(), ...String(name || "").toLowerCase().split(/\s+/)])
      if (part.length >= 4 && low.includes(part)) return "Don't use your name or sign-in name in your password.";
    return null;
  }

  // a phone key's short check for people to compare, e.g. "K7QD-M2XA" (20 Dec): the same as MDG's
  // (cloud_crypto.phone_fingerprint), the office compares it on People ▸ Phones…
  async function fingerprint(publicRaw) {
    const d = new Uint8Array(await subtle.digest("SHA-256", publicRaw));
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let bits = 0, value = 0, out = "";
    for (const byte of d) {
      value = (value << 8) | byte; bits += 8;
      while (bits >= 5 && out.length < 8) { out += A[(value >>> (bits - 5)) & 31]; bits -= 5; }
      if (out.length >= 8) break;
    }
    return out.slice(0, 4) + "-" + out.slice(4, 8);
  }

  // a job's key, kept on the phone so it can't be read back out
  async function jobKey(raw) { return subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); }

  // this phone's key pair: P-256, the private half kept in the browser and never readable
  async function makePhoneKey() {
    const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const raw = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
    return { privateKey: pair.privateKey, publicRaw: raw, public: b64(raw) };
  }

  async function openSealed(privateKey, publicRaw, blob, context) {
    const eph = unb64(blob.eph);
    const ephKey = await subtle.importKey("raw", eph, { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = await subtle.deriveBits({ name: "ECDH", public: ephKey }, privateKey, 256);
    const hk = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    const info = join(enc.encode("MDG phone seal v1|" + context + "|"), eph, publicRaw);
    const aes = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info }, hk,
                                       { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    try {
      return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: unb64(blob.nonce),
                                                   additionalData: enc.encode(context) }, aes, unb64(blob.ct)));
    } catch (e) { throw new Error("This job isn't for this phone, or it was changed"); }
  }

  async function aesKey(raw, use) {
    return raw instanceof Uint8Array ? subtle.importKey("raw", raw, "AES-GCM", false, [use]) : raw;
  }

  async function sealBlob(magic, keyRaw, data, aad) {
    const nonce = getRandom(12);
    const ct = await subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: join(magic, enc.encode(aad)) },
                                    await aesKey(keyRaw, "encrypt"), data);
    return join(magic, nonce, new Uint8Array(ct));
  }

  async function openBlob(magic, keyRaw, blob, aad) {
    blob = new Uint8Array(blob);
    for (let i = 0; i < magic.length; i++) if (blob[i] !== magic[i]) throw new Error("Not a sealed site job");
    try {
      return new Uint8Array(await subtle.decrypt(
        { name: "AES-GCM", iv: blob.subarray(magic.length, magic.length + 12),
          additionalData: join(magic, enc.encode(aad)) },
        await aesKey(keyRaw, "decrypt"), blob.subarray(magic.length + 12)));
    } catch (e) { throw new Error("This job was changed, or isn't for this job"); }
  }

  const api = { b64, unb64, signInKey, passwordProblem, jobKey, makePhoneKey, fingerprint, openSealed, sealBlob, openBlob, JOB_MAGIC, RESULTS_MAGIC,
                jobContext: (org, job) => "site job|" + org + "|" + job,
                resultsAad: (org, job, sub) => "site results|" + org + "|" + job + "|" + sub,
                jobAad: (org, job) => "site pack|" + org + "|" + job };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MDGCrypto = api;
})(typeof window !== "undefined" ? window : globalThis);

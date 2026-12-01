(() => {
  "use strict";

  const endpoint = "https://xiang-exam-grader.pages.dev/unlock";
  const offlineLogin = "xiang-exam-device-login-v1";
  let paperKey;

  const encode = bytes => btoa(String.fromCharCode(...bytes));
  const decode = value => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), ch => ch.charCodeAt(0));

  async function deviceVerifier(password, salt) {
    const input = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bytes = await crypto.subtle.deriveBits({name:"PBKDF2", salt, iterations:600000, hash:"SHA-256"}, input, 256);
    return encode(new Uint8Array(bytes));
  }

  async function verifyOnDevice(password) {
    let memo;
    try { memo = JSON.parse(localStorage.getItem(offlineLogin)); } catch {}
    if (!memo?.salt || !memo?.verifier)
      throw new Error("本机首次使用需要联网验证密码。");
    return await deviceVerifier(password, decode(memo.salt)) === memo.verifier;
  }

  async function unlock(password) {
    paperKey = undefined;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let response;
    try {
      response = await fetch(endpoint, {
        method:"POST", headers:{"Content-Type":"application/json"}, credentials:"omit", cache:"no-store",
        body:JSON.stringify({password}), signal:controller.signal
      });
    } catch {
      return verifyOnDevice(password);
    } finally {
      clearTimeout(timeout);
    }
    if (response.status === 401) return false;
    if (response.status === 429) throw new Error("尝试次数过多，请稍后再输入密码。");
    if (response.status >= 500) return verifyOnDevice(password);
    if (!response.ok) throw new Error("密码验证服务暂不可用，请稍后重试。");
    const {key} = await response.json();
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(key))
      throw new Error("未能解锁试卷，请重试。");
    paperKey = await crypto.subtle.importKey("raw", decode(key), "AES-GCM", false, ["decrypt"]);
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const verifier = await deviceVerifier(password, salt);
      localStorage.setItem(offlineLogin, JSON.stringify({salt:encode(salt), verifier}));
    } catch {}
    return true;
  }

  async function decrypt(buffer) {
    if (!paperKey) throw new Error("这套卷还未下载。请联网后刷新页面并输入使用密码。");
    const bytes = new Uint8Array(buffer);
    try {
      return await crypto.subtle.decrypt({name:"AES-GCM", iv:bytes.subarray(0,12)}, paperKey, bytes.subarray(12));
    } catch {
      throw new Error("题包未能解锁。请检查更新后重试。");
    }
  }

  window.XiangKeyring = Object.freeze({unlock, decrypt});
})();

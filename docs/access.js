(() => {
  "use strict";

  const gate = document.getElementById("access-gate");
  const shell = document.getElementById("application-shell");
  const form = document.getElementById("access-form");
  const input = document.getElementById("access-code");
  const status = document.getElementById("access-message");
  const button = form.querySelector("button");

  function loadApplication() {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./app.js";
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(new Error("试卷程序加载失败，请检查网络后重试。"));
      };
      document.head.append(script);
    });
  }

  input.addEventListener("input", () => {
    input.removeAttribute("aria-invalid");
    status.textContent = "";
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    input.readOnly = true;
    status.textContent = "正在解锁…";
    try {
      if (!window.isSecureContext || !window.crypto?.subtle) {
        throw new Error("当前浏览器不支持安全解锁，请用 Safari 打开网站的 HTTPS 地址。");
      }
      if (!window.XiangKeyring) throw new Error("密码组件加载失败，请联网刷新后重试。");
      if (!await window.XiangKeyring.unlock(input.value)) {
        input.value = "";
        input.setAttribute("aria-invalid", "true");
        status.textContent = "密码不正确，请重新输入。";
        input.focus();
        return;
      }
      input.value = "";
      await loadApplication();
      gate.hidden = true;
      shell.removeAttribute("inert");
      shell.hidden = false;
      document.getElementById("workspace").focus({preventScroll:true});
    } catch (error) {
      input.value = "";
      status.textContent = error.message || "暂时无法解锁，请重试。";
    } finally {
      input.readOnly = false;
      button.disabled = false;
    }
  });
})();

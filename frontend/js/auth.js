document.addEventListener("DOMContentLoaded", () => {
  const API_BASE = "https://findit-api-kuar.onrender.com/api/v1";

  const registerForm = document.getElementById("registerForm");
  const otpForm = document.getElementById("otpForm");
  const stepDescription = document.getElementById("stepDescription");
  const messageBox = document.getElementById("messageBox");

  const nameInput = document.getElementById("name");
  const emailInput = document.getElementById("email");
  const passwordInput = document.getElementById("password");
  const otpCodeInput = document.getElementById("otpCode");

  const registerBtn = document.getElementById("registerBtn");
  const verifyBtn = document.getElementById("verifyBtn");
  const backToRegisterBtn = document.getElementById("backToRegisterBtn");

  let pendingUserId = null;
  let pendingEmail = "";

  function showMessage(text, type) {
    messageBox.textContent = text;
    messageBox.className = `message ${type}`;
  }

  function clearMessage() {
    messageBox.textContent = "";
    messageBox.className = "message";
  }

  // ステップ1：新規登録情報送信 → 6桁OTPメール送信
  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();

    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!name || !email || password.length < 6) {
      showMessage("すべての項目を正しく入力してください（パスワードは6文字以上）。", "error");
      return;
    }

    registerBtn.disabled = true;
    registerBtn.textContent = "認証メール送信中...";

    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || "新規登録に失敗しました");
      }

      if (data.status === "OTP_REQUIRED" && data.userId) {
        pendingUserId = data.userId;
        pendingEmail = email;

        otpCodeInput.value = "";
        registerForm.classList.add("hidden");
        otpForm.classList.remove("hidden");
        stepDescription.textContent = `${email} 宛に6桁の認証コードを送信しました。メールを確認して入力してください。`;
        showMessage(data.message || "認証コードを送信しました。", "success");
        otpCodeInput.focus();
      } else {
        throw new Error("サーバーから予期しない応答が返されました");
      }
    } catch (err) {
      showMessage(err.message, "error");
    } finally {
      registerBtn.disabled = false;
      registerBtn.textContent = "認証コードを送信する";
    }
  });

  // ステップ2：6桁OTP検証 → 登録完了
  otpForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();

    const otpCode = otpCodeInput.value.trim();
    if (!/^\d{6}$/.test(otpCode)) {
      showMessage("6桁の半角数字を入力してください。", "error");
      return;
    }

    verifyBtn.disabled = true;
    verifyBtn.textContent = "認証確認中...";

    try {
      const res = await fetch(`${API_BASE}/auth/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: pendingUserId,
          otpCode: otpCode,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || "認証コードの確認に失敗しました");
      }

      // アクセストークンが取得できているか確認
      if (!data.accessToken) {
        throw new Error("アクセストークンを取得できませんでした");
      }

      // 認証情報を保存（login.js と共通の形式）
      const authPayload = {
        accessToken: data.accessToken,
        tokenType: data.tokenType || "bearer",
        email: pendingEmail,
        user: data.user,
      };
      localStorage.setItem("findit_auth_user", JSON.stringify(authPayload));

      showMessage("登録と認証が完了しました。マイページへ移動します...", "success");
      setTimeout(() => {
        window.location.href = "mypage.html";
      }, 600);
    } catch (err) {
      showMessage(err.message, "error");
      verifyBtn.disabled = false;
      verifyBtn.textContent = "認証して登録完了";
    }
  });

  // 入力画面へ戻るボタン
  backToRegisterBtn.addEventListener("click", () => {
    clearMessage();
    otpCodeInput.value = "";
    pendingUserId = null;
    otpForm.classList.add("hidden");
    registerForm.classList.remove("hidden");
    stepDescription.textContent = "お名前・メールアドレス・パスワードを入力してください。";
  });
});
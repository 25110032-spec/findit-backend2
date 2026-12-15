document.addEventListener("DOMContentLoaded", () => {
  const API_BASE = "https://findit-api-kuar.onrender.com/api/v1";

  const loginForm = document.getElementById("loginForm");
  const otpForm = document.getElementById("otpForm");
  const stepDescription = document.getElementById("stepDescription");
  const messageBox = document.getElementById("messageBox");

  const emailInput = document.getElementById("email");
  const passwordInput = document.getElementById("password");
  const otpCodeInput = document.getElementById("otpCode");

  const loginBtn = document.getElementById("loginBtn");
  const verifyBtn = document.getElementById("verifyBtn");
  const backToLoginBtn = document.getElementById("backToLoginBtn");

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

  // ログイン送信処理
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    loginBtn.disabled = true;
    loginBtn.textContent = "ログイン中...";

    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || "ログインに失敗しました");
      }

      // パターンA：バックエンドがOTPなしで直接ユーザー情報を返した場合（現在の main.py の仕様）
      if (data.user_id || data.accessToken) {
        const authPayload = {
          accessToken: data.accessToken || "",
          tokenType: data.tokenType || "bearer",
          email: data.email || email,
          user: data.user || {
            user_id: data.user_id,
            name: data.name,
            email: data.email || email,
          },
        };
        localStorage.setItem("findit_auth_user", JSON.stringify(authPayload));

        showMessage("ログインに成功しました。マイページへ移動します...", "success");
        setTimeout(() => {
          window.location.href = "mypage.html";
        }, 600);
        return;
      }

      // パターンB：今後バックエンドがOTP必須に変更された場合にも対応
      if (data.status === "OTP_REQUIRED" && data.userId) {
        pendingUserId = data.userId;
        pendingEmail = email;

        loginForm.classList.add("hidden");
        otpForm.classList.remove("hidden");
        stepDescription.textContent = `${email} 宛に6桁の認証コードを送信しました。メールを確認して入力してください。`;
        showMessage(data.message || "認証コードを送信しました。", "success");
        otpCodeInput.focus();
        return;
      }

      throw new Error("サーバーから予期しない応答が返されました");
    } catch (err) {
      showMessage(err.message, "error");
    } finally {
      loginBtn.disabled = false;
      loginBtn.textContent = "ログイン";
    }
  });

  // 6桁OTP検証（OTP有効時用）
  if (otpForm) {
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

        if (!data.accessToken) {
          throw new Error("アクセストークンを取得できませんでした");
        }

        const authPayload = {
          accessToken: data.accessToken,
          tokenType: data.tokenType || "bearer",
          email: pendingEmail,
          user: data.user,
        };
        localStorage.setItem("findit_auth_user", JSON.stringify(authPayload));

        showMessage("ログインに成功しました。マイページへ移動します...", "success");
        setTimeout(() => {
          window.location.href = "mypage.html";
        }, 600);
      } catch (err) {
        showMessage(err.message, "error");
        verifyBtn.disabled = false;
        verifyBtn.textContent = "認証してログイン";
      }
    });
  }

  // 入力画面へ戻るボタン
  if (backToLoginBtn) {
    backToLoginBtn.addEventListener("click", () => {
      clearMessage();
      otpCodeInput.value = "";
      pendingUserId = null;
      otpForm.classList.add("hidden");
      loginForm.classList.remove("hidden");
      stepDescription.textContent = "登録済みのメールアドレスとパスワードを入力してください。";
    });
  }
});
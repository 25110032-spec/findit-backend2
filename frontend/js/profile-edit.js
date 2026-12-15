document.addEventListener("DOMContentLoaded", () => {
  const API_HOST = window.location.hostname || "127.0.0.1";
  const API_BASE = "https://findit-api-kuar.onrender.com/api/v1";

  // 1. ログイン状態の確認
  const rawAuth = localStorage.getItem("findit_auth_user");
  if (!rawAuth) {
    window.location.href = "login.html";
    return;
  }

  let authData;
  try {
    authData = JSON.parse(rawAuth);
  } catch (e) {
    localStorage.removeItem("findit_auth_user");
    window.location.href = "login.html";
    return;
  }

  const user = authData.user || {};
  const userId = user.id ?? authData.userId;
  const currentName = user.name || authData.name || "";
  const currentEmail = user.email || authData.email || "";

  // 2. 現在の表示名・メールアドレスをフォームに初期セット
  const editNameInput = document.getElementById("editUserName");
  const editEmailInput = document.getElementById("editUserEmail");
  const editPasswordInput = document.getElementById("editUserPassword");

  if (editNameInput) editNameInput.value = currentName;
  if (editEmailInput) editEmailInput.value = currentEmail;

  // 3. 保存ボタン押下時の更新処理（PUT /api/v1/auth/users/{user_id}）
  const updateForm = document.getElementById("profileUpdateForm");
  const saveBtn = document.getElementById("saveProfileBtn");
  const statusMsg = document.getElementById("updateStatusMsg");

  if (updateForm) {
    updateForm.addEventListener("submit", async (e) => {
      e.preventDefault();

      if (userId === undefined || userId === null) {
        alert("ユーザーIDが取得できませんでした。一度ログアウトして再度ログインしてください。");
        return;
      }

      const newName = editNameInput.value.trim();
      const newEmail = editEmailInput.value.trim();
      const newPassword = editPasswordInput.value;

      if (!newName || !newEmail) {
        alert("表示名とメールアドレスを入力してください。");
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = "保存中...";
      statusMsg.style.display = "none";

      const payload = {
        name: newName,
        email: newEmail,
      };
      if (newPassword) {
        payload.password = newPassword;
      }

      try {
        const token = authData.accessToken;
        const res = await fetch(`${API_BASE}/auth/users/${encodeURIComponent(userId)}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(payload),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.detail || "情報の更新に失敗しました");
        }

        // localStorage の認証データも最新情報に同期する
        const updatedName = data.user?.name || newName;
        const updatedEmail = data.user?.email || newEmail;

        authData.name = updatedName;
        authData.email = updatedEmail;
        authData.user = {
          ...(authData.user || {}),
          id: userId,
          name: updatedName,
          email: updatedEmail,
        };
        localStorage.setItem("findit_auth_user", JSON.stringify(authData));

        alert(data.message || "アカウント情報を更新しました。");
        window.location.href = "mypage.html";
      } catch (err) {
        statusMsg.textContent = err.message;
        statusMsg.style.color = "#dc2626";
        statusMsg.style.display = "block";
        saveBtn.disabled = false;
        saveBtn.textContent = "変更を保存する";
      }
    });
  }
});
document.addEventListener("DOMContentLoaded", () => {

  // 1. ログイン状態の確認
  const authData = getAuthData();

  if (!authData || !authData.accessToken) {
    localStorage.removeItem("findit_auth_user");
    window.location.href = "login.html";
    return;
  }

  const user = authData.user || {};
  const userId = user.id ?? authData.userId;
  const userName = user.name || authData.name || "ユーザー";
  const userEmail = user.email || authData.email || "";

  // 2. プロフィール情報の画面反映
  const nameEl = document.getElementById("displayUserName");
  const emailEl = document.getElementById("displayUserEmail");
  const idEl = document.getElementById("displayUserId");
  const avatarEl = document.getElementById("profileAvatar");

  if (nameEl) {
    nameEl.textContent = userName;
  }

  if (emailEl) {
    emailEl.textContent = userEmail;
  }

  if (idEl && userId !== undefined) {
    idEl.textContent = `ユーザーID: #${userId}`;
  }

  if (avatarEl && userName) {
    avatarEl.textContent = userName.charAt(0).toUpperCase();
  }

  // 認証情報を削除する共通処理
  function clearAuth() {
    localStorage.removeItem("findit_auth_user");
    localStorage.removeItem("accessToken");
    localStorage.removeItem("user");
  }

  // 3. ログアウト処理
  const logoutBtn = document.getElementById("logoutBtn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", (e) => {
      e.preventDefault();
      clearAuth();
      window.location.href = "index.html";
    });
  }

  // 4. 退会処理
  const withdrawBtn = document.getElementById("withdrawBtn");
  if (withdrawBtn) {
    withdrawBtn.addEventListener("click", async (e) => {
      e.preventDefault();

      if (userId === undefined || userId === null) {
        alert("ユーザーIDが取得できませんでした。一度ログアウトして再度ログインしてください。");
        return;
      }

      if (!confirm("本当に退会しますか？アカウントと登録データはすべて削除され、元に戻せません。")) {
        return;
      }

      withdrawBtn.disabled = true;
      withdrawBtn.textContent = "退会処理中...";

      try {
         const res = await authFetch(
          `${API_BASE}/auth/withdraw/${encodeURIComponent(userId)}`,
          {
            method: "DELETE"
          }
        );

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.detail || "退会処理に失敗しました");
        }

        // 退会成功
        clearAuth();

        alert(data.message || "退会処理が完了しました。");
        window.location.href = "index.html";
      } catch (err) {
        alert(err.message);
        withdrawBtn.disabled = false;
        withdrawBtn.textContent = "退会する（アカウント削除）";
      }
    });
  }
});
const API_BASE = "https://findit-api-kuar.onrender.com/api/v1";

// 未ログインアクセスを許可する公開ページ一覧
const PUBLIC_PAGES = new Set([
  "",
  "index.html",
  "login.html",
  "signup.html",
  "register-account.html",
  "verify-otp.html"
]);

// ログイン情報を取得
function getAuthData() {
  try {
    const raw = localStorage.getItem("findit_auth_user");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.accessToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ログイン中のトークンを取得
function getAccessToken() {
  return getAuthData()?.accessToken || null;
}

// ログイン中のユーザーIDを取得
function getLoggedInUserId() {
  const auth = getAuthData();
  if (!auth) return null;
  const u = auth.user ? auth.user : auth;
  const id = u.userId ?? u.user_id ?? u.id;
  return id !== undefined && id !== null ? Number(id) : null;
}

// 保護ページのルートガード（未ログインでURL直打ちされた場合即座にログイン画面へ転送）
function enforceRouteGuard() {
  const path = window.location.pathname || "";
  const fileName = path.substring(path.lastIndexOf("/") + 1).toLowerCase();

  if (PUBLIC_PAGES.has(fileName)) {
    return;
  }

  const token = getAccessToken();
  if (!token) {
    const currentUrl = encodeURIComponent(window.location.href);
    window.location.replace(`login.html?redirect=${currentUrl}`);
  }
}

// スクリプト読み込み時点で即座にURL直打ちチェックを実行
enforceRouteGuard();

// 認証付きAPIリクエスト
async function authFetch(url, options = {}) {
  const token = getAccessToken();

  if (!token) {
    alert("ログインが必要です");
    window.location.replace("login.html");
    throw new Error("認証情報がありません");
  }

  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(url, {
    ...options,
    headers
  });

  if (response.status === 401) {
    localStorage.removeItem("findit_auth_user");
    alert("ログインの有効期限が切れました。再度ログインしてください。");
    window.location.replace("login.html");
    throw new Error("認証の有効期限が切れています");
  }

  return response;
}
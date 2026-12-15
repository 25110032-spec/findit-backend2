const API_HOST = window.location.hostname || "127.0.0.1";
const API_BASE_URL = `https://findit-api-kuar.onrender.com`;

const urlParams = new URLSearchParams(window.location.search);
const publicId =
  urlParams.get("publicId") ||
  urlParams.get("item_id") ||
  urlParams.get("id") ||
  "LOST-20261110-0001";

function getAccessToken() {
  try {
    const auth = JSON.parse(localStorage.getItem("findit_auth_user") || "null");
    return auth ? auth.accessToken : null;
  } catch (_) {
    return null;
  }
}

async function fetchMatches() {
  const container = document.getElementById("results-container");

  try {
    const token = getAccessToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    const response = await fetch(
      `${API_BASE_URL}/api/v1/items/${encodeURIComponent(publicId)}/matches`,
      { headers }
    );

    if (!response.ok) {
      throw new Error(`API通信エラー (${response.status})`);
    }

    const data = await response.json();
    renderMatches(data.matches || []);
  } catch (error) {
    console.error("マッチング取得エラー:", error);
    container.innerHTML =
      '<p class="error-message">候補の取得に失敗しました。時間をおいて再試行してください。</p>';
  }
}

function renderMatches(matches) {
  const container = document.getElementById("results-container");

  if (matches.length === 0) {
    container.innerHTML =
      '<p class="empty-message">一致する候補は見つかりませんでした。</p>';
    return;
  }

  const html = matches
    .map((match) => {
      // スコア（0〜100 の整数 または 0.0〜1.0 の小数の両方に対応）
      const rawScore = match.total_score ?? match.totalScore ?? 0;
      const scorePct =
        rawScore <= 1 && rawScore > 0 ? Math.round(rawScore * 100) : Math.round(rawScore);

      // 一致理由リスト
      const reasonList = match.reasons || match.matchReasons || [];
      const badges = reasonList
        .map((r) => `<span class="badge">${escapeHtml(r)}</span>`)
        .join("");

      // 画像URL（画像未登録の場合は画像タグを出さずにプレースホルダー表示）
      const rawImg = match.image_url ?? match.imageUrl;
      let imgTag = `<div style="width:120px;height:120px;background:#f1f5f9;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:12px;flex-shrink:0;">画像なし</div>`;
      if (rawImg) {
        const resolvedUrl = rawImg.startsWith("/") ? `${API_BASE_URL}${rawImg}` : rawImg;
        imgTag = `<img src="${escapeHtml(resolvedUrl)}" alt="候補画像">`;
      }

      const dtRaw = match.event_datetime || match.eventDatetime;
      const dtText = dtRaw ? new Date(dtRaw).toLocaleString("ja-JP") : "日時不明";
      const detailId = match.publicId || match.item_id || "";

      return `
        <div class="card">
          ${imgTag}
          <div class="info">
            <h3>${escapeHtml(match.name)} <small>(${escapeHtml(match.category)})</small></h3>
            <p class="meta-text">日時: ${dtText} / 場所: ${escapeHtml(match.location)}</p>
            <div class="score-area">
              <strong>一致度: ${scorePct}%</strong>
              <div class="score-bar-bg">
                <div class="score-bar-fill" style="width: ${scorePct}%;"></div>
              </div>
            </div>
            <div class="badges">${badges}</div>
            <a href="detail.html?publicId=${encodeURIComponent(detailId)}&item_id=${encodeURIComponent(detailId)}" class="btn">詳細を確認する</a>
          </div>
        </div>
      `;
    })
    .join("");

  container.innerHTML = html;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

document.addEventListener("DOMContentLoaded", fetchMatches);
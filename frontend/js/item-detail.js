const API_BASE_URL = "https://findit-api-kuar.onrender.com";

const VALUABLE_CATEGORIES = ["財布", "スマートフォン", "鍵", "カード・身分証"];

const urlParams = new URLSearchParams(window.location.search);
const targetId =
  urlParams.get("publicId") ||
  urlParams.get("item_id") ||
  urlParams.get("id") ||
  "";

const STATUS_LABELS = {
  ACTIVE: "有効 (未解決)",
  RESOLVED: "解決済み (返却済み)",
  CLOSED: "公開終了"
};

function getCurrentUserId() {
  if (typeof getLoggedInUserId === "function") {
    return getLoggedInUserId();
  }
  try {
    const auth = JSON.parse(localStorage.getItem("findit_auth_user") || "null");
    if (!auth) return null;
    const u = auth.user ? auth.user : auth;
    return Number(u.userId ?? u.user_id ?? u.id) || null;
  } catch {
    return null;
  }
}

function getAuthHeaders(includeJson = false) {
  const headers = {};
  if (includeJson) {
    headers["Content-Type"] = "application/json";
  }
  const token = typeof getAccessToken === "function" ? getAccessToken() : null;
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
}

function calcElapsedDaysLabel(rawDate, itemType) {
  if (!rawDate) return "";
  const eventTime = new Date(rawDate).getTime();
  if (Number.isNaN(eventTime)) return "";
  const diffMs = Date.now() - eventTime;
  const days = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  const prefix = itemType === "LOST" ? "紛失から" : "拾得から";
  if (days === 0) {
    return `${prefix}当日（1日未満）`;
  }
  return `${prefix}${days}日経過`;
}

async function fetchItemDetail() {
  const detailContainer = document.getElementById("detail-content");
  const ownerSection = document.getElementById("owner-controls-section");
  const returnSection = document.getElementById("return-procedure-section");

  if (!targetId) {
    detailContainer.innerHTML = `<p class="msg-error">表示対象のアイテムIDが指定されていません。</p>`;
    return;
  }

  const loginUserId = getCurrentUserId();

  try {
    const viewerQuery = loginUserId ? `?viewer_id=${encodeURIComponent(loginUserId)}` : "";
    const response = await fetch(
      `${API_BASE_URL}/api/v1/items/${encodeURIComponent(targetId)}${viewerQuery}`,
      { headers: getAuthHeaders(false) }
    );

    if (!response.ok) {
      throw new Error(`詳細取得エラー (${response.status})`);
    }

    const item = await response.json();
    const itemOwnerId = Number(item.userId || item.user_id);
    const isMyPost = Boolean(loginUserId && itemOwnerId && loginUserId === itemOwnerId);

    renderItemDetail(item, isMyPost);

    if (item.status) {
      document.getElementById("status-select").value = item.status;
    }

    if (isMyPost) {
      if (ownerSection) ownerSection.style.display = "block";
      if (returnSection) returnSection.style.display = "none";
    } else {
      if (ownerSection) ownerSection.style.display = "none";
      if (returnSection) {
        returnSection.style.display = "block";
        const resolvedId = item.publicId || item.public_id || targetId;
        const goReturnBtn = document.getElementById("go-return-page-btn");
        const guideText = document.getElementById("return-guide-text");

        if (goReturnBtn) {
          goReturnBtn.href = `return-request.html?publicId=${encodeURIComponent(resolvedId)}`;
        }

        const isValuable = VALUABLE_CATEGORIES.includes(item.category);
        const policeStation = (item.police_station || "").trim();

        if (item.status && item.status !== "ACTIVE") {
          if (goReturnBtn) {
            goReturnBtn.classList.add("disabled");
            goReturnBtn.textContent = "このアイテムは受付を終了しています";
          }
          if (guideText) {
            guideText.textContent = "※すでに解決済み（返却済み）または公開終了となっているため手続きできません。";
          }
        } else if (guideText && (policeStation || isValuable)) {
          const stationText = policeStation ? `「${policeStation}」` : "届け出先の交番・警察署";
          guideText.textContent = `このアイテムは貴重品のため、トラブル防止の観点から${stationText}での受け取りとなります。返却手続き画面から確認・連絡を進めてください。`;
        }
      }
    }
  } catch (error) {
    console.error("詳細取得エラー:", error);
    detailContainer.innerHTML = `
      <p class="msg-error">対象ID（${escapeHtml(targetId)}）の詳細情報を取得できませんでした。</p>
    `;
    if (ownerSection) ownerSection.style.display = "none";
    if (returnSection) returnSection.style.display = "none";
  }
}

function renderItemDetail(item, isMyPost) {
  const detailContainer = document.getElementById("detail-content");

  const rawImg = item.imageUrl || item.image_url;
  const imageUrl = rawImg && rawImg.startsWith("/")
    ? `${API_BASE_URL}${rawImg}`
    : rawImg;

  // なりすまし防止：拾得物で、投稿者本人でも承認済み申請者でもない場合は画像をぼかす
  const shouldBlurImage = Boolean(
    imageUrl &&
    item.item_type === "FOUND" &&
    !isMyPost &&
    !item.is_approved_requester
  );

  const imageHtml = imageUrl
    ? shouldBlurImage
      ? `
        <div style="position:relative;overflow:hidden;border-radius:12px;margin-bottom:14px;">
          <img src="${escapeHtml(imageUrl)}" alt="登録画像（なりすまし防止のためぼかし表示）" class="detail-image" style="filter:blur(12px);transform:scale(1.06);margin-bottom:0;">
          <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,0.35);color:#fff;font-size:13px;font-weight:700;padding:12px;text-align:center;">
            🔒 なりすまし防止のため画像をぼかしています（本人確認承認後に鮮明表示されます）
          </div>
        </div>
      `
      : `<img src="${escapeHtml(imageUrl)}" alt="登録画像" class="detail-image">`
    : "";

  const statusText = STATUS_LABELS[item.status] || item.status || "不明";
  const rawDate = item.eventDatetime || item.event_datetime;
  const formattedDate = rawDate
    ? new Date(rawDate).toLocaleString("ja-JP")
    : "未設定";
  const elapsedLabel = calcElapsedDaysLabel(rawDate, item.item_type);

  const isValuable = VALUABLE_CATEGORIES.includes(item.category);
  const policeStation = (item.police_station || "").trim();
  const showPoliceInfo = Boolean(policeStation || (item.item_type === "FOUND" && isValuable));

  const policeNoticeHtml = showPoliceInfo
    ? `
      <div style="background:#fffbeb;border:1px solid #f59e0b;border-radius:10px;padding:12px 14px;margin-bottom:14px;">
        <p style="margin:0 0 4px;font-size:13px;font-weight:800;color:#b45309;">
          🚔 届け出先の交番・警察署（貴重品保管先）
        </p>
        <p style="margin:0;font-size:15px;font-weight:700;color:#78350f;">
          ${escapeHtml(policeStation || "最寄りの交番・警察署（返却手続き画面で確認）")}
        </p>
      </div>
    `
    : "";

  const policeRowHtml = showPoliceInfo
    ? `
      <tr>
        <th>届け出先の交番・警察署</th>
        <td style="color:#b45309;font-weight:700;">${escapeHtml(policeStation || "未入力（返却手続き画面で確認）")}</td>
      </tr>
    `
    : "";

  // 投稿者本人のみ閲覧可能な秘密の特徴行
  const secretRowHtml = isMyPost
    ? `
      <tr>
        <th>🔒 非公開の秘密の特徴<br><span style="font-size:11px;color:#0369a1;font-weight:500;">（あなただけ表示）</span></th>
        <td style="background:#f0f9ff;color:#0c4a6e;font-weight:600;">${escapeHtml(item.secret_note || "未設定")}</td>
      </tr>
    `
    : item.has_secret_note
      ? `
        <tr>
          <th>🔒 本人確認用の秘密の特徴</th>
          <td style="color:#0369a1;font-size:13px;">設定済み（返却申請時に一致確認を行います）</td>
        </tr>
      `
      : "";

  const elapsedBadgeHtml = elapsedLabel
    ? `<span style="display:inline-block;margin-left:8px;padding:2px 10px;border-radius:999px;background:#fef3c7;color:#b45309;font-size:12px;font-weight:800;">⏱ ${escapeHtml(elapsedLabel)}</span>`
    : "";

  // 緯度・経度があるかチェック
  const lat = item.latitude !== undefined && item.latitude !== null ? Number(item.latitude) : null;
  const lng = item.longitude !== undefined && item.longitude !== null ? Number(item.longitude) : null;
  const hasCoords = lat !== null && lng !== null && !Number.isNaN(lat) && !Number.isNaN(lng);

  const mapSectionHtml = hasCoords
    ? `
      <div style="margin-top: 20px;">
        <h3 style="font-size: 16px; margin-bottom: 8px;">登録された場所の地図（半径200mエリア）</h3>
        <div id="detail-map" style="width: 100%; height: 300px; border-radius: 10px; border: 1px solid #cbd5e1; z-index: 1;"></div>
      </div>
    `
    : "";

  detailContainer.innerHTML = `
    ${imageHtml}
    ${policeNoticeHtml}
    <table class="detail-table">
      <tr>
        <th>公開ID</th>
        <td>${escapeHtml(item.publicId || item.public_id || targetId)}</td>
      </tr>
      <tr>
        <th>名称</th>
        <td>${escapeHtml(item.name || "名称未設定")}</td>
      </tr>
      <tr>
        <th>カテゴリ</th>
        <td>${escapeHtml(item.category || "-")}</td>
      </tr>
      <tr>
        <th>日時・経過</th>
        <td>${escapeHtml(formattedDate)} ${elapsedBadgeHtml}</td>
      </tr>
      <tr>
        <th>場所</th>
        <td>${escapeHtml(item.location || "-")}</td>
      </tr>
      ${policeRowHtml}
      <tr>
        <th>公開説明</th>
        <td>${escapeHtml(item.description || "説明なし")}</td>
      </tr>
      ${secretRowHtml}
      <tr>
        <th>現在のステータス</th>
        <td><span id="current-status-badge" class="status-badge">${escapeHtml(statusText)}</span></td>
      </tr>
    </table>
    ${mapSectionHtml}
  `;

  // 座標があれば地図を描画
  if (hasCoords && typeof L !== "undefined") {
    const map = L.map("detail-map").setView([lat, lng], 16);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(map);

    L.marker([lat, lng])
      .addTo(map)
      .bindPopup(escapeHtml(item.location || "登録場所"))
      .openPopup();

    L.circle([lat, lng], {
      radius: 200,
      color: "#0284c7",
      fillColor: "#38bdf8",
      fillOpacity: 0.2
    }).addTo(map);
  }
}

async function updateStatus() {
  const selectEl = document.getElementById("status-select");
  const btnEl = document.getElementById("update-status-btn");
  const msgDiv = document.getElementById("update-msg");
  const newStatus = selectEl.value;
  const userId = getCurrentUserId();

  msgDiv.textContent = "更新中...";
  msgDiv.className = "msg-loading";
  btnEl.disabled = true;

  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/items/${encodeURIComponent(targetId)}/status`, {
      method: "PATCH",
      headers: getAuthHeaders(true),
      body: JSON.stringify({ status: newStatus, user_id: userId })
    });

    if (!response.ok) {
      throw new Error(`更新失敗 (${response.status})`);
    }

    const data = await response.json();
    const updatedLabel = STATUS_LABELS[data.status] || data.status;

    msgDiv.className = "msg-success";
    msgDiv.textContent = `ステータスを「${updatedLabel}」に更新しました。`;

    const badgeEl = document.getElementById("current-status-badge");
    if (badgeEl) {
      badgeEl.textContent = updatedLabel;
    }
  } catch (error) {
    console.error("ステータス更新エラー:", error);
    msgDiv.className = "msg-error";
    msgDiv.textContent = "ステータスの更新に失敗しました。";
  } finally {
    btnEl.disabled = false;
  }
}

async function deleteItem() {
  const deleteBtn = document.getElementById("delete-item-btn");
  const deleteMsg = document.getElementById("delete-msg");
  const userId = getCurrentUserId();

  const confirmed = window.confirm(
    "この登録内容を本当に削除しますか？\n削除すると一覧やAIマッチング結果からも完全に消去されます。"
  );
  if (!confirmed) return;

  deleteBtn.disabled = true;
  deleteBtn.textContent = "削除中...";
  deleteMsg.className = "msg-loading";
  deleteMsg.textContent = "削除処理を実行しています...";

  try {
    const query = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
    const response = await fetch(
      `${API_BASE_URL}/api/v1/items/${encodeURIComponent(targetId)}${query}`,
      {
        method: "DELETE",
        headers: getAuthHeaders(false)
      }
    );

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.detail || `削除失敗 (${response.status})`);
    }

    deleteMsg.className = "msg-success";
    deleteMsg.textContent = "登録内容を削除しました。登録一覧画面へ移動します...";

    setTimeout(() => {
      window.location.href = "my-items.html";
    }, 600);
  } catch (error) {
    console.error("削除エラー:", error);
    deleteMsg.className = "msg-error";
    deleteMsg.textContent = error.message || "削除に失敗しました。";
    deleteBtn.disabled = false;
    deleteBtn.textContent = "この登録を削除する";
  }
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

document.addEventListener("DOMContentLoaded", () => {
  fetchItemDetail();
  document.getElementById("update-status-btn").addEventListener("click", updateStatus);

  const deleteBtn = document.getElementById("delete-item-btn");
  if (deleteBtn) {
    deleteBtn.addEventListener("click", deleteItem);
  }
});
const API_HOST = window.location.hostname || "127.0.0.1";
const API_BASE_URL = `https://findit-api-kuar.onrender.com`;

let searchMap = null;
let searchCenterMarker = null;
let searchAreaCircle = null;
let selectedSearchCoords = null; // { lat, lng } または null

function getCurrentUserId() {
  try {
    const auth = JSON.parse(localStorage.getItem("findit_auth_user") || "null");
    if (!auth) return null;
    if (auth.user) {
      const id = auth.user.userId ?? auth.user.user_id ?? auth.user.id;
      return id !== undefined && id !== null ? Number(id) : null;
    }
    const id = auth.userId ?? auth.user_id ?? auth.id;
    return id !== undefined && id !== null ? Number(id) : null;
  } catch (_) {
    return null;
  }
}

// 2点間の距離（メートル）を計算
function calcDistanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function formatRadiusLabel(meters) {
  return meters >= 1000 ? `${meters / 1000}km` : `${meters}m`;
}

// 検索エリア指定用マップの初期化
function initSearchAreaMap() {
  const mapEl = document.getElementById("searchAreaMap");
  if (!mapEl || typeof L === "undefined" || searchMap) return;

  // 初期表示中心（岡山駅周辺）
  searchMap = L.map("searchAreaMap").setView([34.6665, 133.9185], 14);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(searchMap);

  // 地図クリックで検索基準点と円を配置
  searchMap.on("click", (e) => {
    setSearchArea(e.latlng.lat, e.latlng.lng);
  });
}

// 指定座標に検索ピンと半径円を描画
function setSearchArea(lat, lng, panToCenter = false) {
  if (!searchMap) return;
  selectedSearchCoords = { lat, lng };

  const radius = Number(document.getElementById("radiusSelect").value) || 500;

  if (searchCenterMarker) {
    searchCenterMarker.remove();
  }
  if (searchAreaCircle) {
    searchAreaCircle.remove();
  }

  searchCenterMarker = L.marker([lat, lng])
    .addTo(searchMap)
    .bindPopup(`検索基準点（半径 ${formatRadiusLabel(radius)} 以内）`)
    .openPopup();

  searchAreaCircle = L.circle([lat, lng], {
    radius,
    color: "#0284c7",
    fillColor: "#38bdf8",
    fillOpacity: 0.2
  }).addTo(searchMap);

  if (panToCenter) {
    searchMap.setView([lat, lng], 15);
  }

  const statusEl = document.getElementById("mapFilterStatus");
  if (statusEl) {
    statusEl.style.color = "#0284c7";
    statusEl.style.fontWeight = "600";
    statusEl.textContent = `指定中：緯度 ${lat.toFixed(5)}, 経度 ${lng.toFixed(5)} から半径 ${formatRadiusLabel(radius)} 以内（「検索する」で反映）`;
  }

  const clearBtn = document.getElementById("clearMapFilterBtn");
  if (clearBtn) {
    clearBtn.style.display = "inline-block";
  }
}

// 地図エリア指定の解除
function clearSearchArea() {
  selectedSearchCoords = null;

  if (searchCenterMarker) {
    searchCenterMarker.remove();
    searchCenterMarker = null;
  }
  if (searchAreaCircle) {
    searchAreaCircle.remove();
    searchAreaCircle = null;
  }

  const statusEl = document.getElementById("mapFilterStatus");
  if (statusEl) {
    statusEl.style.color = "#64748b";
    statusEl.style.fontWeight = "400";
    statusEl.textContent = "地図上の探したい場所をクリックすると、その周辺（半径内）の拾得物に絞り込めます。";
  }

  const clearBtn = document.getElementById("clearMapFilterBtn");
  if (clearBtn) {
    clearBtn.style.display = "none";
  }
}

async function loadFoundItems() {
  const gridEl = document.getElementById("itemsGrid");
  const countEl = document.getElementById("resultsCount");

  const keyword = document.getElementById("keywordInput").value.trim();
  const category = document.getElementById("categorySelect").value;
  const location = document.getElementById("locationInput").value.trim();
  const color = document.getElementById("colorInput").value.trim();
  const loginUserId = getCurrentUserId();

  const params = new URLSearchParams({
    item_type: "FOUND",
    status: "ACTIVE",
  });

  if (keyword) params.append("keyword", keyword);
  if (category && category !== "ALL") params.append("category", category);
  if (location) params.append("location", location);
  if (color) params.append("color", color);
  if (loginUserId !== null) params.append("exclude_user_id", String(loginUserId));

  gridEl.innerHTML = '<p class="status-message">拾得物を検索しています...</p>';

  try {
    const res = await fetch(`${API_BASE_URL}/api/v1/items?${params.toString()}`);
    if (!res.ok) {
      throw new Error(`APIエラー (${res.status})`);
    }

    const data = await res.json();
    const rawItems = data.items || [];

    // 自分の投稿を除外
    let items = loginUserId !== null
      ? rawItems.filter((item) => {
          const ownerId = item.user_id ?? item.userId;
          return ownerId === undefined || ownerId === null || Number(ownerId) !== loginUserId;
        })
      : rawItems;

    // 地図で基準点が指定されている場合は、指定半径内のアイテムに絞り込み＋近い順に並び替え
    const radius = Number(document.getElementById("radiusSelect").value) || 500;
    if (selectedSearchCoords) {
      items = items
        .map((item) => {
          const lat = item.latitude !== undefined && item.latitude !== null ? Number(item.latitude) : null;
          const lng = item.longitude !== undefined && item.longitude !== null ? Number(item.longitude) : null;
          if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) {
            return null;
          }
          const distance = calcDistanceMeters(
            selectedSearchCoords.lat,
            selectedSearchCoords.lng,
            lat,
            lng
          );
          return distance <= radius ? { ...item, _distanceMeters: Math.round(distance) } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a._distanceMeters - b._distanceMeters);

      const statusEl = document.getElementById("mapFilterStatus");
      if (statusEl) {
        statusEl.textContent = `絞り込み適用中：指定地点から半径 ${formatRadiusLabel(radius)} 以内（${items.length} 件一致）`;
      }
    }

    countEl.textContent = selectedSearchCoords
      ? `検索結果：${items.length} 件（指定地点から ${formatRadiusLabel(radius)} 以内）`
      : `検索結果：${items.length} 件`;

    if (items.length === 0) {
      gridEl.innerHTML = selectedSearchCoords
        ? `<p class="status-message">指定したエリア（半径 ${formatRadiusLabel(radius)} 以内）に一致する拾得物は見つかりませんでした。検索半径を広げるかエリア指定を解除してください。</p>`
        : '<p class="status-message">条件に一致する他のユーザーの拾得物は見つかりませんでした。</p>';
      return;
    }

    gridEl.innerHTML = items
      .map((item) => {
        const dt = new Date(item.event_datetime).toLocaleString("ja-JP", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        });

        const imgHtml = item.image_url
          ? `<img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}" />`
          : `<div class="no-image-box">画像なし</div>`;

        const colorTag = item.color
          ? `<span class="tag-color">色: ${escapeHtml(item.color)}</span>`
          : "";

        const distanceTag = typeof item._distanceMeters === "number"
          ? `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:#e0f2fe;color:#0369a1;font-size:11px;font-weight:700;">指定地点から約 ${item._distanceMeters}m</span>`
          : "";

        const descHtml = item.description
          ? `<p class="item-desc">${escapeHtml(item.description)}</p>`
          : `<p class="item-desc">詳細メモなし</p>`;

        const targetId = item.public_id || item.item_id;

        return `
          <article class="item-card">
            <div class="item-thumb-wrap">
              ${imgHtml}
            </div>
            <div class="item-body">
              <div class="item-tags">
                <span class="tag-category">${escapeHtml(item.category)}</span>
                ${colorTag}
                ${distanceTag}
              </div>
              <h2 class="item-title">${escapeHtml(item.name)}</h2>
              <p class="item-meta">📍 拾得場所: ${escapeHtml(item.location)}</p>
              <p class="item-meta">🕒 拾得日時: ${dt}</p>
              ${descHtml}
              <div class="item-footer">
                <span class="item-id-label">${escapeHtml(String(targetId))}</span>
                <a href="detail.html?publicId=${encodeURIComponent(targetId)}" class="btn-detail">
                  詳細・返却手続きへ
                </a>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  } catch (err) {
    console.error(err);
    countEl.textContent = "検索結果：0 件";
    gridEl.innerHTML =
      '<p class="status-message">拾得物データの取得に失敗しました。サーバーが起動しているか確認してください。</p>';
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
  initSearchAreaMap();
  loadFoundItems();

  const searchForm = document.getElementById("searchForm");
  searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    loadFoundItems();
  });

  // 検索半径セレクト変更時に円を更新して再検索
  const radiusSelect = document.getElementById("radiusSelect");
  radiusSelect.addEventListener("change", () => {
    if (selectedSearchCoords) {
      setSearchArea(selectedSearchCoords.lat, selectedSearchCoords.lng);
      loadFoundItems();
    }
  });

  // 現在地を指定ボタン
  const currentLocBtn = document.getElementById("useCurrentLocBtn");
  currentLocBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      alert("お使いのブラウザは現在地取得に対応していません。");
      return;
    }
    currentLocBtn.disabled = true;
    currentLocBtn.textContent = "取得中...";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSearchArea(pos.coords.latitude, pos.coords.longitude, true);
        loadFoundItems();
        currentLocBtn.disabled = false;
        currentLocBtn.textContent = "📍 現在地を指定";
      },
      () => {
        alert("現在地を取得できませんでした。位置情報の許可設定を確認してください。");
        currentLocBtn.disabled = false;
        currentLocBtn.textContent = "📍 現在地を指定";
      }
    );
  });

  // エリア指定解除ボタン
  const clearMapBtn = document.getElementById("clearMapFilterBtn");
  clearMapBtn.addEventListener("click", () => {
    clearSearchArea();
    loadFoundItems();
  });

  // 全条件クリアボタン
  const resetBtn = document.getElementById("resetBtn");
  resetBtn.addEventListener("click", () => {
    document.getElementById("keywordInput").value = "";
    document.getElementById("categorySelect").value = "ALL";
    document.getElementById("locationInput").value = "";
    document.getElementById("colorInput").value = "";
    document.getElementById("radiusSelect").value = "500";
    clearSearchArea();
    loadFoundItems();
  });
});
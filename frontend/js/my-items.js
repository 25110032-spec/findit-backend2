(() => {
  const MY_ITEMS_API_HOST = window.location.hostname || "127.0.0.1";
  const MY_ITEMS_API_BASE = `https://findit-api-kuar.onrender.com`;

  let allMyItems = [];
  let currentTab = "LOST";
  let selectedPublicId = null;

  function getCurrentUserId() {
    const keys = ["findit_auth_user", "user", "currentUser"];
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.user && parsed.user.id) return Number(parsed.user.id);
        if (parsed && parsed.user && parsed.user.user_id) return Number(parsed.user.user_id);
        if (parsed && parsed.user_id) return Number(parsed.user_id);
        if (parsed && parsed.id) return Number(parsed.id);
      } catch (_) {
        // ignore
      }
    }
    const idStr = localStorage.getItem("user_id");
    return idStr ? Number(idStr) : null;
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

  function updateBottomBar() {
    const nameEl = document.getElementById("selectedItemName");
    const btnEl = document.getElementById("runMatchBtn");
    const selectedItem = allMyItems.find(
      (item) => String(item.public_id || item.item_id) === String(selectedPublicId)
    );

    if (selectedItem) {
      nameEl.textContent = `${selectedItem.name}（${selectedItem.category}）`;
      btnEl.disabled = false;
    } else {
      nameEl.textContent = "アイテムを選択してください";
      btnEl.disabled = true;
    }
  }

  function selectItem(targetId) {
    selectedPublicId = targetId;
    renderItemsGrid();
    updateBottomBar();
  }

  function renderItemsGrid() {
    const gridEl = document.getElementById("myItemsGrid");
    const countEl = document.getElementById("myItemsCount");

    const filtered = allMyItems.filter((item) => {
      if (currentTab === "ALL") return true;
      return item.item_type === currentTab;
    });

    countEl.textContent = `表示件数：${filtered.length} 件`;

    if (filtered.length === 0) {
      const typeText =
        currentTab === "LOST" ? "落とし物" : currentTab === "FOUND" ? "拾い物" : "アイテム";
      gridEl.innerHTML = `<p class="status-box">登録された${typeText}はまだありません。「登録する」から新しく登録できます。</p>`;
      return;
    }

    gridEl.innerHTML = filtered
      .map((item) => {
        const targetId = String(item.public_id || item.item_id);
        const isSelected = selectedPublicId === targetId;
        const isLost = item.item_type === "LOST";

        const typeBadge = isLost
          ? `<span class="badge-lost">落とし物</span>`
          : `<span class="badge-found">拾い物</span>`;

        const statusBadge =
          item.status === "RESOLVED"
            ? `<span class="badge-neutral">解決済み</span>`
            : "";

        const thumbHtml = item.image_url
          ? `<img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}" />`
          : `<span>画像なし</span>`;

        const dt = new Date(item.event_datetime).toLocaleString("ja-JP", {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        });

        return `
          <article class="selectable-card ${isSelected ? "is-selected" : ""}" data-id="${escapeHtml(targetId)}">
            <div class="card-thumb">
              ${thumbHtml}
              <span class="select-indicator">${isSelected ? "✓ 選択中" : "選択する"}</span>
            </div>
            <div class="card-content">
              <div class="badge-row">
                ${typeBadge}
                <span class="badge-neutral">${escapeHtml(item.category)}</span>
                ${statusBadge}
              </div>
              <h2 class="card-item-name">${escapeHtml(item.name)}</h2>
              <p class="card-meta">📍 場所: ${escapeHtml(item.location)}</p>
              <p class="card-meta">🕒 日時: ${dt}</p>

              <div class="card-footer">
                <a href="match-results.html?publicId=${encodeURIComponent(targetId)}" class="btn-card-match" onclick="event.stopPropagation()">
                  AIマッチングする
                </a>
                <a href="detail.html?publicId=${encodeURIComponent(targetId)}" class="btn-card-detail" onclick="event.stopPropagation()">
                  詳細
                </a>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    gridEl.querySelectorAll(".selectable-card").forEach((card) => {
      card.addEventListener("click", () => {
        selectItem(card.dataset.id);
      });
    });
  }

  async function loadUserItems() {
    const gridEl = document.getElementById("myItemsGrid");
    const countEl = document.getElementById("myItemsCount");
    const userId = getCurrentUserId();

    if (!userId) {
      countEl.textContent = "0 件";
      gridEl.innerHTML =
        '<p class="status-box">ログイン情報が見つかりません。ログインし直してください。</p>';
      return;
    }

    try {
      const res = await fetch(`${MY_ITEMS_API_BASE}/api/v1/users/${userId}/items`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      allMyItems = await res.json();

      const firstLost = allMyItems.find((i) => i.item_type === "LOST");
      if (firstLost) {
        selectedPublicId = String(firstLost.public_id || firstLost.item_id);
      }

      renderItemsGrid();
      updateBottomBar();
    } catch (err) {
      console.error(err);
      countEl.textContent = "0 件";
      gridEl.innerHTML =
        '<p class="status-box">登録アイテムの取得に失敗しました。サーバーの起動を確認してください。</p>';
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadUserItems();

    document.querySelectorAll("#typeTabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#typeTabs .tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        currentTab = btn.dataset.filter || "LOST";
        renderItemsGrid();
      });
    });

    document.getElementById("runMatchBtn").addEventListener("click", () => {
      if (!selectedPublicId) return;
      window.location.href = `match-results.html?publicId=${encodeURIComponent(selectedPublicId)}`;
    });
  });
})();
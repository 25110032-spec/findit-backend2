(() => {
  const RETURN_API_BASE = "https://findit-api-kuar.onrender.com";
  const POLICE_ONLY_CATEGORIES = ["財布", "カード・身分証", "身分証", "鍵", "スマートフォン"];

  const params = new URLSearchParams(window.location.search);
  const publicId =
    params.get("publicId") || params.get("item_id") || params.get("id");
  let activeRequestId = params.get("requestId") ? Number(params.get("requestId")) : null;
  let chatPollingTimer = null;
  let lastRenderedMessageCount = -1;
  let currentItemData = null;

  function getCurrentUserId() {
    if (typeof getLoggedInUserId === "function") {
      return getLoggedInUserId();
    }
    try {
      const auth = JSON.parse(localStorage.getItem("findit_auth_user") || "null");
      if (!auth) return null;
      const u = auth.user ? auth.user : auth;
      const id = u.userId ?? u.user_id ?? u.id;
      return id !== undefined && id !== null ? Number(id) : null;
    } catch {
      return null;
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

  function isPoliceOnlyItem(item) {
    if (!item) return false;
    const cat = String(item.category || "");
    const name = String(item.name || "");
    if (POLICE_ONLY_CATEGORIES.includes(cat)) return true;
    return /財布|身分証|免許証|マイナンバー|パスポート|学生証|保険証/.test(cat + name);
  }

  // 「チャットで相談」を削除し、交番受け取り or 施設窓口受け取りのみに設定
  function configureFormForItem(item) {
    const radioGrid = document.querySelector(".radio-grid");
    const locInput = document.getElementById("preferred_location");
    const proofTextarea = document.getElementById("proof_message");
    if (!radioGrid) return;

    if (isPoliceOnlyItem(item)) {
      const stationName = item.police_station
        ? item.police_station
        : "届け出先の交番・警察署（申請後の連絡で確認）";
      const methodValue = item.police_station
        ? `交番・警察署での受け取り（届け出先：${item.police_station}）`
        : "交番・警察署での受け取り";

      radioGrid.innerHTML = `
        <div style="background:#fffbeb;border:1px solid #f59e0b;border-radius:10px;padding:12px 14px;margin-bottom:6px;grid-column:1/-1;">
          <p style="margin:0 0 4px;font-size:13px;font-weight:800;color:#b45309;">
            🚔 財布・身分証等の貴重品のため「交番・警察署での受け取り」のみとなります
          </p>
          <p style="margin:0;font-size:13.5px;color:#78350f;">
            届け出先：<strong>${escapeHtml(stationName)}</strong>
          </p>
        </div>
        <label class="radio-card" style="grid-column:1/-1;">
          <input type="radio" name="contact_method" value="${escapeHtml(methodValue)}" checked />
          <span>交番・警察署での受け取り（届け出先：${escapeHtml(stationName)}）</span>
        </label>
      `;

      if (locInput) {
        locInput.value = item.police_station || "";
        locInput.placeholder = "例：岡山駅前交番 / 岡山西警察署";
      }
      if (proofTextarea) {
        proofTextarea.placeholder =
          "持ち主であることを確認できる特徴（カードの名義、財布の色・ブランド・傷など）と、交番・警察署へ受け取りに行く予定日を入力してください。";
      }
    } else {
      radioGrid.innerHTML = `
        <div style="background:#f0f9ff;border:1px solid #7dd3fc;border-radius:10px;padding:10px 14px;margin-bottom:6px;grid-column:1/-1;">
          <p style="margin:0;font-size:12.5px;font-weight:700;color:#0369a1;">
            🏢 安全な受け渡しのため、当事者同士の直接手渡しではなく「施設窓口での受け取り」となります。
          </p>
        </div>
        <label class="radio-card" style="grid-column:1/-1;">
          <input type="radio" name="contact_method" value="施設窓口での受け取り" checked />
          <span>施設窓口での受け取り</span>
        </label>
      `;
    }
  }

  function showRequestForm() {
    if (chatPollingTimer) {
      clearInterval(chatPollingTimer);
      chatPollingTimer = null;
    }
    const formPanel = document.getElementById("request-form-panel");
    const chatPanel = document.getElementById("coordination-chat-panel");
    if (chatPanel) chatPanel.style.display = "none";
    if (formPanel) formPanel.style.display = "block";
    if (currentItemData) {
      configureFormForItem(currentItemData);
    }
  }

  async function loadTargetItem() {
    const box = document.getElementById("target-item-box");
    const formPanel = document.getElementById("request-form-panel");

    if (!publicId) {
      box.innerHTML = '<p style="color:#dc2626;font-weight:700;">対象アイテムが指定されていません。拾得物検索から選択してください。</p>';
      if (formPanel) formPanel.style.display = "none";
      return;
    }

    const loginUserId = getCurrentUserId();

    try {
      const viewerQuery = loginUserId ? `?viewer_id=${encodeURIComponent(loginUserId)}` : "";
      const res = await fetch(`${RETURN_API_BASE}/api/v1/items/${encodeURIComponent(publicId)}${viewerQuery}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const item = await res.json();
      currentItemData = item;

      const ownerId = Number(item.user_id ?? item.userId);
      const isOwner = Boolean(loginUserId && ownerId && loginUserId === ownerId);

      const typeLabel = item.item_type === "LOST" ? "落し物" : "拾得物";
      const dtText = item.event_datetime
        ? new Date(item.event_datetime).toLocaleString("ja-JP")
        : "日時不明";

      const rawImg = item.image_url || item.imageUrl;
      const imgUrl = rawImg && rawImg.startsWith("/") ? `${RETURN_API_BASE}${rawImg}` : rawImg;
      const shouldBlur = Boolean(
        imgUrl && item.item_type === "FOUND" && !isOwner && !item.is_approved_requester
      );

      const thumbHtml = imgUrl
        ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" class="target-thumb" style="${shouldBlur ? "filter:blur(10px);" : ""}">`
        : `<div class="target-thumb">画像なし</div>`;

      const stationDisplay = item.police_station
        ? `<p class="target-meta" style="color:#b45309;font-weight:700;">🚔 届け出先の交番・警察署：${escapeHtml(item.police_station)}</p>`
        : isPoliceOnlyItem(item)
          ? `<p class="target-meta" style="color:#b45309;font-weight:700;">🚔 届け出先の交番・警察署：未記載（申請後の連絡で確認できます）</p>`
          : "";

      const secretDisplay = isOwner && item.secret_note
        ? `<p class="target-meta" style="color:#0369a1;font-weight:700;background:#f0f9ff;padding:6px 10px;border-radius:8px;margin-top:6px;">🔒 あなたが設定した秘密の特徴：${escapeHtml(item.secret_note)}</p>`
        : "";

      box.innerHTML = `
        <div class="target-item-flex">
          ${thumbHtml}
          <div>
            <div class="target-badges">
              <span class="badge-blue">${typeLabel}</span>
              <span class="badge-teal">${escapeHtml(item.category)}</span>
            </div>
            <h2 class="target-name">${escapeHtml(item.name)}</h2>
            <p class="target-meta">📍 場所：${escapeHtml(item.location)}</p>
            ${stationDisplay}
            <p class="target-meta">🕒 日時：${escapeHtml(dtText)}</p>
            <p class="target-meta">📝 公開特徴：${escapeHtml(item.description || "記載なし")}</p>
            ${secretDisplay}
          </div>
        </div>
      `;

      configureFormForItem(item);

      const forceForm = params.get("form") === "1";

      if (loginUserId && !forceForm) {
        const reqRes = await fetch(
          `${RETURN_API_BASE}/api/v1/items/${encodeURIComponent(publicId)}/return-requests?user_id=${encodeURIComponent(loginUserId)}`
        );
        if (reqRes.ok) {
          const reqList = await reqRes.json();
          const targetReq = activeRequestId
            ? reqList.find((r) => Number(r.request_id) === activeRequestId)
            : reqList[0];

          if (targetReq) {
            activeRequestId = Number(targetReq.request_id);
            showChatBoard(targetReq, isOwner, item);
            return;
          }
        }
      }

      if (isOwner) {
        if (formPanel) formPanel.style.display = "none";
        box.insertAdjacentHTML(
          "beforeend",
          `<p style="margin-top:14px;color:#0284c7;font-size:13px;font-weight:700;">※ご自身が登録したアイテムです。現在届いている返却申請はありません。</p>`
        );
      }
    } catch (err) {
      console.error("対象アイテム取得エラー:", err);
      box.innerHTML = '<p style="color:#dc2626;font-weight:700;">対象アイテムの情報を取得できませんでした。</p>';
    }
  }

  async function updateRequestStatus(newStatus, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    const userId = getCurrentUserId();
    if (!userId || !activeRequestId) return;

    const res = await fetch(`${RETURN_API_BASE}/api/v1/return-requests/${activeRequestId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: newStatus, user_id: userId })
    });
    if (res.ok) {
      location.reload();
    } else {
      const err = await res.json().catch(() => ({}));
      alert(err.detail || "ステータスの更新に失敗しました。");
    }
  }

  async function blockPartner() {
    const userId = getCurrentUserId();
    if (!userId || !activeRequestId) return;

    const reasonInput = window.prompt(
      "相手をブロック・通報しますか？\nブロックするとこの相手とのチャットが即座に停止され、再申請もできなくなります。\n\n通報理由（任意）：",
      "不適切なメッセージ・なりすましの疑い"
    );
    if (reasonInput === null) return;

    try {
      const res = await fetch(`${RETURN_API_BASE}/api/v1/return-requests/${activeRequestId}/block`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: userId,
          reason: reasonInput.trim() || "ユーザーによるブロック・通報"
        })
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "ブロック処理に失敗しました");
      }

      alert("相手をブロックし、通報を受け付けました。");
      location.reload();
    } catch (err) {
      alert(err.message);
    }
  }

  function showChatBoard(req, isOwner = false, item = null) {
    const formPanel = document.getElementById("request-form-panel");
    const chatPanel = document.getElementById("coordination-chat-panel");
    const summaryBox = document.getElementById("sent-summary-box");
    const chatForm = document.getElementById("chatSendForm");
    const blockBtn = document.getElementById("blockPartnerBtn");

    if (formPanel) formPanel.style.display = "none";
    if (chatPanel) chatPanel.style.display = "block";

    const statusMap = {
      PENDING: "申請受付中（本人確認・受け取り調整中）",
      APPROVED: "承認済み（受け渡し・窓口受け取り調整中）",
      COMPLETED: "返却完了",
      REJECTED: "見送り（特徴不一致のため拒否）",
      BLOCKED: "ブロック済み（連絡停止中）"
    };
    const statusLabel = statusMap[req.status] || req.status;

    const methodText = req.contact_method || req.contactMethod || "";
    const isPolicePickup =
      methodText.includes("交番") || methodText.includes("警察署") || isPoliceOnlyItem(item);
    const isFacilityPickup = methodText.includes("施設窓口");
    const isClosedState =
      req.status === "COMPLETED" || req.status === "REJECTED" || req.status === "BLOCKED";

    // 終了・ブロック済みなら送信フォームとブロックボタンを無効化
    if (isClosedState) {
      if (chatForm) chatForm.style.display = "none";
      if (blockBtn) blockBtn.style.display = "none";
    } else if (blockBtn) {
      blockBtn.onclick = blockPartner;
    }

    const policeStationName =
      item?.police_station || req.preferred_location || req.preferredLocation || "未指定（連絡欄で確認）";

    // なりすまし防止バッジ（投稿者画面に表示）
    const trustBadgeHtml = isOwner
      ? req.has_prior_lost_report
        ? `<div style="margin:8px 0;padding:8px 12px;background:#f0fdf4;border:1px solid #86efac;border-radius:8px;color:#166534;font-size:12.5px;font-weight:700;">
             ✅ 信頼度指標：この申請者は拾得物登録より前に同じカテゴリの「落し物（LOST）」を事前登録しています。
           </div>`
        : `<div style="margin:8px 0;padding:8px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;color:#92400e;font-size:12.5px;font-weight:700;">
             ⚠️ 注意：この申請者による事前の紛失届（LOST投稿）は見つかりませんでした。秘密の特徴と一致するか慎重に確認してください。
           </div>`
      : "";

    let guideHtml = "";
    if (!isClosedState) {
      if (isPolicePickup) {
        guideHtml = `
          <div style="margin-top:10px;padding:10px 12px;background:#fffbeb;border:1px solid #f59e0b;border-radius:8px;color:#78350f;font-size:12.5px;line-height:1.6;">
            <strong>🚔 交番・警察署での受け取り案内：</strong><br>
            ・届け出先の交番・警察署：<strong>${escapeHtml(policeStationName)}</strong><br>
            1. 登録者から<strong>遺失物受理番号</strong>（控えている場合）を確認してください。<br>
            2. <strong>本人確認書類（免許証・学生証など）</strong>を持参し、上記窓口で受け取ってください。<br>
            3. 受け取り後、「交番・警察署で受け取り完了にする」を押してください。
          </div>`;
      } else if (isFacilityPickup) {
        guideHtml = `
          <div style="margin-top:10px;padding:10px 12px;background:#f0f9ff;border:1px solid #7dd3fc;border-radius:8px;color:#0c4a6e;font-size:12.5px;line-height:1.6;">
            <strong>🏢 施設窓口での受け取り手順：</strong><br>
            1. 預け先の施設窓口（駅窓口・大学事務局・店舗インフォメーション等）を確認します。<br>
            2. <strong>本人確認書類（学生証・免許証など）</strong>を持参し、窓口で受け取ってください。<br>
            3. 受け取り後、「施設窓口で受け取り完了にする」を押してください。
          </div>`;
      }
    }

    let actionButtonsHtml = "";
    if (!isClosedState) {
      if (isOwner) {
        const approveBtn =
          req.status === "PENDING"
            ? `<button type="button" id="approveReqBtn" style="height:36px;padding:0 16px;background:#0284c7;color:#fff;border:none;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">
                 本人確認OK（承認する）
               </button>`
            : "";

        const completeBtn = `
          <button type="button" id="markCompleteBtn" style="height:36px;padding:0 16px;background:#0d9488;color:#fff;border:none;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">
            ${isPolicePickup ? "交番・警察署で受け取り完了にする" : "施設窓口で受け取り完了にする"}
          </button>`;

        const rejectBtn = `
          <button type="button" id="rejectReqBtn" style="height:36px;padding:0 16px;background:#ffffff;color:#dc2626;border:1px solid #fca5a5;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">
            見送り（拒否する）
          </button>`;

        actionButtonsHtml = `
          <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
            ${approveBtn}
            ${completeBtn}
            ${rejectBtn}
          </div>`;
      } else {
        actionButtonsHtml = `
          <div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="markCompleteBtn" style="height:36px;padding:0 16px;background:#0d9488;color:#fff;border:none;border-radius:10px;font-size:13px;font-weight:700;cursor:pointer;">
              ${isPolicePickup ? "交番・警察署で受け取り完了にする" : "施設窓口で受け取り完了にする"}
            </button>
          </div>`;
      }
    }

    const autoDeleteMinutes = item?.auto_delete_minutes || 1440;
    const statusNoticeHtml =
      req.status === "COMPLETED"
        ? `<p style="margin-top:10px;padding:8px 12px;background:#f0fdf4;border:1px solid #86efac;border-radius:8px;color:#166534;font-size:12.5px;font-weight:700;">
             ✅ 受け取り完了済みです。プライバシー保護のため、完了から一定時間（${escapeHtml(autoDeleteMinutes)}分）後にこの投稿と連絡履歴は自動削除されます。
           </p>`
        : req.status === "REJECTED"
          ? `<p style="margin-top:10px;padding:8px 12px;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;color:#b91c1c;font-size:12.5px;font-weight:700;">
               ❌ この返却申請は特徴が一致しない等の理由により見送り（拒否）となりました（再申請不可）。
             </p>`
          : req.status === "BLOCKED"
            ? `<p style="margin-top:10px;padding:8px 12px;background:#fef2f2;border:1px solid #fca5a5;border-radius:8px;color:#b91c1c;font-size:12.5px;font-weight:700;">
                 🚫 このやりとりはブロック・通報されたため停止されています。
               </p>`
            : "";

    if (summaryBox) {
      summaryBox.innerHTML = `
        <strong>【返却申請の内容】</strong>（ステータス：${escapeHtml(statusLabel)}）<br>
        ・受け取り方法：${escapeHtml(methodText)}<br>
        ・希望日時／予定日：${escapeHtml(req.preferred_datetime || req.preferredDatetime || "未指定")}<br>
        ・届け出先交番／施設窓口：${escapeHtml(policeStationName)}<br>
        ・本人確認の特徴：${escapeHtml(req.proof_message || req.message)}
        ${trustBadgeHtml}
        ${guideHtml}
        ${actionButtonsHtml}
        ${statusNoticeHtml}
      `;

      const approveBtn = document.getElementById("approveReqBtn");
      if (approveBtn) {
        approveBtn.addEventListener("click", () => {
          approveBtn.disabled = true;
          updateRequestStatus("APPROVED", "本人確認の内容を承認し、受け渡し手続きを進めますか？");
        });
      }

      const completeBtn = document.getElementById("markCompleteBtn");
      if (completeBtn) {
        completeBtn.addEventListener("click", () => {
          completeBtn.disabled = true;
          updateRequestStatus("COMPLETED", "受け取りが完了し、このアイテムを「解決済み」にしますか？");
        });
      }

      const rejectBtn = document.getElementById("rejectReqBtn");
      if (rejectBtn) {
        rejectBtn.addEventListener("click", () => {
          rejectBtn.disabled = true;
          updateRequestStatus(
            "REJECTED",
            "特徴が一致しない等の理由でこの返却申請を見送り（拒否）にしますか？（相手は再申請できなくなります）"
          );
        });
      }
    }

    fetchChatMessages();

    if (chatPollingTimer) clearInterval(chatPollingTimer);
    chatPollingTimer = setInterval(() => {
      fetchChatMessages(true);
    }, 5000);
  }

  async function fetchChatMessages(isBackground = false) {
    const listEl = document.getElementById("chat-messages-list");
    if (!listEl || !activeRequestId) return;

    const myUserId = getCurrentUserId();

    try {
      const viewerQuery = myUserId ? `?viewer_id=${encodeURIComponent(myUserId)}` : "";
      const res = await fetch(`${RETURN_API_BASE}/api/v1/return-requests/${activeRequestId}/messages${viewerQuery}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const messages = await res.json();

      if (isBackground && messages.length === lastRenderedMessageCount) {
        return;
      }
      lastRenderedMessageCount = messages.length;

      if (messages.length === 0) {
        listEl.innerHTML = '<p style="font-size:13px;color:#64748b;margin:0;">まだメッセージはありません。届け出先の交番・受理番号や窓口での受け取り予定日などの連絡を送信できます。</p>';
        return;
      }

      listEl.innerHTML = messages
        .map((m) => {
          const isMine = myUserId !== null && Number(m.sender_user_id) === myUserId;
          const timeStr = new Date(m.created_at).toLocaleTimeString("ja-JP", {
            hour: "2-digit",
            minute: "2-digit"
          });
          if (isMine) {
            return `
              <div class="chat-bubble">
                ${escapeHtml(m.message_text)}
                <span class="chat-bubble-time">${escapeHtml(timeStr)}</span>
              </div>
            `;
          }
          return `
            <div style="align-self:flex-start;max-width:82%;background:#ffffff;border:1px solid #e2e8f0;color:#1e293b;padding:10px 14px;border-radius:12px 12px 12px 2px;font-size:14px;line-height:1.5;">
              <span style="display:block;font-size:11px;font-weight:700;color:#0284c7;margin-bottom:2px;">${escapeHtml(m.sender_name)}</span>
              ${escapeHtml(m.message_text)}
              <span style="display:block;font-size:11px;color:#64748b;margin-top:4px;">${escapeHtml(timeStr)}</span>
            </div>
          `;
        })
        .join("");
      listEl.scrollTop = listEl.scrollHeight;
    } catch (err) {
      if (!isBackground) {
        console.error("メッセージ取得エラー:", err);
      }
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadTargetItem();

    const form = document.getElementById("returnProcedureForm");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();

        const userId = getCurrentUserId();
        const msgEl = document.getElementById("submit-status-msg");
        const btnEl = document.getElementById("submitRequestBtn");

        if (!userId) {
          msgEl.style.color = "#dc2626";
          msgEl.textContent = "返却手続きを申し込むにはログインが必要です。";
          return;
        }

        const method = form.querySelector('input[name="contact_method"]:checked').value;
        const preferredDatetime = document.getElementById("preferred_datetime").value.trim();
        const preferredLocation = document.getElementById("preferred_location").value.trim();
        const proofMessage = document.getElementById("proof_message").value.trim();

        btnEl.disabled = true;
        btnEl.textContent = "送信中...";
        msgEl.style.color = "#0284c7";
        msgEl.textContent = "返却手続きを送信しています...";

        try {
          const res = await fetch(
            `${RETURN_API_BASE}/api/v1/items/${encodeURIComponent(publicId)}/return-requests`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                requester_user_id: userId,
                contact_method: method,
                preferred_datetime: preferredDatetime,
                preferred_location: preferredLocation,
                message: proofMessage
              })
            }
          );

          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || `申請エラー (${res.status})`);
          }

          const created = await res.json();
          activeRequestId = Number(created.request_id);
          lastRenderedMessageCount = -1;
          showChatBoard(created, false, currentItemData);
        } catch (err) {
          console.error(err);
          msgEl.style.color = "#dc2626";
          msgEl.textContent = err.message || "送信に失敗しました。";
          btnEl.disabled = false;
          btnEl.textContent = "返却手続きを申し込む";
        }
      });
    }

    const chatForm = document.getElementById("chatSendForm");
    if (chatForm) {
      chatForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const userId = getCurrentUserId();
        const input = document.getElementById("chatMessageInput");
        const sendBtn = document.getElementById("chatSendBtn");
        const alertBox = document.getElementById("chat-moderation-alert");
        const text = input.value.trim();
        if (!text || !activeRequestId || !userId) return;

        if (alertBox) {
          alertBox.style.display = "none";
          alertBox.textContent = "";
        }

        input.disabled = true;
        if (sendBtn) sendBtn.disabled = true;

        try {
          const res = await fetch(
            `${RETURN_API_BASE}/api/v1/return-requests/${activeRequestId}/messages`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sender_user_id: userId,
                message_text: text
              })
            }
          );

          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            const reason = errData.detail || "メッセージの送信がブロックされました。";
            if (alertBox) {
              alertBox.textContent = `⚠️ ${reason}`;
              alertBox.style.display = "block";
            } else {
              alert(reason);
            }
            return;
          }

          input.value = "";
          await fetchChatMessages(false);
        } finally {
          input.disabled = false;
          if (sendBtn) sendBtn.disabled = false;
          input.focus();
        }
      });
    }
  });
})();
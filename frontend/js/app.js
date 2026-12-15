// --- S-05: マッチング結果取得処理 ---
async function fetchMatches(publicId) {
    const container = document.getElementById('matches-container');
    
    try {
        // API通信（設計書の GET /api/v1/items/{publicId}/matches を想定）
        const response = await fetch(`/api/v1/items/${publicId}/matches`);
        
        // 開発時のモックデータ（APIが未完成の場合の代替）
        const data = response.ok ? await response.json() : getMockMatchData();

        container.innerHTML = ''; // ローディング表示を消去

        if (!data.matches || data.matches.length === 0) {
            container.innerHTML = '<p>候補が見つかりませんでした。</p>';
            return;
        }

        data.matches.forEach(match => {
            const scorePercentage = Math.round(match.totalScore * 100);
            
            // 推薦理由のバッジ生成
            const reasonsHtml = match.matchReasons.map(reason => 
                `<span class="badge">${reason}</span>`
            ).join('');

            const card = document.createElement('div');
            card.className = 'match-card';
            card.innerHTML = `
                <img src="${match.imageUrl || 'placeholder.jpg'}" alt="候補画像" class="match-img">
                <div class="match-info">
                    <h3>${match.name} <span class="category-tag">${match.category}</span></h3>
                    <p><strong>日時:</strong> ${new Date(match.eventDatetime).toLocaleString()}</p>
                    <p><strong>場所:</strong> ${match.location}</p>
                    
                    <div class="score-section">
                        <div class="score-label">一致度: ${scorePercentage}%</div>
                        <div class="progress-bar-bg">
                            <div class="progress-bar-fill" style="width: ${scorePercentage}%;"></div>
                        </div>
                    </div>
                    
                    <div class="reasons">
                        ${reasonsHtml}
                    </div>
                    
                    <a href="detail.html?publicId=${match.publicId}" class="btn btn-outline">詳細を確認する</a>
                </div>
            `;
            container.appendChild(card);
        });

    } catch (error) {
        container.innerHTML = '<p class="error">エラーが発生しました。時間をおいて再試行してください。</p>';
    }
}

// --- S-06: ステータス更新処理 ---
async function updateItemStatus() {
    const publicId = new URLSearchParams(window.location.search).get('publicId') || 'FOUND-20261110-0003';
    const newStatus = document.getElementById('status-select').value;
    const msgEl = document.getElementById('status-message');

    try {
        // API通信（設計書の PATCH /api/v1/items/{publicId}/status を想定）
        const response = await fetch(`/api/v1/items/${publicId}/status`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ status: newStatus })
        });

        if (response.ok || response.status === 404) { // モック動作のため404でも成功扱いとする
            msgEl.textContent = 'ステータスを更新しました。';
            msgEl.className = 'message success';
        } else {
            throw new Error('更新失敗');
        }
    } catch (error) {
        msgEl.textContent = 'ステータスの更新に失敗しました。';
        msgEl.className = 'message error';
    }
}

// 開発用モックデータ関数
function getMockMatchData() {
    return {
        targetPublicId: "LOST-20261110-0001",
        matches: [
            {
                matchId: 501,
                publicId: "FOUND-20261110-0003",
                name: "二つ折り財布",
                category: "財布",
                location: "岡山市北区駅前",
                eventDatetime: "2026-11-10T08:00:00",
                imageUrl: "https://via.placeholder.com/150",
                totalScore: 0.885,
                matchReasons: [
                    "カテゴリが完全一致しています",
                    "登録場所の距離が近接しています",
                    "画像の視覚的特徴が類似しています"
                ]
            }
        ]
    };
}

function renderDetailMock(publicId) {
    document.getElementById('detail-card').innerHTML = `
        <img src="https://via.placeholder.com/300" alt="拾得物画像" style="max-width: 100%; border-radius: 8px;">
        <h3>二つ折り財布 <span class="badge">FOUND</span></h3>
        <p><strong>登録ID:</strong> ${publicId}</p>
        <p><strong>カテゴリ:</strong> 財布</p>
        <p><strong>日時:</strong> 2026年11月10日 08:00</p>
        <p><strong>場所:</strong> 岡山市北区駅前</p>
        <p><strong>詳細:</strong> 黒色の革製。少し擦れ傷あり。</p>
    `;
    document.getElementById('status-select').value = 'ACTIVE';
}
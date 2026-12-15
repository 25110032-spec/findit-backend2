document.addEventListener("DOMContentLoaded", () => {
  const authData = typeof getAuthData === "function" ? getAuthData() : null;

  if (authData && authData.accessToken) {
    const headerNav = document.getElementById("headerNav");
    const heroButtons = document.getElementById("heroButtons");

    if (headerNav) {
      headerNav.innerHTML = `
        <a href="found-items.html" class="btn-header-login">拾得物検索</a>
        <a href="mypage.html" class="btn-header-register">マイページ</a>
      `;
    }

    if (heroButtons) {
      heroButtons.innerHTML = `
        <a href="mypage.html" class="btn-primary">マイページへ移動</a>
        <a href="register.html" class="btn-secondary">落とし物・拾い物を登録</a>
      `;
    }
  }
});
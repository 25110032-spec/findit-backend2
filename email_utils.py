import json
import os
import urllib.request

# ★ ステップ1でコピーした「/exec」で終わるURLを貼り付ける
GAS_WEBAPP_URL = os.getenv(
    "GAS_WEBAPP_URL",
    "https://script.google.com/macros/s/AKfycbzqzMNlNrTPp_rRtdVuzG3ADFLTeAV3uxS9Rgfg2FWGlAmaFk1R2we-qrRgzTulKToc/exec"
)
GAS_API_SECRET = os.getenv("GAS_API_SECRET", "findit_otp_secret_2026")


def send_otp_email(to_email: str, username: str, otp_code: str, purpose: str = "認証") -> None:
    if not GAS_WEBAPP_URL.startswith("https://script.google.com/"):
        raise RuntimeError("GAS_WEBAPP_URL が正しく設定されていません。")

    payload = {
        "secret": GAS_API_SECRET,
        "to": to_email,
        "username": username,
        "otp_code": otp_code,
        "purpose": purpose,
    }

    req = urllib.request.Request(
        GAS_WEBAPP_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urllib.request.urlopen(req, timeout=20) as res:
        body = res.read().decode("utf-8")
        result = json.loads(body)
        if result.get("status") != "ok":
            raise RuntimeError(f"GAS Mail Error: {result.get('message')}")
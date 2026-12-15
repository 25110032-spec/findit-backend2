import secrets
import os
from datetime import datetime, timedelta, timezone

from passlib.context import CryptContext
from dotenv import load_dotenv
import jwt


# 環境変数の読み込み
load_dotenv()

SECRET_KEY = os.getenv("SECRET_KEY")

if not SECRET_KEY:
    raise RuntimeError("SECRET_KEYが設定されていません")

ALGORITHM = "HS256"

# パスワードのハッシュ化設定
pwd_context = CryptContext(
    schemes=["bcrypt"],
    deprecated="auto"
)


# パスワードをハッシュ化
def hash_password(password: str) -> str:
    return pwd_context.hash(password)


# パスワードを照合
def verify_password(
    plain_password: str,
    hashed_password: str
) -> bool:
    return pwd_context.verify(
        plain_password,
        hashed_password
    )


# 6桁の認証コードを生成
def generate_otp() -> str:
    return f"{secrets.randbelow(1000000):06d}"


# JWTアクセストークンを生成
def create_access_token(data: dict) -> str:
    to_encode = data.copy()

    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=30)

    to_encode.update({
        "iat": now,
        "exp": expire
    })

    return jwt.encode(
        to_encode,
        SECRET_KEY,
        algorithm=ALGORITHM
    )


# JWTアクセストークンを検証
def verify_access_token(token: str):
    try:
        payload = jwt.decode(
            token,
            SECRET_KEY,
            algorithms=[ALGORITHM],
            options={
                "require": ["exp", "iat", "sub"]
            }
        )

        return payload

    except jwt.InvalidTokenError:
        return None
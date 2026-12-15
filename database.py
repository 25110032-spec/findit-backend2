import os
from urllib.parse import quote_plus
from sqlalchemy import create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker

# 1. クラウド環境（Render等）の環境変数 DATABASE_URL を優先取得
env_db_url = os.getenv("DATABASE_URL")

if env_db_url:
    # mysql:// で始まるURLが渡された場合、SQLAlchemy + PyMySQL 用に自動変換
    if env_db_url.startswith("mysql://"):
        env_db_url = env_db_url.replace("mysql://", "mysql+pymysql://", 1)
    DATABASE_URL = env_db_url
else:
    # 2. ローカル開発環境用フォールバック
    raw_password = os.getenv("LOCAL_DB_PASSWORD", "")
    encoded_password = quote_plus(raw_password)
    DATABASE_URL = f"mysql+pymysql://root:{encoded_password}@localhost:3306/findit_db?charset=utf8mb4"

# クラウドDB（TiDB Cloud / Aiven等）のSSL接続に自動対応
connect_args = {}
if env_db_url and "localhost" not in env_db_url and "127.0.0.1" not in env_db_url:
    connect_args["ssl"] = {"ssl_mode": "PREFERRED"}

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_recycle=280,
    connect_args=connect_args,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
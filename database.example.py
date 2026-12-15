from urllib.parse import quote_plus
from sqlalchemy import create_engine
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker

# ご自身のMariaDBパスワードに変更して、ファイル名を database.py にリネームしてください
raw_password = "haruki@1104"  # <-- ここをご自身の実際のパスワードに変更してください
encoded_password = quote_plus(raw_password)

DATABASE_URL = f"mysql+pymysql://root:{encoded_password}@localhost:3306/findit_db?charset=utf8mb4"

engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
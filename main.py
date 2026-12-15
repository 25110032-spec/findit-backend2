import os
import random
import json
import base64
import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import Optional

import cv2
import numpy as np
from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel
from sqlalchemy import text, inspect
from sqlalchemy.orm import Session

import models
import schemas
import auth
import ai
from database import engine, get_db, SessionLocal
from email_utils import send_otp_email

BASE_URL = os.getenv("BASE_URL", "http://127.0.0.1:8000").rstrip("/")
AUTO_DELETE_AFTER_MINUTES = 60 * 24

models.Base.metadata.create_all(bind=engine)

# 既存DBへのカラム自動追加（マイグレーション）
with engine.begin() as conn:
    inspector = inspect(conn)
    table_names = inspector.get_table_names()

    if "items" in table_names:
        columns = [col["name"] for col in inspector.get_columns("items")]
        if "police_station" not in columns:
            conn.execute(text("ALTER TABLE items ADD COLUMN police_station VARCHAR(100) NULL AFTER location"))
        if "secret_note" not in columns:
            conn.execute(text("ALTER TABLE items ADD COLUMN secret_note TEXT NULL AFTER description"))
        if "resolved_at" not in columns:
            conn.execute(text("ALTER TABLE items ADD COLUMN resolved_at DATETIME NULL AFTER status"))
        if "latitude" not in columns:
            conn.execute(text("ALTER TABLE items ADD COLUMN latitude DOUBLE NULL AFTER location"))
        if "longitude" not in columns:
            conn.execute(text("ALTER TABLE items ADD COLUMN longitude DOUBLE NULL AFTER latitude"))
        try:
            conn.execute(text("ALTER TABLE items MODIFY COLUMN image_path LONGTEXT NULL"))
        except Exception as e:
            print(f"[DB MIGRATION NOTICE] image_path modify: {e}")

    if "return_requests" in table_names:
        rr_cols = [col["name"] for col in inspector.get_columns("return_requests")]
        if "blocked_by_user_id" not in rr_cols:
            conn.execute(text("ALTER TABLE return_requests ADD COLUMN blocked_by_user_id BIGINT NULL AFTER status"))
        if "block_reason" not in rr_cols:
            conn.execute(text("ALTER TABLE return_requests ADD COLUMN block_reason TEXT NULL AFTER blocked_by_user_id"))

    if "return_messages" in table_names:
        rm_cols = [col["name"] for col in inspector.get_columns("return_messages")]
        if "is_read" not in rm_cols:
            conn.execute(text("ALTER TABLE return_messages ADD COLUMN is_read BOOLEAN NOT NULL DEFAULT FALSE AFTER message_text"))


def format_image_url(image_path: Optional[str]) -> Optional[str]:
    if not image_path:
        return None
    if image_path.startswith("data:") or image_path.startswith("http"):
        return image_path
    return f"{BASE_URL}/{image_path}"


def encode_image_to_data_url(image_bytes: bytes) -> str:
    np_arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
    if img is not None:
        h, w = img.shape[:2]
        max_side = 800
        if max(h, w) > max_side:
            scale = max_side / max(h, w)
            img = cv2.resize(img, (int(w * scale), int(h * scale)))
        _, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
        b64 = base64.b64encode(buf.tobytes()).decode("utf-8")
        return f"data:image/jpeg;base64,{b64}"
    b64 = base64.b64encode(image_bytes).decode("utf-8")
    return f"data:image/jpeg;base64,{b64}"


def serialize_item(item: models.Item, viewer_user_id: Optional[int] = None) -> dict:
    """Itemモデルを辞書変換（secret_note は登録者本人だけに公開）"""
    is_owner = viewer_user_id is not None and int(item.user_id) == int(viewer_user_id)
    return {
        "item_id": item.item_id,
        "public_id": item.public_id,
        "publicId": item.public_id,
        "user_id": item.user_id,
        "item_type": item.item_type,
        "name": item.name,
        "category": item.category,
        "color": item.color,
        "description": item.description,
        "secret_note": item.secret_note if is_owner else None,
        "has_secret_note": bool(item.secret_note and item.secret_note.strip()),
        "event_datetime": item.event_datetime.isoformat(),
        "location": item.location,
        "latitude": float(item.latitude) if getattr(item, "latitude", None) is not None else None,
        "longitude": float(item.longitude) if getattr(item, "longitude", None) is not None else None,
        "police_station": item.police_station,
        "status": item.status,
        "resolved_at": item.resolved_at.isoformat() if item.resolved_at else None,
        "image_url": format_image_url(item.image_path),
    }


def run_matching_for_item(db: Session, target_item: models.Item, target_feat: Optional[models.ItemFeature] = None):
    if target_feat is None:
        target_feat = (
            db.query(models.ItemFeature)
            .filter(models.ItemFeature.item_id == target_item.item_id)
            .first()
        )

    opp_type = "FOUND" if target_item.item_type == "LOST" else "LOST"
    opp_items = (
        db.query(models.Item)
        .filter(
            models.Item.item_type == opp_type,
            models.Item.status == "ACTIVE",
            models.Item.user_id != target_item.user_id,
        )
        .all()
    )

    for opp in opp_items:
        if (
            opp.category != target_item.category
            and target_item.category != "その他"
            and opp.category != "その他"
        ):
            continue

        opp_feat = (
            db.query(models.ItemFeature)
            .filter(models.ItemFeature.item_id == opp.item_id)
            .first()
        )
        lost = target_item if target_item.item_type == "LOST" else opp
        found = opp if target_item.item_type == "LOST" else target_item
        lost_f = target_feat if target_item.item_type == "LOST" else opp_feat
        found_f = opp_feat if target_item.item_type == "LOST" else target_feat

        existing = (
            db.query(models.Match)
            .filter(
                models.Match.lost_item_id == lost.item_id,
                models.Match.found_item_id == found.item_id,
            )
            .first()
        )

        score, sim, reasons = ai.calculate_match(lost, found, lost_f, found_f)
        if score >= 0.2:
            if existing:
                existing.image_similarity = sim
                existing.total_score = score
                existing.match_reason = reasons
            else:
                db.add(
                    models.Match(
                        lost_item_id=lost.item_id,
                        found_item_id=found.item_id,
                        image_similarity=sim,
                        total_score=score,
                        match_reason=reasons,
                    )
                )
        elif existing:
            db.delete(existing)

    db.commit()


def permanently_delete_item(db: Session, item: models.Item):
    db.query(models.Match).filter(
        (models.Match.lost_item_id == item.item_id)
        | (models.Match.found_item_id == item.item_id)
    ).delete(synchronize_session=False)

    db.query(models.ItemFeature).filter(
        models.ItemFeature.item_id == item.item_id
    ).delete(synchronize_session=False)

    reqs = db.query(models.ReturnRequest).filter(models.ReturnRequest.item_id == item.item_id).all()
    for r in reqs:
        db.query(models.ReturnMessage).filter(
            models.ReturnMessage.request_id == r.request_id
        ).delete(synchronize_session=False)
        db.delete(r)

    if item.image_path and not item.image_path.startswith("data:") and os.path.exists(item.image_path):
        try:
            os.remove(item.image_path)
        except OSError:
            pass

    db.delete(item)


async def cleanup_expired_resolved_items():
    while True:
        try:
            db = SessionLocal()
            try:
                cutoff = datetime.utcnow() - timedelta(minutes=AUTO_DELETE_AFTER_MINUTES)
                expired_items = (
                    db.query(models.Item)
                    .filter(
                        models.Item.status == "RESOLVED",
                        models.Item.resolved_at.isnot(None),
                        models.Item.resolved_at <= cutoff,
                    )
                    .all()
                )
                if expired_items:
                    for item in expired_items:
                        permanently_delete_item(db, item)
                    db.commit()
            finally:
                db.close()
        except Exception as e:
            print(f"[AUTO-DELETE ERROR] {e}")

        await asyncio.sleep(30)


@asynccontextmanager
async def lifespan(app: FastAPI):
    task = asyncio.create_task(cleanup_expired_resolved_items())
    yield
    task.cancel()


app = FastAPI(title="FIND IT API", lifespan=lifespan)

security = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
):
    if credentials is None:
        raise HTTPException(status_code=401, detail="ログインが必要です")

    token = credentials.credentials
    payload = auth.verify_access_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="認証情報が無効または期限切れです")

    user_id = payload.get("sub")
    if not isinstance(user_id, str) or not user_id.isdigit():
        raise HTTPException(status_code=401, detail="認証情報が正しくありません")

    user = db.query(models.User).filter(models.User.user_id == int(user_id)).first()
    if not user:
        raise HTTPException(status_code=401, detail="ユーザーが見つかりません")

    return user


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_DIR = "uploads"
os.makedirs(UPLOAD_DIR, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")


def seed_initial_data():
    db = SessionLocal()
    try:
        demo_email = "station-desk@findit.example.com"
        demo_user = db.query(models.User).filter(models.User.email == demo_email).first()
        if not demo_user:
            demo_user = models.User(
                name="岡山駅 遺失物取扱窓口（サンプル）",
                email=demo_email,
                password_hash="demo1234",
                role="USER",
            )
            db.add(demo_user)
            db.commit()
            db.refresh(demo_user)

        now = datetime.now()
        samples = [
            {
                "public_id": "FOUND-SAMPLE-0001",
                "name": "黒色の二つ折りレザー財布",
                "category": "財布",
                "color": "黒",
                "description": "改札付近のベンチで拾得し、交番へ届け出済みです。受け取り時は本人確認が必要です。",
                "secret_note": "内側にイニシャルの刻印と青い交通系ICカードが入っている",
                "event_datetime": now - timedelta(hours=5),
                "location": "岡山駅 中央改札付近",
                "police_station": "岡山駅前交番",
            },
            {
                "public_id": "FOUND-SAMPLE-0002",
                "name": "白色のワイヤレスイヤホンケース",
                "category": "イヤホン・電子機器",
                "color": "白",
                "description": "透明の保護カバーが付いたワイヤレスイヤホンです。",
                "secret_note": "右耳側のみわずかな擦り傷あり",
                "event_datetime": now - timedelta(days=1, hours=2),
                "location": "イオンモール岡山 1F",
                "police_station": None,
            },
            {
                "public_id": "FOUND-SAMPLE-0003",
                "name": "青いキーホルダー付きの鍵束",
                "category": "鍵",
                "color": "青",
                "description": "鍵が2本と青いアクリルキーホルダーが付いています。交番へ届け出済みです。",
                "secret_note": "キーホルダーの裏に数字の刻印あり",
                "event_datetime": now - timedelta(days=2),
                "location": "岡山大学 津島キャンパス 図書館前",
                "police_station": "岡山西警察署 津島交番",
            },
        ]

        for s in samples:
            existing = db.query(models.Item).filter(models.Item.public_id == s["public_id"]).first()
            if existing:
                existing.name = s["name"]
                existing.category = s["category"]
                existing.color = s["color"]
                existing.description = s["description"]
                existing.secret_note = s["secret_note"]
                existing.location = s["location"]
                existing.police_station = s["police_station"]
            else:
                db.add(
                    models.Item(
                        public_id=s["public_id"],
                        user_id=demo_user.user_id,
                        item_type="FOUND",
                        name=s["name"],
                        category=s["category"],
                        color=s["color"],
                        description=s["description"],
                        secret_note=s["secret_note"],
                        event_datetime=s["event_datetime"],
                        location=s["location"],
                        police_station=s["police_station"],
                        status="ACTIVE",
                    )
                )
        db.commit()
    finally:
        db.close()


seed_initial_data()


# -----------------------------
# Pydantic スキーマ
# -----------------------------
class UserRegister(BaseModel):
    name: str
    email: str
    password: str


class UserLogin(BaseModel):
    email: str
    password: str


class StatusUpdate(BaseModel):
    status: str
    user_id: Optional[int] = None


class ReturnRequestCreate(BaseModel):
    requester_user_id: int
    contact_method: str
    preferred_datetime: Optional[str] = None
    preferred_location: Optional[str] = None
    message: str


class ReturnRequestStatusUpdate(BaseModel):
    status: str
    user_id: int


class ReturnRequestBlockPayload(BaseModel):
    user_id: int
    reason: Optional[str] = "不適切な言動・規約違反のためブロック"


class ReturnMessageCreate(BaseModel):
    sender_user_id: int
    message_text: str


def find_item_by_identifier(db: Session, identifier: str):
    item = db.query(models.Item).filter(models.Item.public_id == identifier).first()
    if not item and identifier.isdigit():
        item = db.query(models.Item).filter(models.Item.item_id == int(identifier)).first()
    return item


# -----------------------------
# 認証エンドポイント
# -----------------------------
def _issue_and_send_otp(db: Session, user: models.User, purpose: str) -> None:
    db.query(models.Otp).filter(
        models.Otp.user_id == user.user_id,
        models.Otp.is_used == False,
    ).update({"is_used": True})

    otp_code = f"{random.randint(0, 999999):06d}"
    new_otp = models.Otp(
        user_id=user.user_id,
        otp_code=otp_code,
        expires_at=datetime.utcnow() + timedelta(minutes=10),
        is_used=False,
    )
    db.add(new_otp)
    db.commit()

    try:
        send_otp_email(
            to_email=user.email,
            username=user.name,
            otp_code=otp_code,
            purpose=purpose,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"認証メールの送信に失敗しました: {str(e)}")


@app.post("/api/v1/auth/register")
def register_user(user: UserRegister, db: Session = Depends(get_db)):
    existing = db.query(models.User).filter(models.User.email == user.email).first()
    if existing:
        raise HTTPException(status_code=400, detail="このメールアドレスは既に登録されています")

    new_user = models.User(
        name=user.name,
        email=user.email,
        password_hash=user.password,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    _issue_and_send_otp(db, new_user, purpose="新規登録")

    return {
        "status": "OTP_REQUIRED",
        "userId": new_user.user_id,
        "message": "6桁の認証コードをメールで送信しました。",
    }


@app.post("/api/v1/auth/login")
def login_user(user: UserLogin, db: Session = Depends(get_db)):
    db_user = db.query(models.User).filter(models.User.email == user.email).first()
    if not db_user:
        raise HTTPException(status_code=401, detail="メールアドレスまたはパスワードが正しくありません")

    is_valid = False
    if db_user.password_hash == user.password:
        is_valid = True
    else:
        try:
            is_valid = auth.verify_password(user.password, db_user.password_hash)
        except Exception:
            is_valid = False

    if not is_valid:
        raise HTTPException(status_code=401, detail="メールアドレスまたはパスワードが正しくありません")

    _issue_and_send_otp(db, db_user, purpose="ログイン")

    return {
        "status": "OTP_REQUIRED",
        "userId": db_user.user_id,
        "message": "6桁の認証コードをメールで送信しました。",
    }


@app.post("/api/v1/auth/verify-otp")
def verify_otp(verify_in: schemas.OtpVerifyRequest, db: Session = Depends(get_db)):
    otp = db.query(models.Otp).filter(
        models.Otp.user_id == verify_in.userId,
        models.Otp.otp_code == verify_in.otpCode,
        models.Otp.is_used == False,
        models.Otp.expires_at > datetime.utcnow()
    ).first()

    if not otp:
        raise HTTPException(400, "ERR-4011: 認証コードが無効または期限切れです")

    otp.is_used = True
    db.commit()

    user = db.query(models.User).filter(models.User.user_id == verify_in.userId).first()
    token = auth.create_access_token({"sub": str(user.user_id), "email": user.email})
    return {
        "status": "SUCCESS",
        "accessToken": token,
        "tokenType": "bearer",
        "user": {"id": user.user_id, "name": user.name}
    }


@app.put("/api/v1/auth/users/{user_id}")
def update_user(user_id: int, user_in: schemas.UserUpdateRequest, db: Session = Depends(get_db)):
    user = db.query(models.User).filter(models.User.user_id == user_id).first()
    if not user:
        raise HTTPException(404, "ERR-4040: ユーザーが見つかりません")

    if user_in.name is not None:
        trimmed_name = user_in.name.strip()
        if not trimmed_name:
            raise HTTPException(400, "表示名を入力してください")
        user.name = trimmed_name

    if user_in.email is not None and user_in.email != user.email:
        existing = db.query(models.User).filter(
            models.User.email == user_in.email,
            models.User.user_id != user_id
        ).first()
        if existing:
            raise HTTPException(400, "ERR-4001: このメールアドレスは既に使用されています")
        user.email = user_in.email

    if user_in.password is not None and user_in.password != "":
        if len(user_in.password) < 6:
            raise HTTPException(400, "パスワードは6文字以上で入力してください")
        user.password_hash = auth.hash_password(user_in.password)

    db.commit()
    db.refresh(user)

    return {
        "status": "SUCCESS",
        "message": "アカウント情報を更新しました",
        "user": {
            "id": user.user_id,
            "name": user.name,
            "email": user.email
        }
    }


@app.delete("/api/v1/auth/withdraw/{user_id}")
def withdraw_user(
    user_id: int,
    current_user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if user_id != current_user.user_id:
        raise HTTPException(status_code=403, detail="他のユーザーのアカウントは削除できません")

    user = current_user
    db.query(models.Otp).filter(models.Otp.user_id == user_id).delete()

    user_items = db.query(models.Item).filter(models.Item.user_id == user_id).all()
    for item in user_items:
        permanently_delete_item(db, item)

    db.delete(user)
    db.commit()
    return {"status": "SUCCESS", "message": "退会処理が完了しました"}


# -----------------------------
# AI画像自動入力補助エンドポイント
# -----------------------------
@app.post("/api/v1/items/analyze-image")
async def analyze_uploaded_image(image: UploadFile = File(...)):
    if not image or not image.filename:
        raise HTTPException(status_code=400, detail="画像ファイルが選択されていません")

    image_bytes = await image.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="画像データが空です")

    mime_type = image.content_type or "image/jpeg"
    result = ai.analyze_item_image(image_bytes, mime_type=mime_type)
    return result


# -----------------------------
# アイテム登録 ＆ AIマッチング実行
# -----------------------------
@app.post("/api/v1/items")
async def create_item(
    user_id: Optional[int] = Form(None),
    item_type: str = Form(...),
    name: str = Form(...),
    category: str = Form(...),
    color: Optional[str] = Form(None),
    description: Optional[str] = Form(None),
    secret_note: Optional[str] = Form(None),
    event_datetime: str = Form(...),
    location: str = Form(...),
    latitude: Optional[str] = Form(None),
    longitude: Optional[str] = Form(None),
    police_station: Optional[str] = Form(None),
    image: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
):
    if user_id is None:
        raise HTTPException(status_code=400, detail="ユーザーIDが必要です")

    today_str = datetime.now().strftime("%Y%m%d")
    prefix = f"{item_type}-{today_str}-"
    count = db.query(models.Item).filter(models.Item.public_id.like(f"{prefix}%")).count()
    public_id = f"{prefix}{count + 1:04d}"

    try:
        parsed_dt = datetime.fromisoformat(event_datetime)
    except ValueError:
        raise HTTPException(status_code=400, detail="日時の形式が不正です")

    image_path = None
    embedding_json = None
    if image and image.filename:
        image_bytes = await image.read()
        if image_bytes:
            image_path = encode_image_to_data_url(image_bytes)
            embedding_json = ai.extract_hsv_features(image_bytes)

    clean_police = police_station.strip() if police_station and police_station.strip() else None
    clean_secret = secret_note.strip() if secret_note and secret_note.strip() else None
    lat_val = float(latitude) if latitude not in (None, "") else None
    lng_val = float(longitude) if longitude not in (None, "") else None

    new_item = models.Item(
        public_id=public_id,
        user_id=user_id,
        item_type=item_type,
        name=name,
        category=category,
        color=color,
        description=description,
        secret_note=clean_secret,
        event_datetime=parsed_dt,
        location=location,
        latitude=lat_val,
        longitude=lng_val,
        police_station=clean_police,
        image_path=image_path,
        status="ACTIVE",
    )
    db.add(new_item)
    db.commit()
    db.refresh(new_item)

    feat = None
    if embedding_json:
        feat = models.ItemFeature(item_id=new_item.item_id, embedding_json=embedding_json)
        db.add(feat)
        db.commit()
        db.refresh(feat)

    run_matching_for_item(db, new_item, feat)

    return {
        "item_id": new_item.item_id,
        "public_id": new_item.public_id,
        "police_station": new_item.police_station,
        "image_url": format_image_url(new_item.image_path),
        "message": "登録とAIマッチングが完了しました",
    }


# -----------------------------
# ユーザー別登録アイテム一覧取得
# -----------------------------
@app.get("/api/v1/users/{user_id}/items")
def get_user_items(user_id: int, db: Session = Depends(get_db)):
    items = (
        db.query(models.Item)
        .filter(models.Item.user_id == user_id)
        .order_by(models.Item.event_datetime.desc())
        .all()
    )
    return [serialize_item(item, viewer_user_id=user_id) for item in items]


# -----------------------------
# ユーザー別返却手続き・チャット一覧取得（未読メッセージ件数付き）
# -----------------------------
@app.get("/api/v1/users/{user_id}/return-requests")
def get_user_return_requests(user_id: int, db: Session = Depends(get_db)):
    reqs = (
        db.query(models.ReturnRequest)
        .filter(
            (models.ReturnRequest.owner_user_id == user_id)
            | (models.ReturnRequest.requester_user_id == user_id)
        )
        .order_by(models.ReturnRequest.created_at.desc())
        .all()
    )

    results = []
    for r in reqs:
        item = db.query(models.Item).filter(models.Item.item_id == r.item_id).first()
        if not item:
            continue

        # 相手から届いた未読メッセージ数をカウント
        unread_count = (
            db.query(models.ReturnMessage)
            .filter(
                models.ReturnMessage.request_id == r.request_id,
                models.ReturnMessage.sender_user_id != user_id,
                models.ReturnMessage.is_read == False,
            )
            .count()
        )

        role = "OWNER" if r.owner_user_id == user_id else "REQUESTER"
        results.append({
            "request_id": r.request_id,
            "item_id": r.item_id,
            "public_id": item.public_id,
            "item_name": item.name,
            "role": role,
            "contact_method": r.contact_method,
            "preferred_datetime": r.preferred_datetime,
            "preferred_location": r.preferred_location,
            "proof_message": r.proof_message,
            "status": r.status,
            "unread_count": unread_count,
            "created_at": r.created_at.isoformat(),
        })

    return results


# -----------------------------
# 拾得物（または落し物）の一覧・検索API
# -----------------------------
@app.get("/api/v1/items")
def search_items(
    item_type: Optional[str] = "FOUND",
    keyword: Optional[str] = None,
    category: Optional[str] = None,
    location: Optional[str] = None,
    color: Optional[str] = None,
    status: Optional[str] = "ACTIVE",
    user_id: Optional[int] = None,
    exclude_user_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    query = db.query(models.Item)

    if item_type and item_type != "ALL":
        query = query.filter(models.Item.item_type == item_type)

    if user_id is not None:
        query = query.filter(models.Item.user_id == user_id)

    if exclude_user_id is not None:
        query = query.filter(models.Item.user_id != exclude_user_id)

    if status and status != "ALL":
        query = query.filter(models.Item.status == status)

    if category and category != "ALL":
        query = query.filter(models.Item.category == category)

    if location:
        query = query.filter(models.Item.location.contains(location))

    if color:
        query = query.filter(models.Item.color.contains(color))

    if keyword:
        kw = f"%{keyword}%"
        query = query.filter(
            (models.Item.name.like(kw))
            | (models.Item.description.like(kw))
            | (models.Item.location.like(kw))
            | (models.Item.color.like(kw))
        )

    items = query.order_by(models.Item.event_datetime.desc()).all()
    results = [serialize_item(item, viewer_user_id=user_id) for item in items]

    return {"total": len(results), "items": results}


# -----------------------------
# マッチング結果取得 ＆ 再照合
# -----------------------------
@app.post("/api/v1/items/{item_identifier}/matches/recalculate")
def recalculate_item_matches(item_identifier: str, db: Session = Depends(get_db)):
    target = find_item_by_identifier(db, item_identifier)
    if not target:
        raise HTTPException(status_code=404, detail="対象のアイテムが見つかりません")

    run_matching_for_item(db, target)
    return get_item_matches(item_identifier, db)


@app.get("/api/v1/items/{item_identifier}/matches")
def get_item_matches(item_identifier: str, db: Session = Depends(get_db)):
    target = find_item_by_identifier(db, item_identifier)
    if not target:
        raise HTTPException(status_code=404, detail="対象のアイテムが見つかりません")

    if target.item_type == "LOST":
        matches = (
            db.query(models.Match)
            .filter(models.Match.lost_item_id == target.item_id)
            .order_by(models.Match.total_score.desc())
            .all()
        )
    else:
        matches = (
            db.query(models.Match)
            .filter(models.Match.found_item_id == target.item_id)
            .order_by(models.Match.total_score.desc())
            .all()
        )

    if not matches:
        run_matching_for_item(db, target)
        if target.item_type == "LOST":
            matches = (
                db.query(models.Match)
                .filter(models.Match.lost_item_id == target.item_id)
                .order_by(models.Match.total_score.desc())
                .all()
            )
        else:
            matches = (
                db.query(models.Match)
                .filter(models.Match.found_item_id == target.item_id)
                .order_by(models.Match.total_score.desc())
                .all()
            )

    candidates = []
    for m in matches:
        cand_id = m.found_item_id if target.item_type == "LOST" else m.lost_item_id
        cand = db.query(models.Item).filter(models.Item.item_id == cand_id).first()
        if not cand or cand.status != "ACTIVE":
            continue

        try:
            reasons_list = json.loads(m.match_reason) if m.match_reason else []
        except Exception:
            reasons_list = [m.match_reason] if m.match_reason else []

        img_url = format_image_url(cand.image_path)
        candidates.append({
            "item_id": cand.item_id,
            "itemId": cand.item_id,
            "public_id": cand.public_id,
            "publicId": cand.public_id,
            "item_type": cand.item_type,
            "name": cand.name,
            "category": cand.category,
            "color": cand.color,
            "description": cand.description,
            "event_datetime": cand.event_datetime.isoformat(),
            "eventDatetime": cand.event_datetime.isoformat(),
            "location": cand.location,
            "latitude": float(cand.latitude) if getattr(cand, "latitude", None) is not None else None,
            "longitude": float(cand.longitude) if getattr(cand, "longitude", None) is not None else None,
            "police_station": cand.police_station,
            "status": cand.status,
            "image_url": img_url,
            "imageUrl": img_url,
            "total_score": round(float(m.total_score) * 100),
            "totalScore": float(m.total_score),
            "image_similarity": round(float(m.image_similarity or 0) * 100),
            "imageSimilarity": float(m.image_similarity or 0),
            "reasons": reasons_list,
            "matchReasons": reasons_list,
        })

    return {
        "target_item": {
            "item_id": target.item_id,
            "public_id": target.public_id,
            "item_type": target.item_type,
            "name": target.name,
            "category": target.category,
            "color": target.color,
            "event_datetime": target.event_datetime.isoformat(),
            "location": target.location,
            "police_station": target.police_station,
            "image_url": format_image_url(target.image_path),
        },
        "matches": candidates,
    }


# -----------------------------
# アイテム詳細取得・ステータス更新・削除
# -----------------------------
@app.get("/api/v1/items/{item_identifier}")
def get_item_detail(
    item_identifier: str,
    viewer_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    item = find_item_by_identifier(db, item_identifier)
    if not item:
        raise HTTPException(status_code=404, detail="アイテムが見つかりません")

    data = serialize_item(item, viewer_user_id=viewer_id)
    data["auto_delete_minutes"] = AUTO_DELETE_AFTER_MINUTES

    # 閲覧者が承認済みまたは完了済みの申請者であるかを判定（画像ぼかし解除用）
    is_approved_requester = False
    if viewer_id is not None:
        approved_req = (
            db.query(models.ReturnRequest)
            .filter(
                models.ReturnRequest.item_id == item.item_id,
                models.ReturnRequest.requester_user_id == viewer_id,
                models.ReturnRequest.status.in_(["APPROVED", "COMPLETED"]),
            )
            .first()
        )
        is_approved_requester = approved_req is not None

    data["is_approved_requester"] = is_approved_requester
    return data


@app.patch("/api/v1/items/{item_identifier}/status")
def update_item_status(
    item_identifier: str,
    payload: StatusUpdate,
    db: Session = Depends(get_db),
):
    item = find_item_by_identifier(db, item_identifier)
    if not item:
        raise HTTPException(status_code=404, detail="アイテムが見つかりません")

    if payload.user_id is not None and item.user_id != payload.user_id:
        raise HTTPException(status_code=403, detail="自分が登録したアイテムのみステータスを更新できます")

    item.status = payload.status
    if payload.status == "RESOLVED":
        item.resolved_at = datetime.utcnow()
    else:
        item.resolved_at = None

    db.commit()
    db.refresh(item)

    return {
        "item_id": item.item_id,
        "public_id": item.public_id,
        "status": item.status,
        "resolved_at": item.resolved_at.isoformat() if item.resolved_at else None,
        "message": "ステータスを更新しました",
    }


@app.delete("/api/v1/items/{item_identifier}")
def delete_item(
    item_identifier: str,
    user_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    item = find_item_by_identifier(db, item_identifier)
    if not item:
        raise HTTPException(status_code=404, detail="アイテムが見つかりません")

    if user_id is not None and item.user_id != user_id:
        raise HTTPException(status_code=403, detail="自分が登録したアイテムのみ削除できます")

    deleted_public_id = item.public_id
    permanently_delete_item(db, item)
    db.commit()

    return {
        "public_id": deleted_public_id,
        "publicId": deleted_public_id,
        "message": "アイテムを削除しました",
    }


# -----------------------------
# 返却手続き申請 ＆ チャット連携API（なりすまし防止・モデレーション・ブロック機能付き）
# -----------------------------
@app.post("/api/v1/items/{item_identifier}/return-requests")
def create_return_request(
    item_identifier: str,
    payload: ReturnRequestCreate,
    db: Session = Depends(get_db),
):
    item = find_item_by_identifier(db, item_identifier)
    if not item:
        raise HTTPException(status_code=404, detail="アイテムが見つかりません")

    if item.user_id == payload.requester_user_id:
        raise HTTPException(status_code=400, detail="自分の投稿には返却申請できません")

    # 申請メッセージ自体の安全性チェック
    is_safe, block_reason = ai.check_message_safety(payload.message)
    if not is_safe:
        raise HTTPException(status_code=400, detail=f"送信がブロックされました：{block_reason}")

    existing = (
        db.query(models.ReturnRequest)
        .filter(
            models.ReturnRequest.item_id == item.item_id,
            models.ReturnRequest.requester_user_id == payload.requester_user_id,
        )
        .first()
    )
    if existing:
        # なりすまし総当たり防止：一度見送り(REJECTED)またはブロック(BLOCKED)された場合は再申請不可
        if existing.status in ("REJECTED", "BLOCKED"):
            raise HTTPException(
                status_code=403,
                detail="このアイテムへの返却申請はすでに見送りまたはブロックされているため再申請できません。",
            )
        return {
            "request_id": existing.request_id,
            "public_id": item.public_id,
            "contact_method": existing.contact_method,
            "preferred_datetime": existing.preferred_datetime,
            "preferred_location": existing.preferred_location,
            "proof_message": existing.proof_message,
            "status": existing.status,
            "message": "すでに返却手続きを申請済みです",
        }

    new_req = models.ReturnRequest(
        item_id=item.item_id,
        requester_user_id=payload.requester_user_id,
        owner_user_id=item.user_id,
        contact_method=payload.contact_method,
        preferred_datetime=payload.preferred_datetime,
        preferred_location=payload.preferred_location,
        proof_message=payload.message,
        status="PENDING",
    )
    db.add(new_req)
    db.commit()
    db.refresh(new_req)

    return {
        "request_id": new_req.request_id,
        "public_id": item.public_id,
        "contact_method": new_req.contact_method,
        "preferred_datetime": new_req.preferred_datetime,
        "preferred_location": new_req.preferred_location,
        "proof_message": new_req.proof_message,
        "status": new_req.status,
        "message": "返却手続きの申請を受け付けました",
    }


@app.get("/api/v1/items/{item_identifier}/return-requests")
def get_item_return_requests(
    item_identifier: str,
    user_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    item = find_item_by_identifier(db, item_identifier)
    if not item:
        raise HTTPException(status_code=404, detail="アイテムが見つかりません")

    query = db.query(models.ReturnRequest).filter(models.ReturnRequest.item_id == item.item_id)
    if user_id is not None and item.user_id != user_id:
        query = query.filter(models.ReturnRequest.requester_user_id == user_id)

    reqs = query.order_by(models.ReturnRequest.created_at.desc()).all()
    results = []
    for r in reqs:
        req_user = db.query(models.User).filter(models.User.user_id == r.requester_user_id).first()
        owner_user = db.query(models.User).filter(models.User.user_id == r.owner_user_id).first()

        # なりすまし防止指標：申請者がこの拾得物登録より前に同カテゴリの紛失届を出していたか
        prior_lost = (
            db.query(models.Item)
            .filter(
                models.Item.user_id == r.requester_user_id,
                models.Item.item_type == "LOST",
                models.Item.category == item.category,
                models.Item.created_at <= item.created_at,
            )
            .first()
        )

        results.append({
            "request_id": r.request_id,
            "item_id": r.item_id,
            "public_id": item.public_id,
            "requester_user_id": r.requester_user_id,
            "requester_name": req_user.name if req_user else "申請ユーザー",
            "owner_user_id": r.owner_user_id,
            "owner_name": owner_user.name if owner_user else "登録ユーザー",
            "contact_method": r.contact_method,
            "preferred_datetime": r.preferred_datetime,
            "preferred_location": r.preferred_location,
            "proof_message": r.proof_message,
            "status": r.status,
            "blocked_by_user_id": r.blocked_by_user_id,
            "block_reason": r.block_reason,
            "has_prior_lost_report": prior_lost is not None,
            "created_at": r.created_at.isoformat(),
        })
    return results


@app.patch("/api/v1/return-requests/{request_id}/status")
def update_return_request_status(
    request_id: int,
    payload: ReturnRequestStatusUpdate,
    db: Session = Depends(get_db),
):
    req = db.query(models.ReturnRequest).filter(models.ReturnRequest.request_id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="返却申請が見つかりません")

    if req.owner_user_id != payload.user_id and req.requester_user_id != payload.user_id:
        raise HTTPException(status_code=403, detail="操作権限がありません")

    if req.status == "BLOCKED":
        raise HTTPException(status_code=400, detail="ブロック済みの申請は変更できません")

    req.status = payload.status
    if payload.status == "COMPLETED":
        item = db.query(models.Item).filter(models.Item.item_id == req.item_id).first()
        if item:
            item.status = "RESOLVED"
            item.resolved_at = datetime.utcnow()

    db.commit()
    db.refresh(req)

    return {
        "request_id": req.request_id,
        "status": req.status,
        "message": "申請ステータスを更新しました",
    }


@app.post("/api/v1/return-requests/{request_id}/block")
def block_return_request_partner(
    request_id: int,
    payload: ReturnRequestBlockPayload,
    db: Session = Depends(get_db),
):
    """相手ユーザーをブロック・通報し、以降のチャット送信を停止する"""
    req = db.query(models.ReturnRequest).filter(models.ReturnRequest.request_id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="返却申請が見つかりません")

    if req.owner_user_id != payload.user_id and req.requester_user_id != payload.user_id:
        raise HTTPException(status_code=403, detail="操作権限がありません")

    req.status = "BLOCKED"
    req.blocked_by_user_id = payload.user_id
    req.block_reason = (payload.reason or "不適切な言動・規約違反のためブロック").strip()
    db.commit()
    db.refresh(req)

    return {
        "request_id": req.request_id,
        "status": req.status,
        "message": "相手をブロックし、通報を受け付けました。",
    }


@app.get("/api/v1/return-requests/{request_id}/messages")
def get_return_messages(
    request_id: int,
    viewer_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    req = db.query(models.ReturnRequest).filter(models.ReturnRequest.request_id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="返却申請が見つかりません")

    # 閲覧者（viewer_id）が指定されている場合、相手からの未読メッセージを既読に更新
    if viewer_id is not None:
        updated = (
            db.query(models.ReturnMessage)
            .filter(
                models.ReturnMessage.request_id == request_id,
                models.ReturnMessage.sender_user_id != viewer_id,
                models.ReturnMessage.is_read == False,
            )
            .update({"is_read": True}, synchronize_session=False)
        )
        if updated:
            db.commit()

    msgs = (
        db.query(models.ReturnMessage)
        .filter(models.ReturnMessage.request_id == request_id)
        .order_by(models.ReturnMessage.created_at.asc())
        .all()
    )
    results = []
    for m in msgs:
        sender = db.query(models.User).filter(models.User.user_id == m.sender_user_id).first()
        results.append({
            "message_id": m.message_id,
            "request_id": m.request_id,
            "sender_user_id": m.sender_user_id,
            "sender_name": sender.name if sender else "ユーザー",
            "message_text": m.message_text,
            "is_read": m.is_read,
            "created_at": m.created_at.isoformat(),
        })
    return results


@app.post("/api/v1/return-requests/{request_id}/messages")
def create_return_message(
    request_id: int,
    payload: ReturnMessageCreate,
    db: Session = Depends(get_db),
):
    req = db.query(models.ReturnRequest).filter(models.ReturnRequest.request_id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="返却申請が見つかりません")

    if req.owner_user_id != payload.sender_user_id and req.requester_user_id != payload.sender_user_id:
        raise HTTPException(status_code=403, detail="メッセージの送信権限がありません")

    if req.status in ("BLOCKED", "REJECTED", "COMPLETED"):
        raise HTTPException(status_code=400, detail="このやりとりは終了またはブロックされているため送信できません")

    # 不適切メッセージの自動ブロック（NGワード・個人情報・Gemini文脈判定）
    is_safe, block_reason = ai.check_message_safety(payload.message_text)
    if not is_safe:
        raise HTTPException(
            status_code=400,
            detail=f"不適切な内容が検知されたため送信をブロックしました：{block_reason}",
        )

    new_msg = models.ReturnMessage(
        request_id=request_id,
        sender_user_id=payload.sender_user_id,
        message_text=payload.message_text.strip(),
        is_read=False,
    )
    db.add(new_msg)
    db.commit()
    db.refresh(new_msg)

    sender = db.query(models.User).filter(models.User.user_id == payload.sender_user_id).first()
    return {
        "message_id": new_msg.message_id,
        "request_id": new_msg.request_id,
        "sender_user_id": new_msg.sender_user_id,
        "sender_name": sender.name if sender else "ユーザー",
        "message_text": new_msg.message_text,
        "is_read": new_msg.is_read,
        "created_at": new_msg.created_at.isoformat(),
    }
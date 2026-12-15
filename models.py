from sqlalchemy import Column, BigInteger, String, Text, DateTime, ForeignKey, Boolean, Numeric
from sqlalchemy.orm import relationship
from datetime import datetime
from database import Base


class User(Base):
    __tablename__ = "users"

    user_id = Column(BigInteger, primary_key=True, index=True, autoincrement=True)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    name = Column(String(50), nullable=False)
    role = Column(String(20), nullable=False, default="USER")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    items = relationship("Item", back_populates="user", cascade="all, delete-orphan")
    otps = relationship("Otp", back_populates="user", cascade="all, delete-orphan")


class Otp(Base):
    __tablename__ = "otps"

    otp_id = Column(BigInteger, primary_key=True, autoincrement=True)
    user_id = Column(BigInteger, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False)
    otp_code = Column(String(6), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    is_used = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    user = relationship("User", back_populates="otps")


class Item(Base):
    __tablename__ = "items"

    item_id = Column(BigInteger, primary_key=True, autoincrement=True)
    public_id = Column(String(30), unique=True, nullable=False, index=True)
    user_id = Column(BigInteger, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False)
    item_type = Column(String(10), nullable=False)  # 'LOST' or 'FOUND'
    name = Column(String(50), nullable=False)
    category = Column(String(30), nullable=False)
    color = Column(String(20), nullable=True)
    description = Column(Text, nullable=True)
    secret_note = Column(Text, nullable=True)  # なりすまし防止用：登録者のみ閲覧可能な秘密の特徴
    event_datetime = Column(DateTime, nullable=False)
    location = Column(String(100), nullable=False)
    police_station = Column(String(100), nullable=True)
    latitude = Column(Numeric(9, 6), nullable=True)
    longitude = Column(Numeric(9, 6), nullable=True)
    image_path = Column(Text, nullable=True)
    status = Column(String(15), default="ACTIVE", nullable=False)
    resolved_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    user = relationship("User", back_populates="items")
    feature = relationship("ItemFeature", back_populates="item", uselist=False, cascade="all, delete-orphan")
    return_requests = relationship("ReturnRequest", back_populates="item", cascade="all, delete-orphan")


class ItemFeature(Base):
    __tablename__ = "item_features"

    feature_id = Column(BigInteger, primary_key=True, autoincrement=True)
    item_id = Column(BigInteger, ForeignKey("items.item_id", ondelete="CASCADE"), unique=True, nullable=False)
    predicted_category = Column(String(30), nullable=True)
    predicted_color = Column(String(20), nullable=True)
    embedding_json = Column(Text, nullable=True)
    processing_status = Column(String(15), default="PENDING", nullable=False)
    processed_at = Column(DateTime, nullable=True)

    item = relationship("Item", back_populates="feature")


class Match(Base):
    __tablename__ = "matches"

    match_id = Column(BigInteger, primary_key=True, autoincrement=True)
    lost_item_id = Column(BigInteger, ForeignKey("items.item_id", ondelete="CASCADE"), nullable=False)
    found_item_id = Column(BigInteger, ForeignKey("items.item_id", ondelete="CASCADE"), nullable=False)
    image_similarity = Column(Numeric(5, 4), default=0.0000)
    total_score = Column(Numeric(5, 4), nullable=False, default=0.0000)
    match_reason = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class ReturnRequest(Base):
    __tablename__ = "return_requests"

    request_id = Column(BigInteger, primary_key=True, autoincrement=True)
    item_id = Column(BigInteger, ForeignKey("items.item_id", ondelete="CASCADE"), nullable=False)
    requester_user_id = Column(BigInteger, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False)
    owner_user_id = Column(BigInteger, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False)
    contact_method = Column(String(100), nullable=False)
    preferred_datetime = Column(String(100), nullable=True)
    preferred_location = Column(String(150), nullable=True)
    proof_message = Column(Text, nullable=False)
    status = Column(String(20), default="PENDING", nullable=False)  # PENDING / APPROVED / COMPLETED / REJECTED / BLOCKED
    blocked_by_user_id = Column(BigInteger, nullable=True)
    block_reason = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    item = relationship("Item", back_populates="return_requests")
    messages = relationship("ReturnMessage", back_populates="return_request", cascade="all, delete-orphan")


class ReturnMessage(Base):
    __tablename__ = "return_messages"

    message_id = Column(BigInteger, primary_key=True, autoincrement=True)
    request_id = Column(BigInteger, ForeignKey("return_requests.request_id", ondelete="CASCADE"), nullable=False)
    sender_user_id = Column(BigInteger, ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False)
    message_text = Column(Text, nullable=False)
    is_read = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    return_request = relationship("ReturnRequest", back_populates="messages")
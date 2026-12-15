from pydantic import BaseModel, EmailStr
from typing import Optional
from datetime import datetime


class UserRegister(BaseModel):
    email: EmailStr
    password: str
    name: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class OtpVerifyRequest(BaseModel):
    userId: int
    otpCode: str


class ItemCreate(BaseModel):
    user_id: int
    item_type: str
    name: str
    category: str
    color: Optional[str] = None
    description: Optional[str] = None
    event_datetime: datetime
    location: str

class UserUpdateRequest(BaseModel):
    name: Optional[str] = None
    email: Optional[EmailStr] = None
    password: Optional[str] = None
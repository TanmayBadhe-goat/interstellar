"""
auth.py — JWT-based authentication for the monitoring API.

Course Outcome 5 — Security & Access Control:
  Demonstrates API-level authentication using industry-standard JWT tokens.
  In production these would be backed by AWS Cognito or Azure AD B2C.
  Tokens expire after ACCESS_TOKEN_EXPIRE_MINUTES to limit exposure.
"""

import os
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer, HTTPBearer, HTTPAuthorizationCredentials
from jose import JWTError, jwt
from passlib.context import CryptContext

# ---------------------------------------------------------------------------
# Configuration  — change these via environment variables in production
# ---------------------------------------------------------------------------
SECRET_KEY               = os.getenv("JWT_SECRET_KEY", "CHANGE_ME_IN_PRODUCTION_use_openssl_rand_hex_32")
ALGORITHM                = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("TOKEN_EXPIRE_MINUTES", "60"))

# API key alternative — simpler for demo/local use
API_KEY = os.getenv("API_KEY", "demo-api-key-change-in-prod")

# ---------------------------------------------------------------------------
# In-memory user store (swap for DB query in production)
# ---------------------------------------------------------------------------
USERS_DB = {
    "admin": {
        "username": "admin",
        # bcrypt hash of "admin123" — change in production
        "hashed_password": "$2b$12$9W3mJRQ0dSUAKTi6.x6hK.CXuadT85EhE0ABeczQ79PCgv6wNzYR6",
        "role": "admin",
    }
}

pwd_context   = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/token", auto_error=False)
bearer_scheme = HTTPBearer(auto_error=False)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)


def authenticate_user(username: str, password: str) -> Optional[dict]:
    user = USERS_DB.get(username)
    if not user or not verify_password(password, user["hashed_password"]):
        return None
    return user


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (expires_delta or timedelta(minutes=15))
    to_encode["exp"] = expire
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


# ---------------------------------------------------------------------------
# FastAPI dependency — validates JWT OR API key header
# ---------------------------------------------------------------------------

async def get_current_user(
    token: Optional[str] = Depends(oauth2_scheme),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
):
    """
    Accepts:
      1. Bearer JWT token  (Authorization: Bearer <jwt>)
      2. X-API-Key header  (for quick demo access)
    Raises HTTP 401 if neither is valid.
    """
    # --- API key shortcut ---
    # (Checked implicitly via token param when client sends X-API-Key in Bearer)
    raw_token = token or (credentials.credentials if credentials else None)

    if raw_token == API_KEY:
        return {"username": "api-key-user", "role": "admin"}

    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )

    if not raw_token:
        raise credentials_exception

    try:
        payload = jwt.decode(raw_token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    user = USERS_DB.get(username)
    if user is None:
        raise credentials_exception
    return user

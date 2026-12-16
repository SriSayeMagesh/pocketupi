"""PocketUPI FastAPI Application Entrypoint."""

from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from .crypto_utils import hash_pin
from .database import Base, SessionLocal, engine
from .models import Transaction, User
from .routers import auth, compliance, payments, wallet
from .seed import seed_database


def _ensure_email_column_and_backfill(db):
    """Safely add email column to existing SQLite databases and update seeded demo personas."""
    try:
        cols = [row[1] for row in db.execute(text("PRAGMA table_info(users)")).fetchall()]
        if "email" not in cols:
            db.execute(text("ALTER TABLE users ADD COLUMN email VARCHAR(160)"))
            db.commit()
    except Exception:
        db.rollback()

    persona_updates = {
        "9876543210": ("Chaiwala Chintu", "chintu.no.wifi@gmail.com", "chintu@pocketbank"),
        "9876500001": ("Babu Bhaiya Mart", "babu.udhaar.band@gmail.com", "babu.mart@pocketupi"),
        "9876500002": ("Samosa Singh", "samosa.chillar.king@outlook.com", "samosa@okicici"),
    }
    pin_h, pin_s = hash_pin("1112")
    for mobile, (full_name, email, vpa) in persona_updates.items():
        u = db.query(User).filter(User.mobile == mobile).first()
        if u:
            u.full_name = full_name
            u.email = email
            u.vpa = vpa
            u.pin_hash = pin_h
            u.pin_salt = pin_s

    # Update any old seeded transaction VPAs/names
    for old_vpa, new_vpa in [("priya@pocketbank", "chintu@pocketbank"), ("raju.kirana@pocketupi", "babu.mart@pocketupi"), ("amit@okicici", "samosa@okicici")]:
        for t in db.query(Transaction).filter(Transaction.payer_vpa == old_vpa).all():
            t.payer_vpa = new_vpa
        for t in db.query(Transaction).filter(Transaction.payee_vpa == old_vpa).all():
            t.payee_vpa = new_vpa
            if old_vpa == "raju.kirana@pocketupi":
                t.payee_name = "Babu Bhaiya Mart"
    db.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize database schema and seed demo banking data on startup."""
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        _ensure_email_column_and_backfill(db)
        seed_database(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="PocketUPI Simulated Banking & Offline Switch API",
    version="1.0.0",
    description="Connectivity-independent digital payment prototype with double-entry ledger, NPCI switch simulation, ECDSA verification, and RBI SRO-FT monitoring.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(wallet.router)
app.include_router(payments.router)
app.include_router(compliance.router)


@app.get("/api/health")
def health_check():
    """Health probe for frontend connectivity detection."""
    return {"status": "ONLINE", "service": "PocketUPI Banking Switch", "mode": "SIMULATION"}

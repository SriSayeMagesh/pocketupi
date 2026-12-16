"""User onboarding, simulated Aadhaar e-KYC, Consent Artefact, login, and device binding."""

import json
import uuid
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import OFFLINE_LIMITS, SUPPORTED_BANKS
from ..crypto_utils import hash_pin, sign_server_payload, verify_pin
from ..database import get_db
from ..ledger_service import record_audit
from ..models import Account, Device, FraudAlert, User
from ..otp_service import create_and_dispatch_otp, verify_dispatched_otp
from ..schemas import (
    BankLinkRequest,
    DeviceBindRequest,
    EmailOtpVerifyLoginRequest,
    LoginRequest,
    OtpRequest,
    RegisterRequest,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _bind_device_if_needed(db: Session, user: User, req) -> None:
    if getattr(req, "device_fingerprint", None) and getattr(req, "public_key_spki", None):
        existing_dev = (
            db.query(Device)
            .filter(Device.device_fingerprint == req.device_fingerprint)
            .first()
        )
        if not existing_dev:
            is_rooted = bool(getattr(req, "is_rooted", False))
            dev = Device(
                user_id=user.id,
                device_fingerprint=req.device_fingerprint,
                device_name=getattr(req, "device_name", None) or "PocketUPI Web/Mobile",
                public_key_spki=req.public_key_spki,
                is_rooted=is_rooted,
                integrity_status="FLAGGED" if is_rooted else "TRUSTED",
                last_counter=0,
                last_ledger_hash="GENESIS",
            )
            db.add(dev)
            db.commit()
        elif existing_dev.user_id == user.id and existing_dev.public_key_spki != req.public_key_spki:
            existing_dev.public_key_spki = req.public_key_spki
            db.commit()


def _serialize_user(user: User, db: Session) -> dict:
    devices = db.query(Device).filter(Device.user_id == user.id).all()
    return {
        "id": user.id,
        "mobile": user.mobile,
        "email": user.email or f"{user.mobile}@pocketupi.in",
        "full_name": user.full_name,
        "role": user.role,
        "vpa": user.vpa,
        "sponsor_bank": user.sponsor_bank,
        "kyc_status": user.kyc_status,
        "aadhaar_last4": user.aadhaar_last4,
        "tier": user.tier,
        "limits": OFFLINE_LIMITS[user.tier],
        "is_frozen": user.is_frozen,
        "consent_artefact": json.loads(user.consent_artefact_json or "{}"),
        "devices": [
            {
                "id": d.id,
                "device_fingerprint": d.device_fingerprint,
                "device_name": d.device_name,
                "is_rooted": d.is_rooted,
                "integrity_status": d.integrity_status,
                "last_counter": d.last_counter,
                "last_ledger_hash": d.last_ledger_hash,
                "is_active": d.is_active,
            }
            for d in devices
        ],
    }


@router.post("/otp")
def request_otp(req: OtpRequest, db: Session = Depends(get_db)):
    """Generate and dispatch a random 6-digit OTP to email (via SMTP if configured, or simulated inbox)."""
    target = (req.email or req.mobile or "").strip().lower()
    if not target:
        raise HTTPException(status_code=400, detail="Email ID or mobile number is required.")

    recipient_name = "User"
    if req.purpose == "LOGIN":
        user = db.query(User).filter((User.email == target) | (User.mobile == target)).first()
        if not user:
            raise HTTPException(status_code=404, detail=f"No PocketUPI account registered with {target}.")
        recipient_name = user.full_name

    dispatch = create_and_dispatch_otp(target=target, purpose=req.purpose, recipient_name=recipient_name)
    dispatch["pid_block_session"] = f"PID-{uuid.uuid4().hex[:12].upper()}"
    return dispatch


@router.post("/otp/verify-login")
def verify_email_otp_login(req: EmailOtpVerifyLoginRequest, db: Session = Depends(get_db)):
    """Authenticate a user via their Email ID + 6-digit OTP verification."""
    clean_email = req.email.strip().lower()
    user = db.query(User).filter(User.email == clean_email).first()
    if not user:
        raise HTTPException(status_code=404, detail="Account not found for this email ID.")

    ok, msg = verify_dispatched_otp(clean_email, req.otp)
    if not ok:
        raise HTTPException(status_code=401, detail=msg)

    _bind_device_if_needed(db, user, req)
    record_audit(
        db,
        actor=user.email or user.vpa,
        action="EMAIL_OTP_LOGIN",
        entity_type="USER",
        entity_id=str(user.id),
        details={"email": clean_email},
    )
    db.commit()
    return {"status": "AUTHENTICATED", "user": _serialize_user(user, db)}


@router.post("/register")
def register_user(req: RegisterRequest, db: Session = Depends(get_db)):
    """Register user with real Email OTP verification, Aadhaar e-KYC, Consent Artefact, PIN, and Device Binding."""
    clean_email = req.email.strip().lower()
    otp_target = clean_email if "@" in clean_email else req.mobile.strip()
    ok, otp_msg = verify_dispatched_otp(otp_target, req.otp)
    if not ok:
        raise HTTPException(status_code=400, detail=otp_msg)
    if not req.consent_accepted:
        raise HTTPException(status_code=400, detail="Customer Consent Artefact is mandatory.")
    if req.sponsor_bank not in SUPPORTED_BANKS:
        raise HTTPException(status_code=400, detail="Unsupported sponsor PSP bank.")
    if db.query(User).filter((User.mobile == req.mobile) | (User.email == clean_email)).first():
        raise HTTPException(status_code=409, detail="Mobile number or Email ID already registered.")

    now = datetime.now(timezone.utc)
    handle = req.sponsor_bank.lower()
    clean_name = "".join(c for c in req.full_name.lower() if c.isalnum())[:12] or "user"
    vpa = f"{clean_name}.{req.mobile[-4:]}@{handle}"

    pin_hash, pin_salt = hash_pin(req.pin)
    ekyc_payload = {
        "aadhaar_last4": req.aadhaar_last4,
        "name": req.full_name,
        "mobile": req.mobile,
        "email": clean_email,
        "verified_at": now.isoformat(),
        "aua_code": "PKTUPI-KUA-001",
    }
    ekyc_sig = sign_server_payload(ekyc_payload)
    consent_artefact = {
        "artefact_id": f"CONSENT-{uuid.uuid4().hex[:8].upper()}",
        "purpose": req.consent_purpose,
        "ekyc_verified": True,
        "ekyc_signature": ekyc_sig[:32],
        "granted_at": now.isoformat(),
        "expires_at": (now + timedelta(days=365)).isoformat(),
        "status": "ACTIVE",
    }

    user = User(
        mobile=req.mobile,
        email=clean_email,
        full_name=req.full_name,
        role=req.role if req.role in ("consumer", "merchant", "agent") else "consumer",
        vpa=vpa,
        sponsor_bank=req.sponsor_bank,
        pin_hash=pin_hash,
        pin_salt=pin_salt,
        kyc_status="EKYC_VERIFIED",
        aadhaar_last4=req.aadhaar_last4,
        tier=req.tier if req.tier in OFFLINE_LIMITS else "STANDARD",
        consent_artefact_json=json.dumps(consent_artefact),
    )
    db.add(user)
    db.flush()

    integrity = "FLAGGED" if req.is_rooted else "TRUSTED"
    device = Device(
        user_id=user.id,
        device_fingerprint=req.device_fingerprint,
        device_name=req.device_name,
        public_key_spki=req.public_key_spki,
        is_rooted=req.is_rooted,
        integrity_status=integrity,
        last_counter=0,
        last_ledger_hash="GENESIS",
    )
    db.add(device)

    # Create mock bank savings account (₹10,000 demo balance) + offline vault (₹0)
    db.add(
        Account(
            user_id=user.id,
            account_number=f"SAV-{req.sponsor_bank}-{req.mobile[-4:]}",
            account_type="SAVINGS",
            bank_code=req.sponsor_bank,
            balance=10000.0,
        )
    )
    db.add(
        Account(
            user_id=user.id,
            account_number=f"VLT-OFFLINE-{req.mobile[-4:]}",
            account_type="OFFLINE_VAULT",
            bank_code="POCKETBANK",
            balance=0.0,
        )
    )
    if req.is_rooted:
        db.add(
            FraudAlert(
                user_id=user.id,
                severity="HIGH",
                rule_code="ROOTED_DEVICE_DETECTED",
                description=f"Rooted/compromised device blocked from offline vault provisioning: {req.device_fingerprint}",
            )
        )

    record_audit(
        db,
        actor=user.vpa,
        action="USER_REGISTERED_EKYC",
        entity_type="USER",
        entity_id=str(user.id),
        details={"bank": req.sponsor_bank, "integrity": integrity},
    )
    db.commit()
    db.refresh(user)
    return {"status": "REGISTERED", "user": _serialize_user(user, db)}


@router.post("/login")
def login_user(req: LoginRequest, db: Session = Depends(get_db)):
    """Authenticate user with mobile + PIN and optionally bind current browser/device ECDSA key."""
    user = db.query(User).filter(User.mobile == req.mobile).first()
    if not user:
        raise HTTPException(status_code=404, detail="Account not found.")
    if not verify_pin(req.pin, user.pin_hash, user.pin_salt):
        raise HTTPException(status_code=401, detail="Invalid application PIN.")

    _bind_device_if_needed(db, user, req)
    return {"status": "AUTHENTICATED", "user": _serialize_user(user, db)}


@router.post("/bank-link")
def link_or_update_bank(req: BankLinkRequest, db: Session = Depends(get_db)):
    """Link or update customer bank account, IFSC, UPI VPA, and optionally UPI PIN."""
    user = db.query(User).filter(User.id == req.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    if req.sponsor_bank not in SUPPORTED_BANKS:
        raise HTTPException(status_code=400, detail="Unsupported bank.")

    user.sponsor_bank = req.sponsor_bank
    if req.vpa and "@" in req.vpa:
        new_vpa = req.vpa.strip().lower()
        conflict = db.query(User).filter(User.vpa == new_vpa, User.id != user.id).first()
        if conflict:
            raise HTTPException(status_code=409, detail="UPI ID already claimed by another user.")
        user.vpa = new_vpa

    if req.upi_pin:
        p_hash, p_salt = hash_pin(req.upi_pin)
        user.pin_hash = p_hash
        user.pin_salt = p_salt

    savings = (
        db.query(Account)
        .filter(Account.user_id == user.id, Account.account_type == "SAVINGS")
        .first()
    )
    if savings:
        savings.bank_code = req.sponsor_bank
        savings.account_number = f"{req.sponsor_bank}-{req.ifsc_code.upper()}-{req.account_number[-4:]}"

    record_audit(
        db,
        actor=user.vpa,
        action="BANK_UPI_LINKED",
        entity_type="USER",
        entity_id=str(user.id),
        details={"bank": req.sponsor_bank, "ifsc": req.ifsc_code.upper(), "vpa": user.vpa},
    )
    db.commit()
    db.refresh(user)
    return {"status": "BANK_LINKED", "user": _serialize_user(user, db)}


@router.get("/users")
def list_demo_users(db: Session = Depends(get_db)):
    """List registered users for quick demo switching and beneficiary directory."""
    users = db.query(User).order_by(User.id.asc()).all()
    return [
        {
            "id": u.id,
            "mobile": u.mobile,
            "email": u.email or f"{u.mobile}@pocketupi.in",
            "full_name": u.full_name,
            "role": u.role,
            "vpa": u.vpa,
            "sponsor_bank": u.sponsor_bank,
            "tier": u.tier,
            "kyc_status": u.kyc_status,
        }
        for u in users
    ]


@router.get("/user/{user_id}")
def get_user_profile(user_id: int, db: Session = Depends(get_db)):
    """Fetch user profile and registered devices."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    return _serialize_user(user, db)


@router.post("/device/bind")
def bind_device(req: DeviceBindRequest, db: Session = Depends(get_db)):
    """Bind or update a hardware/WebCrypto device key for offline signing."""
    user = db.query(User).filter(User.id == req.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    dev = db.query(Device).filter(Device.device_fingerprint == req.device_fingerprint).first()
    if dev:
        dev.public_key_spki = req.public_key_spki
        dev.is_rooted = req.is_rooted
        dev.integrity_status = "FLAGGED" if req.is_rooted else "TRUSTED"
    else:
        dev = Device(
            user_id=user.id,
            device_fingerprint=req.device_fingerprint,
            device_name=req.device_name,
            public_key_spki=req.public_key_spki,
            is_rooted=req.is_rooted,
            integrity_status="FLAGGED" if req.is_rooted else "TRUSTED",
        )
        db.add(dev)

    if req.is_rooted:
        db.add(
            FraudAlert(
                user_id=user.id,
                severity="HIGH",
                rule_code="ROOTED_DEVICE_DETECTED",
                description=f"Device {req.device_fingerprint} reported rooted state.",
            )
        )
    db.commit()
    return {"status": "DEVICE_BOUND", "user": _serialize_user(user, db)}


@router.post("/device/{device_id}/toggle-rooted")
def toggle_device_integrity(device_id: int, db: Session = Depends(get_db)):
    """Demo helper to simulate device compromise (rooted check) and observe security enforcement."""
    dev = db.query(Device).filter(Device.id == device_id).first()
    if not dev:
        raise HTTPException(status_code=404, detail="Device not found.")
    dev.is_rooted = not dev.is_rooted
    dev.integrity_status = "FLAGGED" if dev.is_rooted else "TRUSTED"
    if dev.is_rooted:
        db.add(
            FraudAlert(
                user_id=dev.user_id,
                device_id=dev.id,
                severity="HIGH",
                rule_code="ROOTED_DEVICE_DETECTED",
                description=f"Integrity check failed for device {dev.device_fingerprint}.",
            )
        )
    record_audit(
        db,
        actor="SECURITY_MONITOR",
        action="DEVICE_INTEGRITY_TOGGLED",
        entity_type="DEVICE",
        entity_id=dev.device_fingerprint,
        details={"is_rooted": dev.is_rooted},
    )
    db.commit()
    return {"device_id": dev.id, "is_rooted": dev.is_rooted, "integrity_status": dev.integrity_status}

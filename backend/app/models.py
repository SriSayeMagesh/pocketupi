"""SQLAlchemy ORM models representing banking, device, transaction, and compliance layers."""

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from .database import Base


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    mobile = Column(String(15), unique=True, nullable=False, index=True)
    email = Column(String(160), unique=True, nullable=True, index=True)
    full_name = Column(String(120), nullable=False)
    role = Column(String(20), default="consumer", nullable=False)  # consumer, merchant, agent
    vpa = Column(String(120), unique=True, nullable=False, index=True)
    sponsor_bank = Column(String(30), default="HDFC", nullable=False)
    pin_hash = Column(String(128), nullable=False)
    pin_salt = Column(String(64), nullable=False)
    kyc_status = Column(String(30), default="EKYC_VERIFIED", nullable=False)
    aadhaar_last4 = Column(String(4), default="0000", nullable=False)
    tier = Column(String(20), default="STANDARD", nullable=False)  # STANDARD | ENHANCED
    consent_artefact_json = Column(Text, default="{}", nullable=False)
    is_frozen = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    devices = relationship("Device", back_populates="user", cascade="all, delete-orphan")
    accounts = relationship("Account", back_populates="user", cascade="all, delete-orphan")


class Device(Base):
    __tablename__ = "devices"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    device_fingerprint = Column(String(120), unique=True, nullable=False, index=True)
    device_name = Column(String(120), default="Android Mobile", nullable=False)
    public_key_spki = Column(Text, nullable=False)
    is_rooted = Column(Boolean, default=False, nullable=False)
    integrity_status = Column(String(30), default="TRUSTED", nullable=False)  # TRUSTED, FLAGGED, REVOKED
    last_counter = Column(Integer, default=0, nullable=False)
    last_ledger_hash = Column(String(64), default="GENESIS", nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

    user = relationship("User", back_populates="devices")


class Account(Base):
    __tablename__ = "accounts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    account_number = Column(String(40), unique=True, nullable=False, index=True)
    account_type = Column(String(30), nullable=False)  # SAVINGS, OFFLINE_VAULT, ESCROW_POOL, AGENT_FLOAT, RBI_CLEARING
    bank_code = Column(String(30), default="HDFC", nullable=False)
    balance = Column(Float, default=0.0, nullable=False)
    reserved_pending = Column(Float, default=0.0, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    user = relationship("User", back_populates="accounts")


class LedgerEntry(Base):
    __tablename__ = "ledger_entries"

    id = Column(Integer, primary_key=True, index=True)
    entry_group_id = Column(String(64), nullable=False, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False, index=True)
    entry_type = Column(String(10), nullable=False)  # DEBIT | CREDIT
    amount = Column(Float, nullable=False)
    balance_after = Column(Float, nullable=False)
    narration = Column(String(255), nullable=False)
    reference_id = Column(String(64), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class Transaction(Base):
    __tablename__ = "transactions"

    id = Column(Integer, primary_key=True, index=True)
    tx_ref = Column(String(64), unique=True, nullable=False, index=True)
    idempotency_key = Column(String(80), unique=True, nullable=True, index=True)
    payer_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    payee_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    payer_vpa = Column(String(120), nullable=False)
    payee_vpa = Column(String(120), nullable=False)
    payee_name = Column(String(120), default="Verified Beneficiary", nullable=False)
    amount = Column(Float, nullable=False)
    fee_mdr = Column(Float, default=0.0, nullable=False)
    mode = Column(String(30), nullable=False)  # ONLINE_UPI, USSD_99, OFFLINE_QR, QUEUED_UPI, VAULT_LOAD, AGENT_CASHIN
    status = Column(String(40), nullable=False)
    npci_response_code = Column(String(10), default="00", nullable=False)
    device_fingerprint = Column(String(120), nullable=True)
    offline_counter = Column(Integer, nullable=True)
    nonce = Column(String(80), unique=True, nullable=True, index=True)
    payload_hash = Column(String(64), nullable=True)
    prev_hash = Column(String(64), nullable=True)
    signature_b64 = Column(Text, nullable=True)
    server_receipt_sig = Column(Text, nullable=True)
    note = Column(String(200), default="", nullable=False)
    created_offline_at = Column(DateTime(timezone=True), nullable=True)
    synced_at = Column(DateTime(timezone=True), nullable=True)
    settled_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class SettlementBatch(Base):
    __tablename__ = "settlement_batches"

    id = Column(Integer, primary_key=True, index=True)
    batch_ref = Column(String(64), unique=True, nullable=False)
    bank_positions_json = Column(Text, nullable=False)
    total_volume = Column(Float, default=0.0, nullable=False)
    txn_count = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class FraudAlert(Base):
    __tablename__ = "fraud_alerts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    device_id = Column(Integer, ForeignKey("devices.id"), nullable=True)
    tx_ref = Column(String(64), nullable=True, index=True)
    severity = Column(String(20), nullable=False)  # LOW, MEDIUM, HIGH, CRITICAL
    rule_code = Column(String(50), nullable=False)
    description = Column(String(255), nullable=False)
    resolved = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)


class Dispute(Base):
    __tablename__ = "disputes"

    id = Column(Integer, primary_key=True, index=True)
    ticket_ref = Column(String(40), unique=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    tx_ref = Column(String(64), nullable=False, index=True)
    category = Column(String(40), nullable=False)
    description = Column(Text, nullable=False)
    status = Column(String(30), default="OPEN", nullable=False)  # OPEN, INVESTIGATING, RESOLVED
    resolution_note = Column(Text, default="", nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    actor = Column(String(80), nullable=False)
    action = Column(String(80), nullable=False)
    entity_type = Column(String(50), nullable=False)
    entity_id = Column(String(80), nullable=False)
    details_json = Column(Text, default="{}", nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow, nullable=False)

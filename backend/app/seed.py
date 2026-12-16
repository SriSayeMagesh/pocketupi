"""Initializes simulated banks, escrow pool, RBI clearing account, and demo users."""

import json
import uuid
from datetime import datetime, timedelta, timezone
from sqlalchemy.orm import Session

from .crypto_utils import generate_test_keypair_spki, hash_pin, sign_server_payload
from .ledger_service import post_double_entry, record_audit
from .models import Account, Device, Transaction, User


def seed_database(db: Session) -> None:
    """Populate initial banks, escrow float, and demo personas if DB is empty."""
    if db.query(User).first():
        return

    now = datetime.now(timezone.utc)

    # System accounts
    escrow = Account(
        account_number="SYS-ESCROW-POOL",
        account_type="ESCROW_POOL",
        bank_code="POCKETBANK",
        balance=2200.0,  # Matches seeded offline vaults (1200 + 500 + 500)
    )
    rbi_clearing = Account(
        account_number="SYS-RBI-CLEARING",
        account_type="RBI_CLEARING",
        bank_code="RBI",
        balance=10_000_000.0,
    )
    fee_pool = Account(
        account_number="SYS-MDR-FEE",
        account_type="MERCHANT_SETTLEMENT",
        bank_code="POCKETBANK",
        balance=0.0,
    )
    db.add_all([escrow, rbi_clearing, fee_pool])
    db.flush()

    personas = [
        {
            "mobile": "9876543210",
            "email": "chintu.no.wifi@gmail.com",
            "full_name": "Chaiwala Chintu",
            "role": "consumer",
            "vpa": "chintu@pocketbank",
            "sponsor_bank": "HDFC",
            "aadhaar_last4": "4821",
            "tier": "STANDARD",
            "savings": 15000.0,
            "vault": 1200.0,
            "agent_float": 0.0,
            "fingerprint": "DEV-CHINTU-POCOM6",
            "device_name": "Chintu's Poco M6 (Demo)",
        },
        {
            "mobile": "9876500001",
            "email": "babu.udhaar.band@gmail.com",
            "full_name": "Babu Bhaiya Mart",
            "role": "agent",
            "vpa": "babu.mart@pocketupi",
            "sponsor_bank": "SBI",
            "aadhaar_last4": "9012",
            "tier": "ENHANCED",
            "savings": 25000.0,
            "vault": 500.0,
            "agent_float": 5000.0,
            "fingerprint": "DEV-BABU-SOUNDBOX",
            "device_name": "Babu Bhaiya's Soundbox Phone",
        },
        {
            "mobile": "9876500002",
            "email": "samosa.chillar.king@outlook.com",
            "full_name": "Samosa Singh",
            "role": "consumer",
            "vpa": "samosa@okicici",
            "sponsor_bank": "ICICI",
            "aadhaar_last4": "3319",
            "tier": "STANDARD",
            "savings": 8500.0,
            "vault": 500.0,
            "agent_float": 0.0,
            "fingerprint": "DEV-SAMOSA-NARZO",
            "device_name": "Samosa's Narzo 60 (Demo)",
        },
    ]

    created_users = {}
    for p in personas:
        pin_hash, pin_salt = hash_pin("1112")
        consent = {
            "artefact_id": f"CONSENT-{uuid.uuid4().hex[:8].upper()}",
            "purpose": "Offline Stored-Value Provisioning & UPI Payments",
            "ekyc_verified": True,
            "granted_at": now.isoformat(),
            "expires_at": (now + timedelta(days=365)).isoformat(),
            "status": "ACTIVE",
        }
        user = User(
            mobile=p["mobile"],
            email=p["email"],
            full_name=p["full_name"],
            role=p["role"],
            vpa=p["vpa"],
            sponsor_bank=p["sponsor_bank"],
            pin_hash=pin_hash,
            pin_salt=pin_salt,
            kyc_status="EKYC_VERIFIED",
            aadhaar_last4=p["aadhaar_last4"],
            tier=p["tier"],
            consent_artefact_json=json.dumps(consent),
        )
        db.add(user)
        db.flush()

        _, spki = generate_test_keypair_spki()
        device = Device(
            user_id=user.id,
            device_fingerprint=p["fingerprint"],
            device_name=p["device_name"],
            public_key_spki=spki,
            is_rooted=False,
            integrity_status="TRUSTED",
            last_counter=0,
            last_ledger_hash="GENESIS",
        )
        db.add(device)

        savings_acct = Account(
            user_id=user.id,
            account_number=f"SAV-{p['sponsor_bank']}-{p['mobile'][-4:]}",
            account_type="SAVINGS",
            bank_code=p["sponsor_bank"],
            balance=p["savings"],
        )
        vault_acct = Account(
            user_id=user.id,
            account_number=f"VLT-OFFLINE-{p['mobile'][-4:]}",
            account_type="OFFLINE_VAULT",
            bank_code="POCKETBANK",
            balance=p["vault"],
        )
        db.add_all([savings_acct, vault_acct])
        if p["agent_float"] > 0:
            db.add(
                Account(
                    user_id=user.id,
                    account_number=f"AGT-FLOAT-{p['mobile'][-4:]}",
                    account_type="AGENT_FLOAT",
                    bank_code=p["sponsor_bank"],
                    balance=p["agent_float"],
                )
            )
        db.flush()
        created_users[p["mobile"]] = (user, savings_acct, vault_acct)

    # Seed one completed UPI transaction so history isn't blank
    chintu, chintu_sav, _ = created_users["9876543210"]
    babu, babu_sav, _ = created_users["9876500001"]
    tx_ref = f"PKT{uuid.uuid4().hex[:10].upper()}"
    post_double_entry(
        db,
        debit_account=chintu_sav,
        credit_account=babu_sav,
        amount=180.0,
        narration="Seeded UPI payment for Groceries",
        reference_id=tx_ref,
    )
    receipt_sig = sign_server_payload({"tx_ref": tx_ref, "amount": 180.0, "status": "Successful"})
    db.add(
        Transaction(
            tx_ref=tx_ref,
            idempotency_key=f"SEED-{tx_ref}",
            payer_id=chintu.id,
            payee_id=babu.id,
            payer_vpa=chintu.vpa,
            payee_vpa=babu.vpa,
            payee_name=babu.full_name,
            amount=180.0,
            fee_mdr=0.0,
            mode="ONLINE_UPI",
            status="Successful",
            npci_response_code="00",
            note="Morning milk & groceries",
            server_receipt_sig=receipt_sig,
            synced_at=now - timedelta(hours=3),
            settled_at=now - timedelta(hours=3),
            created_at=now - timedelta(hours=3),
        )
    )
    record_audit(db, "SYSTEM", "SEED_INITIALIZED", "SYSTEM", "BOOT", {"users": 3})
    db.commit()

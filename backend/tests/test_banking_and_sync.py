"""End-to-end backend tests covering double-entry banking, e-KYC, USSD, ECDSA sync, and SRO compliance."""

import os
import uuid
import pytest
from fastapi.testclient import TestClient

os.environ["DATABASE_URL"] = "sqlite:///./test_pocketupi.db"

from app.crypto_utils import (
    canonical_offline_message,
    compute_payload_hash,
    generate_test_keypair_spki,
    sign_with_private_key_raw,
)
from app.database import Base, engine
from app.main import app


@pytest.fixture(scope="module")
def client():
    if os.path.exists("test_pocketupi.db"):
        os.remove("test_pocketupi.db")
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with TestClient(app) as c:
        yield c
    engine.dispose()
    if os.path.exists("test_pocketupi.db"):
        os.remove("test_pocketupi.db")


def test_seeded_wallet_and_escrow_coverage(client):
    res = client.get("/api/compliance/dashboard")
    assert res.status_code == 200
    metrics = res.json()["metrics"]
    assert metrics["escrow_coverage_pct"] == 100.0
    assert metrics["escrow_pool_balance"] == 1700.0


def test_register_ekyc_and_rooted_block(client):
    priv, spki = generate_test_keypair_spki()
    otp_res = client.post(
        "/api/auth/otp",
        json={"email": "sunita.devi@gmail.com", "mobile": "9998887771", "purpose": "REGISTER"},
    )
    assert otp_res.status_code == 200
    real_otp = otp_res.json()["inbox_preview"]["otp"]

    r = client.post(
        "/api/auth/register",
        json={
            "mobile": "9998887771",
            "email": "sunita.devi@gmail.com",
            "otp": real_otp,
            "full_name": "Sunita Devi",
            "pin": "4321",
            "sponsor_bank": "AXIS",
            "device_fingerprint": "DEV-SUNITA-ROOTED",
            "public_key_spki": spki,
            "is_rooted": True,
            "consent_accepted": True,
        },
    )
    assert r.status_code == 200
    uid = r.json()["user"]["id"]
    assert r.json()["user"]["email"] == "sunita.devi@gmail.com"

    # Rooted device must be blocked from provisioning offline vault
    prov = client.post("/api/wallet/provision-offline", json={"user_id": uid, "amount": 500, "pin": "4321"})
    assert prov.status_code == 403

    # Email OTP login check
    login_otp = client.post(
        "/api/auth/otp",
        json={"email": "chintu.no.wifi@gmail.com", "purpose": "LOGIN"},
    )
    assert login_otp.status_code == 200
    code = login_otp.json()["inbox_preview"]["otp"]
    verify = client.post(
        "/api/auth/otp/verify-login",
        json={"email": "chintu.no.wifi@gmail.com", "otp": code},
    )
    assert verify.status_code == 200
    assert verify.json()["user"]["email"] == "chintu.no.wifi@gmail.com"


def test_online_upi_and_mdr_above_2000(client):
    # Chaiwala Chintu (id=1) pays Babu Bhaiya Mart (id=2, role=agent) ₹2500 -> MDR 0.4% = ₹10.00
    res = client.post(
        "/api/payments/online",
        json={
            "payer_id": 1,
            "payee_identifier": "babu.mart@pocketupi",
            "amount": 2500.0,
            "pin": "1112",
            "note": "Bulk ration",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["transaction"]["fee_mdr"] == 10.0
    assert len(data["six_player_flow"]) == 6


def test_ussd_99_session_transfer(client):
    s1 = client.post("/api/payments/ussd", json={"mobile": "9876543210", "input_value": "*99#"}).json()
    sid = s1["session_id"]
    s2 = client.post("/api/payments/ussd", json={"session_id": sid, "mobile": "9876543210", "input_value": "1"}).json()
    assert "UPI ID" in s2["screen"]
    s2b = client.post("/api/payments/ussd", json={"session_id": sid, "mobile": "9876543210", "input_value": "2"}).json()
    assert "UPI ID" in s2b["screen"]
    s3 = client.post("/api/payments/ussd", json={"session_id": sid, "mobile": "9876543210", "input_value": "babu.mart@pocketupi"}).json()
    assert "Amount" in s3["screen"]
    s4 = client.post("/api/payments/ussd", json={"session_id": sid, "mobile": "9876543210", "input_value": "150"}).json()
    assert "PIN" in s4["screen"]
    s5 = client.post("/api/payments/ussd", json={"session_id": sid, "mobile": "9876543210", "input_value": "1112"}).json()
    assert s5["ended"] is True
    assert s5["transaction"]["mode"] == "USSD_99"
    assert s5["transaction"]["status"] == "Successful"


def test_offline_ecdsa_hash_chain_sync_and_tamper_detection(client):
    priv, spki = generate_test_keypair_spki()
    fp = f"DEV-TEST-{uuid.uuid4().hex[:6]}"
    bind = client.post(
        "/api/auth/device/bind",
        json={"user_id": 1, "device_fingerprint": fp, "public_key_spki": spki, "is_rooted": False},
    )
    assert bind.status_code == 200

    ts = "2026-12-14T07:10:00+00:00"
    nonce1 = uuid.uuid4().hex
    msg1 = canonical_offline_message("GENESIS", "chintu@pocketbank", "babu.mart@pocketupi", 250.0, 1, nonce1, ts)
    hash1 = compute_payload_hash(msg1)
    sig1 = sign_with_private_key_raw(priv, msg1)

    sync1 = client.post(
        "/api/payments/sync",
        json={
            "user_id": 1,
            "vouchers": [
                {
                    "tx_ref": "OFF-001",
                    "idempotency_key": "IDEM-OFF-001",
                    "payer_vpa": "chintu@pocketbank",
                    "payee_vpa": "babu.mart@pocketupi",
                    "payee_name": "Babu Bhaiya Mart",
                    "amount": 250.0,
                    "mode": "OFFLINE_QR",
                    "device_fingerprint": fp,
                    "offline_counter": 1,
                    "nonce": nonce1,
                    "payload_hash": hash1,
                    "prev_hash": "GENESIS",
                    "signature_b64": sig1,
                    "created_offline_at": ts,
                }
            ],
        },
    )
    assert sync1.status_code == 200
    assert sync1.json()["results"][0]["status"] == "Successful"

    # Idempotent re-upload returns existing without double debit
    idem_replay = client.post(
        "/api/payments/sync",
        json={
            "user_id": 1,
            "vouchers": [
                {
                    "tx_ref": "OFF-001",
                    "idempotency_key": "IDEM-OFF-001",
                    "payer_vpa": "chintu@pocketbank",
                    "payee_vpa": "babu.mart@pocketupi",
                    "amount": 250.0,
                    "mode": "OFFLINE_QR",
                    "device_fingerprint": fp,
                    "offline_counter": 1,
                    "nonce": nonce1,
                    "payload_hash": hash1,
                    "prev_hash": "GENESIS",
                    "signature_b64": sig1,
                    "created_offline_at": ts,
                }
            ],
        },
    )
    assert idem_replay.json()["results"][0]["sync_note"] == "Idempotent replay ignored"

    # Tampered amount (signature/hash mismatch) -> Reconciliation Required + FraudAlert
    nonce2 = uuid.uuid4().hex
    sync_tamper = client.post(
        "/api/payments/sync",
        json={
            "user_id": 1,
            "vouchers": [
                {
                    "tx_ref": "OFF-TAMPER",
                    "idempotency_key": "IDEM-OFF-TAMPER",
                    "payer_vpa": "chintu@pocketbank",
                    "payee_vpa": "babu.mart@pocketupi",
                    "amount": 499.0,
                    "mode": "OFFLINE_QR",
                    "device_fingerprint": fp,
                    "offline_counter": 2,
                    "nonce": nonce2,
                    "payload_hash": "deadbeef",
                    "prev_hash": hash1,
                    "signature_b64": sig1,
                    "created_offline_at": ts,
                }
            ],
        },
    )
    assert sync_tamper.json()["results"][0]["status"] == "Reconciliation Required"


def test_agent_cashin_dispute_and_settlement_batch(client):
    cashin = client.post(
        "/api/wallet/agent-cashin",
        json={"agent_mobile": "9876500001", "customer_mobile": "9876543210", "amount": 500.0, "agent_pin": "1112"},
    )
    assert cashin.status_code == 200
    assert cashin.json()["agent_commission"] == 2.5

    link = client.post(
        "/api/auth/bank-link",
        json={"user_id": 1, "sponsor_bank": "HDFC", "account_number": "501009874821", "ifsc_code": "HDFC0000240", "upi_pin": "1112"},
    )
    assert link.status_code == 200
    assert link.json()["status"] == "BANK_LINKED"

    disp = client.post(
        "/api/compliance/disputes",
        json={"user_id": 1, "tx_ref": "OFF-TAMPER", "category": "OFFLINE_MISMATCH", "description": "Flagged sync mismatch"},
    )
    assert disp.status_code == 200

    batch = client.post("/api/compliance/settle-batch")
    assert batch.status_code == 200
    assert batch.json()["status"] == "SETTLED_AT_RBI"

"""Online UPI, USSD *99# session gateway, beneficiary resolution, and offline batch sync engine."""

import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..config import OFFLINE_LIMITS
from ..crypto_utils import (
    canonical_offline_message,
    compute_payload_hash,
    get_server_public_key_pem,
    sign_server_payload,
    verify_ecdsa_signature,
    verify_pin,
)
from ..database import get_db
from ..ledger_service import calculate_mdr, post_double_entry, record_audit
from ..models import Account, Device, FraudAlert, Transaction, User
from ..schemas import OnlinePaymentRequest, SyncBatchRequest, UssdActionRequest

router = APIRouter(prefix="/api/payments", tags=["payments"])

# In-memory simulated telecom USSD session store (session_id -> state dict)
_USSD_SESSIONS: dict[str, dict] = {}


def _find_user_by_identifier(db: Session, identifier: str) -> User | None:
    clean = identifier.strip()
    return (
        db.query(User)
        .filter(or_(User.vpa == clean.lower(), User.mobile == clean))
        .first()
    )


def _get_acct(db: Session, user_id: int, acct_type: str) -> Account | None:
    return (
        db.query(Account)
        .filter(Account.user_id == user_id, Account.account_type == acct_type)
        .first()
    )


def _serialize_tx(tx: Transaction) -> dict:
    return {
        "id": tx.id,
        "tx_ref": tx.tx_ref,
        "idempotency_key": tx.idempotency_key,
        "payer_id": tx.payer_id,
        "payee_id": tx.payee_id,
        "payer_vpa": tx.payer_vpa,
        "payee_vpa": tx.payee_vpa,
        "payee_name": tx.payee_name,
        "amount": tx.amount,
        "fee_mdr": tx.fee_mdr,
        "mode": tx.mode,
        "status": tx.status,
        "npci_response_code": tx.npci_response_code,
        "offline_counter": tx.offline_counter,
        "nonce": tx.nonce,
        "payload_hash": tx.payload_hash,
        "prev_hash": tx.prev_hash,
        "server_receipt_sig": tx.server_receipt_sig,
        "note": tx.note,
        "created_offline_at": tx.created_offline_at.isoformat() if tx.created_offline_at else None,
        "synced_at": tx.synced_at.isoformat() if tx.synced_at else None,
        "settled_at": tx.settled_at.isoformat() if tx.settled_at else None,
        "created_at": tx.created_at.isoformat(),
    }


@router.get("/resolve")
def resolve_beneficiary(identifier: str, db: Session = Depends(get_db)):
    """Resolve a mobile number or UPI VPA to a verified beneficiary via simulated NPCI directory."""
    user = _find_user_by_identifier(db, identifier)
    if user:
        return {
            "found": True,
            "verified": True,
            "user_id": user.id,
            "full_name": user.full_name,
            "vpa": user.vpa,
            "mobile": user.mobile,
            "sponsor_bank": user.sponsor_bank,
            "role": user.role,
            "mdr_applicable_above_2000": user.role in ("merchant", "agent"),
        }
    # Allow realistic external UPI ID format simulation if valid VPA syntax
    if "@" in identifier and len(identifier) >= 5:
        return {
            "found": False,
            "verified": False,
            "user_id": None,
            "full_name": f"External ({identifier.split('@')[0].title()})",
            "vpa": identifier.lower(),
            "mobile": None,
            "sponsor_bank": "EXTERNAL",
            "role": "consumer",
            "mdr_applicable_above_2000": False,
        }
    raise HTTPException(status_code=404, detail="Beneficiary not found in NPCI/PocketUPI directory.")


def _execute_online_transfer(
    db: Session,
    payer: User,
    payee_identifier: str,
    amount: float,
    pin: str,
    note: str,
    mode: str,
    idempotency_key: str | None = None,
) -> dict:
    if payer.is_frozen:
        raise HTTPException(status_code=403, detail="Account frozen by compliance.")
    if not verify_pin(pin, payer.pin_hash, payer.pin_salt):
        raise HTTPException(status_code=401, detail="Invalid UPI/App PIN (NPCI Code: ZM).")

    if idempotency_key:
        existing = db.query(Transaction).filter(Transaction.idempotency_key == idempotency_key).first()
        if existing:
            return {"status": "IDEMPOTENT_REPLAY", "transaction": _serialize_tx(existing)}

    payee = _find_user_by_identifier(db, payee_identifier)
    if payee and payee.id == payer.id:
        raise HTTPException(status_code=400, detail="Cannot transfer to self.")

    payer_sav = _get_acct(db, payer.id, "SAVINGS")
    if not payer_sav or payer_sav.balance < amount:
        raise HTTPException(status_code=400, detail="Insufficient balance in bank account (Code: 51).")

    now = datetime.now(timezone.utc)
    tx_ref = f"PKT{uuid.uuid4().hex[:10].upper()}"
    idem = idempotency_key or f"ONL-{tx_ref}"

    payee_role = payee.role if payee else "consumer"
    fee_mdr = calculate_mdr(amount, payee_role)
    net_credit = round(amount - fee_mdr, 2)

    if payee:
        payee_sav = _get_acct(db, payee.id, "SAVINGS")
        payee_vpa = payee.vpa
        payee_name = payee.full_name
    else:
        # External UPI beneficiary settles into RBI Interbank Clearing Pool
        payee_sav = db.query(Account).filter(Account.account_number == "SYS-RBI-CLEARING").first()
        payee_vpa = payee_identifier.lower()
        payee_name = f"External ({payee_vpa.split('@')[0].title()})"

    post_double_entry(
        db,
        debit_account=payer_sav,
        credit_account=payee_sav,
        amount=net_credit,
        narration=f"{mode} payment to {payee_vpa}",
        reference_id=tx_ref,
    )
    if fee_mdr > 0:
        fee_acct = db.query(Account).filter(Account.account_number == "SYS-MDR-FEE").first()
        post_double_entry(
            db,
            debit_account=payer_sav,
            credit_account=fee_acct,
            amount=fee_mdr,
            narration=f"MDR 0.4% fee on {tx_ref}",
            reference_id=tx_ref,
        )

    receipt_sig = sign_server_payload(
        {"tx_ref": tx_ref, "payer": payer.vpa, "payee": payee_vpa, "amount": amount, "status": "Successful"}
    )
    tx = Transaction(
        tx_ref=tx_ref,
        idempotency_key=idem,
        payer_id=payer.id,
        payee_id=payee.id if payee else None,
        payer_vpa=payer.vpa,
        payee_vpa=payee_vpa,
        payee_name=payee_name,
        amount=round(amount, 2),
        fee_mdr=fee_mdr,
        mode=mode,
        status="Successful",
        npci_response_code="00",
        note=note,
        server_receipt_sig=receipt_sig,
        synced_at=now,
        settled_at=now,
    )
    db.add(tx)
    record_audit(
        db,
        actor=payer.vpa,
        action=f"{mode}_SETTLED",
        entity_type="TRANSACTION",
        entity_id=tx_ref,
        details={"payee": payee_vpa, "amount": amount, "mdr": fee_mdr},
    )
    db.commit()
    db.refresh(tx)

    rrn = f"6{now.strftime('%j%H')}{uuid.uuid4().int % 1_000_000:06d}"[:12]
    payee_bank = payee.sponsor_bank if payee else "EXTBANK"
    hops = [
        {
            "step": 1,
            "player": f"Payer ({payer.full_name})",
            "role": "End User & NPCI Common Library",
            "message": "ReqValAdd + Encrypted UPI PIN Block",
            "action": f"Entered ₹{amount:,.2f} & PIN inside hardware-encrypted NPCI CL keypad",
        },
        {
            "step": 2,
            "player": f"PocketUPI (TPAP) → {payer.sponsor_bank} (PSP)",
            "role": "Interface + Sponsor PSP Bank",
            "message": f"ReqPay (RRN {rrn})",
            "action": f"TPAP holds ₹0 deposits; routes signed instruction via licensed {payer.sponsor_bank} PSP",
        },
        {
            "step": 3,
            "player": "NPCI UPI Switch (Central Router)",
            "role": "Message Switch (Air Traffic Control)",
            "message": "VPA Mapper Lookup + Route ReqPay",
            "action": f"Resolved {payee_vpa} → {payee_bank} account; logged ₹{amount:,.2f} net obligation for RBI clearing",
        },
        {
            "step": 4,
            "player": f"{payer.sponsor_bank} (Remitter Bank CBS)",
            "role": "Payer's Core Banking System",
            "message": "HSM PIN Verify + Debit OK (Code 00)",
            "action": f"Verified PIN in HSM and debited ₹{amount:,.2f} from {payer.vpa} savings ledger",
        },
        {
            "step": 5,
            "player": f"{payee_bank} (Beneficiary / Acquirer Bank)",
            "role": "Payee's Core Banking System",
            "message": "Credit OK (RespPay 00)",
            "action": f"Credited ₹{net_credit:,.2f} (MDR ₹{fee_mdr:,.2f}) to beneficiary account",
        },
        {
            "step": 6,
            "player": f"{payee_name} (Payee / Merchant)",
            "role": "Receiver & Confirmation",
            "message": "RespTxnConfirmation + Soundbox",
            "action": f"Received instant confirmation for RRN {rrn} (Interbank cash settles later at RBI)",
        },
    ]
    return {"status": "SUCCESS", "rrn": rrn, "transaction": _serialize_tx(tx), "six_player_flow": hops}


@router.post("/online")
def pay_online(req: OnlinePaymentRequest, db: Session = Depends(get_db)):
    """Execute real-time simulated UPI payment through the 6-player NPCI switch flow."""
    payer = db.query(User).filter(User.id == req.payer_id).first()
    if not payer:
        raise HTTPException(status_code=404, detail="Payer not found.")
    return _execute_online_transfer(
        db=db,
        payer=payer,
        payee_identifier=req.payee_identifier,
        amount=req.amount,
        pin=req.pin,
        note=req.note,
        mode=req.mode,
        idempotency_key=req.idempotency_key,
    )


@router.post("/ussd")
def ussd_menu_session(req: UssdActionRequest, db: Session = Depends(get_db)):
    """Mode A: *99# NUUP-inspired cellular USSD menu state machine (no internet required)."""
    user = db.query(User).filter(User.mobile == req.mobile).first()
    if not user:
        return {
            "session_id": None,
            "ended": True,
            "screen": "CONNECTION PROBLEM OR INVALID MMI CODE.\nMobile number not registered on PocketUPI *99#.",
        }

    sid = req.session_id
    val = req.input_value.strip()

    if not sid or sid not in _USSD_SESSIONS or val == "*99#":
        sid = f"USSD-{uuid.uuid4().hex[:8].upper()}"
        _USSD_SESSIONS[sid] = {"step": "MAIN_MENU", "mobile": req.mobile}
        return {
            "session_id": sid,
            "ended": False,
            "step": "MAIN_MENU",
            "screen": (
                f"NPCI *99# NUUP • {user.sponsor_bank} ({user.vpa})\n"
                "1. Send Money\n"
                "2. Check Bank & Offline Balance\n"
                "3. Mini Statement (Last 3 Txns)\n"
                "0. Exit"
            ),
        }

    sess = _USSD_SESSIONS[sid]
    step = sess["step"]

    if val == "0":
        _USSD_SESSIONS.pop(sid, None)
        return {"session_id": sid, "ended": True, "step": "ENDED", "screen": "Thank you for using PocketUPI *99#."}

    if step == "MAIN_MENU":
        if val == "1":
            sess["step"] = "SEND_METHOD"
            return {
                "session_id": sid,
                "ended": False,
                "step": "SEND_METHOD",
                "screen": (
                    "Send Money via:\n"
                    "1. Mobile Number\n"
                    "2. UPI ID (VPA)\n"
                    "3. Bank Account + IFSC\n"
                    "0. Back / Exit"
                ),
            }
        if val == "2":
            sav = _get_acct(db, user.id, "SAVINGS")
            vlt = _get_acct(db, user.id, "OFFLINE_VAULT")
            _USSD_SESSIONS.pop(sid, None)
            return {
                "session_id": sid,
                "ended": True,
                "step": "ENDED",
                "screen": (
                    f"Bank Balance ({user.sponsor_bank}): ₹{sav.balance:,.2f}\n"
                    f"Offline Vault: ₹{vlt.balance:,.2f}\n"
                    f"VPA: {user.vpa}"
                ),
            }
        if val == "3":
            txns = (
                db.query(Transaction)
                .filter(or_(Transaction.payer_id == user.id, Transaction.payee_id == user.id))
                .order_by(Transaction.id.desc())
                .limit(3)
                .all()
            )
            lines = [f"{t.tx_ref[-6:]} | ₹{t.amount:.0f} | {t.status}" for t in txns] or ["No transactions yet."]
            _USSD_SESSIONS.pop(sid, None)
            return {"session_id": sid, "ended": True, "step": "ENDED", "screen": "Mini Statement:\n" + "\n".join(lines)}
        return {"session_id": sid, "ended": False, "step": "MAIN_MENU", "screen": "Invalid choice. Reply 1, 2, 3 or 0."}

    if step == "SEND_METHOD":
        if val == "1":
            sess["method"] = "MOBILE"
            sess["step"] = "ENTER_PAYEE"
            return {"session_id": sid, "ended": False, "step": "ENTER_PAYEE", "screen": "Enter 10-digit Beneficiary Mobile Number:"}
        if val == "2":
            sess["method"] = "UPI_ID"
            sess["step"] = "ENTER_PAYEE"
            return {"session_id": sid, "ended": False, "step": "ENTER_PAYEE", "screen": "Enter Beneficiary UPI ID (e.g. babu.mart@pocketupi):"}
        if val == "3":
            sess["method"] = "ACCOUNT_IFSC"
            sess["step"] = "ENTER_IFSC"
            return {"session_id": sid, "ended": False, "step": "ENTER_IFSC", "screen": "Enter Beneficiary Bank IFSC (e.g. SBIN0001234):"}
        return {"session_id": sid, "ended": False, "step": "SEND_METHOD", "screen": "Invalid choice. Reply 1 (Mobile), 2 (UPI ID), 3 (IFSC) or 0:"}

    if step == "ENTER_IFSC":
        sess["ifsc"] = val.upper()
        sess["step"] = "ENTER_ACCT_NO"
        return {"session_id": sid, "ended": False, "step": "ENTER_ACCT_NO", "screen": f"IFSC {sess['ifsc']} ok.\nEnter Beneficiary Account Number:"}

    if step == "ENTER_ACCT_NO":
        sess["payee"] = f"{val.strip()}@{sess.get('ifsc', 'BANK').lower()}.ifsc.npci"
        sess["payee_name"] = f"Acct ****{val.strip()[-4:]} ({sess.get('ifsc', '')})"
        sess["step"] = "ENTER_AMOUNT"
        return {"session_id": sid, "ended": False, "step": "ENTER_AMOUNT", "screen": f"Paying: {sess['payee_name']}\nEnter Amount (INR):"}

    if step == "ENTER_PAYEE":
        beneficiary = _find_user_by_identifier(db, val)
        if not beneficiary and "@" not in val:
            return {"session_id": sid, "ended": False, "step": "ENTER_PAYEE", "screen": "Beneficiary not found in NPCI Mapper. Enter valid Mobile or VPA:"}
        sess["payee"] = val
        sess["payee_name"] = beneficiary.full_name if beneficiary else val
        sess["step"] = "ENTER_AMOUNT"
        return {
            "session_id": sid,
            "ended": False,
            "step": "ENTER_AMOUNT",
            "screen": f"NPCI Verified: {sess['payee_name']}\nEnter Amount (INR):",
        }

    if step == "ENTER_AMOUNT":
        try:
            amt = float(val)
            if amt <= 0 or amt > 5000:
                raise ValueError()
        except ValueError:
            return {"session_id": sid, "ended": False, "screen": "Enter valid amount between ₹1 and ₹5,000:"}
        sess["amount"] = amt
        sess["step"] = "ENTER_PIN"
        return {
            "session_id": sid,
            "ended": False,
            "screen": f"Confirm ₹{amt:.2f} to {sess['payee_name']}\nEnter 4-digit UPI PIN:",
        }

    if step == "ENTER_PIN":
        _USSD_SESSIONS.pop(sid, None)
        try:
            res = _execute_online_transfer(
                db=db,
                payer=user,
                payee_identifier=sess["payee"],
                amount=sess["amount"],
                pin=val,
                note="Via *99# USSD Cellular Gateway",
                mode="USSD_99",
            )
            tx = res["transaction"]
            return {
                "session_id": sid,
                "ended": True,
                "transaction": tx,
                "screen": (
                    f"Payment Successful!\n"
                    f"Ref: {tx['tx_ref']}\n"
                    f"Paid ₹{tx['amount']:.2f} to {tx['payee_name']}\n"
                    f"Routed via {user.sponsor_bank} & NPCI *99#."
                ),
            }
        except HTTPException as exc:
            return {"session_id": sid, "ended": True, "screen": f"Transaction Failed: {exc.detail}"}

    _USSD_SESSIONS.pop(sid, None)
    return {"session_id": sid, "ended": True, "screen": "Session expired."}


@router.post("/sync")
def sync_offline_batch(req: SyncBatchRequest, db: Session = Depends(get_db)):
    """Synchronize locally recorded offline vouchers & queued UPI instructions with full crypto & replay checks."""
    user = db.query(User).filter(User.id == req.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    now = datetime.now(timezone.utc)
    results = []

    # Process in deterministic counter order if available
    ordered = sorted(req.vouchers, key=lambda item: (item.offline_counter or 0, item.created_offline_at))

    for v in ordered:
        # 1. Idempotency check
        dup_idem = db.query(Transaction).filter(Transaction.idempotency_key == v.idempotency_key).first()
        if dup_idem:
            results.append({"tx_ref": v.tx_ref, "status": dup_idem.status, "sync_note": "Idempotent replay ignored"})
            continue

        # 2. Nonce replay check across different tx_ref
        dup_nonce = db.query(Transaction).filter(Transaction.nonce == v.nonce).first()
        if dup_nonce:
            db.add(
                FraudAlert(
                    user_id=user.id,
                    tx_ref=v.tx_ref,
                    severity="CRITICAL",
                    rule_code="NONCE_REPLAY_DETECTED",
                    description=f"Duplicate offline nonce {v.nonce} replayed against tx {dup_nonce.tx_ref}.",
                )
            )
            rec = Transaction(
                tx_ref=v.tx_ref,
                idempotency_key=v.idempotency_key,
                payer_id=user.id,
                payer_vpa=v.payer_vpa,
                payee_vpa=v.payee_vpa,
                payee_name=v.payee_name,
                amount=round(v.amount, 2),
                mode=v.mode,
                status="Reconciliation Required",
                npci_response_code="XC",
                nonce=f"REPLAY-{uuid.uuid4().hex[:8]}",
                note="Flagged: duplicate nonce replay",
                synced_at=now,
            )
            db.add(rec)
            db.commit()
            results.append({"tx_ref": v.tx_ref, "status": "Reconciliation Required", "sync_note": "Replay detected"})
            continue

        payee = _find_user_by_identifier(db, v.payee_vpa)

        if v.mode == "OFFLINE_QR":
            dev = db.query(Device).filter(Device.device_fingerprint == v.device_fingerprint).first()
            payer_vault = _get_acct(db, user.id, "OFFLINE_VAULT")
            escrow = db.query(Account).filter(Account.account_number == "SYS-ESCROW-POOL").first()
            per_txn_limit = OFFLINE_LIMITS[user.tier]["per_txn_limit"]

            failure_reason = None
            rule_code = None

            if not dev or dev.user_id != user.id:
                failure_reason, rule_code = "Unregistered or mismatched device key", "DEVICE_MISMATCH"
            elif dev.is_rooted or dev.integrity_status == "REVOKED":
                failure_reason, rule_code = "Device integrity compromised/revoked", "DEVICE_COMPROMISED"
            elif v.offline_counter is None or v.offline_counter <= dev.last_counter:
                failure_reason = f"Monotonic counter rollback/reuse (got {v.offline_counter}, expected > {dev.last_counter})"
                rule_code = "COUNTER_ROLLBACK"
            elif (v.prev_hash or "") != dev.last_ledger_hash:
                failure_reason = f"SHA-256 hash chain broken (expected prev_hash {dev.last_ledger_hash[:10]}...)"
                rule_code = "HASH_CHAIN_BROKEN"
            else:
                canonical_msg = canonical_offline_message(
                    prev_hash=v.prev_hash or "",
                    payer_vpa=v.payer_vpa,
                    payee_vpa=v.payee_vpa,
                    amount=v.amount,
                    counter=v.offline_counter,
                    nonce=v.nonce,
                    created_offline_at=v.created_offline_at,
                )
                expected_hash = compute_payload_hash(canonical_msg)
                if v.payload_hash != expected_hash:
                    failure_reason, rule_code = "Payload hash mismatch (tampered record)", "PAYLOAD_TAMPERED"
                elif not v.signature_b64 or not verify_ecdsa_signature(dev.public_key_spki, canonical_msg, v.signature_b64):
                    failure_reason, rule_code = "Invalid ECDSA device signature", "INVALID_SIGNATURE"
                elif v.amount > per_txn_limit:
                    failure_reason, rule_code = f"Exceeds RBI offline limit ₹{per_txn_limit}", "RBI_LIMIT_EXCEEDED"
                elif not payer_vault or payer_vault.balance < v.amount:
                    failure_reason, rule_code = "Insufficient provisioned offline vault balance", "VAULT_OVERDRAFT"

            if failure_reason:
                db.add(
                    FraudAlert(
                        user_id=user.id,
                        device_id=dev.id if dev else None,
                        tx_ref=v.tx_ref,
                        severity="HIGH",
                        rule_code=rule_code or "RECON_REQUIRED",
                        description=failure_reason,
                    )
                )
                rec = Transaction(
                    tx_ref=v.tx_ref,
                    idempotency_key=v.idempotency_key,
                    payer_id=user.id,
                    payee_id=payee.id if payee else None,
                    payer_vpa=v.payer_vpa,
                    payee_vpa=v.payee_vpa,
                    payee_name=payee.full_name if payee else v.payee_name,
                    amount=round(v.amount, 2),
                    mode="OFFLINE_QR",
                    status="Reconciliation Required",
                    npci_response_code="XC",
                    device_fingerprint=v.device_fingerprint,
                    offline_counter=v.offline_counter,
                    nonce=v.nonce,
                    payload_hash=v.payload_hash,
                    prev_hash=v.prev_hash,
                    signature_b64=v.signature_b64,
                    note=f"{v.note} | {failure_reason}".strip(" |"),
                    created_offline_at=datetime.fromisoformat(v.created_offline_at.replace("Z", "+00:00")),
                    synced_at=now,
                )
                db.add(rec)
                record_audit(db, user.vpa, "OFFLINE_RECON_REQUIRED", "TRANSACTION", v.tx_ref, {"reason": failure_reason})
                db.commit()
                results.append({"tx_ref": v.tx_ref, "status": "Reconciliation Required", "sync_note": failure_reason})
                continue

            # Valid offline voucher: Settle Escrow Pool -> Payee Savings & decrement Payer Vault
            payee_acct = (
                _get_acct(db, payee.id, "SAVINGS")
                if payee
                else db.query(Account).filter(Account.account_number == "SYS-RBI-CLEARING").first()
            )
            fee_mdr = calculate_mdr(v.amount, payee.role if payee else "consumer")
            net_credit = round(v.amount - fee_mdr, 2)

            post_double_entry(
                db,
                debit_account=escrow,
                credit_account=payee_acct,
                amount=net_credit,
                narration=f"Offline QR settlement {v.tx_ref} from {user.vpa}",
                reference_id=v.tx_ref,
            )
            payer_vault.balance = round(payer_vault.balance - v.amount, 2)
            dev.last_counter = v.offline_counter
            dev.last_ledger_hash = v.payload_hash

            receipt_sig = sign_server_payload({"tx_ref": v.tx_ref, "amount": v.amount, "status": "Successful"})
            rec = Transaction(
                tx_ref=v.tx_ref,
                idempotency_key=v.idempotency_key,
                payer_id=user.id,
                payee_id=payee.id if payee else None,
                payer_vpa=v.payer_vpa,
                payee_vpa=payee.vpa if payee else v.payee_vpa,
                payee_name=payee.full_name if payee else v.payee_name,
                amount=round(v.amount, 2),
                fee_mdr=fee_mdr,
                mode="OFFLINE_QR",
                status="Successful",
                npci_response_code="00",
                device_fingerprint=v.device_fingerprint,
                offline_counter=v.offline_counter,
                nonce=v.nonce,
                payload_hash=v.payload_hash,
                prev_hash=v.prev_hash,
                signature_b64=v.signature_b64,
                server_receipt_sig=receipt_sig,
                note=v.note,
                created_offline_at=datetime.fromisoformat(v.created_offline_at.replace("Z", "+00:00")),
                synced_at=now,
                settled_at=now,
            )
            db.add(rec)
            record_audit(db, user.vpa, "OFFLINE_QR_SETTLED", "TRANSACTION", v.tx_ref, {"counter": v.offline_counter})
            db.commit()
            results.append({"tx_ref": v.tx_ref, "status": "Successful", "sync_note": "Crypto & hash-chain verified"})

        else:
            # QUEUED_UPI: remote instruction created while offline, executed now against Savings
            payer_sav = _get_acct(db, user.id, "SAVINGS")
            if not payer_sav or payer_sav.balance < v.amount:
                rec = Transaction(
                    tx_ref=v.tx_ref,
                    idempotency_key=v.idempotency_key,
                    payer_id=user.id,
                    payee_id=payee.id if payee else None,
                    payer_vpa=v.payer_vpa,
                    payee_vpa=v.payee_vpa,
                    payee_name=payee.full_name if payee else v.payee_name,
                    amount=round(v.amount, 2),
                    mode="QUEUED_UPI",
                    status="Failed",
                    npci_response_code="51",
                    nonce=v.nonce,
                    note=f"{v.note} | Insufficient savings balance on sync".strip(" |"),
                    created_offline_at=datetime.fromisoformat(v.created_offline_at.replace("Z", "+00:00")),
                    synced_at=now,
                )
                db.add(rec)
                db.commit()
                results.append({"tx_ref": v.tx_ref, "status": "Failed", "sync_note": "Insufficient savings balance"})
                continue

            payee_acct = (
                _get_acct(db, payee.id, "SAVINGS")
                if payee
                else db.query(Account).filter(Account.account_number == "SYS-RBI-CLEARING").first()
            )
            fee_mdr = calculate_mdr(v.amount, payee.role if payee else "consumer")
            net_credit = round(v.amount - fee_mdr, 2)
            post_double_entry(
                db,
                debit_account=payer_sav,
                credit_account=payee_acct,
                amount=net_credit,
                narration=f"Queued UPI execution {v.tx_ref}",
                reference_id=v.tx_ref,
            )
            if fee_mdr > 0:
                fee_acct = db.query(Account).filter(Account.account_number == "SYS-MDR-FEE").first()
                post_double_entry(db, payer_sav, fee_acct, fee_mdr, f"MDR on {v.tx_ref}", v.tx_ref)

            rec = Transaction(
                tx_ref=v.tx_ref,
                idempotency_key=v.idempotency_key,
                payer_id=user.id,
                payee_id=payee.id if payee else None,
                payer_vpa=v.payer_vpa,
                payee_vpa=payee.vpa if payee else v.payee_vpa,
                payee_name=payee.full_name if payee else v.payee_name,
                amount=round(v.amount, 2),
                fee_mdr=fee_mdr,
                mode="QUEUED_UPI",
                status="Successful",
                npci_response_code="00",
                nonce=v.nonce,
                server_receipt_sig=sign_server_payload({"tx_ref": v.tx_ref, "amount": v.amount, "status": "Successful"}),
                note=v.note,
                created_offline_at=datetime.fromisoformat(v.created_offline_at.replace("Z", "+00:00")),
                synced_at=now,
                settled_at=now,
            )
            db.add(rec)
            db.commit()
            results.append({"tx_ref": v.tx_ref, "status": "Successful", "sync_note": "Queued UPI executed via switch"})

    return {"synced_count": len(results), "results": results}


@router.post("/claim-received")
def claim_received_offline_vouchers(payload: dict, db: Session = Depends(get_db)):
    """Receiver claims locally verified offline Bearer/QR vouchers when back online, crediting their Savings."""
    receiver_id = payload.get("receiver_id")
    receiver = db.query(User).filter(User.id == receiver_id).first()
    if not receiver:
        raise HTTPException(status_code=404, detail="Receiver not found.")

    now = datetime.now(timezone.utc)
    claimed = []
    escrow = db.query(Account).filter(Account.account_number == "SYS-ESCROW-POOL").first()
    rec_acct = _get_acct(db, receiver.id, "SAVINGS")

    for r in payload.get("receipts", []):
        tx_ref = r.get("tx_ref")
        amt = float(r.get("amount", 0))
        if not tx_ref or amt <= 0:
            continue
        existing = db.query(Transaction).filter(Transaction.tx_ref == tx_ref).first()
        if existing:
            if existing.payee_id is None and existing.payee_vpa == "ANY_BEARER" and rec_acct:
                existing.payee_id = receiver.id
                existing.payee_vpa = receiver.vpa
                existing.payee_name = receiver.full_name
                if escrow and escrow.balance >= amt:
                    post_double_entry(db, escrow, rec_acct, amt, f"Claimed bearer offline QR {tx_ref}", tx_ref)
                db.commit()
            claimed.append({"tx_ref": tx_ref, "status": "Credited", "amount": amt})
            continue

        payer = _find_user_by_identifier(db, r.get("payer_vpa", ""))
        if payer:
            payer_vault = _get_acct(db, payer.id, "OFFLINE_VAULT")
            if payer_vault and payer_vault.balance >= amt:
                payer_vault.balance = round(payer_vault.balance - amt, 2)
        if escrow and rec_acct and escrow.balance >= amt:
            post_double_entry(db, escrow, rec_acct, amt, f"Claimed offline QR {tx_ref}", tx_ref)

        db.add(
            Transaction(
                tx_ref=tx_ref,
                idempotency_key=f"CLAIM-{tx_ref}",
                payer_id=payer.id if payer else None,
                payee_id=receiver.id,
                payer_vpa=r.get("payer_vpa", "offline@payer"),
                payee_vpa=receiver.vpa,
                payee_name=receiver.full_name,
                amount=round(amt, 2),
                fee_mdr=0.0,
                mode="OFFLINE_QR",
                status="Successful",
                npci_response_code="00",
                nonce=r.get("nonce"),
                note=r.get("note", "Offline Bearer QR Claimed"),
                synced_at=now,
                settled_at=now,
            )
        )
        db.commit()
        claimed.append({"tx_ref": tx_ref, "status": "Credited", "amount": amt})

    return {"credited_count": len(claimed), "claimed": claimed}


@router.get("/history/{user_id}")
def get_transaction_history(
    user_id: int,
    status: str | None = None,
    mode: str | None = None,
    db: Session = Depends(get_db),
):
    """Fetch user's transaction history (both sent and received)."""
    query = db.query(Transaction).filter(or_(Transaction.payer_id == user_id, Transaction.payee_id == user_id))
    if status:
        query = query.filter(Transaction.status == status)
    if mode:
        query = query.filter(Transaction.mode == mode)
    rows = query.order_by(Transaction.id.desc()).limit(100).all()
    return [_serialize_tx(t) for t in rows]


@router.get("/receipt/{tx_ref}")
def get_signed_receipt(tx_ref: str, db: Session = Depends(get_db)):
    """Return full verifiable transaction receipt with server public key."""
    tx = db.query(Transaction).filter(Transaction.tx_ref == tx_ref).first()
    if not tx:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    return {
        "transaction": _serialize_tx(tx),
        "server_public_key_pem": get_server_public_key_pem(),
    }

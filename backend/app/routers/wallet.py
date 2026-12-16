"""Wallet balances, RBI-capped offline vault provisioning, Kirana Agent cash-in, and double-entry ledger."""

import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import AGENT_CASHIN_COMMISSION_RATE, OFFLINE_LIMITS
from ..crypto_utils import sign_server_payload, verify_pin
from ..database import get_db
from ..ledger_service import post_double_entry, record_audit
from ..models import Account, Device, LedgerEntry, Transaction, User
from ..schemas import AgentCashInRequest, VaultProvisionRequest

router = APIRouter(prefix="/api/wallet", tags=["wallet"])


def _get_user_account(db: Session, user_id: int, account_type: str) -> Account | None:
    return (
        db.query(Account)
        .filter(Account.user_id == user_id, Account.account_type == account_type)
        .first()
    )


@router.get("/{user_id}")
def get_wallet_summary(user_id: int, db: Session = Depends(get_db)):
    """Return full balance breakdown: savings, offline vault, pending reserved, spendable, and limits."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    savings = _get_user_account(db, user_id, "SAVINGS")
    vault = _get_user_account(db, user_id, "OFFLINE_VAULT")
    agent_float = _get_user_account(db, user_id, "AGENT_FLOAT")
    limits = OFFLINE_LIMITS[user.tier]

    pending_txns = (
        db.query(Transaction)
        .filter(
            Transaction.payer_id == user_id,
            Transaction.status.in_(["Recorded Offline", "Pending Synchronisation", "Processing"]),
        )
        .all()
    )
    pending_reserved = round(sum(t.amount for t in pending_txns), 2)
    savings_bal = round(savings.balance if savings else 0.0, 2)
    vault_bal = round(vault.balance if vault else 0.0, 2)
    total_account_balance = round(savings_bal + vault_bal, 2)
    spendable_online = round(max(0.0, savings_bal - (savings.reserved_pending if savings else 0.0)), 2)

    return {
        "user_id": user.id,
        "vpa": user.vpa,
        "sponsor_bank": user.sponsor_bank,
        "tier": user.tier,
        "limits": limits,
        "balances": {
            "total_account_balance": total_account_balance,
            "savings_balance": savings_bal,
            "offline_vault_balance": vault_bal,
            "pending_reserved": pending_reserved,
            "spendable_online": spendable_online,
            "agent_float_balance": round(agent_float.balance, 2) if agent_float else 0.0,
        },
        "accounts": [
            {
                "account_number": a.account_number,
                "account_type": a.account_type,
                "bank_code": a.bank_code,
                "balance": round(a.balance, 2),
            }
            for a in db.query(Account).filter(Account.user_id == user_id).all()
        ],
    }


@router.post("/provision-offline")
def provision_offline_vault(req: VaultProvisionRequest, db: Session = Depends(get_db)):
    """Provision funds from user's Savings Account into Offline Vault (backed by PocketUPI Escrow Pool)."""
    user = db.query(User).filter(User.id == req.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    if user.is_frozen:
        raise HTTPException(status_code=403, detail="Account frozen by compliance.")
    if user.kyc_status != "EKYC_VERIFIED":
        raise HTTPException(status_code=403, detail="e-KYC required before offline provisioning.")
    if not verify_pin(req.pin, user.pin_hash, user.pin_salt):
        raise HTTPException(status_code=401, detail="Invalid PIN.")

    flagged_dev = (
        db.query(Device)
        .filter(Device.user_id == user.id, Device.is_rooted == True)
        .first()
    )
    if flagged_dev:
        raise HTTPException(
            status_code=403,
            detail="Device integrity check failed (rooted device). Offline provisioning blocked.",
        )

    savings = _get_user_account(db, user.id, "SAVINGS")
    vault = _get_user_account(db, user.id, "OFFLINE_VAULT")
    escrow = db.query(Account).filter(Account.account_number == "SYS-ESCROW-POOL").first()
    if not savings or not vault or not escrow:
        raise HTTPException(status_code=500, detail="Ledger accounts missing.")

    cap = OFFLINE_LIMITS[user.tier]["vault_cap"]
    if round(vault.balance + req.amount, 2) > cap:
        raise HTTPException(
            status_code=400,
            detail=f"Exceeds RBI offline vault cap of ₹{cap:,.0f} for {user.tier} tier.",
        )
    if savings.balance < req.amount:
        raise HTTPException(status_code=400, detail="Insufficient Savings Account balance.")

    tx_ref = f"VLT{uuid.uuid4().hex[:10].upper()}"
    now = datetime.now(timezone.utc)

    # Double-entry: User Savings -> Central Escrow Pool; mirror credit on User's Offline Vault tracking
    post_double_entry(
        db,
        debit_account=savings,
        credit_account=escrow,
        amount=req.amount,
        narration=f"Offline Vault Provisioning for {user.vpa}",
        reference_id=tx_ref,
    )
    vault.balance = round(vault.balance + req.amount, 2)

    sig = sign_server_payload({"tx_ref": tx_ref, "user_id": user.id, "amount": req.amount})
    db.add(
        Transaction(
            tx_ref=tx_ref,
            idempotency_key=f"PROV-{tx_ref}",
            payer_id=user.id,
            payee_id=user.id,
            payer_vpa=user.vpa,
            payee_vpa=f"vault:{user.vpa}",
            payee_name="PocketUPI Offline Vault",
            amount=round(req.amount, 2),
            fee_mdr=0.0,
            mode="VAULT_LOAD",
            status="Successful",
            npci_response_code="00",
            note=f"Provisioned ₹{req.amount:.2f} to offline vault",
            server_receipt_sig=sig,
            synced_at=now,
            settled_at=now,
        )
    )
    record_audit(
        db,
        actor=user.vpa,
        action="OFFLINE_VAULT_PROVISIONED",
        entity_type="ACCOUNT",
        entity_id=vault.account_number,
        details={"amount": req.amount, "new_vault_balance": vault.balance},
    )
    db.commit()
    return {
        "status": "PROVISIONED",
        "tx_ref": tx_ref,
        "new_savings_balance": savings.balance,
        "new_offline_vault_balance": vault.balance,
    }


@router.post("/agent-cashin")
def kirana_agent_cash_in(req: AgentCashInRequest, db: Session = Depends(get_db)):
    """M-Pesa inspired Cash-In: local Kirana Agent accepts physical cash & credits customer's Savings/Vault."""
    agent = db.query(User).filter(User.mobile == req.agent_mobile).first()
    customer = db.query(User).filter(User.mobile == req.customer_mobile).first()
    if not agent or agent.role != "agent":
        raise HTTPException(status_code=403, detail="Authorized Kirana Agent account required.")
    if not customer:
        raise HTTPException(status_code=404, detail="Customer mobile not registered.")
    if not verify_pin(req.agent_pin, agent.pin_hash, agent.pin_salt):
        raise HTTPException(status_code=401, detail="Invalid Agent PIN.")

    agent_float = _get_user_account(db, agent.id, "AGENT_FLOAT")
    cust_savings = _get_user_account(db, customer.id, "SAVINGS")
    if not agent_float or not cust_savings:
        raise HTTPException(status_code=500, detail="Agent float or customer account missing.")
    if agent_float.balance < req.amount:
        raise HTTPException(status_code=400, detail="Insufficient Agent Float balance.")

    tx_ref = f"AGT{uuid.uuid4().hex[:10].upper()}"
    commission = round(req.amount * AGENT_CASHIN_COMMISSION_RATE, 2)
    now = datetime.now(timezone.utc)

    post_double_entry(
        db,
        debit_account=agent_float,
        credit_account=cust_savings,
        amount=req.amount,
        narration=f"Kirana Agent Cash-In by {agent.full_name} to {customer.vpa}",
        reference_id=tx_ref,
    )
    db.add(
        Transaction(
            tx_ref=tx_ref,
            idempotency_key=f"CASHIN-{tx_ref}",
            payer_id=agent.id,
            payee_id=customer.id,
            payer_vpa=agent.vpa,
            payee_vpa=customer.vpa,
            payee_name=customer.full_name,
            amount=round(req.amount, 2),
            fee_mdr=commission,
            mode="AGENT_CASHIN",
            status="Successful",
            npci_response_code="00",
            note=f"Cash-In via {agent.full_name} (Commission ₹{commission:.2f})",
            server_receipt_sig=sign_server_payload({"tx_ref": tx_ref, "amount": req.amount}),
            synced_at=now,
            settled_at=now,
        )
    )
    record_audit(
        db,
        actor=agent.vpa,
        action="AGENT_CASH_IN",
        entity_type="TRANSACTION",
        entity_id=tx_ref,
        details={"customer": customer.vpa, "amount": req.amount, "commission": commission},
    )
    db.commit()
    return {
        "status": "CASHIN_SUCCESS",
        "tx_ref": tx_ref,
        "customer_vpa": customer.vpa,
        "credited_amount": req.amount,
        "agent_commission": commission,
        "agent_float_remaining": agent_float.balance,
    }


@router.get("/{user_id}/ledger")
def get_user_ledger(user_id: int, db: Session = Depends(get_db)):
    """Return immutable double-entry ledger entries for all accounts owned by the user."""
    accounts = db.query(Account).filter(Account.user_id == user_id).all()
    if not accounts:
        raise HTTPException(status_code=404, detail="Accounts not found.")
    acct_map = {a.id: a for a in accounts}
    entries = (
        db.query(LedgerEntry)
        .filter(LedgerEntry.account_id.in_(list(acct_map.keys())))
        .order_by(LedgerEntry.id.desc())
        .limit(50)
        .all()
    )
    return [
        {
            "id": e.id,
            "entry_group_id": e.entry_group_id,
            "account_number": acct_map[e.account_id].account_number,
            "account_type": acct_map[e.account_id].account_type,
            "entry_type": e.entry_type,
            "amount": e.amount,
            "balance_after": e.balance_after,
            "narration": e.narration,
            "reference_id": e.reference_id,
            "created_at": e.created_at.isoformat(),
        }
        for e in entries
    ]

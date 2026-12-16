"""Double-entry core banking ledger and MDR fee computation services."""

import json
import uuid
from sqlalchemy.orm import Session

from .config import MDR_CAP, MDR_EXEMPT_THRESHOLD, MDR_RATE
from .models import Account, AuditLog, LedgerEntry


def calculate_mdr(amount: float, payee_role: str) -> float:
    """Compute illustrative NPCI/Paytm MDR: zero for P2P and small txns <= ₹2,000."""
    if payee_role not in ("merchant", "agent") or amount <= MDR_EXEMPT_THRESHOLD:
        return 0.0
    return round(min(amount * MDR_RATE, MDR_CAP), 2)


def post_double_entry(
    db: Session,
    debit_account: Account,
    credit_account: Account,
    amount: float,
    narration: str,
    reference_id: str,
    allow_negative_system: bool = False,
) -> str:
    """Atomically debit one account and credit another with balanced ledger entries."""
    if amount <= 0:
        raise ValueError("Transfer amount must be positive")
    if not allow_negative_system and debit_account.balance < amount:
        raise ValueError(f"Insufficient balance in {debit_account.account_number}")

    group_id = f"JE-{uuid.uuid4().hex[:12].upper()}"
    debit_account.balance = round(debit_account.balance - amount, 2)
    credit_account.balance = round(credit_account.balance + amount, 2)

    db.add(
        LedgerEntry(
            entry_group_id=group_id,
            account_id=debit_account.id,
            entry_type="DEBIT",
            amount=round(amount, 2),
            balance_after=debit_account.balance,
            narration=narration,
            reference_id=reference_id,
        )
    )
    db.add(
        LedgerEntry(
            entry_group_id=group_id,
            account_id=credit_account.id,
            entry_type="CREDIT",
            amount=round(amount, 2),
            balance_after=credit_account.balance,
            narration=narration,
            reference_id=reference_id,
        )
    )
    return group_id


def record_audit(
    db: Session,
    actor: str,
    action: str,
    entity_type: str,
    entity_id: str,
    details: dict | None = None,
) -> None:
    """Append an immutable regulatory audit log entry."""
    db.add(
        AuditLog(
            actor=actor,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details_json=json.dumps(details or {}),
        )
    )

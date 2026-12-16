"""Bank Switch Monitor, Interbank Net Settlement, Aging Buckets, Fraud Alerts, and SRO-FT Disputes."""

import json
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..ledger_service import record_audit
from ..models import Account, AuditLog, Dispute, FraudAlert, SettlementBatch, Transaction, User
from ..schemas import DisputeCreateRequest, DisputeResolveRequest

router = APIRouter(prefix="/api/compliance", tags=["compliance"])


@router.get("/dashboard")
def get_compliance_dashboard(db: Session = Depends(get_db)):
    """Live Bank/NPCI Switch & RBI SRO-FT monitoring metrics."""
    now = datetime.now(timezone.utc)
    escrow = db.query(Account).filter(Account.account_number == "SYS-ESCROW-POOL").first()
    vaults = db.query(Account).filter(Account.account_type == "OFFLINE_VAULT").all()
    total_vault_liability = round(sum(v.balance for v in vaults), 2)
    escrow_bal = round(escrow.balance if escrow else 0.0, 2)
    coverage_ratio = round((escrow_bal / total_vault_liability * 100.0), 2) if total_vault_liability > 0 else 100.0

    all_txns = db.query(Transaction).order_by(Transaction.id.desc()).all()
    offline_txns = [t for t in all_txns if t.mode == "OFFLINE_QR"]
    total_volume = round(sum(t.amount for t in all_txns if t.status == "Successful"), 2)
    avg_ticket = round(total_volume / max(1, len([t for t in all_txns if t.status == "Successful"])), 2)

    # Interbank net positions across sponsor banks
    user_bank_map = {u.id: u.sponsor_bank for u in db.query(User).all()}
    net_positions: dict[str, float] = {"HDFC": 0.0, "SBI": 0.0, "ICICI": 0.0, "AXIS": 0.0, "POCKETBANK": 0.0}
    for t in all_txns:
        if t.status != "Successful" or t.mode == "VAULT_LOAD":
            continue
        p_bank = user_bank_map.get(t.payer_id, "POCKETBANK")
        r_bank = user_bank_map.get(t.payee_id, "RBI_EXTERNAL")
        if p_bank != r_bank:
            net_positions[p_bank] = round(net_positions.get(p_bank, 0.0) - t.amount, 2)
            net_positions[r_bank] = round(net_positions.get(r_bank, 0.0) + t.amount, 2)

    # Aging buckets for non-finalized / Reconciliation Required / Pending transactions
    aging_buckets = {"0_24h": 0, "1_3d": 0, "3_7d": 0, "7d_plus": 0}
    for t in all_txns:
        if t.status in ("Recorded Offline", "Pending Synchronisation", "Processing", "Reconciliation Required"):
            ref_dt = t.created_offline_at or t.created_at
            if ref_dt.tzinfo is None:
                ref_dt = ref_dt.replace(tzinfo=timezone.utc)
            hours = (now - ref_dt).total_seconds() / 3600.0
            if hours <= 24:
                aging_buckets["0_24h"] += 1
            elif hours <= 72:
                aging_buckets["1_3d"] += 1
            elif hours <= 168:
                aging_buckets["3_7d"] += 1
            else:
                aging_buckets["7d_plus"] += 1

    alerts = db.query(FraudAlert).order_by(FraudAlert.id.desc()).limit(30).all()
    disputes = db.query(Dispute).order_by(Dispute.id.desc()).limit(30).all()
    batches = db.query(SettlementBatch).order_by(SettlementBatch.id.desc()).limit(10).all()
    audits = db.query(AuditLog).order_by(AuditLog.id.desc()).limit(30).all()

    return {
        "metrics": {
            "escrow_pool_balance": escrow_bal,
            "total_offline_vault_liability": total_vault_liability,
            "escrow_coverage_pct": coverage_ratio,
            "total_settled_volume": total_volume,
            "total_transactions": len(all_txns),
            "offline_share_pct": round(len(offline_txns) / max(1, len(all_txns)) * 100.0, 1),
            "average_ticket_size": avg_ticket,
            "open_fraud_alerts": len([a for a in alerts if not a.resolved]),
            "open_disputes": len([d for d in disputes if d.status != "RESOLVED"]),
        },
        "interbank_net_positions": net_positions,
        "aging_buckets": aging_buckets,
        "fraud_alerts": [
            {
                "id": a.id,
                "tx_ref": a.tx_ref,
                "severity": a.severity,
                "rule_code": a.rule_code,
                "description": a.description,
                "resolved": a.resolved,
                "created_at": a.created_at.isoformat(),
            }
            for a in alerts
        ],
        "disputes": [
            {
                "ticket_ref": d.ticket_ref,
                "user_id": d.user_id,
                "tx_ref": d.tx_ref,
                "category": d.category,
                "description": d.description,
                "status": d.status,
                "resolution_note": d.resolution_note,
                "created_at": d.created_at.isoformat(),
            }
            for d in disputes
        ],
        "settlement_batches": [
            {
                "batch_ref": b.batch_ref,
                "bank_positions": json.loads(b.bank_positions_json),
                "total_volume": b.total_volume,
                "txn_count": b.txn_count,
                "created_at": b.created_at.isoformat(),
            }
            for b in batches
        ],
        "recent_transactions": [
            {
                "tx_ref": t.tx_ref,
                "payer_vpa": t.payer_vpa,
                "payee_vpa": t.payee_vpa,
                "amount": t.amount,
                "mode": t.mode,
                "status": t.status,
                "npci_response_code": t.npci_response_code,
                "created_at": t.created_at.isoformat(),
            }
            for t in all_txns[:20]
        ],
        "audit_logs": [
            {
                "id": l.id,
                "actor": l.actor,
                "action": l.action,
                "entity_type": l.entity_type,
                "entity_id": l.entity_id,
                "details": json.loads(l.details_json),
                "created_at": l.created_at.isoformat(),
            }
            for l in audits
        ],
    }


@router.post("/settle-batch")
def trigger_interbank_settlement(db: Session = Depends(get_db)):
    """Simulate NPCI end-of-window interbank net clearing through RBI accounts."""
    dash = get_compliance_dashboard(db)
    batch_ref = f"RBI-NET-{uuid.uuid4().hex[:8].upper()}"
    batch = SettlementBatch(
        batch_ref=batch_ref,
        bank_positions_json=json.dumps(dash["interbank_net_positions"]),
        total_volume=dash["metrics"]["total_settled_volume"],
        txn_count=dash["metrics"]["total_transactions"],
    )
    db.add(batch)
    record_audit(
        db,
        actor="NPCI_SETTLEMENT_ENGINE",
        action="INTERBANK_NET_SETTLEMENT",
        entity_type="BATCH",
        entity_id=batch_ref,
        details=dash["interbank_net_positions"],
    )
    db.commit()
    return {"status": "SETTLED_AT_RBI", "batch_ref": batch_ref, "positions": dash["interbank_net_positions"]}


@router.post("/disputes")
def create_dispute(req: DisputeCreateRequest, db: Session = Depends(get_db)):
    """SRO-FT User Harm & Grievance Redressal submission."""
    ticket_ref = f"SRO-{uuid.uuid4().hex[:8].upper()}"
    dispute = Dispute(
        ticket_ref=ticket_ref,
        user_id=req.user_id,
        tx_ref=req.tx_ref,
        category=req.category,
        description=req.description,
        status="OPEN",
    )
    db.add(dispute)
    record_audit(db, f"USER_{req.user_id}", "DISPUTE_RAISED", "DISPUTE", ticket_ref, {"tx_ref": req.tx_ref})
    db.commit()
    return {"status": "CREATED", "ticket_ref": ticket_ref}


@router.patch("/disputes/{ticket_ref}")
def resolve_dispute(ticket_ref: str, req: DisputeResolveRequest, db: Session = Depends(get_db)):
    """Resolve an open SRO-FT grievance ticket."""
    dispute = db.query(Dispute).filter(Dispute.ticket_ref == ticket_ref).first()
    if not dispute:
        raise HTTPException(status_code=404, detail="Dispute ticket not found.")
    dispute.status = req.status
    dispute.resolution_note = req.resolution_note
    record_audit(db, "SRO_GRIEVANCE_DESK", "DISPUTE_UPDATED", "DISPUTE", ticket_ref, {"status": req.status})
    db.commit()
    return {"ticket_ref": ticket_ref, "status": dispute.status}


@router.get("/regulatory-report")
def export_regulatory_return(db: Session = Depends(get_db)):
    """Export RBI / SRO-FT periodic supervision summary return."""
    dash = get_compliance_dashboard(db)
    return {
        "report_type": "RBI_SRO_FT_OFFLINE_PAYMENT_RETURN",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "entity_model": "TPAP + Licensed Sponsor PSP Bank Escrow",
        "summary_metrics": dash["metrics"],
        "aging_buckets": dash["aging_buckets"],
        "interbank_net_positions": dash["interbank_net_positions"],
        "open_exceptions_and_alerts": dash["fraud_alerts"],
        "grievance_tickets": dash["disputes"],
    }

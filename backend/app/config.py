"""Application configuration and RBI/NPCI regulatory limits for PocketUPI."""

import os

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./pocketupi.db")

# RBI Offline Digital Payment & UPI Lite Limits (INR)
OFFLINE_LIMITS = {
    "STANDARD": {
        "per_txn_limit": 2000.0,
        "vault_cap": 2000.0,
        "max_unsynced_txns": 15,
    },
    "ENHANCED": {
        "per_txn_limit": 2000.0,
        "vault_cap": 2000.0,
        "max_unsynced_txns": 15,
    },
}

# Illustrative NPCI / Paytm slide MDR policy
MDR_EXEMPT_THRESHOLD = 2000.0
MDR_RATE = 0.004  # 0.4% above threshold for large merchants
MDR_CAP = 300.0
AGENT_CASHIN_COMMISSION_RATE = 0.005  # 0.5% agent commission (M-Pesa style)

SUPPORTED_BANKS = {
    "HDFC": "HDFC Bank (PSP)",
    "SBI": "State Bank of India (PSP)",
    "ICICI": "ICICI Bank (PSP)",
    "AXIS": "Axis Bank (PSP)",
    "POCKETBANK": "PocketUPI Partner Escrow Bank",
}

DEMO_OTP = "123456"

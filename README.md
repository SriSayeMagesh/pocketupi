# PocketUPI — Connectivity-Independent Digital Payment Prototype

Simulated multi-layer digital payment application combining **India Stack (Aadhaar e-KYC, UPI 6-Player TPAP/PSP, DigiLocker-style offline public-key verification)**, **M-Pesa-inspired Kirana Agent Cash-In & Escrow Float**, **Paytm-style Merchant Soundbox & MDR tiers**, **ECDSA P-256 + SHA-256 hash-chained offline ledger**, and **RBI FinTech SRO-FT Compliance & Risk Surveillance**.

> **Simulation Notice:** All bank balances, NPCI switch routing, Aadhaar e-KYC, and `*99#` USSD sessions are simulated locally. No real bank accounts or RBI/NPCI networks are accessed.

## Quick Start

### 1. Start Simulated Banking & Switch Backend (Port 8000)
```powershell
cd "c:\AAA Great Lakes\GIT HUB\marm\pocketupi\backend"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### 2. Start Mobile-First PWA Frontend (Port 5173)
```powershell
cd "c:\AAA Great Lakes\GIT HUB\marm\pocketupi\frontend"
npm run dev
```

Open `http://localhost:5173` in your browser.

## Demo Personas (Pre-Seeded, PIN: `1112`)
- **Chaiwala Chintu** (`9876543210` / `chintu@pocketbank` — HDFC PSP, Consumer, ₹15,000 Savings + ₹1,200 Offline Vault)
- **Babu Bhaiya Mart** (`9876500001` / `babu.mart@pocketupi` — SBI PSP, Merchant & Cash-In Agent, ₹25,000 Savings + ₹5,000 Agent Float)
- **Samosa Singh** (`9876500002` / `samosa@okicici` — ICICI PSP, Consumer, ₹8,500 Savings + ₹500 Offline Vault)

## Running Backend Tests
```powershell
cd "c:\AAA Great Lakes\GIT HUB\marm\pocketupi\backend"
.\.venv\Scripts\python.exe -m pytest -v
```

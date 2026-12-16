"""Pydantic request and response schemas for PocketUPI APIs."""

from pydantic import BaseModel, Field


class OtpRequest(BaseModel):
    mobile: str | None = None
    email: str | None = None
    purpose: str = "LOGIN"


class EmailOtpVerifyLoginRequest(BaseModel):
    email: str
    otp: str = Field(..., min_length=6, max_length=6)
    device_fingerprint: str | None = None
    public_key_spki: str | None = None
    device_name: str | None = None
    is_rooted: bool | None = None


class RegisterRequest(BaseModel):
    mobile: str = Field(..., min_length=10, max_length=15)
    email: str = Field(..., min_length=5, max_length=160)
    otp: str = Field(..., min_length=4, max_length=6)
    full_name: str = Field(..., min_length=2, max_length=120)
    pin: str = Field(..., min_length=4, max_length=6)
    sponsor_bank: str = "HDFC"
    role: str = "consumer"
    aadhaar_last4: str = Field(default="4821", min_length=4, max_length=4)
    tier: str = "STANDARD"
    device_fingerprint: str
    device_name: str = "PocketUPI Mobile"
    public_key_spki: str
    is_rooted: bool = False
    consent_accepted: bool = True
    consent_purpose: str = "Offline Stored-Value Provisioning & UPI Payments"


class LoginRequest(BaseModel):
    mobile: str
    pin: str
    device_fingerprint: str | None = None
    public_key_spki: str | None = None
    device_name: str | None = None
    is_rooted: bool | None = None


class BankLinkRequest(BaseModel):
    user_id: int
    sponsor_bank: str
    account_number: str = Field(..., min_length=4, max_length=32)
    ifsc_code: str = Field(..., min_length=6, max_length=15)
    vpa: str | None = None
    upi_pin: str | None = Field(default=None, min_length=4, max_length=6)


class DeviceBindRequest(BaseModel):
    user_id: int
    device_fingerprint: str
    device_name: str = "Android Mobile"
    public_key_spki: str
    is_rooted: bool = False


class VaultProvisionRequest(BaseModel):
    user_id: int
    amount: float = Field(..., gt=0)
    pin: str


class AgentCashInRequest(BaseModel):
    agent_mobile: str
    customer_mobile: str
    amount: float = Field(..., gt=0)
    agent_pin: str


class OnlinePaymentRequest(BaseModel):
    payer_id: int
    payee_identifier: str
    amount: float = Field(..., gt=0)
    pin: str
    note: str = ""
    mode: str = "ONLINE_UPI"
    idempotency_key: str | None = None


class UssdActionRequest(BaseModel):
    session_id: str | None = None
    mobile: str
    input_value: str = ""


class OfflineVoucherItem(BaseModel):
    tx_ref: str
    idempotency_key: str
    payer_vpa: str
    payee_vpa: str
    payee_name: str = "Offline Merchant"
    amount: float = Field(..., gt=0)
    mode: str  # OFFLINE_QR | QUEUED_UPI
    device_fingerprint: str
    offline_counter: int | None = None
    nonce: str
    payload_hash: str | None = None
    prev_hash: str | None = None
    signature_b64: str | None = None
    note: str = ""
    created_offline_at: str


class SyncBatchRequest(BaseModel):
    user_id: int
    vouchers: list[OfflineVoucherItem]


class DisputeCreateRequest(BaseModel):
    user_id: int
    tx_ref: str
    category: str = "OFFLINE_MISMATCH"
    description: str = Field(..., min_length=5)


class DisputeResolveRequest(BaseModel):
    status: str = "RESOLVED"
    resolution_note: str

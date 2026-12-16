"""Cryptographic utilities: PIN hashing, ECDSA P-256 verification, SHA-256 hash-chaining, and mock e-KYC."""

import base64
import hashlib
import hmac
import json
import os
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils

# Deterministic server signing key for simulated UIDAI / PocketUPI receipt signing
_SERVER_PRIVATE_KEY = ec.generate_private_key(ec.SECP256R1())


def hash_pin(pin: str, salt: str | None = None) -> tuple[str, str]:
    """Hash a 4-6 digit PIN using PBKDF2-HMAC-SHA256."""
    if not salt:
        salt = os.urandom(16).hex()
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), bytes.fromhex(salt), 100_000)
    return dk.hex(), salt


def verify_pin(pin: str, pin_hash: str, pin_salt: str) -> bool:
    """Verify a PIN against its stored PBKDF2 hash."""
    candidate, _ = hash_pin(pin, pin_salt)
    return hmac.compare_digest(candidate, pin_hash)


def canonical_offline_message(
    prev_hash: str,
    payer_vpa: str,
    payee_vpa: str,
    amount: float,
    counter: int,
    nonce: str,
    created_offline_at: str,
) -> str:
    """Build deterministic canonical string shared by frontend Web Crypto and backend verifier."""
    return f"{prev_hash}|{payer_vpa}|{payee_vpa}|{amount:.2f}|{counter}|{nonce}|{created_offline_at}"


def compute_payload_hash(canonical_msg: str) -> str:
    """Compute SHA-256 hex digest of a canonical transaction message."""
    return hashlib.sha256(canonical_msg.encode("utf-8")).hexdigest()


def _load_ec_public_key(public_key_input: str):
    """Load an ECDSA public key from PEM or base64 SPKI string."""
    cleaned = public_key_input.strip()
    if "BEGIN PUBLIC KEY" in cleaned:
        return serialization.load_pem_public_key(cleaned.encode("utf-8"))
    der_bytes = base64.b64decode(cleaned)
    return serialization.load_der_public_key(der_bytes)


def verify_ecdsa_signature(public_key_spki: str, message: str, signature_b64: str) -> bool:
    """Verify an ECDSA-SHA256 signature (supports both Web Crypto raw r||s 64-byte and ASN.1 DER)."""
    try:
        pub_key = _load_ec_public_key(public_key_spki)
        sig_bytes = base64.b64decode(signature_b64)
        # Web Crypto ECDSA P-256 outputs 64-byte IEEE P1363 (r || s)
        if len(sig_bytes) == 64:
            r = int.from_bytes(sig_bytes[:32], "big")
            s = int.from_bytes(sig_bytes[32:], "big")
            sig_der = utils.encode_dss_signature(r, s)
        else:
            sig_der = sig_bytes
        pub_key.verify(sig_der, message.encode("utf-8"), ec.ECDSA(hashes.SHA256()))
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def sign_server_payload(payload: dict) -> str:
    """Sign a server receipt or simulated e-KYC artefact with the PocketUPI server ECDSA key."""
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    sig = _SERVER_PRIVATE_KEY.sign(encoded, ec.ECDSA(hashes.SHA256()))
    return base64.b64encode(sig).decode("ascii")


def get_server_public_key_pem() -> str:
    """Return server public key PEM for offline receipt verification."""
    return _SERVER_PRIVATE_KEY.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("ascii")


def generate_test_keypair_spki() -> tuple[ec.EllipticCurvePrivateKey, str]:
    """Helper for backend tests and demo seed devices to generate a P-256 keypair + base64 SPKI."""
    priv = ec.generate_private_key(ec.SECP256R1())
    spki_der = priv.public_key().public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return priv, base64.b64encode(spki_der).decode("ascii")


def sign_with_private_key_raw(priv: ec.EllipticCurvePrivateKey, message: str) -> str:
    """Sign message with private key and return base64 IEEE P1363 (64-byte r||s) matching Web Crypto."""
    der_sig = priv.sign(message.encode("utf-8"), ec.ECDSA(hashes.SHA256()))
    r, s = utils.decode_dss_signature(der_sig)
    raw = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    return base64.b64encode(raw).decode("ascii")

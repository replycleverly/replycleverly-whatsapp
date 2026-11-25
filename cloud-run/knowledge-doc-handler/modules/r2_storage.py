# ---------------------------------------------------------------------------
# r2_storage.py
# ---------------------------------------------------------------------------
# Cloudflare R2 (S3-compatible) operations for downloading input files.
#
# This module is the download layer for incoming knowledge files.
#
# Required environment variables:
#   R2_S3_ENDPOINT_URL    — e.g. https://<account_id>.r2.cloudflarestorage.com
#   R2_ACCESS_KEY         — R2 API token access key id
#   R2_ACCESS_KEY_SECRET  — R2 API token secret key
#   R2_BUCKET_NAME        — Bucket name (defaults to BUCKET_ID constant)
#   R2_REGION             — Optional, defaults to auto
# ---------------------------------------------------------------------------

import logging
import os

import boto3
from botocore.client import Config

from .constants import BUCKET_ID

logger = logging.getLogger(__name__)


def is_r2_configured() -> bool:
    """Return True when all required R2 environment variables are set."""
    return all(
        os.environ.get(key, "").strip()
        for key in ("R2_S3_ENDPOINT_URL", "R2_ACCESS_KEY", "R2_ACCESS_KEY_SECRET")
    )


def get_r2_client():
    """
    Create and return a boto3 S3 client pointed at Cloudflare R2.

    R2 is S3-compatible; path-style addressing is used for compatibility
    with custom endpoint URLs.

    Returns:
        A configured boto3 S3 client.

    Raises:
        RuntimeError if required R2 environment variables are missing.
    """
    if not is_r2_configured():
        raise RuntimeError(
            "R2 storage is not configured — set R2_S3_ENDPOINT_URL, "
            "R2_ACCESS_KEY, and R2_ACCESS_KEY_SECRET"
        )

    return boto3.client(
        "s3",
        endpoint_url=os.environ["R2_S3_ENDPOINT_URL"],
        aws_access_key_id=os.environ["R2_ACCESS_KEY"],
        aws_secret_access_key=os.environ["R2_ACCESS_KEY_SECRET"],
        region_name=os.environ.get("R2_REGION", "auto"),
        # config=Config(
        #     signature_version="s3v4",
        #     s3={"addressing_style": "path"},
        # ),
    )


def _bucket_name() -> str:
    """Return the R2 bucket name from env or fall back to the shared constant."""
    return os.environ.get("R2_BUCKET_NAME", BUCKET_ID)


def _normalize_key(file_path: str) -> str:
    """Strip leading slash and optional bucket prefix from an object key."""
    key = file_path.lstrip("/")
    bucket = _bucket_name()
    bucket_prefix = bucket + "/"
    if key.startswith(bucket_prefix):
        key = key[len(bucket_prefix):]
    return key


def download_file(file_path: str) -> bytes:
    """
    Download an object from Cloudflare R2 and return its raw bytes.

    Args:
        file_path: Storage object key, e.g.
                   /knowledge-chunks/UUID/TIMESTAMP/input/filename.csv

    Returns:
        Raw bytes of the object.

    Raises:
        RuntimeError if R2 is not configured.
        botocore.exceptions.ClientError if the object does not exist or
        credentials lack read access.
    """
    client = get_r2_client()
    bucket = _bucket_name()
    key = _normalize_key(file_path)

    logger.info("[r2] downloading s3://%s/%s", bucket, key)
    response = client.get_object(Bucket=bucket, Key=key)
    data = response["Body"].read()
    logger.info("[r2] downloaded %s bytes", f"{len(data):,}")
    return data

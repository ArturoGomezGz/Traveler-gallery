import os
from urllib.parse import quote

import boto3
from botocore.config import Config

BUCKET = os.getenv("S3_BUCKET", "")
URL_EXPIRES_SECONDS = int(os.getenv("S3_URL_EXPIRES_SECONDS", "3600"))

client = boto3.client(
    "s3",
    endpoint_url=os.getenv("S3_ENDPOINT") or None,
    region_name=os.getenv("S3_REGION", "auto"),
    aws_access_key_id=os.getenv("S3_ACCESS_KEY_ID"),
    aws_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY"),
    config=Config(signature_version="s3v4", s3={"addressing_style": os.getenv("S3_URL_STYLE", "virtual")}),
)


def put(key: str, data: bytes, content_type: str):
    client.put_object(Bucket=BUCKET, Key=key, Body=data, ContentType=content_type)


def url(key: str, download_name: str | None = None):
    params = {"Bucket": BUCKET, "Key": key}
    if download_name:
        params["ResponseContentDisposition"] = f"attachment; filename*=UTF-8''{quote(download_name)}"
    return client.generate_presigned_url("get_object", Params=params, ExpiresIn=URL_EXPIRES_SECONDS)


def delete(keys: list[str]):
    for start in range(0, len(keys), 1000):
        batch = keys[start:start + 1000]
        client.delete_objects(Bucket=BUCKET, Delete={"Objects": [{"Key": key} for key in batch], "Quiet": True})

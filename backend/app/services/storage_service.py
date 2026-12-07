"""File storage service for uploaded waste report images."""

import io
import os
import re
import stat
import uuid
import warnings
from typing import Optional
from fastapi import UploadFile, status
from PIL import Image, ImageOps

from backend.app.core.config import settings
from backend.app.core.exceptions import AppException
from backend.app.core.logging import get_logger

logger = get_logger(__name__)

IMAGE_FORMATS = {
    "image/jpeg": ("JPEG", {".jpg", ".jpeg"}),
    "image/png": ("PNG", {".png"}),
    "image/webp": ("WEBP", {".webp"}),
}


class StorageService:
    """Handles secure file validation and local disk storage."""

    @staticmethod
    def _ensure_upload_dir() -> str:
        upload_path = os.path.abspath(settings.UPLOAD_DIR)
        os.makedirs(upload_path, exist_ok=True)
        return upload_path

    @classmethod
    async def save_image(cls, file: Optional[UploadFile]) -> Optional[str]:
        """Validate and securely save an uploaded image file."""
        if not file or not file.filename:
            return None

        # 1. Validate content type
        content_type = (file.content_type or "").split(";", 1)[0].strip().lower()
        if content_type == "image/jpg":
            content_type = "image/jpeg"
        allowed_types = {
            "image/jpeg" if image_type.lower() == "image/jpg" else image_type.lower()
            for image_type in settings.ALLOWED_IMAGE_TYPES
        }
        if content_type not in allowed_types or content_type not in IMAGE_FORMATS:
            raise AppException(
                message=f"Unsupported file type: '{content_type}'. Allowed types are JPEG, PNG, and WebP.",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="INVALID_FILE_TYPE",
            )

        # 2. Read at most one byte beyond the limit so oversized uploads remain memory-bounded.
        max_size = settings.MAX_IMAGE_SIZE_BYTES
        contents = await file.read(max_size + 1)
        if len(contents) > max_size:
            max_mb = max_size / (1024 * 1024)
            raise AppException(
                message=f"File size exceeds the {max_mb:g} MB limit.",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="FILE_TOO_LARGE",
            )

        if len(contents) == 0:
            raise AppException(
                message="Uploaded file is empty.",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="EMPTY_FILE",
            )

        # 3. Match the declared type and extension to the file signature.
        detected_type = None
        if contents.startswith(b"\x89PNG\r\n\x1a\n"):
            detected_type = "image/png"
        elif contents.startswith(b"\xff\xd8\xff"):
            detected_type = "image/jpeg"
        elif contents.startswith(b"RIFF") and len(contents) >= 12 and contents[8:12] == b"WEBP":
            detected_type = "image/webp"

        if detected_type is None:
            raise AppException(
                message="Uploaded file content does not match a valid image signature (JPEG, PNG, or WebP).",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="INVALID_FILE_SIGNATURE",
            )

        if detected_type != content_type:
            raise AppException(
                message="Uploaded file content does not match its declared image type.",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="MIME_SIGNATURE_MISMATCH",
            )

        ext = os.path.splitext(file.filename)[1].lower()
        expected_format, allowed_extensions = IMAGE_FORMATS[detected_type]
        if ext not in allowed_extensions:
            raise AppException(
                message="Filename extension does not match the uploaded image type.",
                status_code=status.HTTP_400_BAD_REQUEST,
                error_code="INVALID_FILE_EXTENSION",
            )

        sanitized = cls._sanitize(contents, expected_format)
        filename = f"{uuid.uuid4().hex}{ext}"
        path = os.path.join(cls._ensure_upload_dir(), filename)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(sanitized)
        except OSError:
            cls.discard_new_image(f"private:{filename}")
            raise
        return f"private:{filename}"

    @staticmethod
    def _sanitize(contents: bytes, expected_format: str) -> bytes:
        """Decode a bounded image, apply orientation, and encode only its pixels."""
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                with Image.open(io.BytesIO(contents), formats=[expected_format]) as image:
                    if image.width * image.height > settings.MAX_IMAGE_PIXELS:
                        raise AppException(
                            "Image dimensions exceed the supported limit.", 400, "IMAGE_DIMENSIONS_TOO_LARGE"
                        )
                    image.verify()
                with Image.open(io.BytesIO(contents), formats=[expected_format]) as image:
                    pixels = ImageOps.exif_transpose(image)
                    alpha = "A" in pixels.getbands() or "transparency" in pixels.info
                    pixels = pixels.convert("RGBA" if alpha and expected_format != "JPEG" else "RGB")
                    pixels.info.clear()
                    result = io.BytesIO()
                    pixels.save(result, format=expected_format)
        except (Image.DecompressionBombError, Image.DecompressionBombWarning, OSError, SyntaxError, ValueError) as exc:
            raise AppException("Uploaded file is not a valid or supported image.", 400, "INVALID_IMAGE") from exc
        if result.tell() > settings.MAX_IMAGE_SIZE_BYTES:
            raise AppException("Normalized image exceeds the supported size.", 400, "FILE_TOO_LARGE")
        return result.getvalue()

    @staticmethod
    def _image_name(reference: str, prefix: str) -> Optional[str]:
        if not reference.startswith(prefix):
            return None
        name = reference.removeprefix(prefix)
        return name if re.fullmatch(r"[0-9a-f]{32}\.(jpg|jpeg|png|webp)", name) else None

    @classmethod
    def discard_new_image(cls, reference: Optional[str]) -> None:
        """Remove only a newly written private object after a confirmed failed write."""
        name = cls._image_name(reference or "", "private:")
        if name:
            try:
                os.unlink(os.path.join(settings.UPLOAD_DIR, name))
            except FileNotFoundError:
                pass
            except OSError:
                logger.warning("Could not remove a failed private image write.")

    @classmethod
    def read_image(cls, reference: Optional[str]) -> tuple[bytes, str]:
        private_name = cls._image_name(reference or "", "private:")
        name = private_name or cls._image_name(reference or "", "/uploads/")
        unavailable = AppException("Report photo is unavailable.", 404, "REPORT_MEDIA_NOT_FOUND")
        if not name:
            raise unavailable

        formats_by_suffix = {
            suffix: (mime, image_format)
            for mime, (image_format, suffixes) in IMAGE_FORMATS.items()
            for suffix in suffixes
        }
        content_type, image_format = formats_by_suffix[os.path.splitext(name)[1]]
        try:
            fd = os.open(os.path.join(settings.UPLOAD_DIR, name), os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
            with os.fdopen(fd, "rb") as stream:
                if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                    raise unavailable
                data = stream.read(settings.MAX_IMAGE_SIZE_BYTES + 1)
            if not data or len(data) > settings.MAX_IMAGE_SIZE_BYTES:
                raise unavailable
            if not private_name:
                data = cls._sanitize(data, image_format)
        except (OSError, AppException):
            raise unavailable from None
        return data, content_type

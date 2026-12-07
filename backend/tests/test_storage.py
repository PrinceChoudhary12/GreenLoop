from PIL import Image
"""Tests for storage service and image upload validations."""

import asyncio
import io

import pytest
from fastapi import UploadFile

from backend.app.core.exceptions import AppException
from backend.app.core.config import settings
from backend.app.services.storage_service import StorageService



@pytest.mark.asyncio
async def test_storage_rejects_invalid_mime_type():
    """Verify storage rejects non-image MIME types."""
    fake_txt = io.BytesIO(b"Hello world text content")
    upload = UploadFile(filename="document.txt", file=fake_txt, headers={"content-type": "text/plain"})

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.status_code == 400
    assert exc_info.value.error_code == "INVALID_FILE_TYPE"


@pytest.mark.asyncio
async def test_storage_rejects_oversized_file(monkeypatch):
    """Verify storage rejects files exceeding maximum size limit."""
    monkeypatch.setattr(settings, "MAX_IMAGE_SIZE_BYTES", 16)
    oversized = io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"X" * 64)
    upload = UploadFile(filename="giant.jpg", file=oversized, headers={"content-type": "image/jpeg"})

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.status_code == 400
    assert exc_info.value.error_code == "FILE_TOO_LARGE"
    assert upload.file.tell() == settings.MAX_IMAGE_SIZE_BYTES + 1


@pytest.mark.asyncio
async def test_storage_rejects_empty_file():
    upload = UploadFile(filename="empty.png", file=io.BytesIO(b""), headers={"content-type": "image/png"})

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.error_code == "EMPTY_FILE"


@pytest.mark.asyncio
async def test_storage_rejects_mime_signature_mismatch(valid_png_bytes):
    upload = UploadFile(filename="image.jpg", file=io.BytesIO(valid_png_bytes), headers={"content-type": "image/jpeg"})

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.error_code == "MIME_SIGNATURE_MISMATCH"


@pytest.mark.asyncio
async def test_storage_rejects_extension_signature_mismatch(valid_png_bytes):
    upload = UploadFile(filename="image.jpg", file=io.BytesIO(valid_png_bytes), headers={"content-type": "image/png"})

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.error_code == "INVALID_FILE_EXTENSION"


@pytest.mark.asyncio
async def test_storage_rejects_malformed_image():
    malformed_png = b"\x89PNG\r\n\x1a\nnot a complete png"
    upload = UploadFile(
        filename="malformed.png",
        file=io.BytesIO(malformed_png),
        headers={"content-type": "image/png"},
    )

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.error_code == "INVALID_IMAGE"


@pytest.mark.asyncio
async def test_storage_rejects_image_over_pixel_limit(monkeypatch, valid_png_bytes):
    monkeypatch.setattr(settings, "MAX_IMAGE_PIXELS", 3)
    upload = UploadFile(filename="large.png", file=io.BytesIO(valid_png_bytes), headers={"content-type": "image/png"})

    with pytest.raises(AppException) as exc_info:
        await StorageService.save_image(upload)

    assert exc_info.value.error_code == "IMAGE_DIMENSIONS_TOO_LARGE"


@pytest.mark.asyncio
async def test_storage_accepts_valid_image_and_ignores_client_path(valid_png_bytes, tmp_path):
    upload = UploadFile(filename="../../safe_photo.png", file=io.BytesIO(valid_png_bytes), headers={"content-type": "image/png"})

    saved_path = await StorageService.save_image(upload)

    assert saved_path is not None
    assert saved_path.startswith("private:")
    assert saved_path.endswith(".png")
    saved_file = tmp_path / saved_path.removeprefix("private:")
    assert saved_file.parent == tmp_path
    assert Image.open(saved_file).size == (2, 2)


@pytest.mark.asyncio
async def test_storage_accepts_file_at_size_limit(monkeypatch, valid_png_bytes):
    monkeypatch.setattr(settings, "MAX_IMAGE_SIZE_BYTES", len(valid_png_bytes))
    upload = UploadFile(filename="exact-limit.png", file=io.BytesIO(valid_png_bytes), headers={"content-type": "image/png"})

    saved_path = await StorageService.save_image(upload)

    assert saved_path is not None


@pytest.mark.asyncio
async def test_concurrent_uploads_get_unique_paths(valid_png_bytes):
    uploads = [
        UploadFile(filename=f"photo-{index}.png", file=io.BytesIO(valid_png_bytes), headers={"content-type": "image/png"})
        for index in range(8)
    ]

    saved_paths = await asyncio.gather(*(StorageService.save_image(upload) for upload in uploads))

    assert all(path is not None for path in saved_paths)
    assert len(set(saved_paths)) == len(uploads)


@pytest.mark.asyncio
async def test_storage_does_not_overwrite_existing_file(monkeypatch, valid_png_bytes, tmp_path):
    class FixedUuid:
        hex = "fixed-name"

    existing_file = tmp_path / "fixed-name.png"
    existing_file.write_bytes(b"existing content")
    monkeypatch.setattr("backend.app.services.storage_service.uuid.uuid4", lambda: FixedUuid())
    upload = UploadFile(filename="safe.png", file=io.BytesIO(valid_png_bytes), headers={"content-type": "image/png"})

    with pytest.raises(FileExistsError):
        await StorageService.save_image(upload)

    assert existing_file.read_bytes() == b"existing content"


@pytest.mark.asyncio
async def test_normalization_applies_orientation_and_drops_exif(tmp_path):
    image = Image.new("RGB", (4, 2), "red")
    exif = image.getexif()
    exif[274] = 6
    exif[270] = "synthetic private metadata"
    original = io.BytesIO()
    image.save(original, "JPEG", exif=exif)
    upload = UploadFile(filename="image.jpg", file=io.BytesIO(original.getvalue()), headers={"content-type": "image/jpeg"})
    reference = await StorageService.save_image(upload)
    with Image.open(tmp_path / reference.removeprefix("private:")) as result:
        assert result.size == (2, 4)
        assert not result.getexif()
        assert "exif" not in result.info


@pytest.mark.parametrize("reference", ["/uploads/../secret.png", "https://example.test/photo.png", "private:../secret.png"])
def test_storage_never_resolves_arbitrary_references(reference):
    with pytest.raises(AppException) as error:
        StorageService.read_image(reference)
    assert error.value.status_code == 404

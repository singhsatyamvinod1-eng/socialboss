"""A prepared post and a local record that prevents duplicate submission."""

import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from linkedin_automation.errors import WorkflowError


@dataclass(frozen=True, slots=True)
class ImagePost:
    image: Path | None
    caption: str
    additional_images: tuple[Path, ...] = ()
    video: Path | None = None
    placement: str = "post"
    platform: str | None = None

    @property
    def images(self) -> tuple[Path, ...]:
        return ((self.image,) if self.image else ()) + self.additional_images

    @property
    def attachments(self) -> tuple[Path, ...]:
        return (self.video,) if self.video else self.images

    @classmethod
    def from_file(cls, path: Path) -> "ImagePost":
        path = path.expanduser().resolve()
        try:
            data = json.loads(path.read_text(encoding="utf-8-sig"))
            placement = data.get("placement", "post")
            platform = data.get("platform")
            if placement not in {"post", "story"} or (placement == "story" and platform not in {"instagram", "facebook"}):
                raise ValueError("Invalid placement or story destination")
            names = data.get("images", [data["image"]] if data.get("image") else [])
            if not isinstance(names, list) or len(names) > 10:
                raise ValueError("Expected up to ten images")
            images = tuple((path.parent / name).resolve(strict=True) for name in names)
            video = (path.parent / data["video"]).resolve(strict=True) if data.get("video") else None
            if "text" in data:
                if not isinstance(data["text"], str):
                    raise ValueError("Post text must be a string")
                caption = data["text"].strip()
            else:
                caption_file = (path.parent / data["caption_file"]).resolve(strict=True)
                caption = caption_file.read_text(encoding="utf-8-sig").strip()
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise WorkflowError(f"Cannot load prepared post: {path}") from exc
        if any(not image.is_file() or image.suffix.lower() not in
               {".png", ".jpg", ".jpeg", ".webp"} for image in images):
            raise WorkflowError("The prepared image must be a PNG, JPG, JPEG, or WebP file.")
        if video and (images or not video.is_file() or video.suffix.lower() != ".mp4"):
            raise WorkflowError("The prepared post must contain one MP4 video or images.")
        if not caption and not video and placement != "story":
            raise WorkflowError("The caption file is empty.")
        if placement == "story" and len(images) > 1:
            raise WorkflowError("A Meta story needs one photo or video.")
        return cls(images[0] if images else None, caption, images[1:], video, placement, platform)

    @property
    def fingerprint(self) -> str:
        digest = hashlib.sha256()
        if self.placement == "story":
            digest.update(f"story\0{self.platform}\0".encode("utf-8"))
        digest.update(self.caption.encode("utf-8"))
        digest.update(b"\0")
        for index, attachment in enumerate(self.attachments):
            if index:
                digest.update(b"\0")
            with attachment.open("rb") as handle:
                while chunk := handle.read(1024 * 1024):
                    digest.update(chunk)
        return digest.hexdigest()


class PublicationRecord:
    """Reserve the post before clicking; never automatically retry an uncertain click."""

    def __init__(self, directory: Path, post: ImagePost) -> None:
        self.path = directory / "publications" / f"{post.fingerprint}.json"

    def ensure_new(self) -> None:
        if self.path.exists():
            raise WorkflowError(
                f"These post details already have a publication record: {self.path}. "
                "Check the recorded result and the social account before trying again."
            )

    def begin(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            with self.path.open("x", encoding="utf-8") as handle:
                json.dump(
                    {"status": "pending", "attempted_at": datetime.now(UTC).isoformat()}, handle
                )
        except FileExistsError as exc:
            raise WorkflowError("A publication attempt already exists for this post.") from exc

    def complete(self, url: str | None, *, published_at: str | None = None) -> None:
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(
            json.dumps(
                {
                    "status": "published",
                    "post_url": url,
                    "published_at": published_at or datetime.now(UTC).isoformat(),
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        temporary.replace(self.path)

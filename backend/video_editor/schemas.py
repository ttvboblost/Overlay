from typing import Literal
from pydantic import BaseModel, Field, model_validator

class CaptionWord(BaseModel):
    text: str = Field(min_length=1)
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)

    @model_validator(mode="after")
    def validate_range(self):
        if self.end_ms <= self.start_ms:
            raise ValueError("Invalid word interval")
        return self

class Clip(BaseModel):
    id: str
    asset_id: str
    source_start_ms: int = Field(ge=0)
    source_end_ms: int = Field(gt=0)
    timeline_start_ms: int = Field(ge=0)
    speed: float = Field(default=1, ge=0.5, le=4)
    volume: float = Field(default=1, ge=0, le=4)

    @model_validator(mode="after")
    def validate_range(self):
        if self.source_end_ms <= self.source_start_ms:
            raise ValueError("Invalid source interval")
        return self

class Track(BaseModel):
    id: str
    kind: Literal["video", "overlay", "audio", "caption"]
    clips: list[Clip] = Field(default_factory=list)

class Project(BaseModel):
    id: str
    title: str
    aspect_ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    tracks: list[Track] = Field(default_factory=list)

class AIClipSuggestion(BaseModel):
    title: str
    summary: str
    rationale: str
    score: int = Field(ge=0, le=100)
    mode: Literal["horizontal", "vertical"]
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)
    captions: list[CaptionWord] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_duration(self):
        duration = self.end_ms - self.start_ms
        low, high = (30000, 60000) if self.mode == "vertical" else (300000, 900000)
        if not low <= duration <= high:
            raise ValueError("Clip duration outside mode limits")
        if any(w.start_ms < self.start_ms or w.end_ms > self.end_ms for w in self.captions):
            raise ValueError("Caption outside clip")
        return self

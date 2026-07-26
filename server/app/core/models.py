from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator


Status = Literal["未着手", "進行中", "保留", "完了"]
InstructionKind = Literal["指示", "報告", "メモ"]
Importance = Literal["高", "中", "低"]


class Instruction(BaseModel):
    at: datetime
    by: str
    kind: InstructionKind = "指示"
    text: str
    edited_at: datetime | None = None


class Attachment(BaseModel):
    id: str
    name: str
    size: int
    content_type: str = "application/octet-stream"
    uploaded_at: datetime
    uploaded_by: str


class CaseBase(BaseModel):
    fiscal_year: int
    major_category: str = ""
    minor_category: str = ""
    category_order: int = 100
    title: str
    location: str = ""
    start_date: date | None = None
    deadline: date | None = None
    status: Status = "未着手"
    progress_pct: int = Field(0, ge=0, le=100)
    issues: str = ""
    memo: str = ""
    assignees: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    template_of: str | None = None
    is_template: bool = False
    manual_notes: str = ""
    importance: Importance = "中"

    @model_validator(mode="after")
    def _check_date_range(self) -> "CaseBase":
        if self.start_date and self.deadline and self.start_date > self.deadline:
            raise ValueError("開始日は締切日以前の日付を指定してください")
        return self


class Case(CaseBase):
    id: str
    instructions: list[Instruction] = Field(default_factory=list)
    attachments: list[Attachment] = Field(default_factory=list)
    created_at: datetime
    created_by: str
    updated_at: datetime
    updated_by: str
    completed_at: datetime | None = None


class CaseCreate(CaseBase):
    pass


class CaseUpdate(CaseBase):
    pass


class CaseSummary(BaseModel):
    id: str
    fiscal_year: int
    major_category: str
    minor_category: str
    category_order: int
    title: str
    status: Status
    progress_pct: int
    deadline: date | None
    start_date: date | None
    assignees: list[str]
    updated_at: datetime
    importance: Importance = "中"


class InstructionCreate(BaseModel):
    kind: InstructionKind = "指示"
    text: str


class InstructionUpdate(BaseModel):
    kind: InstructionKind | None = None
    text: str


class CategoryMaster(BaseModel):
    major: str
    minors: list[str] = Field(default_factory=list)
    order: int = 100


class UserMaster(BaseModel):
    login: str
    display: str = ""
    active: bool = True
    aliases: list[str] = Field(default_factory=list)


class ConfigDoc(BaseModel):
    categories: list[CategoryMaster] = Field(default_factory=list)
    locations: list[str] = Field(default_factory=list)
    statuses: list[str] = Field(default_factory=lambda: ["未着手", "進行中", "保留", "完了"])
    tag_suggestions: list[str] = Field(default_factory=list)
    users: list[UserMaster] = Field(default_factory=list)
    holidays: list[str] = Field(default_factory=list)
    revision: int = 0


class MeResponse(BaseModel):
    username: str
    display: str = ""
    version: str = ""


class MergeUserRequest(BaseModel):
    alias: str
    login: str


class MergeUserResponse(BaseModel):
    replaced: int


class DataDirInfo(BaseModel):
    current: str
    config_bat_path: str | None = None
    can_change: bool = False


class DataDirUpdateRequest(BaseModel):
    path: str


class DataDirUpdateResponse(BaseModel):
    current: str
    new_path: str
    config_bat_path: str
    restart_required: bool = True

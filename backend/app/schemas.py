from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.models import (
    ActivityStatus,
    EventStatus,
    IncidentStatus,
    ProposalStatus,
    ResourceKind,
    UserRole,
)


def utc_timestamp(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserRead(ORMModel):
    id: str
    email: EmailStr
    full_name: str
    role: UserRole


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserRead


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)


class RegisterRequest(LoginRequest):
    full_name: str = Field(min_length=2, max_length=160)
    password: str = Field(min_length=12, max_length=200)
    password_confirmation: str = Field(max_length=200)

    @model_validator(mode="after")
    def validate_registration(self):
        self.full_name = self.full_name.strip()
        if len(self.full_name) < 2 or self.password != self.password_confirmation:
            raise ValueError("Enter a full name and matching passwords")
        return self


def valid_timezone(value: str | None) -> str | None:
    if value is not None:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Select a valid IANA time zone") from exc
    return value


class VenueCreate(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=180)]
    address: str = Field(default="", max_length=320)
    notes: str = Field(default="", max_length=2000)


class VenueRead(ORMModel):
    id: str
    name: str
    address: str
    notes: str


class EventCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=3, max_length=180)
    description: str = Field(default="", max_length=4000)
    timezone: str = Field(default="UTC", min_length=1, max_length=80)
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    status: EventStatus = EventStatus.DRAFT
    venue: VenueCreate | None = None
    expected_attendance: int | None = Field(default=None, ge=0, le=1_000_000)
    _validate_timezone = field_validator("timezone")(valid_timezone)

    @model_validator(mode="after")
    def validate_dates(self) -> EventCreate:
        if self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        return self


class EventUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=180)] | None = None
    description: str | None = Field(default=None, max_length=4000)
    timezone: str | None = Field(default=None, min_length=1, max_length=80)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    status: EventStatus | None = None
    venue: VenueCreate | None = None
    expected_attendance: int | None = Field(default=None, ge=0, le=1_000_000)
    _validate_timezone = field_validator("timezone")(valid_timezone)


class EventRead(ORMModel):
    id: str
    name: str
    slug: str
    description: str
    timezone: str
    starts_at: datetime
    ends_at: datetime
    status: EventStatus
    version: int
    venues: list[VenueRead] = Field(default_factory=list)
    activity_count: int = 0
    expected_attendance: int | None = None

    _utc_timestamp = field_validator("starts_at", "ends_at", "created_at", "updated_at")(
        utc_timestamp
    )
    created_at: datetime
    updated_at: datetime


class AvailabilityWindow(BaseModel):
    start: AwareDatetime
    end: AwareDatetime

    @model_validator(mode="after")
    def validate_window(self) -> AvailabilityWindow:
        if self.end <= self.start:
            raise ValueError("availability end must be after start")
        return self


class ResourceRequirement(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    kind: Literal[ResourceKind.STAFF, ResourceKind.EQUIPMENT]
    role: str = Field(default="", max_length=120)
    capability: str = Field(default="", max_length=120)
    units: int = Field(default=1, ge=1, le=100_000)

    @model_validator(mode="after")
    def validate_requirement(self) -> ResourceRequirement:
        if self.kind == ResourceKind.STAFF:
            if self.units > 100 or not (self.role or self.capability):
                raise ValueError("Staff needs a role or skill and between 1 and 100 people")
        elif self.role or not self.capability:
            raise ValueError("Equipment needs a capability and quantity")
        return self


class ResourceCreate(BaseModel):
    venue_id: str | None = None
    code: str = Field(min_length=2, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(min_length=2, max_length=160)
    kind: ResourceKind
    capacity: int | None = Field(default=None, ge=1, le=1_000_000)
    quantity: int = Field(default=1, ge=1, le=100_000)
    capabilities: list[str] = Field(default_factory=list, max_length=50)
    availability: list[AvailabilityWindow] = Field(default_factory=list, max_length=50)
    metadata: dict[str, Any] = Field(default_factory=dict)


class NonOverlap(BaseModel):
    model_config = ConfigDict(extra="forbid")
    activity_id: str
    other_activity_id: str


class SavedPrecedence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    predecessor_id: str
    successor_id: str
    minimum_gap_minutes: int = Field(default=0, ge=0, le=1440)


class ActivitySchedulingRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    activity_id: str
    room_id: str | None = None
    preferred_room_id: str | None = None
    earliest_start: AwareDatetime | None = None
    latest_end: AwareDatetime | None = None
    preferred_start: AwareDatetime | None = None
    fixed_start: AwareDatetime | None = None
    fixed_end: AwareDatetime | None = None
    preserve: bool = False


class CrossActivityRules(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dependencies: list[SavedPrecedence] = Field(default_factory=list, max_length=100)
    exclusive_activity_ids: list[str] = Field(default_factory=list, max_length=100)
    non_overlap: list[NonOverlap] = Field(default_factory=list, max_length=100)
    minimum_room_gap_minutes: int = Field(default=0, ge=0, le=1440)
    preferences: list[str] = Field(default_factory=list, max_length=25)
    constraints: list[ActivitySchedulingRule] = Field(default_factory=list, max_length=100)


class EventSave(EventCreate):
    resources: list[ResourceCreate] = Field(default_factory=list, max_length=100)
    activities: list[ActivityCreate] = Field(default_factory=list, max_length=100)
    planning_rules: CrossActivityRules = Field(default_factory=CrossActivityRules)


class ResourceOutage(BaseModel):
    incident_id: str
    resource_id: str
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    restored_at: AwareDatetime | None
    unavailable_quantity: int | None = None
    unit_numbers: list[int] = Field(default_factory=list)
    total_quantity: int | None = None


class ResourceRead(ORMModel):
    outages: list[ResourceOutage] = Field(default_factory=list)
    effective_capacity: list[tuple[AwareDatetime, AwareDatetime, int]] = Field(default_factory=list)
    id: str
    event_id: str
    venue_id: str | None
    code: str
    name: str
    kind: ResourceKind
    capacity: int | None
    quantity: int
    capabilities: list[str]
    availability: list[dict[str, str]]
    metadata_json: dict[str, Any]
    is_active: bool


class AssignmentInput(BaseModel):
    resource_id: str
    units: int = Field(default=1, ge=1, le=100_000)
    role: str = Field(default="", max_length=120)
    required_capability: str = Field(default="", max_length=120)


class AssignmentRead(ORMModel):
    id: str
    resource_id: str
    units: int
    role: str
    required_capability: str


class DependencyInput(BaseModel):
    predecessor_id: str
    minimum_gap_minutes: int = Field(default=0, ge=0, le=24 * 60)


class DependencyRead(ORMModel):
    id: str
    predecessor_id: str
    successor_id: str
    minimum_gap_minutes: int


def validate_activity_times(starts_at, ends_at, locked):
    if starts_at is None and ends_at is None and not locked:
        return
    if starts_at is None or ends_at is None or utc_timestamp(ends_at) <= utc_timestamp(starts_at):
        raise ValueError("Enter a positive time range or an unscheduled duration")


class ActivityCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    code: str = Field(min_length=2, max_length=40, pattern=r"^[A-Za-z0-9_-]+$")
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=4000)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    duration_minutes: int | None = Field(default=None, gt=0, le=10_080)
    room_id: str | None = None
    expected_attendance: int = Field(default=0, ge=0, le=1_000_000)
    priority: int = Field(default=3, ge=1, le=5)
    locked: bool = False
    setup_minutes: int = Field(default=0, ge=0, le=24 * 60)
    teardown_minutes: int = Field(default=0, ge=0, le=24 * 60)
    status: ActivityStatus = ActivityStatus.CONFIRMED
    required_capabilities: list[str] = Field(default_factory=list, max_length=50)
    resource_requirements: list[ResourceRequirement] = Field(default_factory=list, max_length=25)
    assignments: list[AssignmentInput] = Field(default_factory=list, max_length=100)
    dependencies: list[DependencyInput] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_times(self) -> ActivityCreate:
        validate_activity_times(self.starts_at, self.ends_at, self.locked)
        return self


class ActivityUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    duration_minutes: int | None = Field(default=None, gt=0, le=10_080)
    room_id: str | None = None
    expected_attendance: int | None = Field(default=None, ge=0, le=1_000_000)
    priority: int | None = Field(default=None, ge=1, le=5)
    locked: bool | None = None
    setup_minutes: int | None = Field(default=None, ge=0, le=24 * 60)
    teardown_minutes: int | None = Field(default=None, ge=0, le=24 * 60)
    status: ActivityStatus | None = None
    required_capabilities: list[str] | None = Field(default=None, max_length=50)
    resource_requirements: list[ResourceRequirement] | None = Field(default=None, max_length=25)
    assignments: list[AssignmentInput] | None = Field(default=None, max_length=100)
    dependencies: list[DependencyInput] | None = Field(default=None, max_length=100)


class ActivityRead(ORMModel):
    id: str
    event_id: str
    code: str
    title: str
    description: str
    starts_at: datetime | None
    ends_at: datetime | None
    duration_minutes: int | None = None

    @field_validator("starts_at", "ends_at")
    @classmethod
    def utc_activity_timestamp(cls, value: datetime | None) -> datetime | None:
        return utc_timestamp(value) if value else None

    room_id: str | None
    expected_attendance: int
    priority: int
    locked: bool
    setup_minutes: int
    teardown_minutes: int
    status: ActivityStatus
    required_capabilities: list[str]
    resource_requirements: list[ResourceRequirement] = Field(default_factory=list)
    assignments: list[AssignmentRead] = Field(default_factory=list)


class Violation(BaseModel):
    rule_id: Literal["C1", "C2", "C3", "C4", "C5", "SIM_ROOM_UNAVAILABLE"]
    code: str
    message: str
    severity: Literal["ERROR", "WARNING"] = "ERROR"
    activity_ids: list[str] = Field(default_factory=list)
    resource_ids: list[str] = Field(default_factory=list)
    interval_start: datetime | None = None
    interval_end: datetime | None = None
    details: dict[str, Any] = Field(default_factory=dict)


class ValidationResult(BaseModel):
    feasible: bool
    violations: list[Violation] = Field(default_factory=list)
    checked_rules: list[str] = Field(default_factory=lambda: ["C1", "C2", "C3", "C4", "C5"])


class EventSnapshot(BaseModel):
    planning_rules: CrossActivityRules = Field(default_factory=CrossActivityRules)
    event: EventRead
    resources: list[ResourceRead]
    activities: list[ActivityRead]
    dependencies: list[DependencyRead]
    validation: ValidationResult


class IncidentCreate(BaseModel):
    raw_text: str = Field(min_length=3, max_length=5000)
    activity_id: str | None = None


class IncidentInterpretation(BaseModel):
    type: str = Field(min_length=2, max_length=80)
    activity_id: str | None = None
    delay_minutes: int | None = Field(default=None, ge=0, le=24 * 60)
    constraints: dict[str, Any] = Field(default_factory=dict)
    needs_clarification: bool = False
    clarification_question: str | None = Field(default=None, max_length=500)
    confidence: float = Field(default=0.0, ge=0, le=1)


class IncidentRead(ORMModel):
    id: str
    event_id: str
    activity_id: str | None
    raw_text: str
    type: str | None
    status: IncidentStatus
    interpretation: dict[str, Any] | None
    interpretation_version: int | None = None
    recovery_plans_valid_until: AwareDatetime | None = None
    analysis_needs_review: bool = False
    confirmed_facts: dict[str, Any] | None = None
    error_code: str | None
    error_message: str | None
    created_at: datetime
    updated_at: datetime

    _utc_timestamp = field_validator("created_at", "updated_at")(utc_timestamp)

    @field_validator("interpretation", mode="before")
    @classmethod
    def public_interpretation(cls, value):
        return ({key: item for key, item in value.items() if not key.startswith("_")} or None) if value else value


class ActivityChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    activity_id: str
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    room_id: str | None = None
    assignment_resource_ids: list[str] | None = Field(default=None, max_length=100)
    assignments: list[AssignmentInput] | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def require_change(self) -> ActivityChange:
        if all(
            value is None
            for value in (
                self.starts_at,
                self.ends_at,
                self.room_id,
                self.assignment_resource_ids,
                self.assignments,
            )
        ):
            raise ValueError("at least one activity field must change")
        if self.assignments is not None and self.assignment_resource_ids is not None:
            raise ValueError("Provide one assignment list")
        ids = (
            self.assignment_resource_ids
            if self.assignments is None
            else [item.resource_id for item in self.assignments]
        )
        if ids is not None and len(ids) != len(set(ids)):
            raise ValueError("Use distinct resource IDs")
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        return self


class CandidatePlan(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    rationale: str = Field(default="", max_length=2000)
    changes: list[ActivityChange] = Field(min_length=1, max_length=20)


class CandidatePlanSet(BaseModel):
    candidates: list[CandidatePlan] = Field(default_factory=list, max_length=10)


class ImpactNarrative(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=2, max_length=2000)
    tradeoffs: list[str] = Field(default_factory=list, max_length=10)
    operational_notes: list[str] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def reject_internal_references(self):
        import re

        technical = r"\b(?:room_id|resource_id|activity_id|starts_at|ends_at|UUID|SIM_[A-Z_]+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b"
        if any(
            re.search(technical, text, re.IGNORECASE)
            for text in (self.summary, *self.tradeoffs, *self.operational_notes)
        ):
            raise ValueError("Use readable names and clock times in the explanation.")
        return self


class ProposalRead(ORMModel):
    id: str
    incident_id: str | None
    kind: str = "recovery"
    event_id: str
    base_version: int
    title: str
    summary: str
    changes: list[dict[str, Any]]
    validation: dict[str, Any]
    impact: dict[str, Any]
    score: float
    status: ProposalStatus
    explanation: str
    agent_metadata: dict[str, Any]
    created_at: datetime
    approved_at: datetime | None


class AnalyzeResponse(BaseModel):
    incident: IncidentRead
    proposals: list[ProposalRead]
    provider_mode: str
    simulated: bool


class ApprovalRequest(BaseModel):
    base_version: int = Field(ge=1)


class ApprovalResponse(BaseModel):
    event_id: str
    previous_version: int
    new_version: int
    audit_id: str
    proposal_id: str


class AuditRead(ORMModel):
    id: str
    event_id: str
    incident_id: str | None
    proposal_id: str | None
    actor_id: str
    actor_name: str | None = None
    action: str
    origin: str
    old_version: int
    new_version: int
    diff: list[dict[str, Any]]
    request_id: str | None
    created_at: datetime

    _utc_timestamp = field_validator("created_at")(utc_timestamp)


class RoomClosure(BaseModel):
    model_config = ConfigDict(extra="forbid")
    room_id: str
    starts_at: AwareDatetime
    ends_at: AwareDatetime

    @model_validator(mode="after")
    def validate_times(self) -> RoomClosure:
        if self.ends_at <= self.starts_at:
            raise ValueError("closure ends_at must be after starts_at")
        return self


class SimulationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    changes: list[ActivityChange] = Field(default_factory=list, max_length=100)
    room_closures: list[RoomClosure] = Field(default_factory=list, max_length=50)


class SimulationResponse(BaseModel):
    event_id: str
    base_version: int
    isolated: Literal[True] = True
    active_plan_unchanged: Literal[True] = True
    validation: ValidationResult
    affected_activity_ids: list[str]
    hypothetical_diff: list[dict[str, Any]]


class ErrorBody(BaseModel):
    code: str
    message: str
    request_id: str | None = None
    details: Any = None

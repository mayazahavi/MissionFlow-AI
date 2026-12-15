from __future__ import annotations

from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, NaiveDatetime, field_validator, model_validator

from app.ai.language import ResponsePreference
from app.models import ResourceKind
from app.schemas import (
    ActivityChange,
    ActivitySchedulingRule,
    CrossActivityRules,
    IncidentInterpretation,
    ResourceRequirement,
    valid_timezone,
)


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


INCIDENT_ANALYSIS_VERSION = 2


class NarrativeInput(Contract):
    text: str = Field(min_length=3, max_length=5000)


class DraftActivity(Contract):
    draft_id: str | None = Field(default=None, max_length=40)
    title: str = Field(min_length=2, max_length=200)
    duration_minutes: int | None = Field(default=None, gt=0, le=10_080)
    attendance: int | None = Field(default=None, ge=0, le=1_000_000)
    requirements: list[str] = Field(default_factory=list, max_length=25)
    resource_requirements: list[ResourceRequirement] = Field(default_factory=list, max_length=25)


class DraftAvailability(Contract):
    start: str | None = Field(default=None, max_length=45)
    end: str | None = Field(default=None, max_length=45)
    local_start: str | None = Field(default=None, max_length=45, json_schema_extra={"x-provider-omit": True})
    local_end: str | None = Field(default=None, max_length=45, json_schema_extra={"x-provider-omit": True})


class DraftActivities(Contract):
    activities: list[DraftActivity] = Field(default_factory=list, max_length=100)


class ResourcePlaceholder(Contract):
    draft_id: str | None = Field(default=None, max_length=40)
    kind: ResourceKind
    name: str = Field(min_length=2, max_length=160)
    capacity: int | None = Field(default=None, gt=0, le=1_000_000)
    quantity: int | None = Field(default=None, gt=0, le=100_000)
    capabilities: list[str] = Field(default_factory=list, max_length=25)
    roles: list[str] = Field(default_factory=list, max_length=25)
    availability: list[DraftAvailability] = Field(default_factory=list, max_length=50)
    confirmed: bool = Field(default=False, json_schema_extra={"x-provider-omit": True})


class DraftBasics(Contract):
    name: str | None = Field(default=None, min_length=3, max_length=180)
    description: str | None = Field(default=None, max_length=4000)
    venue: str | None = Field(default=None, min_length=2, max_length=180)
    timezone: str | None = Field(default=None, max_length=80)
    timezone_suggestion: str | None = Field(default=None, max_length=80)
    local_starts_at: NaiveDatetime | None = Field(default=None, description="Local date and clock time without a zone or offset", json_schema_extra={"format": "local-datetime"})
    local_ends_at: NaiveDatetime | None = Field(default=None, description="Local date and clock time without a zone or offset", json_schema_extra={"format": "local-datetime"})
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    expected_attendance: int | None = Field(default=None, ge=0, le=1_000_000)
    activities: list[DraftActivity] = Field(default_factory=list, max_length=100)
    resource_placeholders: list[ResourcePlaceholder] = Field(default_factory=list, max_length=100)
    clarification_questions: list[str] = Field(default_factory=list, max_length=10)
    availability_questions: dict[str, str] = Field(default_factory=dict, json_schema_extra={"x-provider-omit": True})
    missing_fields: list[str] = Field(default_factory=list, max_length=20, json_schema_extra={"x-provider-omit": True})

    @field_validator("timezone", "timezone_suggestion")
    @classmethod
    def known_timezone(cls, value: str | None) -> str | None:
        try:
            return valid_timezone(value)
        except ValueError:
            return None


class DraftScheduling(Contract):
    planning_rules: CrossActivityRules = Field(default_factory=CrossActivityRules)
    unresolved_requirements: list[str] = Field(default_factory=list, max_length=10)


class DraftContent(DraftBasics, DraftScheduling):
    response_preference: ResponsePreference = Field(default_factory=ResponsePreference, json_schema_extra={"x-provider-omit": True})


class DraftUpdate(Contract):
    draft: DraftContent
    base_version: int = Field(ge=1)


class ClarifyDraft(DraftUpdate, NarrativeInput):
    pass


class SchedulePrompt(NarrativeInput):
    previous_response_preference: ResponsePreference | None = None


SchedulePreference = ActivitySchedulingRule


class PlanningIntent(CrossActivityRules):
    clarification_questions: list[str] = Field(default_factory=list, max_length=10)
    unsupported_requirements: list[str] = Field(default_factory=list, max_length=10)


class RoomPreference(Contract):
    activity_id: str
    room_id: str


class ReplacementPreference(Contract):
    activity_id: str
    resource_id: str
    replacement_id: str


class LogisticsStrategies(Contract):
    replacements: list[ReplacementPreference] = Field(default_factory=list, max_length=100)
    preferred_rooms: list[RoomPreference] = Field(default_factory=list, max_length=100)


EquipmentUnitNumber = Annotated[int, Field(strict=True, ge=1, le=100_000)]


class Unavailability(Contract):
    resource_id: str
    starts_at: AwareDatetime
    ends_at: AwareDatetime
    unavailable_quantity: int | None = Field(default=None, strict=True, ge=1, le=100_000)
    unit_numbers: list[EquipmentUnitNumber] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_range(self):
        if self.ends_at <= self.starts_at:
            raise ValueError("Unavailability end must follow start")
        if self.unit_numbers and (len(set(self.unit_numbers)) != len(self.unit_numbers)
                                  or self.unavailable_quantity != len(self.unit_numbers)):
            raise ValueError("Supply one distinct unit number for each unavailable unit")
        return self


class IncidentDetails(Contract):
    type: Literal[
        "SPEAKER_DELAY", "ROOM_UNAVAILABLE", "STAFF_UNAVAILABLE", "EQUIPMENT_UNAVAILABLE", "UNKNOWN"
    ]
    activity_id: str | None = Field(
        default=None, description="ID of the affected activity, if identifiable."
    )
    delay_minutes: int | None = Field(default=None, gt=0, le=1440)
    preserve_activity_ids: list[str] = Field(
        default_factory=list,
        max_length=100,
        description="IDs of activities explicitly protected by the report.",
    )
    clarification_questions: list[str] = Field(default_factory=list, max_length=10)
    planning_rules: CrossActivityRules = Field(default_factory=CrossActivityRules)
    unsupported_requirements: list[str] = Field(default_factory=list, max_length=10)


class ReportedUnavailability(Contract):
    resource_id: str | None = Field(default=None, description="ID of the unavailable resource.")
    unavailable_quantity: int | None = Field(default=None, strict=True, ge=1, le=100_000,
        description="Explicit number of unavailable equipment units. For all units use the total equipment quantity from context. Use null when unknown or not equipment.")
    unit_numbers: list[EquipmentUnitNumber] = Field(default_factory=list, max_length=100,
        description="Numbers printed on specific affected equipment units, only when explicitly provided. Never infer from a count or invent identifiers.")
    starts_at: str | None = Field(
        default=None,
        max_length=40,
        description="Reported start. Use HH:MM for time only, YYYY-MM-DDTHH:MM for a reported date and time. Append an offset only if explicitly reported.",
    )
    ends_at: str | None = Field(
        default=None,
        max_length=40,
        description="Reported end, in the same format as starts_at. Use null for missing information.",
    )


class IncidentExtraction(IncidentDetails):
    unavailability: ReportedUnavailability | None = None


class IncidentFacts(IncidentDetails):
    unavailability: Unavailability | None = None
    reported_unavailability: ReportedUnavailability | None = None

    @classmethod
    def from_legacy(cls, interpretation: IncidentInterpretation):
        return cls(
            type=interpretation.type,
            activity_id=interpretation.activity_id,
            delay_minutes=interpretation.delay_minutes or None,
            preserve_activity_ids=interpretation.constraints.get("preserve_activity_ids", []),
            clarification_questions=[interpretation.clarification_question]
            if interpretation.clarification_question
            else [],
        )


class ConfirmIncident(Contract):
    base_version: int = Field(ge=1)
    facts: IncidentFacts


class ScenarioHypothesis(Contract):
    response_preference: ResponsePreference = Field(default_factory=ResponsePreference, json_schema_extra={"x-provider-omit": True})
    changes: list[ActivityChange] = Field(default_factory=list, max_length=100)
    unavailability: list[Unavailability] = Field(default_factory=list, max_length=50)
    clarification_questions: list[str] = Field(default_factory=list, max_length=10)
    planning_rules: CrossActivityRules = Field(default_factory=CrossActivityRules)


class ScenarioSpeakerDelay(Contract):
    activity_id: str | None = None
    delay_minutes: int | None = Field(default=None, strict=True, ge=0, le=1440)
    earliest_start: str | None = Field(default=None, max_length=40)


class ScenarioExtraction(Contract):
    changes: list[ActivityChange] = Field(default_factory=list, max_length=100)
    unavailability: list[ReportedUnavailability] = Field(default_factory=list, max_length=50)
    clarification_questions: list[str] = Field(default_factory=list, max_length=10)
    planning_rules: CrossActivityRules = Field(default_factory=CrossActivityRules)
    speaker_delays: list[ScenarioSpeakerDelay] = Field(default_factory=list, max_length=25)
    unsupported_requirements: list[str] = Field(default_factory=list, max_length=10)


class ScenarioInput(NarrativeInput):
    answers: list[Annotated[str, Field(min_length=1, max_length=1500)]] = Field(
        default_factory=list, max_length=5
    )
    base_version: int | None = Field(default=None, ge=1)
    previous_outages: list[Unavailability] = Field(default_factory=list, max_length=50)
    previous_hypothesis: ScenarioHypothesis | None = None


class ScenarioRun(Contract):
    base_version: int = Field(ge=1)
    hypothesis: ScenarioHypothesis


class ScenarioNarrationRetry(Contract):
    token: str = Field(min_length=1, max_length=250_000)

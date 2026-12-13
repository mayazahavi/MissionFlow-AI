from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.schemas import ResourceRequirement
from app.services.constraints import intervals_overlap
from app.services.resource_requirements import (
    capability_key,
    matches_requirement,
    requirement_label,
)


def interval_label(start, end, zone: ZoneInfo) -> str:
    first, last = start.astimezone(zone), end.astimezone(zone)
    return (
        f"{first:%d %b %Y %H:%M}–{last:%H:%M}"
        if first.date() == last.date()
        else f"{first:%d %b %Y %H:%M}–{last:%d %b %Y %H:%M}"
    )


def availability_message(resource, activity, start, end, zone, segments, closures):
    noun = "unit" if resource.kind == "EQUIPMENT" else "slot"
    windows = ", ".join(
        f"{interval_label(a, b, zone)} ({units} {noun if units == 1 else noun + 's'})"
        for a, b, units in segments if units
    )
    active_outages = [row for row in closures if row.resource_id == resource.id]
    outages = ", ".join(
        f"{interval_label(row.starts_at, row.ends_at, zone)}"
        + (f" ({row.unavailable_quantity} unavailable)" if row.unavailable_quantity else " (full outage)")
        for row in active_outages
    )
    context = (" Outages: " + outages + ".") if outages else ""
    if not windows:
        return (f"{resource.name} has zero available capacity throughout the event and cannot support "
                f"{activity}.{context} Restore availability, add an eligible replacement, or review the mandatory requirements.")
    return (f"{resource.name} is unavailable for {activity} during {interval_label(start, end, zone)}."
            f"{context} Effective availability: {windows}. Choose a compatible time or an eligible resource.")


@dataclass(frozen=True)
class FixedDemand:
    title: str
    start: datetime
    end: datetime
    requirement: ResourceRequirement
    eligible: dict[str, int]


def continuous_capacity(segments, duration: timedelta) -> int:
    for quantity in sorted({units for _, _, units in segments if units}, reverse=True):
        length = timedelta()
        for start, end, units in segments:
            length = length + (end - start) if units >= quantity else timedelta()
            if length >= duration:
                return quantity
    return 0


def fixed_demands(activity, start, duration, requirements, resources, capacity, closures, zone):
    demands = []
    for requirement in requirements:
        setup = timedelta(minutes=activity.setup_minutes) if requirement.kind == "EQUIPMENT" else timedelta()
        teardown = timedelta(minutes=activity.teardown_minutes) if requirement.kind == "EQUIPMENT" else timedelta()
        length = timedelta(seconds=duration) + setup + teardown
        opens = start - setup if start else None
        closes = opens + length if opens else None
        candidates = [row for row in resources if matches_requirement(row, requirement)]
        eligible = {}
        for row in candidates:
            segments = capacity[row.id]
            if opens and closes:
                covered = segments and segments[0][0] <= opens and closes <= segments[-1][1]
                units = min((units for a, b, units in segments if intervals_overlap(a, b, opens, closes)), default=0) if covered else 0
            else:
                units = continuous_capacity(segments, length)
            if units:
                eligible[row.id] = units
        if len(candidates) == 1 and not eligible:
            row = candidates[0]
            segments = capacity[row.id]
            if opens and closes or not any(units for _, _, units in segments):
                return [], availability_message(row, activity.title, opens or segments[0][0], closes or segments[-1][1], zone, segments, closures)
        if not (opens and closes) and sum(eligible.values()) < requirement.units:
            return [], (f"{activity.title} needs {requirement.units} units of {requirement_label(requirement)}. "
                        f"At most {sum(eligible.values())} can be available for its full duration during the event. "
                        "Restore availability, add eligible replacements, or review the required quantity.")
        if opens and closes:
            demands.append(FixedDemand(activity.title, opens, closes, requirement, eligible))
    return demands, None


def fixed_capacity_issue(demands: list[FixedDemand], zone: ZoneInfo) -> str | None:
    by_requirement = defaultdict(list)
    for demand in demands:
        rule = demand.requirement
        by_requirement[
            rule.kind, capability_key(rule.role), capability_key(rule.capability)
        ].append(demand)
    for group in by_requirement.values():
        boundaries = sorted({time for demand in group for time in (demand.start, demand.end)})
        for start, end in zip(boundaries, boundaries[1:]):
            overlaps = [
                demand
                for demand in group
                if intervals_overlap(start, end, demand.start, demand.end)
            ]
            if not overlaps:
                continue
            inventory = {}
            for demand in overlaps:
                for resource_id, units in demand.eligible.items():
                    inventory[resource_id] = max(inventory.get(resource_id, 0), units)
            needed = sum(demand.requirement.units for demand in overlaps)
            available = sum(inventory.values())
            if needed > available:
                names = ", ".join(dict.fromkeys(demand.title for demand in overlaps))
                subject = requirement_label(overlaps[0].requirement)
                return (
                    f"{names} {'requires' if len(overlaps) == 1 else 'require'} {needed} {'unit' if needed == 1 else 'units'} of {subject} during "
                    f"{interval_label(start, end, zone)}, but only {available} {'is' if available == 1 else 'are'} available. "
                    "Review the mandatory times or add eligible resources."
                )
    return None

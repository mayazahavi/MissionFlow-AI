from collections import defaultdict

from ortools.graph.python import max_flow

from app.models import Resource, ResourceKind
from app.schemas import ResourceRequirement


def capability_key(value: str) -> str:
    return " ".join(value.casefold().split())


def missing_capabilities(required: list[str], supplied: list[str]) -> list[str]:
    available = {capability_key(value) for value in supplied}
    return sorted({value for value in required if capability_key(value) not in available})


def supports_role(resource: Resource, role: str) -> bool:
    if not role.strip() or resource.kind != ResourceKind.STAFF:
        return True
    roles = (resource.metadata_json or {}).get("roles", [])
    return isinstance(roles, list) and capability_key(role) in {capability_key(str(value)) for value in roles}


def matches_requirement(resource: Resource, requirement: ResourceRequirement) -> bool:
    return (
        resource.kind == requirement.kind
        and supports_role(resource, requirement.role)
        and (not requirement.capability or not missing_capabilities([requirement.capability], resource.capabilities or []))
    )


def requirement_label(requirement: ResourceRequirement) -> str:
    return " / ".join(filter(None, [requirement.role, requirement.capability]))


def unmet_requirements(requirements, assignments, resources) -> dict[ResourceKind, list[str]]:
    """Independently match committed quantities to demand. A unit can only count once."""
    if not requirements:
        return {}
    quantities = defaultdict(int)
    for assignment in assignments:
        resource = resources.get(assignment.resource_id)
        if resource:
            quantities[resource.id] += assignment.units

    graph = max_flow.SimpleMaxFlow()
    source, sink = 0, 1
    resource_nodes = {key: index for index, key in enumerate(quantities, start=2)}
    for key, node in resource_nodes.items():
        resource = resources[key]
        capacity = 1 if resource.kind == ResourceKind.STAFF else resource.quantity
        graph.add_arc_with_capacity(source, node, min(capacity, quantities[key]))
    demand_arcs = []
    for node, requirement in enumerate(requirements, start=2 + len(resource_nodes)):
        for key, resource_node in resource_nodes.items():
            if matches_requirement(resources[key], requirement):
                graph.add_arc_with_capacity(resource_node, node, requirement.units)
        demand_arcs.append(graph.add_arc_with_capacity(node, sink, requirement.units))
    status = graph.solve(source, sink)
    missing = defaultdict(list)
    for requirement, arc in zip(requirements, demand_arcs, strict=True):
        filled = graph.flow(arc) if status == graph.OPTIMAL else 0
        if gap := requirement.units - filled:
            missing[requirement.kind].append(f"{requirement_label(requirement)} × {gap}")
    return missing

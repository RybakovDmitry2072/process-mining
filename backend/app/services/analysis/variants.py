from collections import defaultdict
from collections.abc import Iterable

from app.api.schemas.logs import (
    VariantFilters,
    VariantItem,
    VariantSearchRequest,
    VariantSearchResponse,
    VariantSearchSummary,
)
from app.services.analysis.process import CaseTrace, iter_variant_items


def within_bounds(
    value: int | float, minimum: int | float | None, maximum: int | float | None
) -> bool:
    return (minimum is None or value >= minimum) and (
        maximum is None or value <= maximum
    )


def matches_variant_filters(item: VariantItem, filters: VariantFilters) -> bool:
    return (
        within_bounds(item.case_count, filters.min_case_count, filters.max_case_count)
        and within_bounds(
            item.case_share, filters.min_case_share, filters.max_case_share
        )
        and within_bounds(
            item.median_observed_duration_seconds,
            filters.min_median_duration_seconds,
            filters.max_median_duration_seconds,
        )
    )


def search_variants(
    traces: Iterable[CaseTrace], request: VariantSearchRequest
) -> VariantSearchResponse:
    durations: defaultdict[tuple[str, ...], list[float]] = defaultdict(list)
    case_count = 0
    for trace in traces:
        durations[trace.activities].append(trace.observed_duration_seconds)
        case_count += 1

    items = [
        item
        for item in iter_variant_items(durations, case_count)
        if matches_variant_filters(item, request.variant_filters)
    ]
    direction = -1 if request.sort_order == "desc" else 1
    items.sort(
        key=lambda item: (direction * getattr(item, request.sort_by), item.variant_id)
    )
    offset = (request.page - 1) * request.page_size

    return VariantSearchResponse(
        summary=VariantSearchSummary(
            case_count=case_count, variant_count=len(durations)
        ),
        items=items[offset : offset + request.page_size],
        page=request.page,
        page_size=request.page_size,
        total=len(items),
    )

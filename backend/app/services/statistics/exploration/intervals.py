from bisect import bisect_right
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from math import floor
from zoneinfo import ZoneInfo

from app.api.schemas.exploration import MAX_EXPLORE_BINS, ExploreInterval
from app.services.statistics.exploration.fields import InvalidExploration


@dataclass(frozen=True)
class TimeBuckets:
    zone: ZoneInfo
    seconds: int = 0
    days: int = 0
    months: int = 0

    @classmethod
    def from_interval(cls, interval: ExploreInterval, zone: ZoneInfo) -> "TimeBuckets":
        if interval.unit == "month":
            return cls(zone, months=int(interval.amount))
        if interval.unit in {"day", "week"}:
            return cls(
                zone, days=int(interval.amount) * (7 if interval.unit == "week" else 1)
            )
        return cls(zone, seconds=interval.fixed_seconds())

    def start(self, at: datetime) -> datetime:
        if self.seconds:
            boundary = floor(at.timestamp() / self.seconds) * self.seconds
            return datetime.fromtimestamp(boundary, timezone.utc)

        local = at.astimezone(self.zone)
        if self.months:
            month = self.month_index(local)
            return self.month_start(month - month % self.months)

        # The first day of year 1 is a Monday, which also anchors calendar weeks.
        day = local.toordinal() - 1
        midnight = datetime.fromordinal(day - day % self.days + 1)
        return midnight.replace(tzinfo=self.zone).astimezone(timezone.utc)

    def advance(self, start: datetime) -> datetime:
        try:
            if self.seconds:
                return start + timedelta(seconds=self.seconds)
            local = start.astimezone(self.zone)
            if self.months:
                return self.month_start(self.month_index(local) + self.months)
            midnight = local.replace(hour=0, minute=0, second=0, microsecond=0, fold=0)
            return (midnight + timedelta(days=self.days)).astimezone(timezone.utc)
        except (OverflowError, ValueError) as error:
            raise InvalidExploration(
                "Интервал выходит за поддерживаемый диапазон дат."
            ) from error

    @staticmethod
    def month_index(at: datetime) -> int:
        return (at.year - 1) * 12 + at.month - 1

    def month_start(self, index: int) -> datetime:
        year, month = divmod(index, 12)
        return datetime(year + 1, month + 1, 1, tzinfo=self.zone).astimezone(
            timezone.utc
        )


def histogram_bounds(
    low: float, high: float, bins: int, fixed_width: int | None
) -> list[float]:
    if fixed_width is not None:
        first = floor(low / fixed_width)
        last = floor(high / fixed_width)
        if last - first + 1 > MAX_EXPLORE_BINS:
            raise InvalidExploration(
                "В гистограмме больше 50 интервалов. Увеличь ширину интервала или сузь выборку."
            )
        return [index * fixed_width for index in range(first, last + 2)]

    width = (high - low) / bins
    bounds = sorted(
        {low + width * index for index in range(bins) if low + width * index < high}
        | {high}
    )
    if len(bounds) == 1:
        bounds.append(high)
    return bounds


def histogram_bin_index(bounds: list[float], value: float) -> int:
    return min(bisect_right(bounds, value) - 1, len(bounds) - 2)

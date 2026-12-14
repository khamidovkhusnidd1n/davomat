"""In-memory interval tracker for Telegram group videochat participants."""

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Dict, List, Optional


@dataclass
class Interval:
    joined_at: datetime
    left_at: Optional[datetime] = None
    log_id: Optional[str] = None

    def duration_sec(self, ref_end: datetime) -> int:
        end_dt = self.left_at or ref_end
        return max(0, int((end_dt - self.joined_at).total_seconds()))


@dataclass
class ParticipantState:
    telegram_id: int
    name: str
    intervals: List[Interval] = field(default_factory=list)

    @property
    def is_active(self) -> bool:
        return bool(self.intervals and self.intervals[-1].left_at is None)

    def join(self, ts: datetime, name: Optional[str] = None) -> Optional[Interval]:
        if name:
            self.name = name
        if self.is_active:
            return None
        iv = Interval(joined_at=ts)
        self.intervals.append(iv)
        return iv

    def leave(self, ts: datetime) -> Optional[Interval]:
        if not self.is_active:
            return None
        iv = self.intervals[-1]
        iv.left_at = ts
        return iv

    def total_seconds(self, ref_end: datetime) -> int:
        return sum(iv.duration_sec(ref_end) for iv in self.intervals)


@dataclass
class ActiveCallSession:
    session_id: str
    lesson_id: str
    group_id: str
    organization_id: str
    telegram_chat_id: int
    call_id: int
    started_at: datetime
    min_pct: int = 70
    participants: Dict[int, ParticipantState] = field(default_factory=dict)

    def mark_join(self, tg_id: int, name: str, ts: Optional[datetime] = None) -> Optional[Interval]:
        now = ts or datetime.now(timezone.utc)
        p = self.participants.get(tg_id)
        if not p:
            p = ParticipantState(telegram_id=tg_id, name=name or str(tg_id))
            self.participants[tg_id] = p
        return p.join(now, name)

    def mark_leave(self, tg_id: int, ts: Optional[datetime] = None) -> Optional[Interval]:
        now = ts or datetime.now(timezone.utc)
        p = self.participants.get(tg_id)
        if not p:
            return None
        return p.leave(now)

    def finalize(self, ended_at: Optional[datetime] = None, late_threshold_min: int = 10) -> dict:
        end_dt = ended_at or datetime.now(timezone.utc)
        total_call_sec = max(1, int((end_dt - self.started_at).total_seconds()))
        results = {}

        for tg_id, p in self.participants.items():
            if p.is_active:
                p.leave(end_dt)

            sec = p.total_seconds(end_dt)
            pct = round((sec / total_call_sec) * 100.0, 1)
            first_join = p.intervals[0].joined_at if p.intervals else end_dt
            late_min = max(0, int((first_join - self.started_at).total_seconds() // 60))

            if pct >= self.min_pct:
                status = "late" if late_min > late_threshold_min else "present"
            elif sec > 0:
                status = "late"
            else:
                status = "absent"

            results[tg_id] = {
                "telegram_id": tg_id,
                "name": p.name,
                "total_sec": sec,
                "pct": pct,
                "late_hours": max(1, round(late_min / 60)) if status == "late" else 0,
                "status": status,
                "join_count": len(p.intervals),
            }

        return {
            "ended_at": end_dt,
            "duration_sec": total_call_sec,
            "participant_count": len(self.participants),
            "participants": results,
        }

"""Supabase persistence and Telegram summary notifications for videochat sessions."""

import json
import urllib.request
from datetime import datetime, timezone, timedelta
from typing import Dict, List, Optional

TASHKENT_OFFSET = timedelta(hours=5)


def tashkent_today_str(dt: Optional[datetime] = None) -> str:
    now_utc = dt or datetime.now(timezone.utc)
    return (now_utc + TASHKENT_OFFSET).strftime("%Y-%m-%d")


def tashkent_hm(dt: Optional[datetime] = None) -> str:
    now_utc = dt or datetime.now(timezone.utc)
    return (now_utc + TASHKENT_OFFSET).strftime("%H:%M")


class SupabaseSync:
    def __init__(self, client, bot_token: str = ""):
        self.sb = client
        self.bot_token = bot_token

    def load_monitored_groups(self) -> Dict[int, dict]:
        res = (
            self.sb.table("groups")
            .select("id, name, organization_id, nazoratchi_id, telegram_chat_id, videochat_enabled, videochat_min_pct")
            .eq("videochat_enabled", True)
            .not_.is_("telegram_chat_id", "null")
            .neq("status", "archived")
            .execute()
        )
        mapping: Dict[int, dict] = {}
        for g in res.data or []:
            chat_id = g.get("telegram_chat_id")
            if chat_id is not None:
                mapping[int(chat_id)] = g
        return mapping

    def _lookup_user_id(self, tg_id: int) -> Optional[str]:
        res = (
            self.sb.table("users")
            .select("id")
            .eq("telegram_id", str(tg_id))
            .limit(1)
            .execute()
        )
        rows = res.data or []
        return rows[0]["id"] if rows else None

    def start_session(self, group: dict, call_id: int, started_at: datetime) -> tuple[str, str]:
        date_str = tashkent_today_str(started_at)
        title = f"Onlayn videochat ({tashkent_hm(started_at)})"

        lesson_res = (
            self.sb.table("lessons")
            .insert(
                {
                    "group_id": group["id"],
                    "lesson_date": date_str,
                    "title": title,
                    "start_time": tashkent_hm(started_at),
                    "lesson_type": "theory",
                }
            )
            .execute()
        )
        lesson_id = lesson_res.data[0]["id"]

        sess_res = (
            self.sb.table("videochat_sessions")
            .insert(
                {
                    "organization_id": group["organization_id"],
                    "group_id": group["id"],
                    "lesson_id": lesson_id,
                    "telegram_call_id": call_id,
                    "telegram_chat_id": int(group["telegram_chat_id"]),
                    "status": "live",
                    "started_at": started_at.isoformat(),
                }
            )
            .execute()
        )
        return sess_res.data[0]["id"], lesson_id

    def log_join(self, session_id: str, tg_id: int, name: str, joined_at: datetime) -> Optional[str]:
        user_id = self._lookup_user_id(tg_id)
        res = (
            self.sb.table("videochat_logs")
            .insert(
                {
                    "session_id": session_id,
                    "user_id": user_id,
                    "telegram_id": int(tg_id),
                    "participant_name": name,
                    "joined_at": joined_at.isoformat(),
                }
            )
            .execute()
        )
        return res.data[0]["id"] if res.data else None

    def log_leave(self, log_id: Optional[str], left_at: datetime, duration_sec: int) -> None:
        if not log_id:
            return
        self.sb.table("videochat_logs").update(
            {
                "left_at": left_at.isoformat(),
                "duration_sec": max(0, int(duration_sec)),
            }
        ).eq("id", log_id).execute()

    def finish_session(self, session_id: str, lesson_id: str, group: dict, summary: dict) -> None:
        ended_at: datetime = summary["ended_at"]
        self.sb.table("videochat_sessions").update(
            {
                "status": "ended",
                "ended_at": ended_at.isoformat(),
                "duration_sec": summary["duration_sec"],
                "participant_count": summary["participant_count"],
            }
        ).eq("id", session_id).execute()

        if lesson_id:
            self.sb.table("lessons").update(
                {"end_time": tashkent_hm(ended_at)}
            ).eq("id", lesson_id).execute()

        # Fetch active students in this group to mark present/late/absent
        st_res = (
            self.sb.table("students")
            .select("id, user_id, users(full_name, telegram_id)")
            .eq("group_id", group["id"])
            .eq("status", "active")
            .execute()
        )
        students = st_res.data or []
        participants = summary["participants"]

        attendance_rows = []
        present_cnt = 0
        late_cnt = 0
        absent_cnt = 0

        for st in students:
            tg_raw = (st.get("users") or {}).get("telegram_id")
            p_data = participants.get(int(tg_raw)) if tg_raw else None
            if p_data:
                st_status = p_data["status"]
                late_hours = p_data["late_hours"]
            else:
                st_status = "absent"
                late_hours = 0

            if st_status == "present":
                present_cnt += 1
            elif st_status == "late":
                late_cnt += 1
            else:
                absent_cnt += 1

            attendance_rows.append(
                {
                    "lesson_id": lesson_id,
                    "student_id": st["id"],
                    "status": st_status,
                    "late_hours": late_hours,
                    "source": "videochat",
                }
            )

        if attendance_rows:
            self.sb.table("attendance").upsert(
                attendance_rows,
                on_conflict="lesson_id,student_id",
            ).execute()

        self._notify_managers(group, summary, present_cnt, late_cnt, absent_cnt)

    def _notify_managers(self, group: dict, summary: dict, present: int, late: int, absent: int) -> None:
        if not self.bot_token:
            return
        mins = max(1, round(summary["duration_sec"] / 60))
        text = (
            f"🎥 <b>Videochat Yakunlandi — {group['name']}</b>\n\n"
            f"⏱ Davomiyligi: <b>{mins} daqiqa</b>\n"
            f"👥 Qatnashganlar: <b>{summary['participant_count']} kishi</b>\n"
            f"🟢 Keldi: <b>{present}</b> | ⏰ Kechikdi: <b>{late}</b> | 🔴 Kelmadi: <b>{absent}</b>"
        )
        res = (
            self.sb.table("users")
            .select("id, telegram_id, role")
            .eq("organization_id", group["organization_id"])
            .in_("role", ["sysadmin", "admin", "director", "nazoratchi"])
            .not_.is_("telegram_id", "null")
            .execute()
        )
        for u in res.data or []:
            if u["role"] == "nazoratchi" and u["id"] != group.get("nazoratchi_id"):
                continue
            self._send_tg(u["telegram_id"], text)

    def _send_tg(self, chat_id: str, html_text: str) -> None:
        url = f"https://api.telegram.org/bot{self.bot_token}/sendMessage"
        payload = json.dumps({"chat_id": chat_id, "text": html_text, "parse_mode": "HTML"}).encode("utf-8")
        req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=8):
                pass
        except Exception as err:
            print(f"[TG NOTIFY WARN] chat={chat_id}: {err}")

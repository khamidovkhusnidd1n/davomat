"""Telegram MTProto (Telethon) worker monitoring group videochats."""

import asyncio
import os
from datetime import datetime, timezone
from typing import Dict

from dotenv import load_dotenv
from supabase import create_client
from telethon import TelegramClient, events
from telethon.sessions import StringSession
from telethon.tl.functions.channels import GetFullChannelRequest
from telethon.tl.functions.phone import GetGroupCallParticipantsRequest
from telethon.tl.types import (
    GroupCallDiscarded,
    InputGroupCall,
    PeerChannel,
    PeerChat,
    UpdateGroupCall,
    UpdateGroupCallParticipants,
)

from sync_supabase import SupabaseSync
from tracker import ActiveCallSession

load_dotenv()

API_ID = int(os.environ["TG_API_ID"])
API_HASH = os.environ["TG_API_HASH"]
SESSION_STRING = os.environ["TG_SESSION_STRING"]
SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
BOT_TOKEN = os.getenv("BOT_TOKEN", "")
POLL_INTERVAL_SEC = int(os.getenv("POLL_INTERVAL_SEC", "30"))
LATE_THRESHOLD_MIN = int(os.getenv("LATE_THRESHOLD_MIN", "10"))


def normalize_chat_id(peer) -> int | None:
    if isinstance(peer, PeerChannel):
        return int(f"-100{peer.channel_id}")
    if isinstance(peer, PeerChat):
        return -int(peer.chat_id)
    return None


def extract_user_id(peer) -> int | None:
    return getattr(peer, "user_id", None)


async def run_agent() -> None:
    sb = create_client(SUPABASE_URL, SUPABASE_KEY)
    sync = SupabaseSync(sb, BOT_TOKEN)
    monitored_groups: Dict[int, dict] = sync.load_monitored_groups()
    active_calls_by_call_id: Dict[int, ActiveCallSession] = {}
    active_calls_by_chat_id: Dict[int, ActiveCallSession] = {}

    client = TelegramClient(StringSession(SESSION_STRING), API_ID, API_HASH)
    await client.start()
    print(f"[VIDEOCHAT-AGENT] Started. Monitored groups: {len(monitored_groups)}")

    @client.on(events.Raw)
    async def on_raw_update(update) -> None:
        if isinstance(update, UpdateGroupCall):
            chat_id = normalize_chat_id(update.peer)
            if not chat_id or chat_id not in monitored_groups:
                return
            call = update.call
            now = datetime.now(timezone.utc)

            if isinstance(call, GroupCallDiscarded):
                sess = active_calls_by_call_id.pop(call.id, None)
                if sess:
                    active_calls_by_chat_id.pop(sess.telegram_chat_id, None)
                    for tg_id, p in sess.participants.items():
                        if p.is_active:
                            iv = p.leave(now)
                            if iv:
                                sync.log_leave(iv.log_id, now, iv.duration_sec(now))
                    summary = sess.finalize(now, LATE_THRESHOLD_MIN)
                    sync.finish_session(sess.session_id, sess.lesson_id, monitored_groups[chat_id], summary)
                    print(f"[CALL ENDED] group={monitored_groups[chat_id]['name']} participants={summary['participant_count']}")
            else:
                if call.id not in active_calls_by_call_id:
                    grp = monitored_groups[chat_id]
                    sess_id, lesson_id = sync.start_session(grp, call.id, now)
                    sess = ActiveCallSession(
                        session_id=sess_id,
                        lesson_id=lesson_id,
                        group_id=grp["id"],
                        organization_id=grp["organization_id"],
                        telegram_chat_id=chat_id,
                        call_id=call.id,
                        started_at=now,
                        min_pct=int(grp.get("videochat_min_pct") or 70),
                    )
                    active_calls_by_call_id[call.id] = sess
                    active_calls_by_chat_id[chat_id] = sess
                    print(f"[CALL STARTED] group={grp['name']} session={sess_id}")

        elif isinstance(update, UpdateGroupCallParticipants):
            sess = active_calls_by_call_id.get(update.call.id)
            if not sess:
                return
            now = datetime.now(timezone.utc)
            users_map = {}
            for p in update.participants:
                tg_id = extract_user_id(p.peer)
                if not tg_id:
                    continue
                if getattr(p, "left", False):
                    iv = sess.mark_leave(tg_id, now)
                    if iv:
                        sync.log_leave(iv.log_id, now, iv.duration_sec(now))
                else:
                    if tg_id not in users_map:
                        try:
                            ent = await client.get_entity(tg_id)
                            users_map[tg_id] = f"{getattr(ent, 'first_name', '')} {getattr(ent, 'last_name', '')}".strip() or str(tg_id)
                        except Exception:
                            users_map[tg_id] = str(tg_id)
                    iv = sess.mark_join(tg_id, users_map[tg_id], now)
                    if iv:
                        iv.log_id = sync.log_join(sess.session_id, tg_id, users_map[tg_id], now)

    async def backup_poll_loop() -> None:
        while True:
            await asyncio.sleep(POLL_INTERVAL_SEC)
            try:
                monitored_groups.clear()
                monitored_groups.update(sync.load_monitored_groups())

                for chat_id, grp in list(monitored_groups.items()):
                    if chat_id not in active_calls_by_chat_id:
                        continue
                    sess = active_calls_by_chat_id[chat_id]
                    try:
                        full = await client(GetFullChannelRequest(chat_id))
                        call_input = getattr(full.full_chat, "call", None)
                        if not isinstance(call_input, InputGroupCall):
                            continue
                        res = await client(
                            GetGroupCallParticipantsRequest(
                                call=call_input,
                                ids=[],
                                sources=[],
                                offset="",
                                limit=200,
                            )
                        )
                        now = datetime.now(timezone.utc)
                        present_ids = set()
                        entity_names = {u.id: f"{u.first_name or ''} {u.last_name or ''}".strip() for u in (res.users or [])}
                        for p in res.participants:
                            tg_id = extract_user_id(p.peer)
                            if tg_id and not getattr(p, "left", False):
                                present_ids.add(tg_id)
                                iv = sess.mark_join(tg_id, entity_names.get(tg_id, str(tg_id)), now)
                                if iv:
                                    iv.log_id = sync.log_join(sess.session_id, tg_id, entity_names.get(tg_id, str(tg_id)), now)
                        for tg_id, st in list(sess.participants.items()):
                            if st.is_active and tg_id not in present_ids:
                                iv = sess.mark_leave(tg_id, now)
                                if iv:
                                    sync.log_leave(iv.log_id, now, iv.duration_sec(now))
                    except Exception as poll_err:
                        print(f"[POLL WARN] chat={chat_id}: {poll_err}")
            except Exception as loop_err:
                print(f"[POLL LOOP ERR] {loop_err}")

    await asyncio.gather(client.run_until_disconnected(), backup_poll_loop())


if __name__ == "__main__":
    asyncio.run(run_agent())

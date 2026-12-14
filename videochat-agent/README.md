# Videochat Attendance AI Agent

Python + Telethon (MTProto) worker for monitoring Telegram group videochats and syncing attendance to Supabase.

## Setup
1. `pip install -r requirements.txt`
2. Copy `.env.example` to `.env` and fill in `TG_API_ID`, `TG_API_HASH`, `TG_SESSION_STRING`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `BOT_TOKEN`.
3. Generate `TG_SESSION_STRING` using a dedicated monitoring Telegram account (make it admin in target groups).
4. Run `python main.py`.

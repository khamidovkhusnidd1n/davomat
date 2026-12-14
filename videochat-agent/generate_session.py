"""One-time helper to generate TG_SESSION_STRING for videochat-agent/.env."""

import os
from dotenv import load_dotenv
from telethon.sync import TelegramClient
from telethon.sessions import StringSession

load_dotenv()

api_id = int(os.getenv("TG_API_ID") or input("TG_API_ID: ").strip())
api_hash = os.getenv("TG_API_HASH") or input("TG_API_HASH: ").strip()

with TelegramClient(StringSession(), api_id, api_hash) as client:
    print("\nTG_SESSION_STRING:\n")
    print(client.session.save())

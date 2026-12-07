import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json(
    { error: 'Deprecated webhook endpoint. Use /api/telegram/webhook.' },
    { status: 410 }
  );
}

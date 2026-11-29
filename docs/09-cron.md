# Cron Jobs

## Backend: Reminder Endpoint

### API Route
```python
from fastapi import APIRouter, HTTPException, Header

router = APIRouter()

@router.post("/api/cron/reminders")
async def send_reminders(authorization: str = Header(None)):
    # Verify cron secret
    if authorization != f"Bearer {os.environ['CRON_SECRET']}":
        raise HTTPException(401, "Unauthorized")
    
    # Find pending requests older than 24 hours
    old_requests = await db.execute("""
        SELECT * FROM approval_requests 
        WHERE status = 'pending' 
        AND created_at < NOW() - INTERVAL '24 hours'
    """)
    
    for req in old_requests:
        await send_reminder_email(req)
    
    return {"sent": len(old_requests)}
```

### Render Cron Setup
1. Add Cron Job service on Render ($7/mo)
2. Schedule: every 30 minutes
3. URL: `https://your-backend.onrender.com/api/cron/reminders`
4. Headers:
   - Authorization: Bearer YOUR_CRON_SECRET

### What It Does
- Finds all pending requests > 24 hours old
- Re-sends approval email to approver
- Logs activity
## Implemented: Scheduled Sends and Deferred Re-asks

### `send-scheduled-requests` (Supabase Edge Function, every 5 min)

Source: `supabase/functions/send-scheduled-requests/index.ts`; schedule declared in `supabase.toml`:

```toml
[functions.send-scheduled-requests]
schedule = { cron = "*/5 * * * *" }   # UTC
```

It selects `approval_requests` where `status = 'scheduled'` and `scheduled_send_at <= now()`, claims each
row atomically (single-row update still guarded on `status = 'scheduled'`), then hands it to the backend,
which emails the approver and flips the row to `pending`.

### Receiver "Later" reuses the same job

The approver's **Later** choice on `/action` needs no new cron entry — it moves the row into the
existing scheduled path:

- `status: pending → scheduled`, `scheduled_send_at = deferred_to`, `deferral_count + 1`.
- `first_sent_at` is preserved (backfilled from `sent_at` on existing rows) and is never taken from
  `created_at`, so drafts stay out of the deferral window.
- `deferred_to` must fall on or before `first_sent_at + max_deferral_days` (per-request, chosen on the
  new-request form, default 90 days, 1–365). The comparison is by date, so a receiver may use any time on
  the cap day.
- When `scheduled_send_at` arrives, the same job re-sends the request: `[Re-ask]` subject prefix, a blue
  re-ask banner, and a fresh Message-ID threaded to the original (Gmail provider).
- The requester is notified through the `pending → scheduled` template in `backend/services/email.py`,
  and the dashboard shows **Deferred to [date]**.

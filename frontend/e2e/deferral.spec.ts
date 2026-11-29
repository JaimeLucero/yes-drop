import { test, expect, type Page } from '@playwright/test'
import { format } from 'date-fns'
import { signIn } from './support/auth'

const BACKEND_URL = 'http://localhost:8000'
const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
}

type BackendCall = { method: string; path: string; body: string }
type BackendReply = { status?: number; body: unknown } | undefined

function daysFromNow(days: number): Date {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d
}

/** Receiver-local 9 AM, the way the action page builds its presets. */
function at9am(d: Date): Date {
  const copy = new Date(d.getTime())
  copy.setHours(9, 0, 0, 0)
  return copy
}

/** Local yyyy-MM-dd, the way the action page formats the date input bounds. */
function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Mocks every backend call and records each request for later assertions. */
async function mockBackend(page: Page, respond: (call: BackendCall) => BackendReply) {
  const calls: BackendCall[] = []
  await page.route(`${BACKEND_URL}/**`, async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS_HEADERS })
    }
    const call: BackendCall = {
      method: request.method(),
      path: new URL(request.url()).pathname,
      body: request.postData() ?? '',
    }
    calls.push(call)
    const result = respond(call)
    return route.fulfill({
      status: result?.status ?? 200,
      contentType: 'application/json',
      headers: CORS_HEADERS,
      body: JSON.stringify(result?.body ?? {}),
    })
  })
  return calls
}

test('receiver Later page enforces the cap and posts defer_until', async ({ page }) => {
  const cap = daysFromNow(45)
  const calls = await mockBackend(page, ({ method, path }) => {
    if (method === 'GET' && path.startsWith('/api/public/requests/')) {
      return {
        body: {
          title: 'Q3 Marketing Budget',
          message: 'Please review the attached budget.',
          file_url: null,
          status: 'pending',
          requester: 'tester@example.com',
          deadline: null,
          sent_at: new Date().toISOString(),
          defer_until: cap.toISOString(),
          deferral_count: 0,
          max_deferral_days: 45,
        },
      }
    }
    if (method === 'POST' && path === '/action/confirm') return { body: {} }
    return undefined
  })

  await page.goto('/action?token=tok-later&action=later')

  await expect(page.getByRole('heading', { name: 'Ask me again later' })).toBeVisible()
  await expect(
    page.getByText(/The sender allows this request to be deferred until/)
  ).toContainText(format(cap, 'MMM d, yyyy'))
  await expect(page.locator('input[type="date"]')).toHaveAttribute('max', ymd(cap))

  // The 3-month preset sits past the 45-day cap, so it must be unusable.
  await expect(page.getByRole('button', { name: 'In 1 week' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'In 1 month' })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'In 3 months' })).toBeDisabled()

  // Nothing chosen yet: the submit stays disabled.
  const schedule = page.getByRole('button', { name: 'Schedule re-ask' })
  await expect(schedule).toBeDisabled()

  await page.getByRole('button', { name: 'In 1 week' }).click()
  await expect(schedule).toBeEnabled()
  await schedule.click()

  await expect(page.getByRole('heading', { name: 'All set' })).toBeVisible()
  await expect(page.getByText(/We'll ask you again on/)).toBeVisible()

  const post = calls.find((c) => c.method === 'POST' && c.path === '/action/confirm')
  expect(post, 'the decision must be POSTed to /action/confirm').toBeTruthy()
  const params = new URLSearchParams(post!.body)
  expect(params.get('token')).toBe('tok-later')
  expect(params.get('action')).toBe('later')
  expect(params.get('defer_until')).toBe(at9am(daysFromNow(7)).toISOString())
  expect(params.get('feedback')).toBeNull()
})

test('dashboard presents a deferred request as Deferred, not Scheduled', async ({ page }) => {
  await signIn(page)
  const deferredTo = daysFromNow(6)
  const deferredRequest = {
    id: 'req-deferred',
    user_id: 'user-1',
    requester_email: 'tester@example.com',
    sender_email: null,
    sender_name: null,
    approver_email: 'jane@acme.com',
    title: 'Q3 Marketing Budget',
    message: 'Please review the attached budget.',
    file_url: null,
    feedback: null,
    viewed_at: null,
    view_count: 1,
    status: 'scheduled',
    scheduled_send_at: deferredTo.toISOString(),
    sent_at: null,
    deadline: null,
    deadline_days: 3,
    max_deferral_days: 90,
    deferral_count: 1,
    deferred_to: deferredTo.toISOString(),
    deferred_at: new Date().toISOString(),
    first_sent_at: new Date().toISOString(),
    follow_up_strategy: null,
    reminders: [],
    created_at: daysFromNow(-3).toISOString(),
    updated_at: new Date().toISOString(),
  }

  await mockBackend(page, ({ path }) => {
    if (path === '/api/requests') return { body: [deferredRequest] }
    if (path === '/api/stats/me') return { body: { total: 1, by_status: { scheduled: 1 } } }
    if (path === '/api/google/status') {
      return { body: { connected: true, email: 'tester@example.com' } }
    }
    return undefined
  })

  await page.goto('/dashboard?id=req-deferred')

  // List row preview reads the re-ask date instead of the message body.
  await expect(page.getByText(/^Deferred to \w+ \d{1,2}/)).toBeVisible()
  // Detail header badge replaces the generic Scheduled pill.
  await expect(page.getByText('Deferred', { exact: true })).toBeVisible()
  await expect(page.getByText('Scheduled for')).toHaveCount(0)
  await expect(page.getByText('Re-ask scheduled')).toBeVisible()
  await expect(page.getByText(/back in their inbox/)).toHaveCount(0)
})

test('new request form sends max_deferral_days to the backend', async ({ page }) => {
  await signIn(page)
  const calls = await mockBackend(page, ({ method, path }) => {
    if (path === '/api/requests' && method === 'GET') return { body: [] }
    if (path === '/api/requests' && method === 'POST') {
      return {
        status: 201,
        body: {
          id: 'req-new',
          status: 'pending',
          title: 'Q3 Marketing Budget',
          approver_email: 'jane@acme.com',
        },
      }
    }
    if (path === '/api/stats/me') return { body: { total: 0, by_status: {} } }
    if (path === '/api/google/status') {
      return { body: { connected: true, email: 'tester@example.com' } }
    }
    return undefined
  })

  await page.goto('/requests/new')

  const select = page.locator('#max-deferral')
  await expect(page.getByLabel('Approver may defer up to')).toBeVisible()
  await expect(select).toHaveValue('90')

  await select.selectOption('30')
  await page.locator('#approver_email').fill('jane@acme.com')
  await page.locator('#title').fill('Q3 Marketing Budget')
  await page.getByRole('button', { name: 'Send request' }).click()

  await page.waitForURL('**/dashboard')

  const post = calls.find((c) => c.method === 'POST' && c.path === '/api/requests')
  expect(post, 'the request must be POSTed to /api/requests').toBeTruthy()
  const payload = JSON.parse(post!.body)
  expect(payload.max_deferral_days).toBe(30)
  expect(payload.deadline_days).toBeGreaterThan(0)
})

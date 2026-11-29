'use client'

import { useSearchParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { addMonths, addWeeks, format, setHours, setMilliseconds, setMinutes, setSeconds } from 'date-fns'
import { CheckCircle, XCircle, Loader2, PenLine, FileCheck2, Calendar } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BrandLogo } from '@/components/brand-logo'
import { RequestContextCard } from '@/components/request-context-card'
import { getPublicRequest, type PublicRequest } from '@/lib/api'

const DocumentEditor = dynamic(() => import('@/components/document-editor/document-editor'), { ssr: false })

export default function ActionContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const token = searchParams.get('token')
  const action = searchParams.get('action')
  const invalidLink = !token || !action || !['approve', 'reject', 'later'].includes(action)
  const [status, setStatus] = useState<'form' | 'loading' | 'success' | 'error'>(
    invalidLink ? 'error' : 'form'
  )
  const [message, setMessage] = useState(
    invalidLink ? 'This link is invalid or has expired. Ask the requester to resend it.' : ''
  )
  const [feedback, setFeedback] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [req, setReq] = useState<PublicRequest | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [signedUrl, setSignedUrl] = useState<string | null>(null)
  const [selectedDefer, setSelectedDefer] = useState<string | null>(null)

  const isApprove = action === 'approve'
  const isLater = action === 'later'
  const isPdf = !!req?.file_url && /\.pdf($|\?)/i.test(req.file_url)

  // Receiver-local 9 AM, stored as UTC by toISOString().
  const atReceiverNineAm = (date: Date) =>
    setMilliseconds(setSeconds(setMinutes(setHours(date, 9), 0), 0), 0)
  const deferPresets = [
    { label: 'In 1 week', date: atReceiverNineAm(addWeeks(new Date(), 1)) },
    { label: 'In 1 month', date: atReceiverNineAm(addMonths(new Date(), 1)) },
    { label: 'In 3 months', date: atReceiverNineAm(addMonths(new Date(), 3)) },
  ]
  const maxDeferral = req?.defer_until ? new Date(req.defer_until) : null
  const isValidDeferDate = (date: Date) =>
    date > new Date() && (!maxDeferral || date <= maxDeferral)

  useEffect(() => {
    if (token) getPublicRequest(token).then(setReq).catch(() => {})
  }, [token])

  const handleSubmit = async () => {
    if (!token) return
    setIsSubmitting(true)
    setStatus('loading')

    try {
      // POST (not GET) so recording a decision is never a side-effecting GET;
      // passive email link-scanners can't trip it. Backend reads form fields.
      const body = new URLSearchParams({
        token,
        action: action || '',
        ...(feedback && { feedback }),
        ...(isLater && selectedDefer && { defer_until: selectedDefer }),
      })
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000'}/action/confirm`,
        { method: 'POST', body }
      )

      if (response.ok) {
        setStatus('success')
        if (isLater) {
          setMessage(
            `Got it. We'll ask you again on ${
              selectedDefer ? format(new Date(selectedDefer), 'MMM d, yyyy') : 'that date'
            }.`
          )
        } else {
          setMessage(
            isApprove
              ? 'You approved this request. The requester has been notified.'
              : 'You rejected this request. The requester has been notified.'
          )
        }
      } else {
        setStatus('error')
        setMessage(
          isLater
            ? "We couldn't schedule that date. Try an earlier one."
            : "We couldn't record your decision. Try again in a moment."
        )
      }
    } catch (error) {
      setStatus('error')
      setMessage('A network error stopped us from saving your decision. Try again.')
      console.error(error)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-muted/30 px-4">
      <div className="mb-8">
        <BrandLogo href="/" />
      </div>

      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-sm">
        {status === 'form' && (
          <div className="space-y-5">
            {/* Full request context, so deciding never requires going back to
                the email. Everything here was already in that email. */}
            {req && <RequestContextCard req={req} />}

            <div>
              <h1 className="text-xl font-heading font-semibold text-foreground">
                {isLater
                  ? 'Ask me again later'
                  : isApprove
                    ? 'Approve this request?'
                    : 'Reject this request?'}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {isLater
                  ? "Pick a date and we'll bring this back to your inbox."
                  : isApprove
                    ? 'Add a note if you want, then confirm your approval.'
                    : 'Let the requester know why so they can follow up.'}
              </p>
            </div>

            {isApprove && isPdf && (
              <div className="rounded-lg border border-border bg-secondary/40 p-3">
                <div className="flex items-center gap-2">
                  <PenLine className="h-4 w-4 text-primary" />
                  <span className="text-sm font-medium text-foreground">Sign or edit the document</span>
                  <span className="text-xs text-muted-foreground">(optional)</span>
                </div>
                {signedUrl ? (
                  <p className="mt-2 flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400">
                    <FileCheck2 className="h-4 w-4" /> Signed copy attached
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditorOpen(true)}
                    className="mt-2 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    Open editor
                  </button>
                )}
              </div>
            )}

            {isLater ? (
              <div className="space-y-3">
                <div className="grid gap-2 sm:grid-cols-3">
                  {deferPresets.map((preset) => {
                    const disabled = !isValidDeferDate(preset.date)
                    const selected =
                      !!selectedDefer &&
                      format(new Date(selectedDefer), 'yyyy-MM-dd') ===
                        format(preset.date, 'yyyy-MM-dd')
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        disabled={disabled}
                        onClick={() => setSelectedDefer(preset.date.toISOString())}
                        className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-foreground hover:bg-secondary'
                        }`}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <Calendar className="h-4 w-4 text-muted-foreground" />
                    Or pick a date
                  </label>
                  <input
                    type="date"
                    min={format(new Date(), 'yyyy-MM-dd')}
                    max={maxDeferral ? format(maxDeferral, 'yyyy-MM-dd') : undefined}
                    value={selectedDefer ? format(new Date(selectedDefer), 'yyyy-MM-dd') : ''}
                    onChange={(e) => {
                      if (!e.target.value) {
                        setSelectedDefer(null)
                        return
                      }
                      const [year, month, day] = e.target.value.split('-').map(Number)
                      setSelectedDefer(
                        atReceiverNineAm(new Date(year, month - 1, day)).toISOString()
                      )
                    }}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/20"
                  />
                </div>
                {maxDeferral && (
                  <p className="text-xs text-muted-foreground">
                    The sender allows this request to be deferred until{' '}
                    {format(maxDeferral, 'MMM d, yyyy')}.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <label className="text-sm font-medium text-foreground">
                  Feedback {isApprove ? '(optional)' : '(required)'}
                </label>
                <textarea
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  placeholder={isApprove ? 'Any comments or notes?' : 'Why are you rejecting this request?'}
                  className="min-h-24 w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/20"
                />
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <Button onClick={() => router.push('/')} variant="outline" className="flex-1">
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={
                  isSubmitting ||
                  (isLater ? !selectedDefer : !isApprove && !feedback.trim())
                }
                className="flex-1"
                variant={isLater || isApprove ? 'default' : 'destructive'}
              >
                {isLater ? 'Schedule re-ask' : isApprove ? 'Approve' : 'Reject'}
              </Button>
            </div>
          </div>
        )}

        {status === 'loading' && (
          <div className="space-y-4 py-6 text-center">
            <Loader2 className="mx-auto h-12 w-12 animate-spin text-primary" />
            <h1 className="text-lg font-heading font-semibold text-foreground">Saving your decision…</h1>
            <p className="text-sm text-muted-foreground">This only takes a second.</p>
          </div>
        )}

        {status === 'success' && (
          <div className="space-y-4 py-6 text-center">
            <CheckCircle className="mx-auto h-12 w-12 text-emerald-500" />
            <h1 className="text-lg font-heading font-semibold text-foreground">All set</h1>
            <p className="text-sm text-muted-foreground">{message}</p>
            <Button onClick={() => router.push('/')} className="w-full">
              Done
            </Button>
          </div>
        )}

        {status === 'error' && (
          <div className="space-y-4 py-6 text-center">
            <XCircle className="mx-auto h-12 w-12 text-red-500" />
            <h1 className="text-lg font-heading font-semibold text-foreground">Something went wrong</h1>
            <p className="text-sm text-muted-foreground">{message}</p>
            <Button onClick={() => router.push('/')} className="w-full">
              Back to home
            </Button>
          </div>
        )}
      </div>

      {editorOpen && token && req?.file_url && (
        <DocumentEditor
          fileUrl={req.file_url}
          token={token}
          onAttached={(url) => {
            setSignedUrl(url)
            setEditorOpen(false)
          }}
          onClose={() => setEditorOpen(false)}
        />
      )}
    </div>
  )
}

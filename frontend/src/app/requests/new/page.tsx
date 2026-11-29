'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createRequest, uploadFile, createDraft, type Reminder, type ComposeResult } from '@/lib/api'
import { Upload, AlertCircle, CheckCircle, Calendar, Clock } from 'lucide-react'
import { AuthGuard } from '@/components/auth-guard'
import { ScheduleModal } from '@/components/schedule-modal'
import { ReminderPlanner } from '@/components/reminders/reminder-planner'
import { AiComposeBox } from '@/components/requests/ai-compose'
import { startCreateFormTour } from '@/components/dashboard/product-tour'
import { ConnectGmailBanner, useGoogleStatus, SEND_PROVIDER } from '@/components/connect-gmail'
import { format } from 'date-fns'

function NewRequestForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const welcome = searchParams.get('welcome') === '1'
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Second leg of the product tour: walk the form fields.
  const tourStarted = useRef(false)
  useEffect(() => {
    if (tourStarted.current) return
    if (searchParams.get('tour') === '1') {
      tourStarted.current = true
      const t = setTimeout(startCreateFormTour, 600)
      return () => clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const [approverEmail, setApproverEmail] = useState('')
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [fileUrl, setFileUrl] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const { data: gmail } = useGoogleStatus()
  const [action, setAction] = useState<'send' | 'draft' | 'schedule'>('send')
  const [scheduledTime, setScheduledTime] = useState('')
  const [deadlineDateTime, setDeadlineDateTime] = useState<string>('')
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [maxDeferralDays, setMaxDeferralDays] = useState(90)
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false)

  const mutation = useMutation({
    mutationFn: async (data: { approver_email: string; title: string; message?: string; file_url?: string }) => {
      // Reminders carry absolute times (no day rounding); empty when disabled.
      const activeReminders = reminders
      const deadlineDays = deadlineDateTime ? calculateDaysUntil(deadlineDateTime) : 3

      if (action === 'draft') {
        return createDraft(data)
      } else if (action === 'schedule') {
        return createRequest({
          ...data,
          scheduled_send_at: scheduledTime,
          deadline_days: deadlineDays,
          max_deferral_days: maxDeferralDays,
          reminders: activeReminders,
        })
      } else {
        return createRequest({
          ...data,
          deadline_days: deadlineDays,
          max_deferral_days: maxDeferralDays,
          reminders: activeReminders,
        })
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['requests'] })
      router.push('/dashboard')
    },
  })

  // Apply an AI-composed automation into the editable form. Nothing sends here.
  const applyComposed = (r: ComposeResult) => {
    setApproverEmail(r.approver_email || '')
    setTitle(r.title)
    setMessage(r.message || '')
    setDeadlineDateTime(r.deadline || '')
    setReminders(r.reminders || [])
    if (r.scheduled_send_at) {
      setAction('schedule')
      setScheduledTime(r.scheduled_send_at)
    } else {
      setAction('send')
      setScheduledTime('')
    }
  }

  function calculateDaysUntil(datetimeString: string): number {
    const now = new Date()
    const target = new Date(datetimeString)
    const diffMs = target.getTime() - now.getTime()
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24))
    return Math.max(1, diffDays)
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    if (!selectedFile) return
    await uploadFileHandler(selectedFile)
  }

  const uploadFileHandler = async (selectedFile: File) => {
    setUploading(true)
    try {
      const url = await uploadFile(selectedFile)
      setFileUrl(url)
      setFile(selectedFile)
    } catch (err) {
      console.error('Upload failed:', err)
    } finally {
      setUploading(false)
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(true)
  }

  const handleDragLeave = () => {
    setDragOver(false)
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const droppedFile = e.dataTransfer.files?.[0]
    if (droppedFile) {
      await uploadFileHandler(droppedFile)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (action === 'schedule' && !scheduledTime) {
      return
    }
    mutation.mutate({
      approver_email: approverEmail,
      title,
      message: message || undefined,
      file_url: fileUrl || undefined,
    })
  }

  return (
    <AuthGuard>
    <div className="min-h-screen bg-background">
      {/* Form */}
      <main className="mx-auto max-w-3xl px-6 py-8">
        {welcome && (
          <div className="mb-6 flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
            <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="text-sm font-medium text-foreground">You&apos;re in. Send your first approval request</p>
              <p className="text-sm text-muted-foreground">Add an approver and a title, then hit send. That&apos;s the whole thing.</p>
            </div>
          </div>
        )}
        <div className="mb-8">
          <h1 className="text-2xl font-heading font-semibold text-foreground">New request</h1>
          <p className="mt-1 text-sm text-muted-foreground">Send it now, save a draft, or schedule it for later.</p>
        </div>
        <div className="mb-8">
          <AiComposeBox onApply={applyComposed} />
        </div>
        {action !== 'draft' && <ConnectGmailBanner />}
        <form onSubmit={handleSubmit} className="space-y-8">
          {/* Approver Email */}
          <div className="group">
            <label htmlFor="approver_email" className="block text-sm font-heading font-semibold text-foreground mb-3 uppercase tracking-wide">
              Approver Email <span className="text-red-500">*</span>
            </label>
            <div className="relative" data-tour="approver">
              <input
                id="approver_email"
                type="email"
                value={approverEmail}
                onChange={(e) => setApproverEmail(e.target.value)}
                placeholder="approver@example.com"
                required
                className="w-full px-5 py-3 bg-card border border-border rounded-lg text-foreground placeholder:text-foreground/40 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
              />
            </div>
            <p className="text-xs text-foreground/50 mt-2">The email address of the person who needs to approve this request</p>
          </div>

          {/* Title */}
          <div className="group">
            <label htmlFor="title" className="block text-sm font-heading font-semibold text-foreground mb-3 uppercase tracking-wide">
              Request Title <span className="text-red-500">*</span>
            </label>
            <input
              id="title"
              data-tour="title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Q3 2024 Budget Approval"
              required
              className="w-full px-5 py-3 bg-card border border-border rounded-lg text-foreground placeholder:text-foreground/40 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
            />
            <p className="text-xs text-foreground/50 mt-2">A clear, concise title for this approval request</p>
          </div>

          {/* Message */}
          <div className="group">
            <label htmlFor="message" className="block text-sm font-heading font-semibold text-foreground mb-3 uppercase tracking-wide">
              Message <span className="text-foreground/50 font-normal text-xs">(optional)</span>
            </label>
            <textarea
              id="message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Add any context or details that will help the approver make a decision..."
              rows={5}
              className="w-full px-5 py-3 bg-card border border-border rounded-lg text-foreground placeholder:text-foreground/40 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all resize-none"
            />
            <p className="text-xs text-foreground/50 mt-2">Provide context to help your approver make a decision</p>
          </div>

          {/* File Upload */}
          <div className="group">
            <label className="block text-sm font-heading font-semibold text-foreground mb-3 uppercase tracking-wide">
              Attachments <span className="text-foreground/50 font-normal text-xs">(optional)</span>
            </label>
            <div
              data-tour="attachments"
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`relative rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
                dragOver
                  ? 'border-primary bg-primary/5'
                  : 'border-border bg-card hover:border-primary/50 hover:bg-muted/50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                onChange={handleFileChange}
                disabled={uploading}
                className="hidden"
              />

              {!file && (
                <div className="space-y-4">
                  <div className="flex justify-center">
                    <div className="rounded-xl bg-primary/10 p-4">
                      <Upload className="h-8 w-8 text-primary" />
                    </div>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="font-semibold text-primary transition-colors hover:text-primary/80"
                    >
                      Click to upload
                    </button>
                    <span className="mx-2 text-muted-foreground">or drag and drop</span>
                  </div>
                  <p className="text-xs text-foreground/50 font-medium">PNG, JPG, PDF, Excel, Word, or any file up to 10MB</p>
                </div>
              )}

              {uploading && (
                <div className="space-y-3">
                  <div className="flex justify-center">
                    <div className="inline-block animate-spin h-6 w-6 border-2 border-primary border-t-transparent rounded-full"></div>
                  </div>
                  <p className="text-sm text-foreground/60 font-medium">Uploading...</p>
                </div>
              )}

              {file && fileUrl && (
                <div className="space-y-4">
                  <div className="flex justify-center">
                    <div className="rounded-xl bg-emerald-50 p-4 dark:bg-emerald-950/30">
                      <CheckCircle className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
                    </div>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">{file.name}</p>
                    <p className="text-xs text-foreground/50 mt-2">
                      {(file.size / 1024 / 1024).toFixed(2)} MB
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFile(null)
                      setFileUrl(null)
                      if (fileInputRef.current) fileInputRef.current.value = ''
                    }}
                    className="text-sm text-primary hover:text-primary/80 transition-colors font-semibold"
                  >
                    Replace file
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Action Selection */}
          <div className="group">
            <label className="block text-sm font-heading font-semibold text-foreground mb-3 uppercase tracking-wide">
              What do you want to do?
            </label>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className={`relative flex items-center p-4 border rounded-lg cursor-pointer transition-all ${
                action === 'send'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}>
                <input
                  type="radio"
                  name="action"
                  value="send"
                  checked={action === 'send'}
                  onChange={(e) => setAction(e.target.value as 'send' | 'draft' | 'schedule')}
                  className="mr-3"
                />
                <div>
                  <p className="font-semibold text-foreground">Send now</p>
                  <p className="text-xs text-muted-foreground">Send immediately to the approver</p>
                </div>
              </label>

              <label className={`relative flex items-center p-4 border rounded-lg cursor-pointer transition-all ${
                action === 'draft'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}>
                <input
                  type="radio"
                  name="action"
                  value="draft"
                  checked={action === 'draft'}
                  onChange={(e) => setAction(e.target.value as 'send' | 'draft' | 'schedule')}
                  className="mr-3"
                />
                <div>
                  <p className="font-semibold text-foreground">Save draft</p>
                  <p className="text-xs text-muted-foreground">Save for later</p>
                </div>
              </label>

              <label className={`relative flex items-center p-4 border rounded-lg cursor-pointer transition-all ${
                action === 'schedule'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}>
                <input
                  type="radio"
                  name="action"
                  value="schedule"
                  checked={action === 'schedule'}
                  onChange={(e) => setAction(e.target.value as 'send' | 'draft' | 'schedule')}
                  className="mr-3"
                />
                <div>
                  <p className="font-semibold text-foreground">Schedule</p>
                  <p className="text-xs text-muted-foreground">Send at a specific time</p>
                </div>
              </label>
            </div>
          </div>

          {/* Schedule Time Picker */}
          {action === 'schedule' && (
            <div className="group">
              <label className="block text-sm font-heading font-semibold text-foreground mb-3 uppercase tracking-wide">
                When should this be sent? <span className="text-red-500">*</span>
              </label>
              <button
                type="button"
                onClick={() => setScheduleModalOpen(true)}
                className="w-full flex items-center gap-2 px-5 py-3 bg-card border border-border rounded-lg text-foreground hover:border-primary/50 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all text-left"
              >
                <Calendar className="h-5 w-5 text-foreground/60" />
                <span className={scheduledTime ? 'text-foreground' : 'text-foreground/40'}>
                  {scheduledTime
                    ? format(new Date(scheduledTime), 'PPP p')
                    : 'Select date and time'}
                </span>
              </button>
              <p className="text-xs text-foreground/50 mt-2">The request will be sent at this date and time</p>
            </div>
          )}

          {/* Deadline & reminders */}
          {(action === 'schedule' || action === 'send') && (
            <div className="group" data-tour="deadline">
              <label className="block text-sm font-heading font-semibold text-foreground mb-3 uppercase tracking-wide">
                Deadline & Reminders
              </label>
              <ReminderPlanner
                deadlineDateTime={deadlineDateTime}
                onDeadlineChange={setDeadlineDateTime}
                reminders={reminders}
                onRemindersChange={setReminders}
                baseTime={action === 'schedule' ? scheduledTime : null}
              />

              <div className="mt-4 rounded-lg border border-border bg-background p-3">
                <label
                  htmlFor="max-deferral"
                  className="flex items-center gap-2 text-sm font-medium text-foreground"
                >
                  <Clock className="h-4 w-4 text-muted-foreground" />
                  Approver may defer up to
                </label>
                <select
                  id="max-deferral"
                  value={maxDeferralDays}
                  onChange={(e) => setMaxDeferralDays(Number(e.target.value))}
                  className="mt-2 w-full rounded-md border border-border bg-background px-2 py-2 text-sm text-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/20"
                >
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                  <option value={365}>1 year</option>
                </select>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  If they pick Later, we re-ask them by this date at the latest.
                </p>
              </div>
            </div>
          )}

          {/* Error Message */}
          {mutation.isError && (
            <div className="flex items-start gap-3 p-4 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg">
              <AlertCircle className="h-5 w-5 text-red-600 dark:text-red-400 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-red-600 dark:text-red-400">{String(mutation.error)}</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center gap-3 border-t border-border pt-8">
            <button
              type="submit"
              data-tour="submit"
              disabled={mutation.isPending || !approverEmail || !title || (action === 'schedule' && !scheduledTime) || (SEND_PROVIDER === 'gmail' && action !== 'draft' && !gmail?.connected)}
              className="inline-flex items-center justify-center rounded-lg bg-primary px-7 py-3 font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {mutation.isPending ? (
                <>
                  <div className="mr-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent"></div>
                  {action === 'send' ? 'Sending…' : action === 'draft' ? 'Saving…' : 'Scheduling…'}
                </>
              ) : (
                <>
                  {action === 'send' && 'Send request'}
                  {action === 'draft' && 'Save draft'}
                  {action === 'schedule' && 'Schedule request'}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => router.push('/dashboard')}
              className="inline-flex items-center justify-center rounded-lg border border-border bg-secondary px-7 py-3 font-medium text-secondary-foreground transition-colors hover:bg-muted"
            >
              Cancel
            </button>
          </div>
        </form>

        {/* Schedule Modal */}
        <ScheduleModal
          open={scheduleModalOpen}
          onOpenChange={setScheduleModalOpen}
          onSchedule={setScheduledTime}
          initialDate={scheduledTime || undefined}
        />
      </main>
    </div>
    </AuthGuard>
  )
}

export default function NewRequestPage() {
  return (
    <Suspense>
      <NewRequestForm />
    </Suspense>
  )
}
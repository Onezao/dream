-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v013: Module 4 - Notification Center (dream.notifications + 6 indexes)
-- Scope: Single-table notification inbox & durable outbox for SSE + TaskRelay email dispatch.

CREATE TABLE IF NOT EXISTS dream.notifications (
  id VARCHAR(12) PRIMARY KEY,
  recipient_account_id VARCHAR(12) NOT NULL,
  business_view VARCHAR(16) NOT NULL CHECK (
    business_view IN ('PARENT', 'TEACHER', 'MONITOR', 'GROUP_MASTER', 'ADMIN')
  ),
  controlled_tag VARCHAR(32) NOT NULL,
  card_surface VARCHAR(20) NOT NULL CHECK (
    card_surface IN ('URGENT_RED', 'WARNING_YELLOW', 'NEUTRAL')
  ),
  read_status VARCHAR(12) NOT NULL DEFAULT 'UNREAD' CHECK (
    read_status IN ('UNREAD', 'READ')
  ),
  title_zh VARCHAR(120) NOT NULL,
  title_en VARCHAR(120) NOT NULL,
  summary_zh VARCHAR(200) NOT NULL,
  summary_en VARCHAR(200) NOT NULL,
  body_zh TEXT NOT NULL,
  body_en TEXT NOT NULL,
  action_label_zh VARCHAR(40) NULL,
  action_label_en VARCHAR(40) NULL,
  action_target_route VARCHAR(200) NULL,
  target_entity_type VARCHAR(32) NULL,
  target_entity_id VARCHAR(12) NULL,
  dedup_key VARCHAR(96) NULL,
  content_hash CHAR(64) NOT NULL,
  send_email BOOLEAN NOT NULL DEFAULT FALSE,
  email_subject_zh VARCHAR(160) NULL,
  email_subject_en VARCHAR(160) NULL,
  dispatch_state VARCHAR(20) NOT NULL DEFAULT 'PENDING_DISPATCH' CHECK (
    dispatch_state IN ('PENDING_DISPATCH', 'DISPATCHED')
  ),
  dispatched_at TIMESTAMPTZ NULL,
  read_state_updated_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Long-term idempotency: explicit monotonic dedup_key per recipient
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_recipient_dedup
  ON dream.notifications (recipient_account_id, dedup_key)
  WHERE dedup_key IS NOT NULL;

-- 2. Short-term anti-spam: 60-second sliding content hash window
CREATE INDEX IF NOT EXISTS idx_notifications_dedup_window
  ON dream.notifications (recipient_account_id, business_view, controlled_tag, content_hash, created_at DESC);

-- 3. Post-commit durable outbox reconciliation index
CREATE INDEX IF NOT EXISTS idx_notifications_pending_dispatch
  ON dream.notifications (created_at ASC)
  WHERE dispatch_state = 'PENDING_DISPATCH';

-- 4. Notification center inbox listing & unread priority pinning
CREATE INDEX IF NOT EXISTS idx_notifications_inbox_list
  ON dream.notifications (recipient_account_id, read_status, card_surface, created_at DESC);

-- 5. M0 home feed unread representative card lookup by business_view
CREATE INDEX IF NOT EXISTS idx_notifications_unread_by_view
  ON dream.notifications (recipient_account_id, business_view, created_at DESC)
  WHERE read_status = 'UNREAD';

-- 6. 90-day read / 180-day total retention cleanup index
CREATE INDEX IF NOT EXISTS idx_notifications_cleanup_read
  ON dream.notifications (read_status, read_state_updated_at, created_at);

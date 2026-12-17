---
title: Weekly Pay Statement Guide
subtitle: Verify your weekly 1v1, substitute, and Group Class lesson counts and payout status
role: teacher
sourcePrd: docs/prd/m5b_weekly_settlement.md
sourceSections: ["4.1"]
---

## Business Workflow

```mermaid
flowchart TD
    A["Generated every Monday at 03:00｜Starts as Draft for Review"] --> B["Open statement details｜Check 1v1, Subbing In, Group Class, and Prep counts"]
    B --> C{"Are the lesson counts accurate?"}
    C -->|Found a discrepancy| D["Contact your Monitor or Admin before Tuesday 20:00 release"]
    C -->|Everything looks good| E["Auto-releases to Ready to Pay by Tuesday 20:00｜Marked Paid after offline payout"]
```

## How-to Steps

1. **Check Lesson Counts**: Open each weekly Pay Statement to verify **1v1 Lessons**, **Subbing In** (1v1 + Group Class subs), **Group Class Lessons**, and **Prep Fee Lessons** (counted as an extra tag only, not added twice to total lessons).
2. **Review Attendance Log**: Scroll down to inspect attendance exception records for that week and the past 30 days.

## Business Rules

### 1. Statement Statuses
| Status | Meaning |
| :--- | :--- |
| **Draft for Review** | Generated Monday at 03:00; contact your Monitor promptly if any count looks wrong |
| **Ready to Pay** | Released after the review window, awaiting offline payout |
| **Paid** | Payout confirmed by Platform Admin; you will receive an in-app and email notice |

### 2. Counting & Display Rules
- **Lesson Counts Only**: Teacher Pay Statements display **completed lesson counts** only (rates and point totals are not shown in the teacher app).
- **Substitute Attribution**: Lessons you took leave for and had covered are not counted for you; lessons you covered as a substitute are counted under your **Subbing In** total.
- **Cancelled Lessons Excluded**: Lessons cancelled due to teacher leave, teacher no-show, or abnormal rollback are never counted toward completed lessons.

## FAQ

### Q: Why was a Pay Statement generated for a week where I taught 0 lessons?
If you had 0 completed lessons in a week but had leave or attendance exception records during that period, the system still generates a 0-lesson statement so both sides have a clear record.

---
title: My Data & Metrics Guide
subtitle: Understand your completed lessons, substitutions, attendance metrics, and refresh schedule
role: teacher
sourcePrd: docs/prd/operations_reports.md
sourceSections: ["4.5", "4.6", "4.7"]
---

## How to Use

```mermaid
flowchart TD
    A["Open My Data｜Defaults to last ISO week"] --> B["Switch between Daily, Weekly, or Cycle view"]
    B --> C["Review completed lessons, subs, attendance, and open slots"]
    C --> D{"Checking weekly pay counts?"}
    D -->|Question about counts| E["Open Pay Statement and contact your Monitor before release"]
    D -->|Everything matches| F["Wait for regular settlement"]
```

## Data Visibility Scope

> [!IMPORTANT] Your own data only · No financials or student lists
> **My Data** shows only your own teaching and attendance facts. It **does not show points, rates, payouts, student lists, or student nicknames**.

- **Visible to you**: Completed lessons, substitute lessons taught/covered, leave, direct substitutes, attendance exceptions, normal attendance rate, student-side exception notes on your lessons, and next-7-day open slots & utilization.
- **Not visible**: Other teachers' data, student lists or balances, financial/transfer points, rates, or pay estimates.

## Refresh Schedule & Period Rules

- **Timezone**: Beijing Time (UTC+8).
- **Daily refresh**: Compiled once daily at **04:00**; the page header always shows **Data as of YYYY-MM-DD HH:mm**.
- **History**: Up to **12 months** back; future periods and today's daily report are unavailable.

| Period | Range | Notes |
| :--- | :--- | :--- |
| **Daily** | Calendar day 00:00–24:00 | Flow and counts only (no rates or open slots) |
| **Weekly** | ISO week Mon 00:00 – Sun 24:00 | Full counts, rates, and open slots |
| **Cycle** | Global 4-week cycle (28 days) | Cycle totals compared with the previous cycle |

- Lessons are attributed to their **scheduled teaching date** (late Sunday business-day lessons completed early Monday morning still belong to Sunday / the previous week).
- Cancelled lessons, undone attendance records, and **platform fault** rollbacks are excluded from your attendance metrics.

## Metric Definitions

### 1. Attribution (Actual vs. Original Teacher)

| Attribution | Metrics Included |
| :--- | :--- |
| **Actual teaching teacher** | Completed lessons, substitute taught, normal attendance rate, no-show / late / early leave |
| **Original teacher** | Covered (substituted), originally scheduled lessons, leave, direct substitutes (no leave), last-minute changes |

### 2. Key Metrics

| Metric | Definition |
| :--- | :--- |
| **Completed Lessons (4D)** | 1v1 Regular / Substitute / Group Class are mutually exclusive; **With Prep Fee** is an extra tag only and is not double-counted |
| **Substitution / Substituted Rate** | Substitution rate = Substitute taught ÷ Completed; Substituted rate = Covered ÷ Originally scheduled |
| **Originally Scheduled** | Regular completed + Covered + Leave returned to pool + Teacher-fault rollbacks |
| **Leave & Leave Rate** | Valid teacher leave split by `<3h` / `3h~24h` / `>=24h`; Leave rate = Leave ÷ Originally scheduled |
| **Normal Attendance Rate** | Completed lessons with no teacher no-show/late/early leave ÷ (Completed + Teacher-fault rollbacks) |
| **Last-minute Changes** | Valid last-minute change records split by `<3h` and `3h~24h` before scheduled start |
| **Student-side Exceptions** | Student `<3h` changes, same-day (`3~24h`) leave, or student no-show on your lessons; **strictly isolated from your rates** |
| **Open Slots & Utilization** | Bookable open slots in the next 7 days (06–12 / 12–18 / 18–24); utilization is tracked from the report enablement date onward (`—` before that) |

## FAQ

### Q: Why might My Data differ slightly from my weekly Pay Statement?
My Data is a daily 04:00 summary snapshot for reference. For payout verification, **your weekly Pay Statement always prevails**. Please contact your Monitor before release if you notice any discrepancy.

### Q: Why do some rates show "—" instead of `0%`?
Whenever the denominator is zero (or utilization tracking has not started yet for that period), the system displays **—** instead of `0%`.

### Q: Do student cancellations or student no-shows hurt my attendance rate?
No. Student-side exceptions are shown for reference only and are **never counted in your leave, rollback, or normal attendance rates**.

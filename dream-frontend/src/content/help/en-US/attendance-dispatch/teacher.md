---
title: Leave, Recovery & Attendance Guide
subtitle: Submit leave requests, add handover notes, and mark post-class attendance
role: teacher
sourcePrd: docs/prd/m3b_attendance_substitution.md
sourceSections: ["4.4", "4.6", "4.7"]
---

## Business Workflow

> [!IMPORTANT]
> **Dream & ClassIn Are Separate**: After any schedule change, reschedule, or substitute assignment, please **update your ClassIn calendar manually**.

```mermaid
flowchart TD
    A["Request leave from Schedule drawer｜Select 1–12 slots on the same day and enter a reason"] --> B{"Are the selected slots booked?"}
    B -->|Open slots| C["Turns Red (On Leave)｜Blocks new bookings"]
    B -->|Booked lessons| D{"What happens next?"}
    D -->|Restore open Red slot| E["Returns to Open Green｜Assigned substitutes are not auto-cancelled"]
    D -->|Monitor assigns a substitute| F["Slot turns Blue (Subbed Out)｜Pay goes to the actual substitute teacher"]
```

## How-to Steps

1. **Submit Leave**: Tap any slot on your Schedule, select **1–12 slots** on that day (consecutive or non-consecutive), and enter a reason (no 3-hour lock).
2. **Add Handover Notes**: If your leave hits booked lessons, an optional **Handover Info** panel appears—please add the latest Courseware unit/page and student notes in English to help the substitute prepare.
3. **Restore Availability & Attendance**: Tap an open Red **On Leave** slot to restore it. Normal classes auto-complete at **02:00** the next day without check-in; only mark **Student No-show** if class time has started and the student never joined.

## Business Rules

### 1. Slot Status & Pay Attribution
| Scenario / Slot Status | Schedule Display | Pay Attribution |
| :--- | :--- | :--- |
| **Normal Lesson** | Standard booked slot | Auto-completed at 02:00 next day and credited to you |
| **Subbed Out (Your Leave)** | **Blue (Subbed Out)** | Credited to the actual substitute teacher |
| **Subbing In (For Another Teacher)** | **Purple (Subbing In)** | Credited to your Pay Statement |
| **Student No-show** | Marked Student No-show | Still counted in your completed lessons |

### 2. Leave, Recovery & Attendance Boundaries
- **No 3-Hour Lock**: You can submit leave anytime before class.
- **Recovery Does Not Auto-Unbind Substitutes**: Restoring a Red slot never cancels an already assigned substitute (to protect the sub's prep time). Contact your Monitor to revoke the substitute first if you can teach again.
- **Attendance Scope**: You cannot mark attendance before class starts, and teachers can only mark Normal or Student No-show (teacher lateness/absence is handled by Monitors).
- **Email Alerts**: Critical schedule changes are sent to your registered email; keep email app notifications enabled.

## FAQ

### Q: Why is a lesson still Blue after I restored my availability?
To prevent silently unbinding a substitute who has already prepared for class, restoring availability only frees unbooked Red slots. Please message your Monitor on WeChat to revoke the substitute assignment first.

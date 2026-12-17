---
title: Weekly Availability Template Guide
subtitle: Set your recurring weekly open and rest slots for bookings and renewals
role: teacher
sourcePrd: docs/prd/m1b_teacher_profile.md
sourceSections: ["4.1b", "4.7"]
---

## Business Workflow

```mermaid
flowchart TD
    A["Open Availability Settings｜Monday to Sunday grid in Beijing Time (UTC+8)"] --> B["Tap 30-minute slots｜Toggle between Open (Green) and Rest (Grey)"]
    B --> C{"Did you close any slots that already have bookings?"}
    C -->|Only unbooked slots changed| D["Updates future open slots｜Existing lessons remain unchanged"]
    C -->|Closed slots hit Fixed Slots or Group Classes| E["Saves and notifies your Monitor, Group Class Owner, and affected 1v1 Parents"]
```

## How-to Steps

1. **Toggle Slots**: Tap 30-minute cells across Monday–Sunday to switch between **Open** (green) and **Rest** (grey).
2. **Save Changes**: Tap Save when finished. If your Monitor or Admin is editing at the same time, refresh before saving to avoid overwriting changes.

## Business Rules

### 1. Template Scope & Boundaries
| Scope | Rule |
| :--- | :--- |
| **Time Zone** | Configured in **Beijing Time (UTC+8)** |
| **Existing Booked Lessons** | Changing your template **does not automatically cancel** existing 1v1 or Group Class bookings |
| **Future Bookings & Renewals** | Immediately updates the booking board and serves as the baseline for next cycle's auto-renewals |
| **One-off Time Off** | If you only need time off on a specific day, submit **Leave** on your Schedule instead of changing this template |

### 2. Actions Requiring Your Monitor or Admin
| Action | Handled By | Notes |
| :--- | :--- | :--- |
| **Book or reschedule lessons for students** | Your Monitor / Admin | Teachers manage availability only and do not book or move student lessons |
| **Coordinate closed slots with existing lessons** | Your Monitor / Group Class Owner | System notifies them to arrange substitutes or new times |
| **Cancel an assigned substitute lesson** | Your Monitor / Admin | Restoring a leave slot does not auto-cancel an assigned sub; ask your Monitor first |
| **Mark teacher attendance exceptions or corrections** | Your Monitor / Admin | Teachers can only mark Student No-show; Monitors handle other exceptions |
| **Update Price Tier or reassign Monitor** | Platform Admin | Managed centrally by Platform Admins |

## FAQ

### Q: I cannot teach on one specific day next week. Should I edit this template or request Leave?
Please request **Leave** directly on your **Schedule**. This page controls your long-term recurring weekly template, whereas Schedule Leave handles single-day or specific-hour absences.

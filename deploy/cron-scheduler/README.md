# Dream Cron Scheduler (`@topeetop/cron-scheduler-server`) 部署说明

TaskRelay V2 已移除 `saveQueue` / `saveCron` / `triggerCronNow` 等运行时注册接口。Dream 的周期任务不再由 `dream-worker` 启动期同步，而是改为 **服务端静态配置**：

- `cron-jobs.json` — 周期任务声明（本目录提供 Dream 的完整清单）。
- `tenants.json` — TaskRelay 租户 PSK 与域名白名单。
- `queues.json` — TaskRelay 队列重试 / 退避策略。

`@topeetop/cron-scheduler-server` 读取上述 JSON，按 5 位 cron 表达式生成 TaskRelay 延迟任务，并在回调时注入：

| 请求头 | 说明 |
| :--- | :--- |
| `x-relay-cron-name` | `dream:<jobKey>`，用于日志与映射 |
| `x-relay-scheduled-time` | 本期计划触发时间（ISO 8601） |
| `x-idempotency-key` | 稳定幂等键，避免重复投递 |
| `x-task-relay-token` | 回调验签令牌（`TASK_RELAY_INBOUND_SECRET`） |

`dream-worker` 的 `POST /internal/jobs/:jobKey` 仍使用 `TaskRelayDispatcher.verifyTaskRelaySignature` 做常量时间令牌校验；异步任务完成后回调 `completeTask(taskId, 'SUCCESS' | 'EXHAUSTED', result)`。

---

## 1. 部署前必须替换的占位符

`cron-jobs.json` 中以下占位符必须替换为生产实际值：

| 占位符 | 替换为 | 来源 |
| :--- | :--- | :--- |
| `https://<WORKER_PUBLIC_BASE_URL>` | 将 `cron-jobs.json` 中**整个子串** `https://<WORKER_PUBLIC_BASE_URL>` 替换为 `dream-worker` 的完整公网 base URL（含协议，例如 `https://dream-worker-xxx.run.app`），与 `dream-worker` 环境变量 `WORKER_PUBLIC_BASE_URL` 一致 | `deploy/dream-worker/DEPLOY-README.md` |
| `<TASK_RELAY_INBOUND_SECRET>` | 入站回调验签 PSK，与 `dream-worker` 的 `TASK_RELAY_INBOUND_SECRET`（缺省回退 `TASK_RELAY_TOKEN`）一致 | 密钥管理系统 |

> 注意：JSON 中已包含 `https://` 前缀，旧占位符整体为 `https://<WORKER_PUBLIC_BASE_URL>`；请勿只替换尖括号部分，否则会得到 `https://https://...`。
>
> **强约定**：TaskRelay 服务端逐字使用配置，不做任何环境变量/占位符替换；渲染责任在部署流水线，未替换即阻断发布。完整约定与 preflight 校验见 `packages/docs/integration_guide_task_relay.md` §9。

替换后校验 JSON 合法性与 13 条任务完整性：

```bash
node -e "const c=require('./deploy/cron-scheduler/cron-jobs.json'); console.log(c.jobs.length)"
# 预期输出 13
```

---

## 2. `tenants.json`（TaskRelay 租户与域名白名单）

Dream 租户的 PSK 必须与 `dream-worker` 的 `TASK_RELAY_TOKEN` 对应；`allowed_domains` 必须精确包含 worker 回调域名（不含协议与路径）：

```json
{
  "tenants": [
    {
      "tenantId": "dream",
      "psk": "<TASK_RELAY_TOKEN>",
      "allowed_domains": ["xxxx.scf.ap-guangzhou.tencentcs.com"]
    }
  ]
}
```

> 域名未命中 `allowed_domains` 时，TaskRelay 返回 `403 DOMAIN_NOT_ALLOWED`，周期任务将全部投递失败。

---

## 3. `queues.json`（队列重试 / 退避）

周期任务统一使用 `dream-cron-jobs` 队列。建议配置与历史行为一致（最多 10 次重试、指数退避，受 `max_doublings` 与 `max_backoff_seconds` 限制）：

```json
{
  "queues": [
    {
      "name": "dream-cron-jobs",
      "max_attempts": 10,
      "min_backoff_seconds": 2,
      "max_backoff_seconds": 3600,
      "max_doublings": 10,
      "max_concurrent_dispatches": 10
    }
  ]
}
```

重试耗尽或命中不可重试错误后，任务转入 `taskrelay.task_failures`；Worker 异步回调失败时以 `EXHAUSTED` 终态写入失败快照。

---

## 4. 周期任务清单（13 项）

| name | cron (Asia/Shanghai) | 说明 |
| :--- | :--- | :--- |
| `dream:notification-signal-cleanup` | `0 3 * * *` | 通知信号保留期清理 |
| `dream:trial-student-expiry` | `30 2 * * *` | 试听学生到期归档 |
| `dream:staff-resignation-and-price-batch` | `5 0 * * *` | 员工离职与调价批处理 |
| `dream:daily-unassigned-class-remind` | `0 9 * * *` | 未分配班级日提醒 |
| `dream:daily-maintenance-cleanup` | `45 3 * * *` | 通知 / 时段覆盖日清理 |
| `dream:poll-leave-and-hold` | `*/10 * * * *` | 请假与占位轮询 |
| `dream:renewal-t24h-reminder` | `*/30 * * * *` | 续费 T-24h 提醒 |
| `dream:daily-close-lessons` | `0 2 * * *` | 课程日结课 |
| `dream:weekly-monday-salary-generation` | `0 3 * * 1` | 周一教师薪资生成 |
| `dream:weekly-monday-transfer-generation` | `30 3 * * 1` | 周一职工周转单生成 |
| `dream:weekly-monday-transfer-remind` | `0 8 * * 1` | 周一职工周转单提醒 |
| `dream:weekly-monday-pipeline` | `30 8 * * 1` | 周一结算流水线 |
| `dream:weekly-tuesday-release` | `0 20 * * 2` | 周二薪资发放 |

> 该清单与 `dream-worker/src/scheduler.ts` 的 13 个默认注册任务一一对应；`dream-worker/tests/cronConfig.test.ts` 通过读取本文件做结构一致性校验。`dream:m2b-deduction-sync` 的 `DeductionSyncPort` 与服务端 `syncDeductions(query, actor)` 签名不一致，本次迁移**不注册**该任务；待产品决策后另行接入。若新增 / 删除任务，必须同步修改 `scheduler.ts` 与本文件，否则对应 `jobKey` 会返回 404。

---

## 5. 运行契约注意事项

- `dream-worker` 回调必须保持 **同步任务直接返回 200**、**异步任务返回 202 后调用 `completeTask`** 的约定。
- TaskRelay V2 `createTask` body 为原始 JSON（延迟上限 7 天）；Base64 body 仅为 Cloud Tasks 遗留调用方保留。
- 回调验签令牌通过 `x-task-relay-token` 传递，`dream-worker` 在生产环境启动时强制校验 `TASK_RELAY_ENDPOINT`、`TASK_RELAY_TOKEN` 与 `WORKER_PUBLIC_BASE_URL`。

> *(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.*

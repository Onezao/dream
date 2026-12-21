<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="mx-auto max-w-2xl space-y-3.5 px-4 py-4 pb-10">
    <!-- Header Bar -->
    <section class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="text-[18px] font-bold leading-tight text-slate-900">
            {{ isTeacher ? t('reports.titleTeacher') : t('reports.titleAdmin') }}
          </h1>
          <span
            class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[12px] font-semibold text-slate-600"
          >
            {{ scopeLabel }}
          </span>
        </div>
        <p class="mt-1 text-[12px] font-medium text-slate-600">
          {{ asOfText }}
        </p>
      </div>

      <button
        v-if="isAdmin"
        type="button"
        data-testid="reports-monitor-picker-btn"
        class="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-slate-700 transition hover:bg-slate-50"
        @click="monitorPickerVisible = true"
      >
        <span class="max-w-[92px] truncate">{{ selectedMonitorLabel }}</span>
        <t-icon name="chevron-down" size="14px" class="text-slate-500" />
      </button>
    </section>

    <!-- Period Segmented Pills -->
    <section class="flex items-center justify-between gap-2">
      <DreamFilterPills
        :model-value="activePeriod"
        :options="periodOptions"
        size="sm"
        @update:model-value="handlePeriodTypeChange"
      />
      <span
        v-if="activePeriod === 'cycle'"
        class="shrink-0 text-[12px] font-medium text-slate-500"
      >
        {{ t('reports.cycleSub') }}
      </span>
    </section>

    <!-- Period Navigator Row -->
    <section class="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-1.5">
      <button
        type="button"
        data-testid="reports-prev-period-btn"
        :disabled="!canGoPrev || loadingPeriods"
        class="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl px-2.5 text-[12px] font-semibold text-slate-700 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
        @click="goRelativePeriod(1)"
      >
        <t-icon name="chevron-left" size="16px" />
        <span>{{ t('reports.prevPeriod') }}</span>
      </button>

      <button
        type="button"
        data-testid="reports-period-picker-btn"
        :disabled="periods.length === 0 && !loadingPeriods"
        class="flex min-h-[38px] min-w-0 flex-1 flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-1 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        @click="periodPickerVisible = true"
      >
        <div class="flex max-w-full items-center gap-1">
          <span class="truncate text-[13px] font-bold text-slate-900">
            {{ selectedPeriodSummary?.label ?? t('reports.pickPeriod') }}
          </span>
          <t-icon name="chevron-down" size="14px" class="shrink-0 text-slate-500" />
        </div>
        <span
          v-if="selectedPeriodSummary"
          class="truncate text-[11px] font-medium tabular-nums text-slate-500"
        >
          {{ formatPeriodRange(selectedPeriodSummary) }}
        </span>
      </button>

      <button
        type="button"
        data-testid="reports-next-period-btn"
        :disabled="!canGoNext || loadingPeriods"
        class="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl px-2.5 text-[12px] font-semibold text-slate-700 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
        @click="goRelativePeriod(-1)"
      >
        <span>{{ t('reports.nextPeriod') }}</span>
        <t-icon name="chevron-right" size="16px" />
      </button>
    </section>

    <!-- Loading Skeleton -->
    <section v-if="isLoading" class="space-y-3" data-testid="reports-loading">
      <div class="grid grid-cols-2 gap-2.5">
        <div v-for="idx in 4" :key="idx" class="h-24 animate-pulse rounded-2xl border border-slate-200 bg-slate-100" />
      </div>
      <div class="h-40 animate-pulse rounded-2xl border border-slate-200 bg-slate-100" />
      <div class="h-32 animate-pulse rounded-2xl border border-slate-200 bg-slate-100" />
    </section>

    <!-- NOT_READY State -->
    <DreamCard
      v-else-if="errorCode === 'REPORT_NOT_READY'"
      variant="amber"
      padding="p-5 text-center space-y-2.5"
      data-testid="reports-not-ready"
    >
      <div class="mx-auto grid h-10 w-10 place-items-center rounded-full bg-amber-100 text-amber-800">
        <t-icon name="time" size="20px" />
      </div>
      <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.notReadyTitle') }}</h2>
      <p class="text-[13px] text-slate-600">{{ t('reports.notReadyDesc') }}</p>
      <div class="pt-1">
        <DreamButton variant="secondary" @click="reloadAll">
          {{ t('reports.retry') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- API Error State -->
    <DreamCard
      v-else-if="errorMessage"
      variant="rose"
      padding="p-5 text-center space-y-2.5"
      data-testid="reports-error"
    >
      <div class="mx-auto grid h-10 w-10 place-items-center rounded-full bg-rose-100 text-rose-700">
        <t-icon name="error-circle" size="20px" />
      </div>
      <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.errorTitle') }}</h2>
      <p class="text-[13px] text-slate-600">{{ errorMessage }}</p>
      <div class="pt-1">
        <DreamButton variant="secondary" @click="reloadAll">
          {{ t('reports.retry') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- PENDING State -->
    <DreamCard
      v-else-if="report && report.period.status === 'PENDING'"
      variant="amber"
      padding="p-5 text-center space-y-2.5"
      data-testid="reports-pending"
    >
      <div class="mx-auto grid h-10 w-10 place-items-center rounded-full bg-amber-100 text-amber-800">
        <t-icon name="hourglass" size="20px" />
      </div>
      <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.generatingTitle') }}</h2>
      <p class="text-[13px] text-slate-600">{{ t('reports.generatingDesc') }}</p>
      <div class="pt-1">
        <DreamButton variant="secondary" @click="loadCurrentReport">
          {{ t('reports.retry') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- FAILED Period Status -->
    <DreamCard
      v-else-if="report && report.period.status === 'FAILED'"
      variant="rose"
      padding="p-5 text-center space-y-2.5"
      data-testid="reports-failed"
    >
      <div class="mx-auto grid h-10 w-10 place-items-center rounded-full bg-rose-100 text-rose-700">
        <t-icon name="close-circle" size="20px" />
      </div>
      <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.errorTitle') }}</h2>
      <p class="text-[13px] text-slate-600">{{ t('reports.failedDesc') }}</p>
      <div class="pt-1">
        <DreamButton variant="secondary" @click="loadCurrentReport">
          {{ t('reports.retry') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- Empty State -->
    <DreamCard
      v-else-if="!report || isEmptyReport"
      variant="neutral"
      padding="p-6 text-center space-y-2"
      data-testid="reports-empty"
    >
      <div class="mx-auto grid h-10 w-10 place-items-center rounded-full bg-slate-100 text-slate-500">
        <t-icon name="chart-bar" size="20px" />
      </div>
      <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.emptyTitle') }}</h2>
      <p class="text-[13px] text-slate-600">{{ t('reports.emptyReason') }}</p>
      <div v-if="periods.length === 0" class="pt-2">
        <DreamButton variant="secondary" @click="reloadAll">
          {{ t('reports.retry') }}
        </DreamButton>
      </div>
    </DreamCard>

    <!-- Report Content -->
    <template v-else>
      <!-- Overview KPI Cards -->
      <section v-if="overviewCards.length > 0" class="space-y-2">
        <div class="flex items-center justify-between px-1">
          <h2 class="text-[14px] font-bold text-slate-900">{{ t('reports.overview') }}</h2>
          <span class="text-[12px] font-medium text-slate-500">
            {{ activePeriod === 'daily' ? t('reports.overviewDailyPill') : t('reports.overviewSub') }}
          </span>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
          <DreamCard
            v-for="card in overviewCards"
            :key="card.key"
            variant="neutral"
            padding="p-3.5"
          >
            <div class="text-[12px] font-medium text-slate-600">{{ card.label }}</div>
            <div class="mt-1 flex items-baseline gap-1">
              <span class="text-[20px] font-bold tabular-nums text-slate-900">{{ card.value }}</span>
              <span v-if="card.unit" class="text-[12px] font-medium text-slate-500">{{ card.unit }}</span>
            </div>
            <div v-if="card.subText" class="mt-1 text-[11px] font-medium text-slate-500">
              {{ card.subText }}
            </div>
          </DreamCard>
        </div>
      </section>

      <!-- LESSON Domain -->
      <DreamCard
        v-if="hasSectionData(report.sections.lesson)"
        variant="neutral"
        padding="p-4 space-y-3"
      >
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.secLessons') }}</h2>
            <p class="text-[12px] font-medium text-slate-500">
              {{ isTeacher ? t('reports.scopeSelfShort') : t('reports.scopeActualOrig') }}
            </p>
          </div>
          <router-link
            v-if="isTeacher"
            to="/teacher/teaching-history"
            class="text-[12px] font-semibold text-indigo-700 hover:underline"
          >
            {{ t('reports.myHistory') }} &gt;
          </router-link>
          <router-link
            v-else
            :to="recordsLink"
            class="text-[12px] font-semibold text-indigo-700 hover:underline"
          >
            {{ t('reports.recordsLink') }} &gt;
          </router-link>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div
            v-for="item in buildMetricTiles(report.sections.lesson, lessonMetricSpecs)"
            :key="item.key"
            class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5"
          >
            <div class="text-[12px] font-medium text-slate-600">{{ item.label }}</div>
            <div class="mt-0.5 text-[16px] font-bold tabular-nums text-slate-900">
              {{ item.display }}
            </div>
          </div>
        </div>

        <div
          v-if="buildRatioRows(report.sections.lesson, lessonRatioSpecs).length > 0"
          class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white px-3"
        >
          <div
            v-for="row in buildRatioRows(report.sections.lesson, lessonRatioSpecs)"
            :key="row.key"
            class="flex items-center justify-between py-2 text-[13px]"
          >
            <span class="font-medium text-slate-600">{{ row.label }}</span>
            <span class="font-bold tabular-nums text-slate-900">{{ row.display }}</span>
          </div>
        </div>
      </DreamCard>

      <!-- STUDENT Domain -->
      <DreamCard
        v-if="!isTeacher && hasSectionData(report.sections.student)"
        variant="neutral"
        padding="p-4 space-y-3"
      >
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.secStudents') }}</h2>
            <p class="text-[12px] font-medium text-slate-500">{{ t('reports.scopeStudent') }}</p>
          </div>
          <router-link
            :to="studentsLink"
            class="text-[12px] font-semibold text-indigo-700 hover:underline"
          >
            {{ t('reports.studentsLink') }} &gt;
          </router-link>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div
            v-for="item in buildMetricTiles(report.sections.student, studentMetricSpecs)"
            :key="item.key"
            class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5"
          >
            <div class="text-[12px] font-medium text-slate-600">{{ item.label }}</div>
            <div class="mt-0.5 text-[16px] font-bold tabular-nums text-slate-900">
              {{ item.display }}
            </div>
          </div>
        </div>

        <div
          v-if="buildRatioRows(report.sections.student, studentRatioSpecs).length > 0"
          class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white px-3"
        >
          <div
            v-for="row in buildRatioRows(report.sections.student, studentRatioSpecs)"
            :key="row.key"
            class="flex items-center justify-between gap-2 py-2 text-[13px]"
          >
            <div class="flex min-w-0 flex-wrap items-center gap-1.5">
              <span class="font-medium text-slate-600">{{ row.label }}</span>
              <span
                v-if="(row.key === 'renewal_paid_rate' || row.key === 'renewal_payment_rate') && renewalPendingCount > 0"
                class="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
              >
                {{ t('reports.renewalPendingHint', { count: renewalPendingCount }) }}
              </span>
            </div>
            <span class="shrink-0 font-bold tabular-nums text-slate-900">{{ row.display }}</span>
          </div>
        </div>
      </DreamCard>

      <!-- TEACHER Domain -->
      <DreamCard
        v-if="hasSectionData(report.sections.teacher)"
        variant="neutral"
        padding="p-4 space-y-3"
      >
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.secTeachers') }}</h2>
            <p class="text-[12px] font-medium text-slate-500">
              {{ isTeacher ? t('reports.teacherOwnNote') : t('reports.scopeActualOrig') }}
            </p>
          </div>
          <router-link
            v-if="isAdmin"
            to="/admin/teachers"
            class="text-[12px] font-semibold text-indigo-700 hover:underline"
          >
            {{ t('reports.teachersLink') }} &gt;
          </router-link>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div
            v-for="item in buildMetricTiles(report.sections.teacher, teacherMetricSpecs)"
            :key="item.key"
            class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5"
          >
            <div class="text-[12px] font-medium text-slate-600">{{ item.label }}</div>
            <div class="mt-0.5 text-[16px] font-bold tabular-nums text-slate-900">
              {{ item.display }}
            </div>
          </div>
        </div>

        <div
          v-if="buildRatioRows(report.sections.teacher, teacherRatioSpecs).length > 0"
          class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white px-3"
        >
          <div
            v-for="row in buildRatioRows(report.sections.teacher, teacherRatioSpecs)"
            :key="row.key"
            class="flex items-center justify-between py-2 text-[13px]"
          >
            <span class="font-medium text-slate-600">{{ row.label }}</span>
            <span class="font-bold tabular-nums text-slate-900">{{ row.display }}</span>
          </div>
        </div>

        <!-- Optional Teacher Breakdown (Admin only) -->
        <div
          v-if="!isTeacher && !isMonitor && report.sections.teacher?.teachers && report.sections.teacher.teachers.length > 0"
          class="space-y-1.5"
        >
          <div class="text-[12px] font-bold text-slate-700">{{ t('reports.teacherDetailTitle') }}</div>
          <div class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white px-3">
            <div
              v-for="(row, idx) in report.sections.teacher.teachers"
              :key="String(row.teacherProfileId ?? row.id ?? idx)"
              class="flex items-center justify-between gap-2 py-2.5 text-[12px]"
            >
              <span class="truncate font-semibold text-slate-800">
                {{ formatBreakdownName(row, idx) }}
              </span>
              <span class="shrink-0 tabular-nums text-slate-600">
                {{ formatTeacherRowSummary(row) }}
              </span>
            </div>
          </div>
        </div>
      </DreamCard>

      <!-- CLASS Domain -->
      <DreamCard
        v-if="!isTeacher && hasSectionData(report.sections.class)"
        variant="neutral"
        padding="p-4 space-y-3"
      >
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.secClasses') }}</h2>
            <p class="text-[12px] font-medium text-slate-500">{{ t('reports.scopeClassOwner') }}</p>
          </div>
          <router-link
            :to="classesLink"
            class="text-[12px] font-semibold text-indigo-700 hover:underline"
          >
            {{ t('reports.classesLink') }} &gt;
          </router-link>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div
            v-for="item in buildMetricTiles(report.sections.class, classMetricSpecs)"
            :key="item.key"
            class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5"
          >
            <div class="text-[12px] font-medium text-slate-600">{{ item.label }}</div>
            <div class="mt-0.5 text-[16px] font-bold tabular-nums text-slate-900">
              {{ item.display }}
            </div>
          </div>
        </div>

        <div
          v-if="buildRatioRows(report.sections.class, classRatioSpecs).length > 0"
          class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white px-3"
        >
          <div
            v-for="row in buildRatioRows(report.sections.class, classRatioSpecs)"
            :key="row.key"
            class="flex items-center justify-between py-2 text-[13px]"
          >
            <span class="font-medium text-slate-600">{{ row.label }}</span>
            <span class="font-bold tabular-nums text-slate-900">{{ row.display }}</span>
          </div>
        </div>
      </DreamCard>

      <!-- FINANCE Domain -->
      <DreamCard
        v-if="!isTeacher && hasFinanceSection(report.sections.finance)"
        variant="neutral"
        padding="p-4 space-y-3"
      >
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="flex items-center gap-2">
              <h2 class="text-[15px] font-bold text-slate-900">{{ t('reports.financeCard') }}</h2>
              <span
                v-if="report.sections.finance?.state === 'PENDING_SETTLEMENT'"
                class="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
              >
                {{ t('reports.pending') }}
              </span>
            </div>
            <p class="text-[12px] font-medium text-slate-500">{{ t('reports.scopeFund') }}</p>
          </div>
          <router-link
            to="/finance/transfer-orders"
            class="text-[12px] font-semibold text-indigo-700 hover:underline"
          >
            {{ t('reports.transfersLink') }} &gt;
          </router-link>
        </div>

        <div
          v-if="report.sections.finance?.state === 'PENDING_SETTLEMENT'"
          class="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[12px] font-medium text-amber-900"
        >
          {{ t('reports.pendingDocNote') }}
        </div>
        <div
          v-else-if="report.sections.finance?.state === 'PENDING_RATES'"
          class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] font-medium text-slate-600"
        >
          {{ t('reports.pendingRatesNote') }}
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div
            v-for="item in buildFinanceTiles(report.sections.finance)"
            :key="item.key"
            class="rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5"
          >
            <div class="text-[12px] font-medium text-slate-600">{{ item.label }}</div>
            <div class="mt-0.5 text-[16px] font-bold tabular-nums text-slate-900">
              {{ item.display }}
            </div>
          </div>
        </div>

        <div
          v-if="isPrimaryAdmin && report.sections.finance && (report.sections.finance.coverageRatio !== undefined || report.sections.finance.uncoveredLessons !== undefined)"
          class="space-y-1 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2 text-[12px]"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-medium text-indigo-900">
              {{
                t('reports.marginCoverage', {
                  c: formatPercent(report.sections.finance.coverageRatio),
                  u: report.sections.finance.uncoveredLessons ?? 0,
                })
              }}
            </span>
            <router-link
              to="/finance/salary-reports"
              class="shrink-0 font-semibold text-indigo-700 hover:underline"
            >
              {{ t('reports.payrollLink') }} &gt;
            </router-link>
          </div>
          <p class="text-[11px] font-medium text-indigo-800">
            {{ t('reports.marginSameBasisHint') }}
          </p>
        </div>

        <!-- Admin-only Monitor Comparison Table (non-daily) -->
        <div
          v-if="isAdmin && activePeriod !== 'daily' && report.sections.finance?.monitorComparison?.length"
          class="space-y-1.5 pt-1"
          data-testid="reports-monitor-comparison"
        >
          <div class="text-[12px] font-bold text-slate-700">{{ t('reports.monitorComparison') }}</div>
          <div class="overflow-x-auto rounded-xl border border-slate-200/80 bg-white">
            <table class="w-full min-w-[540px] border-collapse text-left text-[12px]">
              <thead>
                <tr class="border-b border-slate-100 bg-slate-50 text-slate-600">
                  <th class="px-2.5 py-2 font-semibold">{{ t('reports.colMonitor') }}</th>
                  <th class="px-2 py-2 text-right font-semibold">{{ t('reports.colCompleted') }}</th>
                  <th class="px-2 py-2 text-right font-semibold">{{ t('reports.colConsumed') }}</th>
                  <th class="px-2 py-2 text-right font-semibold">{{ t('reports.colDue') }}</th>
                  <th class="px-2 py-2 text-right font-semibold">{{ t('reports.colDeposited') }}</th>
                  <th class="px-2 py-2 text-right font-semibold">{{ t('reports.colOverdue') }}</th>
                  <th class="px-2 py-2 text-right font-semibold">{{ t('reports.colRollbacks') }}</th>
                  <th class="px-2.5 py-2 text-right font-semibold">{{ t('reports.colLateChanges') }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                <tr
                  v-for="row in report.sections.finance.monitorComparison"
                  :key="row.holderAccountId"
                  class="text-slate-800"
                >
                  <td class="max-w-[140px] truncate px-2.5 py-2 font-semibold">
                    {{ row.isPlatformCustody ? t('reports.platformCustody') : row.displayName }}
                  </td>
                  <td class="px-2 py-2 text-right tabular-nums">{{ formatNumber(row.completedTotal) }}</td>
                  <td class="px-2 py-2 text-right tabular-nums">{{ formatNumber(row.consumedPoints) }}</td>
                  <td class="px-2 py-2 text-right tabular-nums">{{ formatNumber(row.transferDuePoints) }}</td>
                  <td class="px-2 py-2 text-right tabular-nums">{{ formatNumber(row.transferDepositedPoints) }}</td>
                  <td
                    class="px-2 py-2 text-right tabular-nums"
                    :class="row.transferOverduePoints > 0 ? 'font-bold text-rose-700' : ''"
                  >
                    {{ formatNumber(row.transferOverduePoints) }}
                  </td>
                  <td class="px-2 py-2 text-right tabular-nums">{{ formatNumber(row.rollbackCount) }}</td>
                  <td class="px-2.5 py-2 text-right tabular-nums">{{ formatNumber(row.lateChangeCount) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </DreamCard>

      <!-- Drilldown List Cards -->
      <section v-if="!isTeacher && visibleListSections.length > 0" class="space-y-3">
        <DreamCard
          v-for="list in visibleListSections"
          :key="list.key"
          variant="neutral"
          padding="p-4 space-y-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <div>
              <h3 class="text-[14px] font-bold text-slate-900">{{ list.title }}</h3>
              <p class="text-[12px] font-medium text-slate-500">
                {{ t('reports.shownCount', { a: list.items.length, b: list.total }) }}
              </p>
            </div>
            <router-link
              :to="list.targetLink"
              class="shrink-0 text-[12px] font-semibold text-indigo-700 hover:underline"
            >
              {{ list.targetLabel }} &gt;
            </router-link>
          </div>

          <div
            v-if="list.items.length === 0"
            class="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-[12px] text-slate-500"
          >
            {{ t('reports.emptyList') }}
          </div>
          <ul v-else class="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-white px-3">
            <li
              v-for="entry in list.items"
              :key="entry.id"
              class="flex items-center justify-between gap-2 py-2.5 text-[13px]"
            >
              <span class="truncate font-semibold text-slate-800">
                {{ entry.displayName || entry.id }}
              </span>
              <span class="shrink-0 text-[12px] tabular-nums text-slate-500">
                {{ formatListMeta(list.key, entry.meta) }}
              </span>
            </li>
          </ul>

          <div v-if="list.hasMore" class="pt-1">
            <DreamButton
              variant="secondary"
              block
              :loading="loadingListKey === list.key"
              @click="loadMoreList(list.key)"
            >
              {{ t('reports.viewMore') }}
            </DreamButton>
          </div>
        </DreamCard>
      </section>

      <!-- Persistent Footer Disclaimer -->
      <footer class="space-y-1 px-1 pt-2 text-[12px] leading-relaxed text-slate-500">
        <p v-for="(note, idx) in footerNotes" :key="idx">{{ note }}</p>
      </footer>
    </template>

    <!-- Period Picker Bottom Sheet -->
    <DreamBottomSheet
      :visible="periodPickerVisible"
      :title="t('reports.pickPeriod')"
      @update:visible="periodPickerVisible = $event"
    >
      <div class="space-y-1.5">
        <button
          v-for="item in periods"
          :key="item.key"
          type="button"
          class="flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left transition"
          :class="
            item.key === selectedPeriodKey
              ? 'border-indigo-500 bg-indigo-50'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          "
          @click="selectPeriod(item.key)"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-[14px] font-bold text-slate-900">{{ item.label }}</span>
              <span
                v-if="item.isCurrent"
                class="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-700"
              >
                {{ t('reports.currentBadge') }}
              </span>
              <span
                v-if="item.status === 'PENDING'"
                class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
              >
                {{ t('reports.generatingShort') }}
              </span>
            </div>
            <div class="mt-0.5 text-[12px] tabular-nums text-slate-500">
              {{ formatPeriodRange(item) }}
            </div>
          </div>
          <t-icon
            v-if="item.key === selectedPeriodKey"
            name="check"
            size="18px"
            class="shrink-0 text-indigo-600"
          />
        </button>
      </div>
    </DreamBottomSheet>

    <!-- Admin Monitor Scope Picker Bottom Sheet -->
    <DreamBottomSheet
      v-if="isAdmin"
      :visible="monitorPickerVisible"
      :title="t('reports.pickMonitor')"
      @update:visible="monitorPickerVisible = $event"
    >
      <div class="space-y-1.5">
        <button
          type="button"
          class="flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left transition"
          :class="
            !selectedMonitorId
              ? 'border-indigo-500 bg-indigo-50'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          "
          @click="selectMonitor('')"
        >
          <span class="text-[14px] font-bold text-slate-900">{{ t('reports.allMonitors') }}</span>
          <t-icon
            v-if="!selectedMonitorId"
            name="check"
            size="18px"
            class="shrink-0 text-indigo-600"
          />
        </button>
        <button
          v-for="monitor in monitorOptions"
          :key="monitor.id"
          type="button"
          class="flex w-full items-center justify-between rounded-xl border px-3.5 py-3 text-left transition"
          :class="
            selectedMonitorId === monitor.id
              ? 'border-indigo-500 bg-indigo-50'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          "
          @click="selectMonitor(monitor.id)"
        >
          <span class="truncate text-[14px] font-bold text-slate-900">{{ monitor.displayName }}</span>
          <t-icon
            v-if="selectedMonitorId === monitor.id"
            name="check"
            size="18px"
            class="shrink-0 text-indigo-600"
          />
        </button>
      </div>
    </DreamBottomSheet>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { Icon as TIcon } from 'tdesign-mobile-vue';
import {
  fetchReport,
  fetchReportPeriods,
  type FetchReportParams,
  type ReportApiPeriod,
  type ReportBreakdownRowDto,
  type ReportDto,
  type ReportListItemDto,
  type ReportListKey,
  type ReportListSectionDto,
  type ReportPeriodSummaryDto,
  type ReportSectionDto,
  type ReportWorkspace,
} from '../../api/reports';
import { listAdminMonitors, type MonitorProfileDto } from '../../api/staff';
import { useAuthStore } from '../../stores/auth';
import { extractApiErrorCode, resolveApiErrorMessage } from '../../utils/apiError';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamFilterPills,
  type DreamFilterOption,
} from '../ui';

const props = defineProps<{
  workspace: ReportWorkspace;
}>();

interface MetricSpec {
  key: string;
  labelKey: string;
  unitKey?: string;
}

interface RatioSpec {
  key: string;
  labelKey: string;
}

interface RenderedMetricTile {
  key: string;
  label: string;
  display: string;
}

interface RenderedRatioRow {
  key: string;
  label: string;
  display: string;
}

interface OverviewCard {
  key: string;
  label: string;
  value: string;
  unit: string;
  subText: string;
}

interface RenderedListSection {
  key: ReportListKey;
  title: string;
  total: number;
  items: ReportListItemDto[];
  hasMore: boolean;
  targetLink: string;
  targetLabel: string;
}

const LIST_KEYS: readonly ReportListKey[] = [
  'sleeping_students',
  'unclaimed_trials',
  'classes_ending_cycle',
  'classes_pool_empty',
  'classes_sub_pause_threshold',
];

const SETTLEMENT_FINANCE_KEYS = new Set([
  'transfer_due_points',
  'transfer_deposited_points',
  'salary_cost_points',
  'salary_covered_lessons',
]);

const LIST_PAGE_SIZE = 20;

const { t } = useI18n();
const authStore = useAuthStore();

const isAdmin = computed(() => props.workspace === 'admin');
const isMonitor = computed(() => props.workspace === 'monitor');
const isTeacher = computed(() => props.workspace === 'teacher');
const isPrimaryAdmin = computed(
  () => isAdmin.value && (authStore.isPermanentPrimary || report.value?.scope.role === 'PRIMARY_ADMIN')
);

const activePeriod = ref<ReportApiPeriod>('weekly');
const periods = ref<ReportPeriodSummaryDto[]>([]);
const selectedPeriodKey = ref<string>('');
const report = ref<ReportDto | null>(null);

const monitorOptions = ref<MonitorProfileDto[]>([]);
const selectedMonitorId = ref<string>('');

const loadingPeriods = ref(false);
const loadingReport = ref(false);
const loadingListKey = ref<ReportListKey | null>(null);
const errorCode = ref<string | undefined>(undefined);
const errorMessage = ref<string>('');

const periodPickerVisible = ref(false);
const monitorPickerVisible = ref(false);

const listStates = ref<Partial<Record<ReportListKey, ReportListSectionDto>>>({});

const isLoading = computed(() => loadingPeriods.value || loadingReport.value);

const periodOptions = computed<DreamFilterOption[]>(() => [
  { value: 'daily', label: t('reports.periodDaily') },
  { value: 'weekly', label: t('reports.periodWeekly') },
  { value: 'cycle', label: t('reports.periodCycle') },
]);

const selectedPeriodIndex = computed(() =>
  periods.value.findIndex((item) => item.key === selectedPeriodKey.value)
);

const selectedPeriodSummary = computed<ReportPeriodSummaryDto | null>(() => {
  if (selectedPeriodIndex.value >= 0) {
    return periods.value[selectedPeriodIndex.value];
  }
  return report.value?.period ?? null;
});

const canGoPrev = computed(
  () => selectedPeriodIndex.value >= 0 && selectedPeriodIndex.value < periods.value.length - 1
);
const canGoNext = computed(() => selectedPeriodIndex.value > 0);

const selectedMonitorLabel = computed(() => {
  if (!selectedMonitorId.value) return t('reports.allShort');
  const found = monitorOptions.value.find((m) => m.id === selectedMonitorId.value);
  return found?.displayName ?? t('reports.allShort');
});

const scopeLabel = computed(() => {
  if (isTeacher.value) return t('reports.scopeSelf');
  if (!isAdmin.value) return t('reports.scopeManaged');
  if (!selectedMonitorId.value) return t('reports.scopeAll');
  return t('reports.scopeMonitor', { name: selectedMonitorLabel.value });
});

const asOfText = computed(() => {
  const asOf = report.value?.period.asOf ?? selectedPeriodSummary.value?.asOf;
  const occ = asOf?.occurrence;
  if (!occ) return t('reports.asOfPending');
  return t('reports.asOf', { time: formatDateTime(occ) });
});

const studentsLink = computed(() =>
  isAdmin.value ? '/admin/students' : '/monitor/students'
);
const classesLink = computed(() =>
  isAdmin.value ? '/admin/classes' : '/monitor/classes'
);
const recordsLink = computed(() =>
  isAdmin.value ? '/admin/operation-records' : '/monitor/operation-records'
);

const lessonMetricSpecs: readonly MetricSpec[] = [
  { key: 'completed_total', labelKey: 'reports.lessonsCompleted', unitKey: 'reports.unitLesson' },
  { key: 'completed_1v1_fixed', labelKey: 'reports.fixed1v1', unitKey: 'reports.unitLesson' },
  { key: 'completed_1v1_temp', labelKey: 'reports.temp1v1', unitKey: 'reports.unitLesson' },
  { key: 'completed_1v1_trial', labelKey: 'reports.trial1v1', unitKey: 'reports.unitLesson' },
  { key: 'completed_group', labelKey: 'reports.groupClass', unitKey: 'reports.unitLesson' },
  { key: 'sub_covered_count', labelKey: 'reports.subTaught', unitKey: 'reports.unitLesson' },
  { key: 'sub_received_count', labelKey: 'reports.subTaken', unitKey: 'reports.unitLesson' },
  { key: 'rollback_teacher_count', labelKey: 'reports.teacherFault', unitKey: 'reports.unitLesson' },
  { key: 'rollback_platform_count', labelKey: 'reports.platformFault', unitKey: 'reports.unitLesson' },
  { key: 'late_change_under_3h', labelKey: 'reports.nearLt3', unitKey: 'reports.unitTimes' },
  { key: 'late_change_3h_24h', labelKey: 'reports.near3to24', unitKey: 'reports.unitTimes' },
];

const lessonRatioSpecs: readonly RatioSpec[] = [
  { key: 'sub_cover_rate', labelKey: 'reports.subRate' },
  { key: 'abnormal_rollback_rate', labelKey: 'reports.rollbackRate' },
];

const studentMetricSpecs: readonly MetricSpec[] = [
  { key: 'attended_student_ids', labelKey: 'reports.activeStudents', unitKey: 'reports.unitPeople' },
  { key: 'new_student_ids', labelKey: 'reports.newStudents', unitKey: 'reports.unitPeople' },
  { key: 'trial_student_ids', labelKey: 'reports.trialStudents', unitKey: 'reports.unitPeople' },
  { key: 'converted_student_ids', labelKey: 'reports.convertedStudents', unitKey: 'reports.unitPeople' },
  { key: 'unscheduled_1v1_count', labelKey: 'reports.pendingPool', unitKey: 'reports.unitLesson' },
  { key: 'unscheduled_group_count', labelKey: 'reports.groupPendingPool', unitKey: 'reports.unitLesson' },
  { key: 'hold_count', labelKey: 'reports.holdLessons', unitKey: 'reports.unitLesson' },
  { key: 'unconsumed_lessons', labelKey: 'reports.unconsumedLessons', unitKey: 'reports.unitLesson' },
  { key: 'unconsumed_points', labelKey: 'reports.unconsumedPool', unitKey: 'reports.unitPts' },
];

const studentRatioSpecs = computed<readonly RatioSpec[]>(() => {
  const specs: RatioSpec[] = [];
  if (activePeriod.value === 'cycle') {
    specs.push({ key: 'trial_conversion_rate', labelKey: 'reports.trialConvRate' });
  }
  specs.push({ key: 'renewal_paid_rate', labelKey: 'reports.renewPayRate' });
  return specs;
});

const renewalPendingCount = computed<number>(() => {
  const raw = report.value?.sections.student?.metrics?.renewal_pending_count;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
});

const teacherMetricSpecs: readonly MetricSpec[] = [
  { key: 'teaching_teacher_count', labelKey: 'reports.teachersCount', unitKey: 'reports.unitCount' },
  { key: 'salary_1v1_regular', labelKey: 'reports.regular1v1', unitKey: 'reports.unitLesson' },
  { key: 'salary_sub_cover', labelKey: 'reports.subClass', unitKey: 'reports.unitLesson' },
  { key: 'salary_group_regular', labelKey: 'reports.groupRegular', unitKey: 'reports.unitLesson' },
  { key: 'salary_prep_fee_count', labelKey: 'reports.prepFee', unitKey: 'reports.unitLesson' },
  { key: 'original_lessons', labelKey: 'reports.origPlanned', unitKey: 'reports.unitLesson' },
  { key: 'leave_under_3h', labelKey: 'reports.leaveLt3', unitKey: 'reports.unitLesson' },
  { key: 'leave_3h_24h', labelKey: 'reports.leave3to24', unitKey: 'reports.unitLesson' },
  { key: 'leave_over_24h', labelKey: 'reports.leaveGte24', unitKey: 'reports.unitLesson' },
  { key: 'irregular_direct_sub_count', labelKey: 'reports.unusualSub', unitKey: 'reports.unitLesson' },
  { key: 'teacher_absent_count', labelKey: 'reports.noShow', unitKey: 'reports.unitTimes' },
  { key: 'teacher_late_count', labelKey: 'reports.late', unitKey: 'reports.unitTimes' },
  { key: 'teacher_early_leave_count', labelKey: 'reports.early', unitKey: 'reports.unitTimes' },
  { key: 'open_slots_band_1', labelKey: 'reports.slotMorning', unitKey: 'reports.unitSlot' },
  { key: 'open_slots_band_2', labelKey: 'reports.slotAfternoon', unitKey: 'reports.unitSlot' },
  { key: 'open_slots_band_3', labelKey: 'reports.slotEvening', unitKey: 'reports.unitSlot' },
  { key: 'student_under_3h_change_count', labelKey: 'reports.studentSideLt3', unitKey: 'reports.unitTimes' },
  { key: 'student_same_day_leave_count', labelKey: 'reports.studentSideSameDay', unitKey: 'reports.unitTimes' },
  { key: 'student_absent_count', labelKey: 'reports.studentSideNoShow', unitKey: 'reports.unitTimes' },
];

const teacherRatioSpecs: readonly RatioSpec[] = [
  { key: 'leave_rate', labelKey: 'reports.leaveRate' },
  { key: 'sub_received_rate', labelKey: 'reports.subTakenRate' },
  { key: 'normal_attendance_rate', labelKey: 'reports.attendanceRate' },
  { key: 'capacity_utilization_rate', labelKey: 'reports.utilization' },
];

const classMetricSpecs: readonly MetricSpec[] = [
  { key: 'class_active_count', labelKey: 'reports.activeClasses', unitKey: 'reports.unitClass' },
  { key: 'class_completed_count', labelKey: 'reports.groupLessons', unitKey: 'reports.unitLesson' },
  { key: 'class_unscheduled_count', labelKey: 'reports.groupPendingPool', unitKey: 'reports.unitLesson' },
];

const classRatioSpecs: readonly RatioSpec[] = [
  { key: 'class_fill_rate', labelKey: 'reports.fullRate' },
];

const financeMetricSpecs: readonly MetricSpec[] = [
  { key: 'consumed_points', labelKey: 'reports.consumption', unitKey: 'reports.unitPts' },
  { key: 'purchase_points_manual', labelKey: 'reports.purchaseRegular', unitKey: 'reports.unitPts' },
  { key: 'purchase_points_trial', labelKey: 'reports.purchaseTrial', unitKey: 'reports.unitPts' },
  { key: 'purchase_points_auto_renewal', labelKey: 'reports.purchaseRenewal', unitKey: 'reports.unitPts' },
  { key: 'purchase_points_group', labelKey: 'reports.purchaseGroup', unitKey: 'reports.unitPts' },
  { key: 'deduction_lessons', labelKey: 'reports.refundLessons', unitKey: 'reports.unitLesson' },
  { key: 'deduction_points', labelKey: 'reports.refundPoints', unitKey: 'reports.unitPts' },
  { key: 'transfer_due_points', labelKey: 'reports.transferDue', unitKey: 'reports.unitPts' },
  { key: 'transfer_deposited_points', labelKey: 'reports.transferPaid', unitKey: 'reports.unitPts' },
  { key: 'transfer_overdue_points', labelKey: 'reports.overdue', unitKey: 'reports.unitPts' },
  { key: 'salary_cost_points', labelKey: 'reports.payroll', unitKey: 'reports.unitPts' },
  { key: 'salary_covered_lessons', labelKey: 'reports.payrollCovered', unitKey: 'reports.unitLesson' },
];

const isEmptyReport = computed(() => {
  if (!report.value) return true;
  const sections = report.value.sections;
  const hasAnySection =
    hasSectionData(sections.lesson) ||
    hasSectionData(sections.student) ||
    hasSectionData(sections.teacher) ||
    hasSectionData(sections.class) ||
    hasFinanceSection(sections.finance);
  const hasAnyList = visibleListSections.value.length > 0;
  return !hasAnySection && !hasAnyList;
});

const overviewCards = computed<OverviewCard[]>(() => {
  const sections = report.value?.sections;
  if (!sections) return [];
  const cards: OverviewCard[] = [];

  if (hasMetric(sections.lesson, 'completed_total')) {
    const val = sections.lesson!.metrics.completed_total;
    const prev = sections.lesson!.previous?.completed_total;
    cards.push({
      key: 'completed_total',
      label: t('reports.lessonsCompleted'),
      value: formatNumber(val),
      unit: t('reports.unitLesson'),
      subText: prev !== undefined && prev !== null ? t('reports.ring', { v: formatDelta(val, prev) }) : '',
    });
  }

  if (!isTeacher.value && hasMetric(sections.student, 'attended_student_ids')) {
    cards.push({
      key: 'attended_student_ids',
      label: t('reports.activeStudents'),
      value: formatNumber(sections.student!.metrics.attended_student_ids),
      unit: t('reports.unitPeople'),
      subText: '',
    });
  }

  if (isTeacher.value && hasMetric(sections.lesson, 'sub_covered_count')) {
    cards.push({
      key: 'sub_covered_count',
      label: t('reports.subTaught'),
      value: formatNumber(sections.lesson!.metrics.sub_covered_count),
      unit: t('reports.unitLesson'),
      subText: '',
    });
  }

  if (!isTeacher.value && hasMetric(sections.finance, 'consumed_points')) {
    cards.push({
      key: 'consumed_points',
      label: t('reports.consumption'),
      value: formatNumber(sections.finance!.metrics.consumed_points),
      unit: t('reports.unitPts'),
      subText: '',
    });
  }

  if (!isTeacher.value && hasMetric(sections.class, 'class_active_count')) {
    cards.push({
      key: 'class_active_count',
      label: t('reports.activeClasses'),
      value: formatNumber(sections.class!.metrics.class_active_count),
      unit: t('reports.unitClass'),
      subText: '',
    });
  } else if (isTeacher.value && sections.teacher?.ratios && 'normal_attendance_rate' in sections.teacher.ratios) {
    cards.push({
      key: 'normal_attendance_rate',
      label: t('reports.attendanceRate'),
      value: formatRatio(sections.teacher.ratios.normal_attendance_rate),
      unit: '',
      subText: '',
    });
  } else if (isTeacher.value && hasMetric(sections.teacher, 'salary_prep_fee_count')) {
    cards.push({
      key: 'salary_prep_fee_count',
      label: t('reports.prepFee'),
      value: formatNumber(sections.teacher!.metrics.salary_prep_fee_count),
      unit: t('reports.unitLesson'),
      subText: '',
    });
  }

  return cards.slice(0, 4);
});

const visibleListSections = computed<RenderedListSection[]>(() => {
  const result: RenderedListSection[] = [];
  for (const key of LIST_KEYS) {
    const state = listStates.value[key];
    if (!state) continue;
    if (isMonitor.value && state.total === 0 && state.items.length === 0) continue;
    result.push({
      key,
      title: getListTitle(key),
      total: state.total,
      items: state.items,
      hasMore: state.hasMore,
      targetLink: key.startsWith('classes_') ? classesLink.value : studentsLink.value,
      targetLabel: key.startsWith('classes_') ? t('reports.classesLink') : t('reports.studentsLink'),
    });
  }
  return result;
});

const footerNotes = computed<string[]>(() => {
  const serverNotes = report.value?.notes ?? [];
  if (serverNotes.length > 0) return serverNotes;
  return [t('reports.footerNote'), t('reports.footerNote2')];
});

function hasMetric(section: ReportSectionDto | undefined, key: string): boolean {
  if (!section || !section.metrics) return false;
  return Object.prototype.hasOwnProperty.call(section.metrics, key) && section.metrics[key] !== undefined;
}

function hasSectionData(section: ReportSectionDto | undefined): boolean {
  if (!section) return false;
  const metricKeys = Object.keys(section.metrics ?? {});
  const ratioKeys = Object.keys(section.ratios ?? {});
  return (
    metricKeys.length > 0 ||
    ratioKeys.length > 0 ||
    (section.teachers?.length ?? 0) > 0 ||
    (section.classes?.length ?? 0) > 0
  );
}

function hasFinanceSection(section: ReportSectionDto | undefined): boolean {
  if (!section) return false;
  if (section.state === 'PENDING_SETTLEMENT' || section.state === 'PENDING_RATES') return true;
  return hasSectionData(section);
}

function buildMetricTiles(
  section: ReportSectionDto | undefined,
  specs: readonly MetricSpec[]
): RenderedMetricTile[] {
  if (!section) return [];
  const tiles: RenderedMetricTile[] = [];
  for (const spec of specs) {
    if (!hasMetric(section, spec.key)) continue;
    const rawVal = section.metrics[spec.key];
    const numText = formatNumber(rawVal);
    const unit = spec.unitKey ? ` ${t(spec.unitKey)}` : '';
    tiles.push({
      key: spec.key,
      label: t(spec.labelKey),
      display: rawVal === null ? '—' : `${numText}${unit}`,
    });
  }
  return tiles;
}

function buildFinanceTiles(section: ReportSectionDto | undefined): RenderedMetricTile[] {
  if (!section) return [];
  const isPendingSettlement = section.state === 'PENDING_SETTLEMENT';
  const tiles: RenderedMetricTile[] = [];
  for (const spec of financeMetricSpecs) {
    if (!hasMetric(section, spec.key)) continue;
    const rawVal = section.metrics[spec.key];
    if (isPendingSettlement && SETTLEMENT_FINANCE_KEYS.has(spec.key) && rawVal === null) {
      tiles.push({
        key: spec.key,
        label: t(spec.labelKey),
        display: t('reports.pending'),
      });
      continue;
    }
    const unit = spec.unitKey ? ` ${t(spec.unitKey)}` : '';
    tiles.push({
      key: spec.key,
      label: t(spec.labelKey),
      display: rawVal === null ? '—' : `${formatNumber(rawVal)}${unit}`,
    });
  }
  return tiles;
}

function buildRatioRows(
  section: ReportSectionDto | undefined,
  specs: readonly RatioSpec[]
): RenderedRatioRow[] {
  if (!section?.ratios) return [];
  const rows: RenderedRatioRow[] = [];
  for (const spec of specs) {
    if (!Object.prototype.hasOwnProperty.call(section.ratios, spec.key)) continue;
    rows.push({
      key: spec.key,
      label: t(spec.labelKey),
      display: formatRatio(section.ratios[spec.key]),
    });
  }
  return rows;
}

function formatNumber(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Number(val).toLocaleString('en-US', {
    maximumFractionDigits: Number.isInteger(val) ? 0 : 2,
  });
}

function formatRatio(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${(val * 100).toFixed(1)}%`;
}

function formatPercent(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${(val * 100).toFixed(1)}%`;
}

function formatDelta(current: number | null | undefined, previous: number | null | undefined): string {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined
  ) {
    return '—';
  }
  const diff = current - previous;
  const sign = diff > 0 ? '+' : '';
  return `${sign}${formatNumber(diff)}`;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai',
  });
}

function formatPeriodRange(period: ReportPeriodSummaryDto): string {
  if (period.start === period.end) return period.start;
  return `${period.start} ~ ${period.end}`;
}

function formatBreakdownName(row: ReportBreakdownRowDto, index: number): string {
  if (typeof row.displayName === 'string' && row.displayName) return row.displayName;
  if (typeof row.name === 'string' && row.name) return row.name;
  if (typeof row.teacherProfileId === 'string' && row.teacherProfileId) return row.teacherProfileId;
  return `#${index + 1}`;
}

function formatTeacherRowSummary(row: ReportBreakdownRowDto): string {
  const metrics = row.metrics ?? {};
  const parts: string[] = [];
  if (typeof metrics.completed_total === 'number') {
    parts.push(`${t('reports.lessonsShort')} ${formatNumber(metrics.completed_total)}`);
  }
  if (typeof metrics.sub_covered_count === 'number') {
    parts.push(`${t('reports.subShort')} ${formatNumber(metrics.sub_covered_count)}`);
  }
  if (typeof metrics.leave_irregular_count === 'number') {
    parts.push(`${t('reports.leaveShort')} ${formatNumber(metrics.leave_irregular_count)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}

function getListTitle(key: ReportListKey): string {
  const map: Record<ReportListKey, string> = {
    sleeping_students: t('reports.dormantTitle'),
    unclaimed_trials: t('reports.unclaimedTitle'),
    classes_ending_cycle: t('reports.endingSoon'),
    classes_pool_empty: t('reports.poolZero'),
    classes_sub_pause_threshold: t('reports.subOrPause'),
  };
  return map[key];
}

function formatListMeta(key: ReportListKey, meta: Record<string, unknown> | undefined): string {
  if (!meta) return '';
  if (key === 'sleeping_students') {
    const pending = typeof meta.unscheduledCount === 'number' ? meta.unscheduledCount : null;
    const days = typeof meta.daysSinceLastLesson === 'number' ? meta.daysSinceLastLesson : null;
    const parts: string[] = [];
    if (pending !== null) parts.push(`${pending} ${t('reports.unitLesson')}`);
    if (days !== null) parts.push(`${days}d`);
    return parts.join(' · ');
  }
  if (key === 'unclaimed_trials') {
    const days = typeof meta.daysRemaining === 'number' ? meta.daysRemaining : null;
    return days !== null ? t('reports.unclaimedMeta', { d: days }) : '';
  }
  if (typeof meta.unscheduledCount === 'number') {
    return `${meta.unscheduledCount} ${t('reports.unitLesson')}`;
  }
  return '';
}

function buildPeriodParams(periodKey: string): FetchReportParams {
  const base: FetchReportParams = {
    period: activePeriod.value,
    ...(isAdmin.value && selectedMonitorId.value ? { monitorId: selectedMonitorId.value } : {}),
  };
  if (!periodKey) return base;
  if (activePeriod.value === 'daily') {
    base.date = periodKey;
  } else if (activePeriod.value === 'weekly') {
    base.week = periodKey;
  } else {
    const match = periodKey.match(/(\d+)$/);
    if (match) {
      base.cycle = Number(match[1]);
    }
  }
  return base;
}

function syncListStatesFromReport(data: ReportDto): void {
  const next: Partial<Record<ReportListKey, ReportListSectionDto>> = {};
  for (const key of LIST_KEYS) {
    const section = data.lists?.[key];
    if (section) {
      next[key] = {
        total: section.total,
        items: [...section.items],
        hasMore: section.hasMore,
      };
    }
  }
  listStates.value = next;
}

function handleRequestError(err: unknown): void {
  const code = extractApiErrorCode(err);
  errorCode.value = code;
  const responseData =
    err && typeof err === 'object' && 'response' in err
      ? (err as { response?: { data?: unknown } }).response?.data
      : undefined;
  errorMessage.value = resolveApiErrorMessage(
    responseData ?? (code ? { code } : undefined),
    undefined,
    t('reports.errorDesc')
  );
}

let requestSeq = 0;

async function loadCurrentReport(): Promise<void> {
  const seq = ++requestSeq;
  loadingReport.value = true;
  errorCode.value = undefined;
  errorMessage.value = '';
  try {
    const data = await fetchReport(props.workspace, buildPeriodParams(selectedPeriodKey.value));
    if (seq !== requestSeq) return;
    report.value = data;
    if (!selectedPeriodKey.value) {
      selectedPeriodKey.value = data.period.key;
    }
    syncListStatesFromReport(data);
  } catch (err: unknown) {
    if (seq !== requestSeq) return;
    report.value = null;
    listStates.value = {};
    handleRequestError(err);
  } finally {
    if (seq === requestSeq) {
      loadingReport.value = false;
    }
  }
}

async function loadPeriodsAndReport(): Promise<void> {
  const seq = ++requestSeq;
  loadingPeriods.value = true;
  errorCode.value = undefined;
  errorMessage.value = '';
  try {
    const res = await fetchReportPeriods(props.workspace, activePeriod.value, 30);
    if (seq !== requestSeq) return;
    periods.value = res.items;
    const preferred = res.items.find((item) => item.isCurrent) ?? res.items[0];
    selectedPeriodKey.value = preferred?.key ?? '';
  } catch (err: unknown) {
    if (seq !== requestSeq) return;
    periods.value = [];
    selectedPeriodKey.value = '';
    report.value = null;
    listStates.value = {};
    handleRequestError(err);
    loadingPeriods.value = false;
    return;
  } finally {
    if (seq === requestSeq) {
      loadingPeriods.value = false;
    }
  }

  if (selectedPeriodKey.value) {
    await loadCurrentReport();
  } else {
    report.value = null;
    listStates.value = {};
  }
}

async function loadMoreList(listKey: ReportListKey): Promise<void> {
  const current = listStates.value[listKey];
  if (!current || !current.hasMore || loadingListKey.value) return;
  loadingListKey.value = listKey;
  try {
    const data = await fetchReport(props.workspace, {
      ...buildPeriodParams(selectedPeriodKey.value),
      listKey,
      listOffset: current.items.length,
      listLimit: LIST_PAGE_SIZE,
    });
    const nextSection = data.lists?.[listKey];
    if (nextSection) {
      listStates.value = {
        ...listStates.value,
        [listKey]: {
          total: nextSection.total,
          items: [...current.items, ...nextSection.items],
          hasMore: nextSection.hasMore,
        },
      };
    }
  } catch (err: unknown) {
    handleRequestError(err);
  } finally {
    loadingListKey.value = null;
  }
}

function reloadAll(): void {
  void loadPeriodsAndReport();
}

function handlePeriodTypeChange(value: string): void {
  const next = value as ReportApiPeriod;
  if (next === activePeriod.value) return;
  activePeriod.value = next;
  selectedPeriodKey.value = '';
  report.value = null;
  listStates.value = {};
  void loadPeriodsAndReport();
}

function goRelativePeriod(delta: number): void {
  const nextIdx = selectedPeriodIndex.value + delta;
  if (nextIdx < 0 || nextIdx >= periods.value.length) return;
  selectedPeriodKey.value = periods.value[nextIdx].key;
  void loadCurrentReport();
}

function selectPeriod(periodKey: string): void {
  periodPickerVisible.value = false;
  if (periodKey === selectedPeriodKey.value) return;
  selectedPeriodKey.value = periodKey;
  void loadCurrentReport();
}

function selectMonitor(monitorId: string): void {
  monitorPickerVisible.value = false;
  if (monitorId === selectedMonitorId.value) return;
  selectedMonitorId.value = monitorId;
  void loadCurrentReport();
}

async function loadMonitorsIfAdmin(): Promise<void> {
  if (!isAdmin.value) return;
  try {
    monitorOptions.value = await listAdminMonitors();
  } catch {
    monitorOptions.value = [];
  }
}

onMounted(() => {
  void loadMonitorsIfAdmin();
  void loadPeriodsAndReport();
});
</script>

<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="min-h-full bg-white">
    <div class="mx-auto w-full max-w-[640px] space-y-4 px-4 py-4 pb-12">
      <!-- Top Action Bar (Zero role-explanatory subtitle per DESIGN.md §7.7) -->
      <section class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-[18px] font-bold tracking-tight text-slate-900">
            {{ role === 'parent' ? t('students.parentPageTitle') : t('students.pageTitle') }}
          </h1>
          <p v-if="role === 'parent'" class="mt-0.5 text-[12px] font-medium text-slate-600">
            {{ t('students.childCountSummary', { count: activeParentStudents.length }) }}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <DreamButton
            v-if="visibility.canSelfClaim"
            variant="compact-pill"
            tone="indigo"
            :disabled="isParentLimitReached"
            @click="openSelfClaimModal"
          >
            {{ t('students.selfClaimBtn') }}
          </DreamButton>

          <DreamButton
            v-if="visibility.canCreateOfficial"
            variant="primary"
            :disabled="isParentLimitReached"
            @click="openCreateOfficialModal"
          >
            {{ t('students.createOfficialBtn') }}
          </DreamButton>

          <DreamButton
            v-if="visibility.canCreateTrial"
            variant="primary"
            @click="openCreateTrialModal"
          >
            {{ t('students.createTrialBtn') }}
          </DreamButton>
        </div>
      </section>

      <!-- Parent 10/10 Limit Warning Banner -->
      <DreamCard v-if="role === 'parent' && isParentLimitReached" variant="amber" padding="px-3.5 py-3">
        <div class="space-y-0.5 text-[12px] font-medium text-amber-900">
          <p class="font-bold">{{ t('students.childLimitBannerTitle') }}</p>
          <p>{{ t('students.childLimitBannerDesc') }}</p>
        </div>
      </DreamCard>

      <!-- Parent Multi-Child Switcher (when >= 2 active children) -->
      <section v-if="role === 'parent' && activeParentStudents.length > 1" class="overflow-x-auto">
        <DreamFilterPills
          v-model="selectedChildId"
          :options="parentChildSwitcherOptions"
          size="md"
        />
      </section>

      <!-- Search Bar + Filter Pills (Admin / Monitor / Teacher) -->
      <section v-if="role !== 'parent'" class="space-y-2.5">
        <DreamFormInput
          v-model="searchQuery"
          type="search"
          clearable
          :placeholder="role === 'teacher' ? t('students.searchPlaceholder') : t('students.searchTrialPlaceholder')"
        />

        <DreamFilterPills
          v-if="role === 'admin'"
          v-model="activeAdminTab"
          :options="adminSegmentTabs"
          size="md"
        />

        <DreamDrawerSelect
          v-if="role === 'admin'"
          v-model="selectedMonitorFilter"
          :options="monitorFilterOptions"
          variant="pill"
          :placeholder="t('students.monitorFilterAll')"
          :title="t('students.monitorFilterLabel')"
          data-testid="admin-monitor-filter"
        />

        <DreamFilterPills
          v-if="role === 'monitor'"
          v-model="activeMonitorTab"
          :options="monitorRelationTabs"
          size="md"
        />
      </section>

      <!-- Error Banner -->
      <DreamCard v-if="errorMessage" variant="rose" padding="p-3">
        <p class="text-[12px] font-medium text-rose-700">{{ errorMessage }}</p>
      </DreamCard>

      <!-- Student List -->
      <section class="space-y-2.5">
        <DreamCard v-if="loading" variant="neutral" padding="py-10 text-center">
          <p class="text-[13px] font-medium text-slate-600">{{ t('common.loading') }}</p>
        </DreamCard>

        <DreamCard
          v-else-if="displayedStudents.length === 0"
          variant="archived"
          padding="px-5 py-8 text-center"
        >
          <p class="text-[14px] font-semibold text-slate-700">
            {{ role === 'parent' ? t('students.emptyParentTitle') : t('students.emptyList') }}
          </p>
          <p v-if="role === 'parent'" class="mt-1 text-[12px] font-medium text-slate-600">
            {{ t('students.emptyParentDesc') }}
          </p>
          <div
            v-else-if="
              searchQuery ||
              activeAdminTab !== 'all' ||
              activeMonitorTab !== 'all' ||
              selectedMonitorFilter !== 'all'
            "
            class="mt-3"
          >
            <DreamButton variant="secondary" @click="resetStaffFilters">
              {{ t('students.resetFilter') }}
            </DreamButton>
          </div>
        </DreamCard>

        <div v-else class="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <DreamCard
            v-for="student in displayedStudents"
            :key="student.id"
            :variant="student.status === 'ARCHIVED' ? 'archived' : 'neutral'"
            padding="p-3.5 space-y-2.5"
          >
            <div class="flex items-start gap-3">
              <!-- Avatar / Initial -->
              <div
                class="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full border border-slate-300 bg-white text-[15px] font-bold text-indigo-700"
              >
                <button
                  v-if="avatarUrlMap[student.id]"
                  type="button"
                  class="h-full w-full cursor-pointer"
                  :title="t('common.clickToZoom')"
                  :aria-label="t('common.clickToZoom')"
                  @click="openAvatarPreview(avatarUrlMap[student.id], student.nickname)"
                >
                  <img
                    :src="avatarUrlMap[student.id]"
                    :alt="student.nickname"
                    class="h-full w-full object-cover"
                  />
                </button>
                <span v-else>{{ getAvatarInitial(student) }}</span>
              </div>

              <!-- Primary Info -->
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h3 class="truncate font-mono text-[16px] font-bold text-slate-900">
                    {{ student.nickname }}
                  </h3>
                  <span
                    v-if="role === 'parent'"
                    class="shrink-0 rounded-full border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                  >
                    {{ t('students.familyTag') }}
                  </span>
                  <span
                    :class="[
                      'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold',
                      student.status === 'ACTIVE'
                        ? 'bg-emerald-100 text-emerald-800'
                        : student.status === 'UNBOUND'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-200 text-slate-700',
                    ]"
                  >
                    {{ t(`students.status.${student.status}`) }}
                  </span>
                </div>

                <p class="truncate text-[12px] font-medium text-slate-600">
                  <span v-if="visibility.canSeeRealName && 'realName' in student && student.realName">
                    {{ student.realName }} ·
                  </span>
                  <span>{{ t(`students.gender.${student.gender}`) }}</span>
                  <span> · {{ t('students.ageYears', { age: student.age }) }}</span>
                </p>

                <div
                  v-if="visibility.canSeeContactInfo && role !== 'parent' && (resolveStudentContact(student) || ('classinQrKey' in student && student.classinQrKey))"
                  class="flex flex-wrap items-center gap-1.5 pt-0.5"
                >
                  <span
                    v-if="resolveStudentContact(student)"
                    data-testid="card-contact-info"
                    class="truncate text-[12px] font-medium text-slate-700"
                  >
                    {{ resolveStudentContact(student) }}
                  </span>
                  <DreamButton
                    v-if="resolveStudentContact(student)"
                    variant="compact-pill"
                    tone="neutral"
                    data-testid="card-copy-contact-btn"
                    @click="handleCopyCardContact(student)"
                  >
                    {{ copiedStudentId === student.id ? t('students.contactCopied') : t('students.copyContact') }}
                  </DreamButton>
                  <DreamButton
                    v-if="'classinQrKey' in student && student.classinQrKey"
                    variant="compact-pill"
                    tone="indigo"
                    data-testid="card-view-qr-btn"
                    @click="openClassinQrLightbox(student)"
                  >
                    {{ t('students.viewClassinQr') }}
                  </DreamButton>
                </div>

                <p
                  v-if="visibility.canSeeSchedulePrefs && 'preferredScheduleSlots' in student && student.preferredScheduleSlots.length > 0"
                  class="truncate text-[12px] font-medium text-indigo-700"
                >
                  {{ t('students.schedulePrefs') }}: {{ student.preferredScheduleSlots.length }}
                </p>

                <p
                  v-if="role === 'teacher' && teacherCycleText(student)"
                  data-testid="card-teacher-cycle"
                  class="truncate text-[12px] font-semibold text-indigo-700"
                >
                  {{ teacherCycleText(student) }}
                </p>
              </div>
            </div>

            <!-- Admin: associated monitor tags (deduped, first 2 + overflow) -->
            <div
              v-if="role === 'admin' && getMonitorTagView(student).visible.length > 0"
              class="flex flex-wrap items-center gap-1.5"
            >
              <span
                v-for="(tag, tagIndex) in getMonitorTagView(student).visible"
                :key="`${tag}-${tagIndex}`"
                data-testid="card-monitor-tag"
                class="rounded-full border border-indigo-200 bg-indigo-50/60 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
              >
                {{ tag }}
              </span>
              <span
                v-if="getMonitorTagView(student).overflow > 0"
                data-testid="card-monitor-tag-overflow"
                class="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600"
              >
                +{{ getMonitorTagView(student).overflow }}
              </span>
            </div>

            <!-- Compact Student Note Preview -->
            <p
              v-if="student.studentNote"
              class="line-clamp-1 rounded-xl border border-slate-200/80 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-600"
            >
              <span class="font-semibold text-slate-700">{{ t('students.studentNote') }}: </span>{{ student.studentNote }}
            </p>

            <!-- Card Actions -->
            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
              <DreamButton variant="text-link" @click="openDrawer(student.id)">
                {{ t('students.openDrawer') }} →
              </DreamButton>

              <div class="flex flex-wrap items-center gap-1.5">
                <DreamButton
                  v-if="canViewSchedule(student)"
                  variant="compact-pill"
                  tone="neutral"
                  data-testid="card-view-schedule-btn"
                  @click="openStudentSchedule(student)"
                >
                  {{ t('students.viewSchedule') }}
                </DreamButton>

                <DreamButton
                  v-if="role === 'parent' && student.status === 'ACTIVE'"
                  variant="compact-pill"
                  tone="neutral"
                  @click="openEditOfficialModal(student as ParentStudentDto)"
                >
                  {{ t('common.edit') }}
                </DreamButton>

                <DreamButton
                  v-if="(role === 'monitor' || role === 'admin') && student.status !== 'ARCHIVED'"
                  variant="compact-pill"
                  tone="neutral"
                  data-testid="card-staff-edit-btn"
                  @click="openStaffEditModal(student as MonitorStudentDto)"
                >
                  {{ t('students.editProfileBtn') }}
                </DreamButton>

                <DreamButton
                  v-if="visibility.canClaimByEmail && student.status === 'UNBOUND'"
                  variant="compact-pill"
                  tone="indigo"
                  @click="openClaimByEmailModal(student.id)"
                >
                  {{ t('students.claimByEmailBtn') }}
                </DreamButton>

                <DreamButton
                  v-if="(role === 'parent' || role === 'monitor' || role === 'admin') && student.status !== 'ARCHIVED'"
                  variant="compact-pill"
                  tone="amber"
                  @click="openConfirmAction('archive', student)"
                >
                  {{ t('students.archiveBtn') }}
                </DreamButton>

                <DreamButton
                  v-if="(role === 'parent' || role === 'monitor' || role === 'admin') && student.status === 'ARCHIVED'"
                  variant="compact-pill"
                  tone="indigo"
                  @click="openConfirmAction('reactivate', student)"
                >
                  {{ t('students.reactivateBtn') }}
                </DreamButton>

                <DreamButton
                  v-if="role === 'parent'"
                  variant="compact-pill"
                  tone="rose"
                  @click="openConfirmAction('delete', student)"
                >
                  {{ t('common.delete') }}
                </DreamButton>

                <DreamButton
                  v-if="canDeleteStudent(student)"
                  variant="compact-pill"
                  tone="rose"
                  data-testid="card-staff-delete-btn"
                  @click="openConfirmAction('delete', student)"
                >
                  {{ t('common.delete') }}
                </DreamButton>
              </div>
            </div>
          </DreamCard>
        </div>

        <!-- Parent Quick Add Child Row -->
        <button
          v-if="role === 'parent'"
          type="button"
          :disabled="isParentLimitReached"
          class="flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 text-[14px] font-semibold text-indigo-700 transition hover:bg-indigo-50/50 disabled:cursor-not-allowed disabled:text-slate-600 disabled:opacity-60"
          @click="openCreateOfficialModal"
        >
          <span>+ {{ isParentLimitReached ? t('students.addChildLimitReached') : t('students.addChildRow', { count: activeParentStudents.length }) }}</span>
        </button>
      </section>

      <!-- Parent Self-Claim Entry Card -->
      <DreamCard v-if="role === 'parent'" variant="neutral" padding="p-4">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0 flex-1 space-y-1">
            <h2 class="text-[15px] font-bold text-slate-900">
              {{ t('students.selfClaimCardTitle') }}
            </h2>
            <p class="text-[12px] font-medium leading-relaxed text-slate-600">
              {{ t('students.selfClaimCardDesc') }}
            </p>
          </div>
          <DreamButton
            variant="compact-pill"
            tone="indigo"
            :disabled="isParentLimitReached"
            @click="openSelfClaimModal"
          >
            {{ t('students.selfClaimStartBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <!-- Parent Collapsible Archived Children Section -->
      <details
        v-if="role === 'parent' && archivedParentStudents.length > 0"
        class="group rounded-2xl border border-slate-300 bg-slate-50/70"
      >
        <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span class="text-[15px] font-bold text-slate-900">
            {{ t('students.archivedChildrenTitle', { count: archivedParentStudents.length }) }}
          </span>
          <span class="text-[12px] font-bold text-slate-600">
            <span class="group-open:hidden">▾</span>
            <span class="hidden group-open:inline">▴</span>
          </span>
        </summary>
        <div class="space-y-2 px-3 pb-3">
          <DreamCard
            v-for="archivedChild in archivedParentStudents"
            :key="archivedChild.id"
            variant="archived"
            padding="p-3 space-y-2 bg-white"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5">
                  <span class="truncate font-mono text-[14px] font-bold text-slate-900">
                    {{ archivedChild.nickname }}
                  </span>
                  <span class="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                    {{ t('students.status.ARCHIVED') }}
                  </span>
                </div>
                <p class="mt-0.5 text-[12px] font-medium text-slate-600">
                  {{ archivedChild.realName || '-' }} · {{ t('students.archivedAtLabel', { date: formatShortDate(archivedChild.archivedAt) }) }}
                </p>
              </div>
            </div>
            <div class="flex items-center justify-between gap-2">
              <DreamButton variant="text-link" @click="openDrawer(archivedChild.id)">
                {{ t('students.openDrawer') }} →
              </DreamButton>
              <div class="flex items-center gap-1.5">
                <DreamButton
                  variant="compact-pill"
                  tone="indigo"
                  :disabled="isParentLimitReached"
                  @click="openConfirmAction('reactivate', archivedChild)"
                >
                  {{ t('students.reactivateBtn') }}
                </DreamButton>
                <DreamButton
                  variant="compact-pill"
                  tone="rose"
                  @click="openConfirmAction('delete', archivedChild)"
                >
                  {{ t('common.delete') }}
                </DreamButton>
              </div>
            </div>
          </DreamCard>
        </div>
      </details>
    </div>

    <!-- Create / Edit Official Student Bottom Sheet (3 Numbered Form-Section Cards) -->
    <DreamBottomSheet
      v-model:visible="officialModalVisible"
      body-tone="muted"
      :title="editingStudentId ? t('students.editOfficialTitle') : t('students.createOfficialTitle')"
      :error-message="officialModalError"
    >
      <div class="space-y-3">
        <!-- Section 1: Basic Info -->
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              1
            </span>
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('students.form.section1Title') }}
            </h3>
          </div>

          <!-- Avatar Upload & Crop -->
          <div class="flex items-center gap-3.5">
            <button
              v-if="officialAvatarPreviewUrl"
              type="button"
              class="relative grid h-16 w-16 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-slate-300 bg-slate-50/70 transition hover:border-indigo-500"
              :title="t('common.clickToZoom')"
              :aria-label="t('common.clickToZoom')"
              @click="openAvatarPreview(officialAvatarPreviewUrl, displayOfficialNickname || officialForm.realName || '')"
            >
              <img
                :src="officialAvatarPreviewUrl"
                alt="Avatar"
                class="h-full w-full object-cover"
              />
            </button>
            <label
              v-else
              for="student-avatar-upload"
              class="relative grid h-16 w-16 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-full border border-slate-300 bg-slate-50/70 transition hover:border-indigo-500"
            >
              <span class="text-[18px] font-bold text-slate-600">
                {{ (officialForm.englishName || officialForm.realName || '?').slice(0, 1).toUpperCase() }}
              </span>
            </label>
            <div class="min-w-0 flex-1">
              <label
                for="student-avatar-upload"
                class="inline-flex h-9 cursor-pointer items-center rounded-xl border border-slate-300 bg-white px-3 text-[13px] font-semibold text-slate-800 transition hover:bg-slate-50"
              >
                {{ t('students.avatarUploadLabel') }}
                <input
                  id="student-avatar-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="hidden"
                  @change="handleOfficialAvatarSelect"
                />
              </label>
              <p class="mt-1 text-[12px] font-medium text-slate-600">
                {{ officialForm.avatarKey ? t('students.avatarUploaded') : t('students.avatarHint') }}
              </p>
            </div>
          </div>

          <!-- Pet Name (realName) -->
          <DreamFormInput
            v-model="officialForm.realName"
            :maxlength="32"
            :label="t('students.fields.realName')"
            :error="officialFieldErrors.realName"
          />

          <!-- English Name + Surname Initial + Age -->
          <div class="grid grid-cols-[1fr_76px_76px] gap-2">
            <DreamFormInput
              v-model="officialForm.englishName"
              required
              :maxlength="24"
              :disabled="Boolean(editingStudentId)"
              :label="t('students.fields.englishName')"
              :error="officialFieldErrors.englishName"
            />
            <DreamFormInput
              v-model="officialForm.surnameInitial"
              required
              :maxlength="1"
              :disabled="Boolean(editingStudentId)"
              :label="t('students.fields.surnameInitial')"
              :error="officialFieldErrors.surnameInitial"
            />
            <DreamFormInput
              v-model="officialForm.age"
              type="number"
              inputmode="numeric"
              required
              :label="t('students.fields.age')"
              :error="officialFieldErrors.age"
            />
          </div>

          <!-- Nickname Suffix (Disabled in edit mode instead of hidden) -->
          <div class="w-40">
            <DreamFormInput
              v-model="officialForm.nicknameSuffix"
              :maxlength="2"
              :disabled="Boolean(editingStudentId)"
              :label="t('students.fields.nicknameSuffix')"
              :hint="editingStudentId ? t('students.form.lockedFieldHint') : ''"
              :error="officialFieldErrors.nicknameSuffix"
            />
          </div>

          <!-- Gender Selector Pills -->
          <div class="space-y-1.5">
            <span class="block px-0.5 text-[12px] font-bold text-slate-600">
              {{ t('students.fields.gender') }}
            </span>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="genderOpt in (['male', 'female', 'undisclosed'] as const)"
                :key="genderOpt"
                type="button"
                :class="[
                  'h-11 rounded-xl border px-2 text-[14px] font-semibold transition',
                  officialForm.gender === genderOpt
                    ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                    : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100',
                ]"
                @click="officialForm.gender = genderOpt"
              >
                {{ t(`students.gender.${genderOpt}`) }}
              </button>
            </div>
          </div>

          <!-- Required Contact Info -->
          <DreamFormInput
            v-model="officialForm.contactInfo"
            name="contactInfo"
            data-testid="official-contact-info-input"
            required
            :maxlength="64"
            :label="t('students.fields.contactInfo')"
            :placeholder="t('students.contactInfoPlaceholder')"
            :error="officialFieldErrors.contactInfo"
          />

          <!-- Optional ClassIn QR Upload -->
          <StudentClassinQrField
            v-model="officialForm.classinQrKey"
            :student-id="editingStudentId"
            input-id="official-classin-qr-upload"
            test-id-prefix="official-classin-qr"
            @uploading-change="uploadingOfficialQr = $event"
          />
        </DreamCard>

        <!-- Section 2: Preferred Schedule Slots -->
        <DreamCard variant="form-section" padding="p-4 space-y-2.5">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              2
            </span>
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('students.form.section2Title') }}
              <span class="ml-1 text-[12px] font-normal text-slate-600">
                {{ t('students.form.section2Optional') }}
              </span>
            </h3>
          </div>
          <p class="text-[12px] font-medium leading-relaxed text-slate-600">
            {{ editingStudentId ? t('students.schedulePrefsReadonlyHint') : t('students.form.section2Hint') }}
          </p>
          <div class="space-y-1.5">
            <div v-for="day in SCHEDULE_DAYS" :key="day" class="flex items-start gap-2">
              <span class="w-9 shrink-0 pt-1.5 text-[12px] font-semibold text-slate-600">
                {{ t(`students.weekdays.${day}`) }}
              </span>
              <div class="flex min-w-0 flex-1 flex-wrap gap-1">
                <button
                  v-for="period in SCHEDULE_PERIODS"
                  :key="period"
                  type="button"
                  :disabled="Boolean(editingStudentId)"
                  :class="[
                    'h-7 shrink-0 rounded-full px-2.5 text-[11px] transition disabled:cursor-not-allowed disabled:opacity-60',
                    isSlotSelected(day, period)
                      ? 'bg-indigo-600 font-bold text-white'
                      : 'bg-slate-100 font-medium text-slate-600 hover:bg-slate-200/80',
                  ]"
                  @click="toggleScheduleSlot(day, period)"
                >
                  {{ t(`students.periods.${period}`) }}
                </button>
              </div>
            </div>
          </div>
        </DreamCard>

        <!-- Section 3: Note & Save / Live Canonical Nickname Preview -->
        <DreamCard variant="form-section" padding="p-4 space-y-3">
          <div class="flex items-center gap-2">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">
              3
            </span>
            <h3 class="text-[14px] font-bold text-slate-900">
              {{ t('students.form.section3Title') }}
            </h3>
          </div>

          <div class="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 space-y-1">
            <div class="flex items-center justify-between text-[12px]">
              <span class="font-semibold text-slate-700">
                {{ editingStudentId ? t('students.nicknameLockedTitle') : t('students.nicknamePreviewTitle') }}
              </span>
              <span class="font-medium text-slate-600">
                {{ t('students.nicknameUniqueHint') }}
              </span>
            </div>
            <div
              class="break-all font-mono text-[18px] font-bold"
              :class="displayOfficialNickname ? 'text-slate-900' : 'text-slate-600'"
            >
              {{ displayOfficialNickname || t('students.nicknamePlaceholderHint') }}
            </div>
            <div v-if="!editingStudentId" class="min-h-[18px] text-[12px] font-medium">
              <span v-if="checkingNickname" class="text-amber-700">
                {{ t('students.checkingNickname') }}
              </span>
              <span v-else-if="nicknameCheckResult?.available" class="text-emerald-700">
                ✓ {{ t('students.nicknameAvailable') }}
              </span>
              <span v-else-if="nicknameCheckResult && !nicknameCheckResult.available" class="text-amber-700">
                {{ t('students.nicknameTaken', { suggestions: (nicknameCheckResult.suggestions ?? []).join(', ') }) }}
              </span>
            </div>
          </div>

          <p class="text-[12px] font-medium leading-relaxed text-slate-600">
            {{ t('students.form.section3SaveHint') }}
          </p>
        </DreamCard>
      </div>

      <template #footer>
        <div class="flex gap-2.5">
          <DreamButton variant="secondary" class="flex-1" @click="officialModalVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-[2]"
            :loading="savingOfficial"
            :disabled="uploadingOfficialQr"
            @click="submitOfficialModal"
          >
            {{ t('common.save') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Avatar Cropper Modal -->
    <AvatarCropperModal
      :visible="cropperVisible"
      :file="pendingAvatarFile"
      :busy="uploadingAvatar"
      @cancel="cropperVisible = false"
      @confirm="handleAvatarCropped"
    />

    <!-- Self-Claim 2-Step Wizard Modal (Parent) -->
    <DreamModal
      v-model:visible="selfClaimModalVisible"
      :title="t('students.selfClaimTitle')"
      :subtitle="t('students.selfClaimHint')"
      :error-message="selfClaimModalError"
    >
      <div class="space-y-3">
        <!-- 2-Step Indicator -->
        <div class="flex items-center gap-2 px-1">
          <div class="flex items-center gap-1.5">
            <span class="grid h-6 w-6 place-items-center rounded-full bg-indigo-600 text-[12px] font-bold text-white">
              1
            </span>
            <span class="text-[12px] font-semibold text-indigo-700">
              {{ t('students.selfClaimStep1') }}
            </span>
          </div>
          <div class="h-px flex-1 bg-slate-200" />
          <div class="flex items-center gap-1.5">
            <span
              :class="[
                'grid h-6 w-6 place-items-center rounded-full text-[12px] font-bold',
                selfClaimStep === 2 ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600',
              ]"
            >
              2
            </span>
            <span
              :class="[
                'text-[12px] font-semibold',
                selfClaimStep === 2 ? 'text-indigo-700' : 'text-slate-600',
              ]"
            >
              {{ t('students.selfClaimStep2') }}
            </span>
          </div>
        </div>

        <!-- Step 1: Verify -->
        <template v-if="selfClaimStep === 1">
          <DreamFormInput
            v-model="selfClaimForm.nickname"
            required
            :label="t('students.fields.nickname')"
            :error="selfClaimFieldErrors.nickname"
          />
          <DreamFormInput
            v-model="selfClaimForm.contactLast4"
            required
            :maxlength="4"
            inputmode="numeric"
            :label="t('students.fields.contactLast4')"
            :error="selfClaimFieldErrors.contactLast4"
          />
        </template>

        <!-- Step 2: Confirm & 5-Category Inheritance Notice -->
        <template v-else-if="selfClaimPreview">
          <DreamCard variant="neutral" padding="p-3 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-[16px] font-bold text-slate-900">
                {{ selfClaimPreview.nickname }}
              </span>
              <span class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                {{ t('students.status.UNBOUND') }}
              </span>
            </div>
            <p class="text-[12px] font-medium text-slate-600">
              {{ t(`students.gender.${selfClaimPreview.gender}`) }} · {{ t('students.ageYears', { age: selfClaimPreview.age }) }}
            </p>
          </DreamCard>

          <DreamCard variant="indigo-info" padding="p-3 space-y-1.5">
            <p class="text-[12px] font-bold text-indigo-950">
              {{ t('students.selfClaimInheritTitle') }}
            </p>
            <ul class="space-y-0.5 text-[12px] font-medium text-slate-700">
              <li>{{ t('students.selfClaimInherit1') }}</li>
              <li>{{ t('students.selfClaimInherit2') }}</li>
              <li>{{ t('students.selfClaimInherit3') }}</li>
              <li>{{ t('students.selfClaimInherit4') }}</li>
              <li>{{ t('students.selfClaimInherit5') }}</li>
            </ul>
          </DreamCard>
        </template>
      </div>

      <template #footer>
        <template v-if="selfClaimStep === 1">
          <DreamButton variant="secondary" @click="selfClaimModalVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="previewingSelfClaim" @click="handlePreviewSelfClaim">
            {{ t('students.previewClaim') }}
          </DreamButton>
        </template>
        <template v-else>
          <DreamButton variant="secondary" @click="selfClaimStep = 1">
            {{ t('students.backToVerify') }}
          </DreamButton>
          <DreamButton variant="primary" :loading="savingSelfClaim" @click="handleConfirmSelfClaim">
            {{ t('students.confirmClaim') }}
          </DreamButton>
        </template>
      </template>
    </DreamModal>

    <!-- Create Trial Modal (Monitor / Admin: Full & Quick Modes + 30-day notice) -->
    <DreamBottomSheet
      v-model:visible="trialModalVisible"
      body-tone="muted"
      :title="t('students.createTrialTitle')"
      :error-message="trialModalError"
    >
      <div class="space-y-3">
        <!-- Full / Quick Mode Toggle -->
        <div class="flex rounded-xl bg-slate-200/70 p-1">
          <button
            type="button"
            :class="[
              'h-9 flex-1 rounded-lg text-[13px] font-semibold transition',
              trialMode === 'full' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
            ]"
            @click="trialMode = 'full'"
          >
            {{ t('students.trialModeFull') }}
          </button>
          <button
            type="button"
            :class="[
              'h-9 flex-1 rounded-lg text-[13px] font-semibold transition',
              trialMode === 'quick' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600',
            ]"
            @click="trialMode = 'quick'"
          >
            {{ t('students.trialModeQuick') }}
          </button>
        </div>

        <DreamCard variant="amber" padding="px-3 py-2.5">
          <p class="text-[12px] font-medium leading-relaxed text-amber-900">
            {{ t('students.trial30DayNotice') }}
          </p>
        </DreamCard>

        <DreamCard variant="form-section" padding="p-4 space-y-3">
          <template v-if="trialMode === 'quick'">
            <DreamFormInput
              v-model="trialForm.canonicalNickname"
              required
              :label="t('students.fields.nickname')"
              :placeholder="t('students.nicknamePlaceholderHint')"
              :error="trialFieldErrors.canonicalNickname"
            />
          </template>
          <template v-else>
            <DreamFormInput
              v-model="trialForm.realName"
              :maxlength="32"
              :label="t('students.fields.realName')"
              :error="trialFieldErrors.realName"
            />
            <div class="grid grid-cols-[1fr_76px_76px] gap-2">
              <DreamFormInput
                v-model="trialForm.englishName"
                required
                :maxlength="24"
                :label="t('students.fields.englishName')"
                :error="trialFieldErrors.englishName"
              />
              <DreamFormInput
                v-model="trialForm.surnameInitial"
                required
                :maxlength="1"
                :label="t('students.fields.surnameInitial')"
                :error="trialFieldErrors.surnameInitial"
              />
              <DreamFormInput
                v-model="trialForm.age"
                type="number"
                inputmode="numeric"
                required
                :label="t('students.fields.age')"
                :error="trialFieldErrors.age"
              />
            </div>
            <div class="w-40">
              <DreamFormInput
                v-model="trialForm.nicknameSuffix"
                :maxlength="2"
                :label="t('students.fields.nicknameSuffix')"
                :error="trialFieldErrors.nicknameSuffix"
              />
            </div>
            <div class="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
              <span class="text-[11px] font-semibold text-slate-600">
                {{ t('students.nicknamePreviewTitle') }}:
              </span>
              <span class="font-mono text-[14px] font-bold text-slate-900">
                {{ previewTrialNickname || '-' }}
              </span>
            </div>
          </template>

          <DreamFormInput
            v-model="trialForm.contactInfo"
            name="contactInfo"
            data-testid="trial-contact-info-input"
            required
            :maxlength="64"
            :label="t('students.fields.contactInfo')"
            :placeholder="t('students.contactInfoPlaceholder')"
            :error="trialFieldErrors.contactInfo"
          />

          <StudentClassinQrField
            v-model="trialForm.classinQrKey"
            input-id="trial-classin-qr-upload"
            test-id-prefix="trial-classin-qr"
            @uploading-change="uploadingTrialQr = $event"
          />
        </DreamCard>
      </div>

      <template #footer>
        <div class="flex gap-2.5">
          <DreamButton variant="secondary" class="flex-1" @click="trialModalVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-[2]"
            :loading="savingTrial"
            :disabled="uploadingTrialQr"
            @click="submitTrialModal"
          >
            {{ t('common.save') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Staff Edit Student Bottom Sheet (Monitor / Admin) -->
    <DreamBottomSheet
      v-model:visible="staffEditModalVisible"
      body-tone="muted"
      :title="t('students.editStaffTitle')"
      :subtitle="staffEditTargetNickname"
      :error-message="staffEditModalError"
    >
      <div class="space-y-3">
        <DreamCard variant="form-section" padding="p-4 space-y-3.5">
          <DreamFormInput
            v-model="staffEditForm.contactInfo"
            name="contactInfo"
            data-testid="staff-edit-contact-info-input"
            required
            :maxlength="64"
            :label="t('students.fields.contactInfo')"
            :placeholder="t('students.contactInfoPlaceholder')"
            :error="staffEditFieldErrors.contactInfo"
          />

          <StudentClassinQrField
            v-model="staffEditForm.classinQrKey"
            :student-id="staffEditTargetId"
            input-id="staff-classin-qr-upload"
            test-id-prefix="staff-classin-qr"
            @uploading-change="uploadingStaffQr = $event"
          />

          <template v-if="canStaffEditIdentity">
            <DreamFormInput
              v-model="staffEditForm.realName"
              :maxlength="32"
              :label="t('students.fields.realName')"
              :error="staffEditFieldErrors.realName"
            />
            <DreamFormInput
              v-model="staffEditForm.age"
              type="number"
              inputmode="numeric"
              required
              :label="t('students.fields.age')"
              :error="staffEditFieldErrors.age"
            />
            <div class="space-y-1.5">
              <span class="block px-0.5 text-[12px] font-bold text-slate-600">
                {{ t('students.fields.gender') }}
              </span>
              <div class="grid grid-cols-3 gap-2">
                <button
                  v-for="genderOpt in (['male', 'female', 'undisclosed'] as const)"
                  :key="genderOpt"
                  type="button"
                  :class="[
                    'h-11 rounded-xl border px-2 text-[14px] font-semibold transition',
                    staffEditForm.gender === genderOpt
                      ? 'border-indigo-500 bg-indigo-50/60 text-indigo-950 ring-1 ring-indigo-500'
                      : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100',
                  ]"
                  @click="staffEditForm.gender = genderOpt"
                >
                  {{ t(`students.gender.${genderOpt}`) }}
                </button>
              </div>
            </div>
          </template>
          <p v-else class="text-[12px] font-medium leading-relaxed text-slate-600">
            {{ t('students.staffIdentityReadonlyHint') }}
          </p>
        </DreamCard>
      </div>

      <template #footer>
        <div class="flex gap-2.5">
          <DreamButton variant="secondary" class="flex-1" @click="staffEditModalVisible = false">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            class="flex-[2]"
            :loading="savingStaffEdit"
            :disabled="uploadingStaffQr"
            data-testid="staff-edit-save-btn"
            @click="submitStaffEditModal"
          >
            {{ t('common.save') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- ClassIn QR Lightbox Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="qrLightboxVisible"
      :title="t('students.classinQrPreviewTitle')"
      :subtitle="qrLightboxNickname"
      :error-message="qrLightboxError"
    >
      <div class="flex flex-col items-center justify-center py-2">
        <p v-if="qrLightboxLoading" class="py-8 text-[13px] text-slate-600">
          {{ t('common.loading') }}
        </p>
        <img
          v-else-if="qrLightboxUrl"
          :src="qrLightboxUrl"
          :alt="t('students.classinQr')"
          data-testid="card-qr-lightbox-img"
          class="max-h-64 w-auto rounded-xl border border-slate-200 object-contain"
        />
      </div>
      <template #footer>
        <DreamButton variant="secondary" @click="qrLightboxVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Claim By Email Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="claimEmailModalVisible"
      :title="t('students.claimByEmailTitle')"
      :error-message="claimEmailModalError"
    >
      <DreamFormInput
        v-model="claimEmailTarget.email"
        required
        :label="t('students.fields.parentEmail')"
        :error="claimEmailFieldErrors.email"
      />

      <template #footer>
        <DreamButton variant="secondary" @click="claimEmailModalVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton variant="primary" :loading="savingClaimEmail" @click="submitClaimByEmail">
          {{ t('students.confirmClaim') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Archive / Reactivate / Delete Confirmation Modal -->
    <DreamModal
      v-model:visible="confirmModalVisible"
      :title="confirmModalTitle"
      :error-message="confirmModalError"
    >
      <p class="text-[13px] font-medium leading-relaxed text-slate-700">
        {{ confirmModalDesc }}
      </p>

      <div
        v-if="archiveBlockedDetails"
        data-testid="archive-blocked-details"
        class="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3"
      >
        <p class="text-[13px] font-bold text-amber-900">
          {{ t('students.archiveBlocked.title') }}
        </p>
        <div
          v-for="itemKey in ARCHIVE_BLOCKED_ITEM_KEYS"
          :key="itemKey"
          class="flex items-center justify-between gap-3 text-[12px] font-medium text-amber-900"
        >
          <span>{{ t(`students.archiveBlocked.items.${itemKey}`) }}</span>
          <span class="font-mono font-bold">{{ archiveBlockedDetails[itemKey] }}</span>
        </div>
        <p class="pt-1 text-[12px] font-medium leading-relaxed text-amber-800">
          {{ t('students.archiveBlocked.hint') }}
        </p>
      </div>

      <template #footer>
        <DreamButton variant="secondary" @click="confirmModalVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          :variant="confirmTarget?.action === 'delete' ? 'danger' : 'primary'"
          :loading="executingConfirm"
          @click="executeConfirmAction"
        >
          {{ t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Student Drawer -->
    <StudentDrawer
      :visible="drawerVisible"
      :role="role"
      :student-id="drawerStudentId"
      @close="drawerVisible = false"
      @updated="loadStudents"
    />

    <!-- Avatar Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="avatarPreviewVisible"
      :src="avatarPreviewUrl"
      :title="avatarPreviewTitle"
    />
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth';
import AvatarCropperModal from '../../components/AvatarCropperModal.vue';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFilterPills,
  DreamFormInput,
  DreamImagePreviewModal,
  DreamModal,
} from '../../components/ui';
import { getPrivateReadUrl } from '../../api/file';
import {
  listAdminMonitors,
  uploadProportionalWebpAsset,
  type MonitorProfileDto,
} from '../../api/staff';
import { extractApiErrorCode, parseApiFormError } from '../../utils/apiError';
import {
  copyTextToClipboard,
  fetchStudentClassinQrReadUrl,
  resolveStudentContact,
  validateContactInfo,
} from '../../utils/studentContact';
import StudentClassinQrField from './StudentClassinQrField.vue';
import StudentDrawer from './StudentDrawer.vue';
import {
  archiveStudent,
  checkNicknameAvailability,
  claimByEmail,
  confirmSelfClaim,
  createAdminTrialStudent,
  createMonitorTrialStudent,
  createParentStudent,
  deleteParentStudent,
  deleteStaffStudent,
  getStudentRoleVisibility,
  listAdminStudents,
  listAdminTrialSegments,
  listMonitorStudents,
  listMonitorTrialStudents,
  listParentStudents,
  listTeacherStudents,
  previewSelfClaim,
  reactivateStudent,
  updateAdminStudent,
  updateMonitorStudent,
  updateParentStudent,
  type AdminStudentDto,
  type AdminTrialSegmentsDto,
  type CreateTrialStudentPayload,
  type MonitorStudentDto,
  type NicknameAvailabilityDto,
  type ParentStudentDto,
  type PreferredScheduleSlotDto,
  type RoleScopedStudentDto,
  type SchedulePeriod,
  type ScheduleSlotPreferenceInput,
  type SelfClaimPreviewDto,
  type StudentGender,
  type StudentProfileStatus,
  type StudentRole,
  type TeacherStudentDto,
  type UpdateStaffStudentPayload,
} from '../../api/students';

const SCHEDULE_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const SCHEDULE_PERIODS: readonly SchedulePeriod[] = [
  'MORNING_06_11',
  'NOON_10_15',
  'AFTERNOON_14_19',
  'EVENING_18_24',
];

const START_TIME_TO_PERIOD: Record<string, SchedulePeriod> = {
  '06:00': 'MORNING_06_11',
  '10:00': 'NOON_10_15',
  '14:00': 'AFTERNOON_14_19',
  '18:00': 'EVENING_18_24',
};

type AdminTabKey = 'all' | keyof AdminTrialSegmentsDto;
type MonitorTabKey = 'all' | 'trial' | 'group' | 'holder';
type ConfirmActionType = 'archive' | 'reactivate' | 'delete';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const role = computed<StudentRole>(() => {
  const path = route.path;
  if (path.startsWith('/admin/')) return 'admin';
  if (path.startsWith('/monitor/')) return 'monitor';
  if (path.startsWith('/teacher/')) return 'teacher';
  return 'parent';
});

const visibility = computed(() => getStudentRoleVisibility(role.value));

const loading = ref(false);
const errorMessage = ref('');
const students = ref<RoleScopedStudentDto[]>([]);
const adminAllStudents = ref<AdminStudentDto[]>([]);
const adminSegments = ref<AdminTrialSegmentsDto>({
  pendingClaim: [],
  inTrial: [],
  converted: [],
  archived: [],
});
const activeAdminTab = ref<AdminTabKey>('all');
const activeMonitorTab = ref<MonitorTabKey>('all');
const adminMonitors = ref<MonitorProfileDto[]>([]);
const selectedMonitorFilter = ref<string>('all');
const searchQuery = ref('');
const selectedChildId = ref<string>('all');
const avatarUrlMap = reactive<Record<string, string>>({});

const drawerVisible = ref(false);
const drawerStudentId = ref<string | null>(null);

const officialModalVisible = ref(false);
const savingOfficial = ref(false);
const officialModalError = ref('');
const officialFieldErrors = ref<Record<string, string>>({});
const editingStudentId = ref<string | null>(null);
const editingLockedNickname = ref('');
const checkingNickname = ref(false);
const nicknameCheckResult = ref<NicknameAvailabilityDto | null>(null);
const officialAvatarPreviewUrl = ref('');
const cropperVisible = ref(false);
const pendingAvatarFile = ref<File | null>(null);
const uploadingAvatar = ref(false);
const uploadingOfficialQr = ref(false);

const officialForm = reactive({
  realName: '',
  englishName: '',
  surnameInitial: '',
  nicknameSuffix: '',
  age: '' as string | number,
  gender: 'undisclosed' as StudentGender,
  avatarKey: null as string | null,
  contactInfo: '',
  classinQrKey: null as string | null,
  preferredScheduleSlots: [] as ScheduleSlotPreferenceInput[],
});

const selfClaimModalVisible = ref(false);
const selfClaimStep = ref<1 | 2>(1);
const previewingSelfClaim = ref(false);
const savingSelfClaim = ref(false);
const selfClaimModalError = ref('');
const selfClaimFieldErrors = ref<Record<string, string>>({});
const selfClaimPreview = ref<SelfClaimPreviewDto | null>(null);
const selfClaimForm = reactive({ nickname: '', contactLast4: '' });

const trialModalVisible = ref(false);
const trialMode = ref<'full' | 'quick'>('full');
const savingTrial = ref(false);
const uploadingTrialQr = ref(false);
const trialModalError = ref('');
const trialFieldErrors = ref<Record<string, string>>({});
const trialForm = reactive({
  canonicalNickname: '',
  realName: '',
  englishName: '',
  surnameInitial: '',
  nicknameSuffix: '',
  age: '' as string | number,
  contactInfo: '',
  classinQrKey: null as string | null,
});

const staffEditModalVisible = ref(false);
const savingStaffEdit = ref(false);
const uploadingStaffQr = ref(false);
const staffEditModalError = ref('');
const staffEditFieldErrors = ref<Record<string, string>>({});
const staffEditTargetId = ref<string | null>(null);
const staffEditTargetNickname = ref('');
const staffEditTargetStatus = ref<StudentProfileStatus>('ACTIVE');
const staffEditForm = reactive({
  contactInfo: '',
  classinQrKey: null as string | null,
  realName: '',
  age: '' as string | number,
  gender: 'undisclosed' as StudentGender,
});

const copiedStudentId = ref<string | null>(null);
let cardCopyTimer: ReturnType<typeof setTimeout> | null = null;

const qrLightboxVisible = ref(false);
const qrLightboxNickname = ref('');
const qrLightboxUrl = ref('');

const avatarPreviewVisible = ref(false);
const avatarPreviewUrl = ref('');
const avatarPreviewTitle = ref('');

function openAvatarPreview(url: string, title = ''): void {
  if (!url) return;
  avatarPreviewUrl.value = url;
  avatarPreviewTitle.value = title;
  avatarPreviewVisible.value = true;
}
const qrLightboxLoading = ref(false);
const qrLightboxError = ref('');

const claimEmailModalVisible = ref(false);
const savingClaimEmail = ref(false);
const claimEmailModalError = ref('');
const claimEmailFieldErrors = ref<Record<string, string>>({});
const claimEmailTarget = reactive({ studentId: '', email: '' });

const confirmModalVisible = ref(false);
const executingConfirm = ref(false);
const confirmModalError = ref('');
const confirmTarget = ref<{ action: ConfirmActionType; student: RoleScopedStudentDto } | null>(null);

interface ArchiveBlockedDetails {
  unscheduledLessons: number;
  scheduledLessons: number;
  renewalHolds: number;
  activeOrders: number;
  unsettledSettlements: number;
}

const ARCHIVE_BLOCKED_ITEM_KEYS = [
  'unscheduledLessons',
  'scheduledLessons',
  'renewalHolds',
  'activeOrders',
  'unsettledSettlements',
] as const;

const archiveBlockedDetails = ref<ArchiveBlockedDetails | null>(null);

let nicknameDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const previewCanonicalNickname = computed(() => {
  const en = officialForm.englishName.trim();
  const initial = officialForm.surnameInitial.trim().toUpperCase();
  const ageStr = String(officialForm.age ?? '').trim();
  if (!en || !initial || !ageStr) {
    return '';
  }
  const suffix = officialForm.nicknameSuffix.trim().toLowerCase();
  return `${en}${initial}${suffix}${ageStr}`;
});

const displayOfficialNickname = computed(() =>
  editingStudentId.value ? editingLockedNickname.value : previewCanonicalNickname.value
);

const previewTrialNickname = computed(() => {
  const en = trialForm.englishName.trim();
  const initial = trialForm.surnameInitial.trim().toUpperCase();
  const ageStr = String(trialForm.age ?? '').trim();
  if (!en || !initial || !ageStr) {
    return '';
  }
  const suffix = trialForm.nicknameSuffix.trim().toLowerCase();
  return `${en}${initial}${suffix}${ageStr}`;
});

const activeParentStudents = computed<ParentStudentDto[]>(() => {
  if (role.value !== 'parent') return [];
  return (students.value as ParentStudentDto[]).filter((s) => s.status !== 'ARCHIVED');
});

const archivedParentStudents = computed<ParentStudentDto[]>(() => {
  if (role.value !== 'parent') return [];
  return (students.value as ParentStudentDto[]).filter((s) => s.status === 'ARCHIVED');
});

const isParentLimitReached = computed(
  () => role.value === 'parent' && activeParentStudents.value.length >= 10
);

const parentChildSwitcherOptions = computed(() => [
  { value: 'all', label: `${t('students.tabs.all')} (${activeParentStudents.value.length})` },
  ...activeParentStudents.value.map((child) => ({
    value: child.id,
    label: child.nickname,
  })),
]);

const adminSegmentTabs = computed(() => [
  { value: 'all', label: `${t('students.tabs.all')} (${adminAllStudents.value.length})` },
  { value: 'pendingClaim', label: `${t('students.tabs.pendingClaim')} (${adminSegments.value.pendingClaim.length})` },
  { value: 'inTrial', label: `${t('students.tabs.inTrial')} (${adminSegments.value.inTrial.length})` },
  { value: 'converted', label: `${t('students.tabs.converted')} (${adminSegments.value.converted.length})` },
  { value: 'archived', label: `${t('students.tabs.archived')} (${adminSegments.value.archived.length})` },
]);

const monitorRelationTabs = computed(() => {
  const list = students.value as MonitorStudentDto[];
  return [
    { value: 'all', label: `${t('students.tabs.all')} (${list.length})` },
    { value: 'trial', label: `${t('students.tabs.trialPending')} (${list.filter((s) => s.status === 'UNBOUND').length})` },
    { value: 'group', label: `${t('students.tabs.groupEnrolled')} (${list.filter((s) => s.status === 'ACTIVE').length})` },
    { value: 'holder', label: `${t('students.tabs.holdingCredits')} (${list.filter((s) => Boolean(s.trialOwnerMonitorId)).length})` },
  ];
});

const canStaffEditIdentity = computed(
  () => role.value === 'admin' || (role.value === 'monitor' && staffEditTargetStatus.value === 'UNBOUND')
);

const monitorFilterOptions = computed(() => [
  { value: 'all', label: t('students.monitorFilterAll') },
  ...adminMonitors.value
    .filter((monitor) => monitor.status !== 'RESIGNED')
    .map((monitor) => ({ value: monitor.id, label: monitor.displayName })),
]);

function isTeacherCycleStudent(
  student: RoleScopedStudentDto
): student is TeacherStudentDto & { completedCount: number; totalCount: number } {
  return (
    'completedCount' in student &&
    typeof (student as { completedCount?: unknown }).completedCount === 'number' &&
    'totalCount' in student &&
    typeof (student as { totalCount?: unknown }).totalCount === 'number'
  );
}

function teacherCycleText(student: RoleScopedStudentDto): string {
  if (!isTeacherCycleStudent(student)) return '';
  if (student.totalCount === 0) return t('students.teacherCycleEmpty');
  return t('students.teacherCycleProgress', {
    completed: student.completedCount,
    total: student.totalCount,
  });
}

function getMonitorTagView(student: RoleScopedStudentDto): { visible: string[]; overflow: number } {
  if (role.value !== 'admin' || !('monitorAssociations' in student)) {
    return { visible: [], overflow: 0 };
  }
  const associations = student.monitorAssociations ?? [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const association of associations) {
    if (!association?.monitorProfileId || seen.has(association.monitorProfileId)) continue;
    const displayName = association.displayName.trim();
    if (!displayName) continue;
    seen.add(association.monitorProfileId);
    names.push(displayName);
  }
  return {
    visible: names.slice(0, 2),
    overflow: Math.max(0, names.length - 2),
  };
}

function canDeleteStudent(student: RoleScopedStudentDto): boolean {
  if (role.value === 'monitor') return student.status === 'UNBOUND';
  if (role.value === 'admin') return student.status !== 'ARCHIVED';
  return false;
}

function compareStudentEnglishName(a: RoleScopedStudentDto, b: RoleScopedStudentDto): number {
  const primaryA = (a.englishName || a.nickname || '').trim();
  const primaryB = (b.englishName || b.nickname || '').trim();
  const primaryCompare = primaryA.localeCompare(primaryB, undefined, { sensitivity: 'base' });
  if (primaryCompare !== 0) return primaryCompare;
  const nicknameCompare = (a.nickname || '').localeCompare(b.nickname || '', undefined, {
    sensitivity: 'base',
  });
  if (nicknameCompare !== 0) return nicknameCompare;
  return a.id.localeCompare(b.id);
}

function matchesSearchQuery(student: RoleScopedStudentDto, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (student.nickname.toLowerCase().includes(q)) return true;
  if (student.englishName && student.englishName.toLowerCase().includes(q)) return true;
  if (
    visibility.value.canSeeRealName &&
    'realName' in student &&
    student.realName &&
    student.realName.toLowerCase().includes(q)
  ) {
    return true;
  }
  if (visibility.value.canSeeContactInfo) {
    const contact = resolveStudentContact(student);
    if (contact && contact.toLowerCase().includes(q)) {
      return true;
    }
  }
  return false;
}

const displayedStudents = computed<RoleScopedStudentDto[]>(() => {
  if (role.value === 'parent') {
    if (selectedChildId.value !== 'all') {
      return activeParentStudents.value.filter((s) => s.id === selectedChildId.value);
    }
    return activeParentStudents.value;
  }

  let base: RoleScopedStudentDto[] = [];
  if (role.value === 'admin') {
    base =
      activeAdminTab.value === 'all'
        ? adminAllStudents.value
        : (adminSegments.value[activeAdminTab.value] ?? []);
  } else if (role.value === 'monitor') {
    const list = students.value as MonitorStudentDto[];
    if (activeMonitorTab.value === 'trial') {
      base = list.filter((s) => s.status === 'UNBOUND');
    } else if (activeMonitorTab.value === 'group') {
      base = list.filter((s) => s.status === 'ACTIVE');
    } else if (activeMonitorTab.value === 'holder') {
      base = list.filter((s) => Boolean(s.trialOwnerMonitorId));
    } else {
      base = list;
    }
  } else {
    base = students.value;
  }

  if (role.value === 'admin' && selectedMonitorFilter.value !== 'all') {
    base = (base as AdminStudentDto[]).filter((student) =>
      (student.monitorAssociations ?? []).some(
        (association) => association.monitorProfileId === selectedMonitorFilter.value
      )
    );
  }

  return base
    .filter((student) => matchesSearchQuery(student, searchQuery.value))
    .sort(compareStudentEnglishName);
});

const confirmModalTitle = computed(() => {
  if (!confirmTarget.value) return '';
  if (confirmTarget.value.action === 'archive') return t('students.confirmArchiveTitle');
  if (confirmTarget.value.action === 'reactivate') return t('students.confirmReactivateTitle');
  return t('students.confirmDeleteTitle');
});

const confirmModalDesc = computed(() => {
  if (!confirmTarget.value) return '';
  const name = confirmTarget.value.student.nickname;
  if (confirmTarget.value.action === 'archive') {
    return t('students.confirmArchiveDesc', { name });
  }
  if (confirmTarget.value.action === 'reactivate') {
    return t('students.confirmReactivateDesc', { name });
  }
  if (role.value === 'parent') {
    return t('students.confirmDeleteDesc', { name });
  }
  return t('students.staffDeleteConfirmDesc', { name });
});

function getAvatarInitial(student: RoleScopedStudentDto): string {
  return (student.englishName || student.nickname || '?').slice(0, 1).toUpperCase();
}

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  return iso.slice(0, 10);
}

async function resolveAvatarUrls(list: RoleScopedStudentDto[]) {
  const pending = list.filter((s) => s.avatarKey && !avatarUrlMap[s.id]);
  await Promise.all(
    pending.map(async (student) => {
      if (!student.avatarKey) return;
      try {
        const res = await getPrivateReadUrl({
          key: student.avatarKey,
          resourceType: 'student_profile',
          resourceId: student.id,
        });
        if (res.readUrl) {
          avatarUrlMap[student.id] = res.readUrl;
        }
      } catch {
        // Fallback silently to initial circle when presigned URL is unavailable.
      }
    })
  );
}

async function loadStudents() {
  loading.value = true;
  errorMessage.value = '';
  try {
    if (role.value === 'parent') {
      students.value = await listParentStudents(true);
      await resolveAvatarUrls(students.value);
    } else if (role.value === 'monitor') {
      const [allList, trialList] = await Promise.all([
        listMonitorStudents().catch(() => [] as MonitorStudentDto[]),
        listMonitorTrialStudents().catch(() => [] as MonitorStudentDto[]),
      ]);
      const merged = new Map<string, MonitorStudentDto>();
      for (const item of [...allList, ...trialList]) {
        merged.set(item.id, item);
      }
      students.value = Array.from(merged.values());
      await resolveAvatarUrls(students.value);
    } else if (role.value === 'teacher') {
      students.value = await listTeacherStudents();
      await resolveAvatarUrls(students.value);
    } else {
      const [allList, segments, monitors] = await Promise.all([
        listAdminStudents().catch(() => [] as AdminStudentDto[]),
        listAdminTrialSegments(),
        listAdminMonitors().catch(() => [] as MonitorProfileDto[]),
      ]);
      adminSegments.value = segments;
      adminMonitors.value = monitors;
      const merged = new Map<string, AdminStudentDto>();
      for (const item of [
        ...allList,
        ...segments.pendingClaim,
        ...segments.inTrial,
        ...segments.converted,
        ...segments.archived,
      ]) {
        merged.set(item.id, item);
      }
      adminAllStudents.value = Array.from(merged.values());
      await resolveAvatarUrls(adminAllStudents.value);
    }
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    loading.value = false;
  }
}

function resetStaffFilters() {
  searchQuery.value = '';
  activeAdminTab.value = 'all';
  activeMonitorTab.value = 'all';
  selectedMonitorFilter.value = 'all';
}

function openDrawer(id: string) {
  drawerStudentId.value = id;
  drawerVisible.value = true;
}

function canViewSchedule(student: RoleScopedStudentDto): boolean {
  if (role.value === 'parent') return student.status === 'ACTIVE';
  if (role.value === 'monitor' || role.value === 'admin') {
    return student.status !== 'ARCHIVED';
  }
  return false;
}

function openStudentSchedule(student: RoleScopedStudentDto): void {
  if (role.value === 'parent') {
    void router.push({
      path: '/parent/schedule',
      query: { studentProfileId: student.id },
    });
    return;
  }
  if (role.value === 'monitor' || role.value === 'admin') {
    void router.push({
      path: '/calendar',
      query: { studentProfileId: student.id, from: 'students' },
    });
  }
}

function isSlotSelected(dayOfWeek: number, period: SchedulePeriod): boolean {
  return officialForm.preferredScheduleSlots.some(
    (s) => s.dayOfWeek === dayOfWeek && s.period === period
  );
}

function toggleScheduleSlot(dayOfWeek: number, period: SchedulePeriod) {
  if (editingStudentId.value) return;
  const idx = officialForm.preferredScheduleSlots.findIndex(
    (s) => s.dayOfWeek === dayOfWeek && s.period === period
  );
  if (idx >= 0) {
    officialForm.preferredScheduleSlots.splice(idx, 1);
  } else if (officialForm.preferredScheduleSlots.length < 28) {
    officialForm.preferredScheduleSlots.push({ dayOfWeek, period });
  }
}

function mapDbSlotsToInputs(slots: PreferredScheduleSlotDto[]): ScheduleSlotPreferenceInput[] {
  const result: ScheduleSlotPreferenceInput[] = [];
  for (const slot of slots) {
    const period = START_TIME_TO_PERIOD[slot.startTime];
    if (period) {
      result.push({ dayOfWeek: slot.weekday, period });
    }
  }
  return result;
}

function openCreateOfficialModal() {
  editingStudentId.value = null;
  editingLockedNickname.value = '';
  nicknameCheckResult.value = null;
  checkingNickname.value = false;
  officialModalError.value = '';
  officialFieldErrors.value = {};
  officialForm.realName = '';
  officialForm.englishName = '';
  officialForm.surnameInitial = '';
  officialForm.nicknameSuffix = '';
  officialForm.age = '';
  officialForm.gender = 'undisclosed';
  officialForm.avatarKey = null;
  officialForm.contactInfo = '';
  officialForm.classinQrKey = null;
  officialForm.preferredScheduleSlots = [];
  officialAvatarPreviewUrl.value = '';
  officialModalVisible.value = true;
}

function openEditOfficialModal(student: ParentStudentDto) {
  editingStudentId.value = student.id;
  editingLockedNickname.value = student.nickname;
  nicknameCheckResult.value = null;
  checkingNickname.value = false;
  officialModalError.value = '';
  officialFieldErrors.value = {};
  officialForm.realName = student.realName;
  officialForm.englishName = student.englishName;
  officialForm.surnameInitial = student.surnameInitial;
  officialForm.nicknameSuffix = student.nicknameSuffix ?? '';
  officialForm.age = student.age;
  officialForm.gender = student.gender ?? 'undisclosed';
  officialForm.avatarKey = student.avatarKey ?? null;
  officialForm.contactInfo = resolveStudentContact(student);
  officialForm.classinQrKey = student.classinQrKey ?? null;
  officialForm.preferredScheduleSlots = mapDbSlotsToInputs(student.preferredScheduleSlots ?? []);
  officialAvatarPreviewUrl.value = avatarUrlMap[student.id] ?? '';
  officialModalVisible.value = true;
}

function handleOfficialAvatarSelect(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  pendingAvatarFile.value = file;
  cropperVisible.value = true;
}

async function handleAvatarCropped(payload: { blob: Blob; fileName: string }) {
  uploadingAvatar.value = true;
  officialModalError.value = '';
  try {
    const key = await uploadProportionalWebpAsset(
      payload.blob,
      'student_avatar',
      payload.fileName || 'avatar.webp'
    );
    officialForm.avatarKey = key;
    officialAvatarPreviewUrl.value = URL.createObjectURL(payload.blob);
    cropperVisible.value = false;
  } catch (err) {
    officialModalError.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    uploadingAvatar.value = false;
  }
}

watch(previewCanonicalNickname, (nextNick) => {
  if (nicknameDebounceTimer) {
    clearTimeout(nicknameDebounceTimer);
    nicknameDebounceTimer = null;
  }
  if (editingStudentId.value || !officialModalVisible.value) {
    return;
  }
  if (!nextNick || !/^[A-Za-z]{1,24}[A-Z][a-z]{0,2}\d{1,2}$/.test(nextNick)) {
    nicknameCheckResult.value = null;
    checkingNickname.value = false;
    return;
  }
  checkingNickname.value = true;
  nicknameDebounceTimer = setTimeout(async () => {
    try {
      nicknameCheckResult.value = await checkNicknameAvailability(nextNick);
    } catch {
      nicknameCheckResult.value = null;
    } finally {
      checkingNickname.value = false;
    }
  }, 350);
});

function validateOfficialForm(): boolean {
  const errors: Record<string, string> = {};
  if (!editingStudentId.value) {
    if (!officialForm.englishName.trim()) {
      errors.englishName = t('common.fieldRequired', { field: t('students.fields.englishName') });
    }
    if (!officialForm.surnameInitial.trim()) {
      errors.surnameInitial = t('common.fieldRequired', { field: t('students.fields.surnameInitial') });
    }
  }
  const ageNum = Number(officialForm.age);
  if (officialForm.age === '' || !Number.isFinite(ageNum) || ageNum < 1 || ageNum > 99) {
    errors.age = t('students.validation.ageRange');
  }
  const contactErr = validateContactInfo(officialForm.contactInfo);
  if (contactErr === 'required') {
    errors.contactInfo = t('common.fieldRequired', { field: t('students.fields.contactInfo') });
  } else if (contactErr === 'length') {
    errors.contactInfo = t('students.validation.contactInfoLength');
  }
  officialFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    officialModalError.value = firstError;
    return false;
  }
  officialModalError.value = '';
  return true;
}

async function submitOfficialModal() {
  if (!validateOfficialForm()) return;
  savingOfficial.value = true;
  officialModalError.value = '';
  officialFieldErrors.value = {};
  try {
    if (editingStudentId.value) {
      await updateParentStudent(editingStudentId.value, {
        realName: officialForm.realName.trim(),
        age: Number(officialForm.age),
        gender: officialForm.gender,
        contactInfo: officialForm.contactInfo.trim(),
        classinQrKey: officialForm.classinQrKey,
        ...(officialForm.avatarKey !== null ? { avatarKey: officialForm.avatarKey } : {}),
      });
    } else {
      await createParentStudent({
        realName: officialForm.realName.trim(),
        englishName: officialForm.englishName.trim(),
        surnameInitial: officialForm.surnameInitial.trim().toUpperCase(),
        nicknameSuffix: officialForm.nicknameSuffix.trim().toLowerCase(),
        age: Number(officialForm.age),
        gender: officialForm.gender,
        contactInfo: officialForm.contactInfo.trim(),
        ...(officialForm.classinQrKey ? { classinQrKey: officialForm.classinQrKey } : {}),
        ...(officialForm.avatarKey ? { avatarKey: officialForm.avatarKey } : {}),
        ...(officialForm.preferredScheduleSlots.length > 0
          ? { preferredScheduleSlots: officialForm.preferredScheduleSlots }
          : {}),
      });
    }
    officialModalVisible.value = false;
    await loadStudents();
    await authStore.fetchDreamContext().catch(() => null);
  } catch (err) {
    const parsed = parseApiFormError(err, {
      realName: t('students.fields.realName'),
      englishName: t('students.fields.englishName'),
      surnameInitial: t('students.fields.surnameInitial'),
      nicknameSuffix: t('students.fields.nicknameSuffix'),
      age: t('students.fields.age'),
      contactInfo: t('students.fields.contactInfo'),
      classinQrKey: t('students.classinQr'),
    });
    officialFieldErrors.value = parsed.fieldErrors;
    officialModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingOfficial.value = false;
  }
}

function openSelfClaimModal() {
  selfClaimStep.value = 1;
  selfClaimPreview.value = null;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  selfClaimForm.nickname = '';
  selfClaimForm.contactLast4 = '';
  selfClaimModalVisible.value = true;
}

function validateSelfClaimForm(): boolean {
  const errors: Record<string, string> = {};
  if (!selfClaimForm.nickname.trim()) {
    errors.nickname = t('common.fieldRequired', { field: t('students.fields.nickname') });
  }
  if (selfClaimForm.contactLast4.trim().length !== 4) {
    errors.contactLast4 = t('students.validation.contactLast4Length');
  }
  selfClaimFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    selfClaimModalError.value = firstError;
    return false;
  }
  selfClaimModalError.value = '';
  return true;
}

async function handlePreviewSelfClaim() {
  if (!validateSelfClaimForm()) return;
  previewingSelfClaim.value = true;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  try {
    selfClaimPreview.value = await previewSelfClaim(
      selfClaimForm.nickname.trim(),
      selfClaimForm.contactLast4.trim()
    );
    selfClaimStep.value = 2;
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nickname: t('students.fields.nickname'),
      contactLast4: t('students.fields.contactLast4'),
    });
    selfClaimFieldErrors.value = parsed.fieldErrors;
    selfClaimModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    previewingSelfClaim.value = false;
  }
}

async function handleConfirmSelfClaim() {
  if (!validateSelfClaimForm()) return;
  savingSelfClaim.value = true;
  selfClaimModalError.value = '';
  selfClaimFieldErrors.value = {};
  try {
    await confirmSelfClaim(selfClaimForm.nickname.trim(), selfClaimForm.contactLast4.trim());
    selfClaimModalVisible.value = false;
    await loadStudents();
    await authStore.fetchDreamContext().catch(() => null);
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nickname: t('students.fields.nickname'),
      contactLast4: t('students.fields.contactLast4'),
    });
    selfClaimFieldErrors.value = parsed.fieldErrors;
    selfClaimModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingSelfClaim.value = false;
  }
}

function openCreateTrialModal() {
  trialMode.value = 'full';
  trialModalError.value = '';
  trialFieldErrors.value = {};
  trialForm.canonicalNickname = '';
  trialForm.realName = '';
  trialForm.englishName = '';
  trialForm.surnameInitial = '';
  trialForm.nicknameSuffix = '';
  trialForm.age = '';
  trialForm.contactInfo = '';
  trialForm.classinQrKey = null;
  trialModalVisible.value = true;
}

function validateTrialForm(): boolean {
  const errors: Record<string, string> = {};
  if (trialMode.value === 'quick') {
    if (!trialForm.canonicalNickname.trim()) {
      errors.canonicalNickname = t('common.fieldRequired', { field: t('students.fields.nickname') });
    }
  } else {
    if (!trialForm.englishName.trim()) {
      errors.englishName = t('common.fieldRequired', { field: t('students.fields.englishName') });
    }
    if (!trialForm.surnameInitial.trim()) {
      errors.surnameInitial = t('common.fieldRequired', { field: t('students.fields.surnameInitial') });
    }
    const ageNum = Number(trialForm.age);
    if (trialForm.age === '' || !Number.isFinite(ageNum) || ageNum < 1 || ageNum > 99) {
      errors.age = t('students.validation.ageRange');
    }
  }
  const contactErr = validateContactInfo(trialForm.contactInfo);
  if (contactErr === 'required') {
    errors.contactInfo = t('common.fieldRequired', { field: t('students.fields.contactInfo') });
  } else if (contactErr === 'length') {
    errors.contactInfo = t('students.validation.contactInfoLength');
  }
  trialFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    trialModalError.value = firstError;
    return false;
  }
  trialModalError.value = '';
  return true;
}

async function submitTrialModal() {
  if (!validateTrialForm()) return;
  savingTrial.value = true;
  trialModalError.value = '';
  trialFieldErrors.value = {};
  const trimmedContact = trialForm.contactInfo.trim();
  try {
    const payload: CreateTrialStudentPayload =
      trialMode.value === 'quick'
        ? {
            mode: 'quick',
            canonicalNickname: trialForm.canonicalNickname.trim(),
            contactInfo: trimmedContact,
            trialContact: trimmedContact,
            ...(trialForm.classinQrKey ? { classinQrKey: trialForm.classinQrKey } : {}),
          }
        : {
            realName: trialForm.realName.trim(),
            englishName: trialForm.englishName.trim(),
            surnameInitial: trialForm.surnameInitial.trim().toUpperCase(),
            nicknameSuffix: trialForm.nicknameSuffix.trim().toLowerCase(),
            age: Number(trialForm.age),
            contactInfo: trimmedContact,
            trialContact: trimmedContact,
            ...(trialForm.classinQrKey ? { classinQrKey: trialForm.classinQrKey } : {}),
          };
    if (role.value === 'admin') {
      await createAdminTrialStudent(payload);
    } else {
      await createMonitorTrialStudent(payload);
    }
    trialModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      canonicalNickname: t('students.fields.nickname'),
      englishName: t('students.fields.englishName'),
      surnameInitial: t('students.fields.surnameInitial'),
      nicknameSuffix: t('students.fields.nicknameSuffix'),
      age: t('students.fields.age'),
      contactInfo: t('students.fields.contactInfo'),
      trialContact: t('students.fields.contactInfo'),
      classinQrKey: t('students.classinQr'),
    });
    trialFieldErrors.value = {
      ...parsed.fieldErrors,
      ...(parsed.fieldErrors.trialContact && !parsed.fieldErrors.contactInfo
        ? { contactInfo: parsed.fieldErrors.trialContact }
        : {}),
    };
    trialModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingTrial.value = false;
  }
}

function openStaffEditModal(student: MonitorStudentDto) {
  if (student.status === 'ARCHIVED') return;
  staffEditModalError.value = '';
  staffEditFieldErrors.value = {};
  staffEditTargetId.value = student.id;
  staffEditTargetNickname.value = student.nickname;
  staffEditTargetStatus.value = student.status;
  staffEditForm.contactInfo = resolveStudentContact(student);
  staffEditForm.classinQrKey = student.classinQrKey ?? null;
  staffEditForm.realName = student.realName ?? '';
  staffEditForm.age = student.age;
  staffEditForm.gender = student.gender ?? 'undisclosed';
  staffEditModalVisible.value = true;
}

function validateStaffEditForm(): boolean {
  const errors: Record<string, string> = {};
  const contactErr = validateContactInfo(staffEditForm.contactInfo);
  if (contactErr === 'required') {
    errors.contactInfo = t('common.fieldRequired', { field: t('students.fields.contactInfo') });
  } else if (contactErr === 'length') {
    errors.contactInfo = t('students.validation.contactInfoLength');
  }
  if (canStaffEditIdentity.value) {
    const ageNum = Number(staffEditForm.age);
    if (staffEditForm.age === '' || !Number.isFinite(ageNum) || ageNum < 1 || ageNum > 99) {
      errors.age = t('students.validation.ageRange');
    }
  }
  staffEditFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    staffEditModalError.value = firstError;
    return false;
  }
  staffEditModalError.value = '';
  return true;
}

async function submitStaffEditModal() {
  if (!staffEditTargetId.value || (role.value !== 'monitor' && role.value !== 'admin')) {
    return;
  }
  if (!validateStaffEditForm()) return;
  savingStaffEdit.value = true;
  staffEditModalError.value = '';
  staffEditFieldErrors.value = {};
  try {
    const payload: UpdateStaffStudentPayload = {
      contactInfo: staffEditForm.contactInfo.trim(),
      classinQrKey: staffEditForm.classinQrKey,
      ...(canStaffEditIdentity.value
        ? {
            realName: staffEditForm.realName.trim(),
            age: Number(staffEditForm.age),
            gender: staffEditForm.gender,
          }
        : {}),
    };
    if (role.value === 'admin') {
      await updateAdminStudent(staffEditTargetId.value, payload);
    } else {
      await updateMonitorStudent(staffEditTargetId.value, payload);
    }
    staffEditModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      contactInfo: t('students.fields.contactInfo'),
      classinQrKey: t('students.classinQr'),
      realName: t('students.fields.realName'),
      age: t('students.fields.age'),
      gender: t('students.fields.gender'),
    });
    staffEditFieldErrors.value = parsed.fieldErrors;
    staffEditModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingStaffEdit.value = false;
  }
}

async function handleCopyCardContact(student: RoleScopedStudentDto) {
  const contact = resolveStudentContact(student);
  if (!contact) return;
  const ok = await copyTextToClipboard(contact);
  if (ok) {
    copiedStudentId.value = student.id;
    if (cardCopyTimer) clearTimeout(cardCopyTimer);
    cardCopyTimer = setTimeout(() => {
      copiedStudentId.value = null;
    }, 2000);
  }
}

async function openClassinQrLightbox(student: RoleScopedStudentDto) {
  if (!('classinQrKey' in student) || !student.classinQrKey) return;
  qrLightboxNickname.value = student.nickname;
  qrLightboxUrl.value = '';
  qrLightboxError.value = '';
  qrLightboxVisible.value = true;
  qrLightboxLoading.value = true;
  try {
    qrLightboxUrl.value = await fetchStudentClassinQrReadUrl(student.classinQrKey, student.id);
  } catch (err) {
    qrLightboxError.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    qrLightboxLoading.value = false;
  }
}

function openClaimByEmailModal(studentId: string) {
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  claimEmailTarget.studentId = studentId;
  claimEmailTarget.email = '';
  claimEmailModalVisible.value = true;
}

function validateClaimEmailForm(): boolean {
  const errors: Record<string, string> = {};
  const email = claimEmailTarget.email.trim();
  if (!email) {
    errors.email = t('common.fieldRequired', { field: t('students.fields.parentEmail') });
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = t('common.invalidEmail');
  }
  claimEmailFieldErrors.value = errors;
  const firstError = Object.values(errors)[0];
  if (firstError) {
    claimEmailModalError.value = firstError;
    return false;
  }
  claimEmailModalError.value = '';
  return true;
}

async function submitClaimByEmail() {
  if (role.value !== 'monitor' && role.value !== 'admin') return;
  if (!validateClaimEmailForm()) return;
  savingClaimEmail.value = true;
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  try {
    await claimByEmail(role.value, claimEmailTarget.studentId, claimEmailTarget.email.trim());
    claimEmailModalVisible.value = false;
    await loadStudents();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      email: t('students.fields.parentEmail'),
      parentEmail: t('students.fields.parentEmail'),
    });
    claimEmailFieldErrors.value = {
      ...parsed.fieldErrors,
      ...(parsed.fieldErrors.parentEmail && !parsed.fieldErrors.email
        ? { email: parsed.fieldErrors.parentEmail }
        : {}),
    };
    claimEmailModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingClaimEmail.value = false;
  }
}

function openConfirmAction(action: ConfirmActionType, student: RoleScopedStudentDto) {
  confirmModalError.value = '';
  archiveBlockedDetails.value = null;
  confirmTarget.value = { action, student };
  confirmModalVisible.value = true;
}

function isArchiveBlockedDetails(value: unknown): value is ArchiveBlockedDetails {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return ARCHIVE_BLOCKED_ITEM_KEYS.every((key) => typeof record[key] === 'number');
}

async function executeConfirmAction() {
  if (!confirmTarget.value) return;
  const { action, student } = confirmTarget.value;
  executingConfirm.value = true;
  confirmModalError.value = '';
  archiveBlockedDetails.value = null;
  try {
    if (action === 'archive') {
      if (role.value === 'teacher') return;
      await archiveStudent(role.value, student.id);
    } else if (action === 'reactivate') {
      if (role.value === 'teacher') return;
      await reactivateStudent(role.value, student.id);
    } else if (role.value === 'parent') {
      await deleteParentStudent(student.id);
    } else if (role.value === 'monitor' || role.value === 'admin') {
      await deleteStaffStudent(role.value, student.id);
    } else {
      return;
    }
    confirmModalVisible.value = false;
    archiveBlockedDetails.value = null;
    await loadStudents();
    if (role.value === 'parent' || action === 'delete') {
      await authStore.fetchDreamContext().catch(() => null);
    }
  } catch (err) {
    if (action === 'archive' && extractApiErrorCode(err) === 'ARCHIVE_BLOCKED_ACTIVE_ASSETS') {
      const details = (err as { response?: { data?: { details?: unknown } } }).response?.data
        ?.details;
      if (isArchiveBlockedDetails(details)) {
        archiveBlockedDetails.value = details as ArchiveBlockedDetails;
      } else {
        confirmModalError.value = err instanceof Error ? err.message : t('common.saveFailed');
      }
    } else {
      confirmModalError.value = err instanceof Error ? err.message : t('common.saveFailed');
    }
  } finally {
    executingConfirm.value = false;
  }
}

onMounted(() => {
  void loadStudents();
});

onBeforeUnmount(() => {
  if (nicknameDebounceTimer) {
    clearTimeout(nicknameDebounceTimer);
  }
  if (cardCopyTimer) {
    clearTimeout(cardCopyTimer);
  }
});

watch(role, () => {
  searchQuery.value = '';
  selectedChildId.value = 'all';
  activeAdminTab.value = 'all';
  activeMonitorTab.value = 'all';
  selectedMonitorFilter.value = 'all';
  void loadStudents();
});
</script>

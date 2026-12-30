<!-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. -->
<template>
  <main class="mx-auto w-full max-w-2xl space-y-4 px-4 pb-24 pt-3">
    <div
      v-if="pageError"
      data-testid="detail-page-error"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium text-rose-700"
    >
      {{ pageError }}
    </div>

    <div v-if="loading" class="py-12 text-center text-[13px] text-slate-500">
      {{ t('common.loading') }}
    </div>

    <template v-else-if="drawer">
      <!-- 1. Identity Header Card -->
      <DreamCard variant="neutral" padding="p-4 space-y-3" data-testid="detail-identity-card">
        <div class="flex items-start gap-3">
          <button
            v-if="avatarPreviewUrl"
            type="button"
            data-testid="detail-avatar-btn"
            class="h-14 w-14 shrink-0 cursor-pointer overflow-hidden rounded-full border border-slate-200 bg-white transition hover:border-indigo-400"
            :title="t('common.clickToZoom')"
            :aria-label="t('common.clickToZoom')"
            @click="openAvatarPreview"
          >
            <img
              :src="avatarPreviewUrl"
              :alt="drawer.profile.nickname"
              class="h-full w-full object-cover"
            />
          </button>
          <div
            v-else
            class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-indigo-100 bg-indigo-50 text-[20px] font-bold text-indigo-700"
          >
            {{ avatarInitial }}
          </div>

          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h2
                data-testid="detail-student-nickname"
                class="truncate font-mono text-[18px] font-bold text-slate-900"
              >
                {{ drawer.profile.nickname }}
              </h2>
              <span
                class="inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-bold"
                :class="statusBadgeClass"
                data-testid="detail-student-status"
              >
                {{ formatStatusLabel(drawer.profile.status) }}
              </span>
            </div>
            <p class="text-[12px] font-medium text-slate-600">
              {{ formatStudentAge(drawer.profile.age, t) }}
              · {{ t(`students.gender.${drawer.profile.gender}`) }}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-0.5">
          <DreamButton
            variant="compact-pill"
            tone="neutral"
            data-testid="detail-schedule-btn"
            @click="goToSchedule"
          >
            {{ t('students.viewSchedule') }}
          </DreamButton>
          <DreamButton
            v-if="props.role !== 'teacher' && !isArchived"
            variant="compact-pill"
            tone="indigo"
            data-testid="drawer-availability-board-btn"
            @click="goToAvailabilityBoard"
          >
            {{ t('calendar.availabilityBoardLink') }}
          </DreamButton>
          <DreamButton
            v-if="canEnterDeductions"
            variant="compact-pill"
            tone="rose"
            data-testid="drawer-deduction-entry-btn"
            @click="goToRefundableOrders"
          >
            {{ t('orders.viewRefundableOrdersBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <!-- 2. Basic Info Card (inline edit) -->
      <DreamCard variant="neutral" padding="p-4 space-y-3" data-testid="detail-basic-card">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[13px] font-bold text-slate-900">
            {{ t('students.profileSummary') }}
          </h3>
          <DreamButton
            v-if="canEditIdentity && !editingBasic"
            variant="compact-pill"
            tone="indigo"
            data-testid="detail-edit-basic-btn"
            @click="startBasicEdit"
          >
            {{ t('students.editBasicBtn') }}
          </DreamButton>
          <span
            v-else-if="isArchived"
            class="inline-flex shrink-0 items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-500"
          >
            {{ t('students.readOnly') }}
          </span>
        </div>

        <p
          v-if="basicError"
          data-testid="detail-basic-error"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
        >
          {{ basicError }}
        </p>
        <p v-if="basicFeedback" class="text-[12px] font-semibold text-emerald-700">
          {{ basicFeedback }}
        </p>

        <div
          v-if="editingBasic && canEditIdentity"
          class="space-y-3 rounded-xl border border-slate-200 bg-white p-3"
          data-testid="detail-basic-edit-form"
        >
          <div class="flex items-center gap-3">
            <div
              class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-slate-50"
            >
              <img
                v-if="basicAvatarPreviewUrl"
                :src="basicAvatarPreviewUrl"
                :alt="drawer.profile.nickname"
                class="h-full w-full object-cover"
              />
              <span v-else class="text-[16px] font-bold text-indigo-700">{{ avatarInitial }}</span>
            </div>
            <div class="min-w-0 flex-1 space-y-1">
              <label
                for="detail-avatar-upload"
                class="inline-flex cursor-pointer items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-[12px] font-bold text-indigo-700 transition hover:bg-indigo-100"
              >
                {{ t('students.avatarUploadLabel') }}
                <input
                  id="detail-avatar-upload"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  class="hidden"
                  data-testid="detail-avatar-input"
                  @change="handleBasicAvatarSelect"
                />
              </label>
              <p class="text-[11px] font-medium text-slate-600">
                {{ basicDraft.avatarKey ? t('students.avatarUploaded') : t('students.avatarHint') }}
              </p>
            </div>
          </div>

          <DreamFormInput
            v-if="visibility.canSeeRealName"
            v-model="basicDraft.realName"
            name="realName"
            data-testid="detail-basic-realname-input"
            :maxlength="32"
            :label="t('students.fields.realName')"
            :error="basicFieldErrors.realName"
          />

          <DreamFormInput
            v-model="basicDraft.age"
            name="age"
            type="number"
            inputmode="numeric"
            data-testid="detail-basic-age-input"
            :label="t('students.fields.age')"
            :hint="t('students.ageHintOptional')"
            :error="basicFieldErrors.age"
          />

          <DreamDrawerSelect
            v-model="basicDraft.gender"
            variant="field"
            :label="t('students.fields.gender')"
            :title="t('students.fields.gender')"
            :options="genderSelectOptions"
            :disabled="savingBasic"
          />

          <div class="flex items-center justify-end gap-2">
            <DreamButton
              variant="secondary"
              :disabled="savingBasic || uploadingAvatar"
              @click="cancelBasicEdit"
            >
              {{ t('common.cancel') }}
            </DreamButton>
            <DreamButton
              variant="primary"
              :loading="savingBasic"
              :disabled="uploadingAvatar"
              data-testid="detail-save-basic-btn"
              @click="handleSaveBasic"
            >
              {{ savingBasic ? t('common.saving') : t('common.save') }}
            </DreamButton>
          </div>
        </div>

        <dl v-else class="grid grid-cols-2 gap-x-3 gap-y-2.5 text-[12px]">
          <div>
            <dt class="font-medium text-slate-600">{{ t('students.fields.nickname') }}</dt>
            <dd class="flex flex-wrap items-center gap-1.5 font-mono font-bold text-slate-900">
              <span class="min-w-0 break-all">{{ drawer.profile.nickname }}</span>
              <DreamButton
                v-if="canEditCanonicalNickname"
                variant="compact-pill"
                tone="indigo"
                data-testid="detail-edit-nickname-btn"
                @click="openNicknameModal"
              >
                {{ t('students.nicknameEdit.btnLabel') }}
              </DreamButton>
            </dd>
          </div>
          <div>
            <dt class="font-medium text-slate-600">{{ t('students.fields.englishName') }}</dt>
            <dd class="font-semibold text-slate-900">{{ drawer.profile.englishName || '-' }}</dd>
          </div>
          <div>
            <dt class="font-medium text-slate-600">{{ t('students.fields.surnameInitial') }}</dt>
            <dd class="font-semibold text-slate-900">{{ drawer.profile.surnameInitial || '-' }}</dd>
          </div>
          <div>
            <dt class="font-medium text-slate-600">{{ t('students.fields.age') }}</dt>
            <dd class="font-semibold text-slate-900">{{ formatStudentAge(drawer.profile.age, t) }}</dd>
          </div>
          <div v-if="visibility.canSeeRealName && 'realName' in drawer.profile">
            <dt class="font-medium text-slate-600">{{ t('students.fields.realName') }}</dt>
            <dd class="font-semibold text-slate-900">{{ drawer.profile.realName || '-' }}</dd>
          </div>
          <div>
            <dt class="font-medium text-slate-600">{{ t('students.fields.gender') }}</dt>
            <dd class="font-semibold text-slate-900">
              {{ t(`students.gender.${drawer.profile.gender}`) }}
            </dd>
          </div>
          <div class="col-span-2">
            <dt class="font-medium text-slate-600">{{ t('students.createdAtLabel') }}</dt>
            <dd class="font-mono font-medium text-slate-700">
              {{ formatDate(drawer.profile.createdAt) }}
            </dd>
          </div>
        </dl>
      </DreamCard>

      <!-- 3. Contact Info & ClassIn QR Card (Strictly hidden for teacher) -->
      <DreamCard
        v-if="visibility.canSeeContactInfo"
        variant="neutral"
        padding="p-4 space-y-3"
        data-testid="detail-contact-card"
      >
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[13px] font-bold text-slate-900">
            {{ t('students.contactSectionTitle') }}
          </h3>
          <DreamButton
            v-if="visibility.canEditContactInfo && !isArchived && !editingContact"
            variant="compact-pill"
            tone="indigo"
            data-testid="drawer-edit-contact-btn"
            @click="startContactEdit"
          >
            {{ t('students.quickEditContactBtn') }}
          </DreamButton>
        </div>

        <p
          v-if="contactError"
          data-testid="detail-contact-error"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
        >
          {{ contactError }}
        </p>
        <p v-if="contactFeedback" class="text-[12px] font-semibold text-emerald-700">
          {{ contactFeedback }}
        </p>

        <div
          v-if="visibility.canEditContactInfo && !isArchived && editingContact"
          class="space-y-3 rounded-xl border border-slate-200 bg-white p-3"
        >
          <DreamFormInput
            v-model="contactDraft.contactInfo"
            name="contactInfo"
            data-testid="drawer-contact-info-input"
            required
            :maxlength="64"
            :label="t('students.fields.contactInfo')"
            :placeholder="t('students.contactInfoPlaceholder')"
            :error="contactFieldErrors.contactInfo"
          />

          <StudentClassinQrField
            v-model="contactDraft.classinQrKey"
            :student-id="drawer.profile.id"
            input-id="detail-classin-qr-upload"
            test-id-prefix="drawer-classin-qr"
            @uploading-change="uploadingQr = $event"
          />

          <div class="flex items-center justify-end gap-2">
            <DreamButton
              variant="secondary"
              :disabled="savingContact"
              @click="cancelContactEdit"
            >
              {{ t('common.cancel') }}
            </DreamButton>
            <DreamButton
              variant="primary"
              :loading="savingContact"
              :disabled="uploadingQr"
              data-testid="drawer-save-contact-btn"
              @click="handleSaveContact"
            >
              {{ savingContact ? t('common.saving') : t('common.save') }}
            </DreamButton>
          </div>
        </div>

        <dl v-else class="grid grid-cols-1 gap-y-2.5 text-[12px]">
          <div>
            <dt class="font-medium text-slate-600">{{ t('students.fields.contactInfo') }}</dt>
            <dd class="mt-0.5 flex flex-wrap items-center justify-between gap-2">
              <span
                data-testid="drawer-contact-info-value"
                class="break-all font-semibold text-slate-900"
              >
                {{ resolvedContact || '-' }}
              </span>
              <DreamButton
                v-if="resolvedContact"
                variant="compact-pill"
                tone="neutral"
                data-testid="drawer-copy-contact-btn"
                @click="handleCopyContact"
              >
                {{ contactCopied ? t('students.contactCopied') : t('students.copyContact') }}
              </DreamButton>
            </dd>
          </div>

          <div>
            <dt class="font-medium text-slate-600">{{ t('students.classinQr') }}</dt>
            <dd class="mt-1 flex items-center gap-2.5">
              <template v-if="currentClassinQrKey">
                <button
                  v-if="qrPreviewUrl"
                  type="button"
                  data-testid="drawer-qr-thumbnail-btn"
                  class="h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white p-0.5 transition hover:border-indigo-400"
                  :title="t('common.clickToZoom')"
                  :aria-label="t('common.clickToZoom')"
                  @click="openQrLightbox"
                >
                  <img
                    :src="qrPreviewUrl"
                    :alt="t('students.classinQr')"
                    class="h-full w-full object-contain"
                  />
                </button>
                <DreamButton
                  variant="compact-pill"
                  tone="indigo"
                  data-testid="drawer-view-qr-btn"
                  @click="openQrLightbox"
                >
                  {{ t('students.viewClassinQr') }}
                </DreamButton>
              </template>
              <span v-else class="font-medium text-slate-600">
                {{ t('students.classinQrEmpty') }}
              </span>
            </dd>
          </div>
        </dl>
      </DreamCard>

      <!-- 4. Active Courseware Card -->
      <DreamCard
        variant="neutral"
        padding="p-4 space-y-2.5"
        data-testid="drawer-courseware-section"
      >
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[13px] font-bold text-slate-900">
            {{ t('students.courseware.title') }}
          </h3>
          <div class="flex items-center gap-1.5">
            <span
              v-if="!coursewareLoadFailed"
              class="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-500"
              data-testid="drawer-courseware-count"
            >
              {{ t('students.courseware.count', { count: activeLearningProgress.length }) }}
            </span>
            <DreamButton
              v-if="canEditCourseware"
              variant="compact-pill"
              tone="indigo"
              data-testid="drawer-courseware-config-btn"
              @click="openConfigSheet"
            >
              {{ t('students.courseware.configBtn') }}
            </DreamButton>
            <span
              v-else
              class="inline-flex shrink-0 items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-500"
            >
              {{ t('students.courseware.readOnly') }}
            </span>
          </div>
        </div>
        <p v-if="!canEditCourseware" class="text-[11px] font-medium text-slate-600">
          {{ t('students.courseware.readOnlyHint') }}
        </p>

        <div v-if="coursewareLoading" class="py-3 text-center text-[12px] text-slate-500">
          {{ t('common.loading') }}
        </div>
        <template v-else>
          <p
            v-if="coursewareLoadFailed"
            class="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[12px] font-medium text-slate-500"
          >
            {{ t('students.courseware.loadFailed') }}
          </p>
          <div
            v-else-if="activeLearningProgress.length === 0"
            data-testid="drawer-courseware-empty"
            class="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-[12px] font-medium text-slate-500"
          >
            {{ t('students.courseware.empty') }}
          </div>
          <div v-else class="space-y-2">
            <div
              v-for="item in activeLearningProgress"
              :key="item.id"
              data-testid="drawer-courseware-row"
              class="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5"
            >
              <div class="flex items-start justify-between gap-2">
                <p class="min-w-0 truncate text-[14px] font-bold text-slate-900">
                  {{ coursewareName(item.coursewareId) }}
                  <span
                    v-if="isCoursewareDisabled(item)"
                    class="ml-1 rounded-md border border-slate-300 bg-white px-1 text-[11px] font-bold text-slate-600"
                  >
                    {{ t('students.courseware.disabledTag') }}
                  </span>
                </p>
                <div class="flex shrink-0 items-center gap-1.5">
                  <span
                    v-if="coursewareLevelName(item.currentLevelId)"
                    class="shrink-0 rounded-md border border-indigo-100 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-bold text-indigo-700"
                  >
                    {{ coursewareLevelName(item.currentLevelId) }}
                    <span v-if="isLevelDisabled(item)" class="ml-0.5">
                      {{ t('students.courseware.disabledTag') }}
                    </span>
                  </span>
                  <DreamButton
                    v-if="canEditCourseware"
                    variant="compact-pill"
                    tone="indigo"
                    :data-testid="`drawer-courseware-progress-btn-${item.id}`"
                    @click="openProgressSheet(item)"
                  >
                    {{ t('students.courseware.progressBtn') }}
                  </DreamButton>
                </div>
              </div>
              <div class="mt-2 rounded-lg bg-slate-50/80 px-2.5 py-1.5 text-[12px] leading-relaxed">
                <span class="font-semibold text-slate-500">
                  {{ t('students.courseware.processNoteLabel') }}
                </span>
                <span
                  v-if="flattenNoteText(item.processNote) === ''"
                  class="font-medium text-slate-500"
                >
                  {{ t('students.courseware.noProcessNote') }}
                </span>
                <template v-else>
                  <p
                    class="font-medium text-slate-800"
                    :class="
                      expandedProcessNotes[item.id]
                        ? 'whitespace-pre-line break-words'
                        : 'line-clamp-2 break-words'
                    "
                  >
                    {{
                      expandedProcessNotes[item.id]
                        ? item.processNote.trim()
                        : buildNotePreview(item.processNote)
                    }}
                  </p>
                  <button
                    v-if="isProcessNoteExpandable(item.processNote)"
                    type="button"
                    class="mt-1 inline-flex items-center gap-0.5 text-[12px] font-bold text-indigo-600 transition hover:text-indigo-700"
                    :data-testid="`drawer-courseware-note-toggle-${item.id}`"
                    @click="toggleProcessNote(item.id)"
                  >
                    {{
                      expandedProcessNotes[item.id]
                        ? t('students.collapseNote')
                        : t('students.expandNote')
                    }}
                  </button>
                </template>
              </div>
            </div>
          </div>
        </template>
      </DreamCard>

      <!-- 5. Student Note Card (Optimistic lock) -->
      <DreamCard variant="neutral" padding="p-4 space-y-2.5" data-testid="detail-note-card">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-[13px] font-bold text-slate-900">
            {{ t('students.studentNote') }}
          </h3>
          <div class="flex items-center gap-2">
            <span
              v-if="editingNote"
              data-testid="drawer-note-counter"
              class="text-[11px] font-semibold text-slate-600"
            >
              {{ t('students.noteCount', { count: noteDraft.length }) }}
            </span>
            <DreamButton
              v-if="!editingNote && !isArchived"
              variant="compact-pill"
              tone="indigo"
              data-testid="drawer-edit-note-btn"
              @click="startNoteEdit"
            >
              {{ t('students.editNote') }}
            </DreamButton>
            <span
              v-else-if="isArchived"
              class="inline-flex shrink-0 items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-500"
            >
              {{ t('students.readOnly') }}
            </span>
          </div>
        </div>
        <p class="text-[11px] font-medium text-slate-600">
          {{ isArchived ? t('students.archivedReadonlyHint') : t('students.noteEnglishHint') }}
        </p>

        <div
          v-if="noteError"
          data-testid="detail-note-error"
          class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700"
        >
          <span>{{ noteError }}</span>
          <DreamButton
            v-if="noteConflict"
            variant="compact-pill"
            tone="rose"
            data-testid="detail-note-refresh-btn"
            @click="refreshAfterNoteConflict"
          >
            {{ t('students.refreshLatest') }}
          </DreamButton>
        </div>

        <template v-if="editingNote && !isArchived">
          <DreamFormTextarea
            v-model="noteDraft"
            :label="t('students.studentNote')"
            :maxlength="3000"
            :rows="5"
            :show-count="false"
            :error="noteFieldErrors.studentNote || noteFieldErrors.note || ''"
            :placeholder="t('students.notePlaceholder')"
            data-testid="drawer-note-textarea"
          />
          <div class="flex items-center justify-end gap-2">
            <DreamButton variant="secondary" :disabled="savingNote" @click="cancelNoteEdit">
              {{ t('students.cancelEditNote') }}
            </DreamButton>
            <DreamButton
              variant="primary"
              :loading="savingNote"
              data-testid="drawer-save-note-btn"
              @click="handleSaveNote"
            >
              {{ savingNote ? t('common.saving') : t('common.save') }}
            </DreamButton>
          </div>
        </template>

        <template v-else>
          <div class="rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
            <p
              v-if="savedNote === ''"
              class="text-[14px] font-medium text-slate-500"
              data-testid="drawer-note-empty"
            >
              {{ t('students.noteEmpty') }}
            </p>
            <template v-else>
              <p
                data-testid="drawer-note-preview"
                class="break-words text-[14px] font-medium text-slate-800"
                :class="noteExpanded ? 'whitespace-pre-line' : 'line-clamp-2'"
              >
                {{ noteExpanded ? savedNote : notePreview }}
              </p>
              <button
                v-if="noteExpandable"
                type="button"
                data-testid="drawer-note-toggle"
                class="mt-1 inline-flex items-center gap-0.5 text-[12px] font-bold text-indigo-600 transition hover:text-indigo-700"
                @click="noteExpanded = !noteExpanded"
              >
                {{ noteExpanded ? t('students.collapseNote') : t('students.expandNote') }}
              </button>
            </template>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span v-if="noteFeedback" class="text-[12px] font-semibold text-emerald-700">
              {{ noteFeedback }}
            </span>
            <span v-else class="text-[11px] font-medium text-slate-600">
              v{{ drawer.profile.noteVersion }}
            </span>
          </div>
        </template>
      </DreamCard>

      <!-- 6. Lifecycle Actions & Internal Status Logs -->
      <DreamCard
        v-if="hasLifecycleActions"
        variant="neutral"
        padding="p-4 space-y-3"
        data-testid="detail-lifecycle-card"
      >
        <h3 class="text-[13px] font-bold text-slate-900">
          {{ t('students.lifecycleActions') }}
        </h3>
        <div class="flex flex-wrap items-center gap-2">
          <DreamButton
            v-if="canClaimByEmail"
            variant="secondary"
            data-testid="detail-claim-email-btn"
            @click="openClaimEmailModal"
          >
            {{ t('students.claimByEmailBtn') }}
          </DreamButton>
          <DreamButton
            v-if="canArchive"
            variant="secondary"
            data-testid="detail-archive-btn"
            @click="openConfirmAction('archive')"
          >
            {{ t('students.archiveBtn') }}
          </DreamButton>
          <DreamButton
            v-if="canReactivate"
            variant="primary"
            data-testid="detail-reactivate-btn"
            @click="openConfirmAction('reactivate')"
          >
            {{ t('students.reactivateBtn') }}
          </DreamButton>
          <DreamButton
            v-if="canDelete"
            variant="danger"
            data-testid="detail-delete-btn"
            @click="openConfirmAction('delete')"
          >
            {{ t('students.deleteBtn') }}
          </DreamButton>
        </div>
      </DreamCard>

      <DreamCard
        v-if="visibility.canSeeLogs"
        variant="neutral"
        padding="p-4 space-y-2.5"
        data-testid="detail-logs-card"
      >
        <h3 class="text-[13px] font-bold text-slate-900">
          {{ t('students.lifecycleLogs') }}
        </h3>
        <div v-if="drawer.statusLogs && drawer.statusLogs.length > 0" class="space-y-2">
          <div
            v-for="log in drawer.statusLogs"
            :key="log.id"
            class="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[12px]"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-slate-900">
                {{ formatStatusTransition(log.fromStatus, log.toStatus) }}
              </span>
              <span class="text-[11px] font-medium text-slate-600">
                {{ formatDate(log.createdAt) }}
              </span>
            </div>
            <p class="mt-0.5 text-[11px] font-medium text-slate-600">
              {{ formatTriggerSource(log.triggerSource) }}
              <span v-if="log.reason"> · {{ log.reason }}</span>
            </p>
          </div>
        </div>
        <p v-else class="text-[12px] text-slate-600">
          {{ t('students.noLogs') }}
        </p>
      </DreamCard>
    </template>

    <!-- Avatar Cropper Modal -->
    <AvatarCropperModal
      v-model:visible="cropperVisible"
      :source-file="pendingAvatarFile"
      :loading="uploadingAvatar"
      @confirm="handleAvatarCropped"
    />

    <!-- Avatar Lightbox -->
    <DreamImagePreviewModal
      v-model:visible="avatarPreviewVisible"
      :src="avatarPreviewUrl"
      :title="drawer?.profile.nickname || ''"
    />

    <!-- ClassIn QR Lightbox Modal -->
    <DreamModal
      v-model:visible="qrLightboxVisible"
      :title="t('students.classinQrPreviewTitle')"
      :subtitle="drawer?.profile.nickname || ''"
      :error-message="qrLightboxError"
      :z-index="2500"
    >
      <div class="flex flex-col items-center justify-center py-2">
        <p v-if="qrLightboxLoading" class="py-8 text-[13px] text-slate-600">
          {{ t('common.loading') }}
        </p>
        <img
          v-else-if="qrPreviewUrl"
          :src="qrPreviewUrl"
          :alt="t('students.classinQr')"
          class="max-h-64 w-auto rounded-xl border border-slate-200 object-contain"
        />
      </div>
      <template #footer>
        <DreamButton variant="secondary" @click="qrLightboxVisible = false">
          {{ t('common.close') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Edit Canonical English Name Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="nicknameModalVisible"
      data-testid="edit-nickname-modal"
      :title="t('students.nicknameEdit.title')"
      :subtitle="drawer ? `${t('students.nicknameEdit.currentLabel')}: ${drawer.profile.nickname}` : ''"
      :error-message="nicknameModalError"
      :z-index="2500"
    >
      <div class="space-y-3">
        <DreamFormInput
          v-model="nicknameDraft"
          required
          data-testid="edit-nickname-input"
          :label="t('students.nicknameEdit.newLabel')"
          :placeholder="t('students.nicknamePlaceholderHint')"
          :error="nicknameFieldError"
        />

        <p
          v-if="nicknameCheckState === 'unchanged'"
          data-testid="nickname-check-unchanged"
          class="text-[12px] font-medium text-slate-600"
        >
          {{ t('students.nicknameEdit.unchanged') }}
        </p>
        <p
          v-else-if="nicknameCheckState === 'checking'"
          data-testid="nickname-check-loading"
          class="text-[12px] font-medium text-slate-600"
        >
          {{ t('students.nicknameEdit.checking') }}
        </p>
        <p
          v-else-if="nicknameCheckState === 'available'"
          data-testid="nickname-check-available"
          class="text-[12px] font-semibold text-emerald-700"
        >
          {{ t('students.nicknameEdit.available') }}
          <span v-if="parsedNicknameEnglishName" class="ml-1 font-mono font-medium text-emerald-600">
            ({{ parsedNicknameEnglishName }})
          </span>
        </p>
        <div
          v-else-if="nicknameCheckState === 'taken'"
          data-testid="nickname-check-taken"
          class="space-y-1.5"
        >
          <p class="text-[12px] font-semibold text-rose-700">
            {{ t('students.nicknameEdit.taken') }}
          </p>
          <div v-if="nicknameSuggestions.length > 0" class="flex flex-wrap items-center gap-1.5">
            <span class="text-[11px] font-medium text-slate-600">
              {{ t('students.nicknameEdit.suggestionsLabel') }}
            </span>
            <button
              v-for="suggestion in nicknameSuggestions.slice(0, 3)"
              :key="suggestion"
              type="button"
              data-testid="nickname-suggestion-pill"
              class="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-bold text-indigo-700 transition hover:bg-indigo-100"
              @click="selectNicknameSuggestion(suggestion)"
            >
              {{ suggestion }}
            </button>
          </div>
        </div>

        <div class="space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
          <p>{{ t('students.nicknameEdit.releaseHint') }}</p>
          <p v-if="isUnbound" class="font-medium text-amber-800">
            {{ t('students.nicknameEdit.trialClaimHint') }}
          </p>
          <p v-if="isArchived" class="font-medium text-slate-700">
            {{ t('students.nicknameEdit.archivedHint') }}
          </p>
        </div>
      </div>

      <template #footer>
        <DreamButton
          variant="secondary"
          :disabled="savingNickname"
          @click="nicknameModalVisible = false"
        >
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          :loading="savingNickname"
          :disabled="!canSubmitNickname"
          data-testid="edit-nickname-submit-btn"
          @click="handleSaveNickname"
        >
          {{ savingNickname ? t('common.saving') : t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Claim By Email Modal (Monitor / Admin) -->
    <DreamModal
      v-model:visible="claimEmailModalVisible"
      :title="t('students.claimByEmailTitle')"
      :error-message="claimEmailModalError"
      :z-index="2500"
    >
      <DreamFormInput
        v-model="claimEmailDraft"
        required
        data-testid="detail-claim-email-input"
        :label="t('students.fields.parentEmail')"
        :error="claimEmailFieldErrors.email"
      />
      <template #footer>
        <DreamButton variant="secondary" @click="claimEmailModalVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          :loading="savingClaimEmail"
          data-testid="detail-claim-email-submit-btn"
          @click="submitClaimByEmail"
        >
          {{ t('students.confirmClaim') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Archive / Reactivate / Delete Confirmation Modal -->
    <DreamModal
      v-model:visible="confirmModalVisible"
      :title="confirmModalTitle"
      :error-message="confirmModalError"
      :z-index="2500"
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
          :variant="confirmAction === 'delete' ? 'danger' : 'primary'"
          :loading="executingConfirm"
          data-testid="detail-confirm-action-btn"
          @click="executeConfirmAction"
        >
          {{ t('common.confirm') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Courseware Config Bottom Sheet (1-layer sheet) -->
    <DreamBottomSheet
      :visible="configSheetVisible"
      body-tone="muted"
      :title="t('students.courseware.configTitle')"
      :subtitle="configSheetSubtitle"
      :error-message="configError"
      :z-index="2200"
      @update:visible="(val) => { if (!val) configSheetVisible = false; }"
    >
      <div class="space-y-3">
        <p
          class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12px] font-medium leading-relaxed text-slate-600"
        >
          {{ t('students.courseware.configHint') }}
        </p>

        <div
          v-if="activeLearningProgress.length === 0"
          data-testid="drawer-courseware-config-empty"
          class="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-[12px] font-medium text-slate-500"
        >
          {{ t('students.courseware.empty') }}
        </div>
        <div v-else class="space-y-2">
          <div
            v-for="item in activeLearningProgress"
            :key="item.id"
            data-testid="drawer-courseware-config-row"
            class="rounded-xl border border-slate-200 bg-white px-3 py-2.5"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate text-[14px] font-bold text-slate-900">
                  {{ coursewareName(item.coursewareId) }}
                  <span
                    v-if="isCoursewareDisabled(item)"
                    class="ml-1 rounded-md border border-slate-300 bg-white px-1 text-[11px] font-bold text-slate-600"
                  >
                    {{ t('students.courseware.disabledTag') }}
                  </span>
                </p>
                <p
                  v-if="coursewareLevelName(item.currentLevelId)"
                  class="mt-0.5 text-[12px] font-medium text-slate-600"
                >
                  {{ coursewareLevelName(item.currentLevelId) }}
                  <span v-if="isLevelDisabled(item)" class="ml-1 font-bold text-slate-700">
                    {{ t('students.courseware.disabledTag') }}
                  </span>
                </p>
              </div>
              <DreamButton
                v-if="props.role !== 'teacher'"
                variant="compact-pill"
                tone="rose"
                :loading="removingProgress"
                :data-testid="`drawer-courseware-remove-btn-${item.id}`"
                @click="requestRemoveProgress(item)"
              >
                {{ t('students.courseware.removeBtn') }}
              </DreamButton>
            </div>
          </div>
        </div>

        <div class="space-y-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <DreamButton
              variant="compact-pill"
              tone="indigo"
              data-testid="drawer-courseware-add-toggle-btn"
              :disabled="!canAddCourseware || configSaving"
              @click="toggleAddCoursewareForm"
            >
              {{ t('students.courseware.addBtn') }}
            </DreamButton>
            <span v-if="!canAddCourseware" class="text-[12px] font-medium text-amber-800">
              {{ t('students.courseware.limitHint') }}
            </span>
          </div>

          <div v-if="canAddCourseware && configAddFormVisible" class="space-y-2.5">
            <DreamDrawerSelect
              v-model="configCoursewareId"
              variant="field"
              :label="t('students.courseware.selectCoursewareLabel')"
              :title="t('students.courseware.selectCoursewareLabel')"
              :placeholder="t('students.courseware.selectCoursewarePlaceholder')"
              :empty-text="t('students.courseware.noAvailableCourseware')"
              :options="configCoursewareSelectOptions"
              :disabled="configSaving"
            />
            <DreamDrawerSelect
              v-model="configLevelId"
              variant="field"
              :label="t('students.courseware.initialLevelLabel')"
              :title="t('students.courseware.initialLevelLabel')"
              :placeholder="t('students.courseware.initialLevelPlaceholder')"
              :options="configLevelSelectOptions"
              :disabled="configSaving || !configCoursewareId || configLevelsLoading"
            />
            <DreamButton
              variant="primary"
              block
              :loading="configSaving"
              :disabled="!configCoursewareId || configLevelsLoading"
              data-testid="drawer-courseware-add-submit-btn"
              @click="handleAddCourseware"
            >
              {{ t('students.courseware.addSubmitBtn') }}
            </DreamButton>
          </div>
        </div>
      </div>
    </DreamBottomSheet>

    <!-- Courseware Progress Bottom Sheet (1-layer sheet) -->
    <DreamBottomSheet
      :visible="progressSheetVisible"
      body-tone="muted"
      :title="t('students.courseware.progressTitle')"
      :subtitle="progressSheetSubtitle"
      :error-message="progressError"
      :z-index="2200"
      @update:visible="(val) => { if (!val) closeProgressSheet(); }"
    >
      <div v-if="progressTarget" class="space-y-3">
        <div class="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="truncate text-[14px] font-bold text-slate-900">
                {{ coursewareName(progressTarget.coursewareId) }}
                <span
                  v-if="isCoursewareDisabled(progressTarget)"
                  class="ml-1 rounded-md border border-slate-300 bg-white px-1 text-[11px] font-bold text-slate-600"
                >
                  {{ t('students.courseware.disabledTag') }}
                </span>
              </p>
              <p
                v-if="
                  progressTarget.currentLevelNameEn ||
                  coursewareLevelName(progressTarget.currentLevelId)
                "
                class="mt-0.5 text-[12px] font-medium text-slate-600"
              >
                {{
                  progressTarget.currentLevelNameEn ||
                  coursewareLevelName(progressTarget.currentLevelId)
                }}
                <span v-if="isLevelDisabled(progressTarget)" class="ml-0.5 font-bold text-slate-700">
                  {{ t('students.courseware.disabledTag') }}
                </span>
              </p>
            </div>
            <span
              v-if="progressTarget.isStale180d"
              class="shrink-0 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800"
            >
              {{ t('students.courseware.staleWarning') }}
            </span>
          </div>
          <div class="mt-2 space-y-0.5 text-[11px] font-medium text-slate-600">
            <p>{{ progressLastUpdatedText(progressTarget) }}</p>
            <p v-if="progressTeacherText(progressTarget)">
              {{ progressTeacherText(progressTarget) }}
            </p>
          </div>
        </div>

        <div class="space-y-1.5">
          <DreamDrawerSelect
            v-model="progressLevelId"
            variant="field"
            :label="t('students.courseware.levelLabel')"
            :title="t('students.courseware.levelLabel')"
            :placeholder="t('students.courseware.levelPlaceholder')"
            :options="progressLevelOptions"
            :disabled="progressSaving || progressLevelsLoading || progressLevelOptions.length === 0"
          />
          <p v-if="progressLevelsError" class="px-0.5 text-[12px] font-medium text-rose-600">
            {{ progressLevelsError }}
          </p>
          <p
            v-else-if="!progressLevelsLoading && progressLevels.length === 0"
            class="px-0.5 text-[12px] font-medium text-slate-600"
          >
            {{ t('students.courseware.noActiveLevelHint') }}
          </p>
        </div>

        <DreamFormTextarea
          v-model="progressNoteDraft"
          :label="t('students.courseware.progressNoteFieldLabel')"
          :placeholder="t('students.courseware.progressNotePlaceholder')"
          :maxlength="3000"
          :rows="5"
          show-count
          :hint="t('students.courseware.progressNoteEnglishHint')"
          :error="progressFieldErrors.processNote || ''"
          data-testid="drawer-progress-note-textarea"
        />
      </div>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <DreamButton variant="secondary" :disabled="progressSaving" @click="closeProgressSheet">
            {{ t('common.cancel') }}
          </DreamButton>
          <DreamButton
            variant="primary"
            :loading="progressSaving"
            data-testid="drawer-courseware-progress-save-btn"
            @click="requestSaveProgress"
          >
            {{ t('students.courseware.saveProgressBtn') }}
          </DreamButton>
        </div>
      </template>
    </DreamBottomSheet>

    <!-- Remove Courseware Confirm Modal (Parent) -->
    <DreamModal
      v-model:visible="removeConfirmVisible"
      :title="t('students.courseware.removeConfirmTitle')"
      :subtitle="removeConfirmSubtitle"
      :error-message="removeConfirmError"
      :z-index="2500"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{ t('students.courseware.removeConfirmDesc') }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" :disabled="removingProgress" @click="cancelRemoveConfirm">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="danger"
          :loading="removingProgress"
          data-testid="drawer-courseware-remove-confirm-btn"
          @click="confirmRemoveProgress"
        >
          {{ t('students.courseware.removeConfirmBtn') }}
        </DreamButton>
      </template>
    </DreamModal>

    <!-- Level Change Confirm Modal (Parent) -->
    <DreamModal
      v-model:visible="levelConfirmVisible"
      :title="t('students.courseware.levelChangeConfirmTitle')"
      :error-message="progressError"
      :z-index="2500"
    >
      <p class="text-[13px] leading-relaxed text-slate-700">
        {{
          t('students.courseware.levelChangeConfirmDesc', {
            courseware: levelConfirmCoursewareName,
            newLevel: levelConfirmNewLevelName,
          })
        }}
      </p>
      <template #footer>
        <DreamButton variant="secondary" :disabled="progressSaving" @click="levelConfirmVisible = false">
          {{ t('common.cancel') }}
        </DreamButton>
        <DreamButton
          variant="primary"
          :loading="progressSaving"
          data-testid="drawer-courseware-level-confirm-btn"
          @click="submitProgressUpdate"
        >
          {{ t('students.courseware.levelChangeConfirmBtn') }}
        </DreamButton>
      </template>
    </DreamModal>
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AvatarCropperModal from '../../components/AvatarCropperModal.vue';
import {
  DreamBottomSheet,
  DreamButton,
  DreamCard,
  DreamDrawerSelect,
  DreamFormInput,
  DreamFormTextarea,
  DreamImagePreviewModal,
  DreamModal,
  type DreamSelectOption,
} from '../../components/ui';
import { useAuthStore } from '../../stores/auth';
import { usePageHeaderStore } from '../../stores/pageHeader';
import { useProfileStore } from '../../stores/profile';
import { uploadProportionalWebpAsset } from '../../api/staff';
import { extractApiErrorCode, parseApiFormError } from '../../utils/apiError';
import { formatStudentAge } from '../../utils/studentAge';
import {
  buildProgressLevelOptions,
  resolveLocalizedCoursewareName,
} from '../../utils/coursewareUi';
import {
  copyTextToClipboard,
  fetchStudentClassinQrReadUrl,
  resolvePublicStudentAvatarUrl,
  resolveStudentContact,
  validateContactInfo,
} from '../../utils/studentContact';
import StudentClassinQrField from './StudentClassinQrField.vue';
import {
  bindLearningProgress,
  listCoursewareLevels,
  listCoursewares,
  listLearningProgress,
  removeLearningProgress,
  updateLearningProgress,
  type CoursewareDto,
  type CoursewareLevelDto,
  type CoursewareStatus,
  type LearningProgressDto,
} from '../../api/classesCourseware';
import {
  archiveStudent,
  checkNicknameAvailability,
  claimByEmail,
  deleteParentStudent,
  deleteStaffStudent,
  getStudentDrawer,
  getStudentRoleVisibility,
  reactivateStudent,
  updateAdminStudent,
  updateMonitorStudent,
  updateParentStudent,
  updateStaffStudentNickname,
  updateStudentNote,
  type StudentDrawerDto,
  type StudentGender,
  type StudentProfileStatus,
  type StudentRole,
} from '../../api/students';

const props = defineProps<{
  role: StudentRole;
  studentId: string;
}>();

const { t, te, locale } = useI18n();
const router = useRouter();
const authStore = useAuthStore();
const pageHeaderStore = usePageHeaderStore();
const profileStore = useProfileStore();

const loading = ref(false);
const pageError = ref('');
const drawer = ref<StudentDrawerDto | null>(null);
let loadGeneration = 0;

// Avatar state
const avatarPreviewUrl = ref('');
const avatarPreviewVisible = ref(false);
const cropperVisible = ref(false);
const pendingAvatarFile = ref<File | null>(null);
const uploadingAvatar = ref(false);
const basicAvatarPreviewUrl = ref('');
let basicAvatarObjectUrl: string | null = null;

// Basic info inline edit state
const editingBasic = ref(false);
const savingBasic = ref(false);
const basicError = ref('');
const basicFieldErrors = ref<Record<string, string>>({});
const basicFeedback = ref('');
const basicDraft = reactive({
  realName: '',
  age: '',
  gender: 'undisclosed' as StudentGender,
  avatarKey: null as string | null,
});

// Controlled canonical nickname edit modal state
const CANONICAL_NICKNAME_REGEX = /^([A-Za-z]{1,24})[A-Z][a-z]{0,2}(0|[1-9]\d?)$/;
const nicknameModalVisible = ref(false);
const nicknameDraft = ref('');
const nicknameModalError = ref('');
const nicknameFieldError = ref('');
const savingNickname = ref(false);
const nicknameCheckState = ref<'idle' | 'unchanged' | 'invalid' | 'checking' | 'available' | 'taken'>('idle');
const nicknameSuggestions = ref<string[]>([]);
let nicknameDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let nicknameCheckSeq = 0;

// Contact & QR inline edit state
const contactCopied = ref(false);
let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
const editingContact = ref(false);
const savingContact = ref(false);
const uploadingQr = ref(false);
const contactError = ref('');
const contactFieldErrors = ref<Record<string, string>>({});
const contactFeedback = ref('');
const contactDraft = reactive({
  contactInfo: '',
  classinQrKey: null as string | null,
});
const qrPreviewUrl = ref('');
const qrLightboxVisible = ref(false);
const qrLightboxLoading = ref(false);
const qrLightboxError = ref('');

// Courseware state
const learningProgress = ref<LearningProgressDto[]>([]);
const coursewareCatalog = ref<CoursewareDto[]>([]);
const coursewareLevelNames = ref<Record<string, string>>({});
const coursewareLevelStatuses = ref<Record<string, CoursewareStatus>>({});
const coursewareLoading = ref(false);
const coursewareLoadFailed = ref(false);
const expandedProcessNotes = ref<Record<string, boolean>>({});

interface EnrichedCoursewareMeta {
  nameZh: string | null;
  nameEn: string | null;
  status: CoursewareStatus | null;
}

interface EnrichedLevelMeta {
  nameEn: string | null;
  status: CoursewareStatus | null;
}

const enrichedCoursewareMeta = ref<Record<string, EnrichedCoursewareMeta>>({});
const enrichedLevelMeta = ref<Record<string, EnrichedLevelMeta>>({});

const configSheetVisible = ref(false);
const configError = ref('');
const configAddFormVisible = ref(false);
const configCoursewareId = ref('');
const configLevelId = ref('');
const configLevels = ref<CoursewareLevelDto[]>([]);
const configLevelsLoading = ref(false);
const configSaving = ref(false);
let configLevelSeq = 0;

const removeConfirmVisible = ref(false);
const removeTarget = ref<LearningProgressDto | null>(null);
const removeConfirmError = ref('');
const removingProgress = ref(false);

const progressSheetVisible = ref(false);
const progressTarget = ref<LearningProgressDto | null>(null);
const progressError = ref('');
const progressFieldErrors = ref<Record<string, string>>({});
const progressSaving = ref(false);
const progressLevels = ref<CoursewareLevelDto[]>([]);
const progressLevelsLoading = ref(false);
const progressLevelsError = ref('');
const progressLevelId = ref('');
const progressNoteDraft = ref('');
const levelConfirmVisible = ref(false);
let progressLevelSeq = 0;

// Student note state
const savingNote = ref(false);
const noteError = ref('');
const noteConflict = ref(false);
const noteFieldErrors = ref<Record<string, string>>({});
const noteFeedback = ref('');
const noteDraft = ref('');
const editingNote = ref(false);
const noteExpanded = ref(false);

// Lifecycle state
const claimEmailModalVisible = ref(false);
const claimEmailDraft = ref('');
const claimEmailModalError = ref('');
const claimEmailFieldErrors = ref<Record<string, string>>({});
const savingClaimEmail = ref(false);

type ConfirmActionType = 'archive' | 'reactivate' | 'delete';
const confirmModalVisible = ref(false);
const confirmAction = ref<ConfirmActionType>('archive');
const executingConfirm = ref(false);
const confirmModalError = ref('');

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

// Computed permissions & derived display
const visibility = computed(() => getStudentRoleVisibility(props.role));
const isArchived = computed(() => drawer.value?.profile.status === 'ARCHIVED');
const isUnbound = computed(() => drawer.value?.profile.status === 'UNBOUND');
const isActive = computed(() => drawer.value?.profile.status === 'ACTIVE');

const canEditCanonicalNickname = computed(() => {
  if (!drawer.value) return false;
  if (props.role === 'admin') return true;
  if (props.role === 'monitor') {
    const status = authStore.dreamContext?.monitorProfile?.status;
    if (status === 'HANDOVER_FROZEN' || status === 'RESIGNED') return false;
    return true;
  }
  return false;
});

const trimmedNicknameDraft = computed(() => nicknameDraft.value.trim());

const parsedNicknameEnglishName = computed(() => {
  const match = CANONICAL_NICKNAME_REGEX.exec(trimmedNicknameDraft.value);
  return match ? match[1] : '';
});

const canSubmitNickname = computed(() => {
  if (!drawer.value || savingNickname.value) return false;
  const trimmed = trimmedNicknameDraft.value;
  if (!trimmed) return false;
  if (trimmed === drawer.value.profile.nickname) return true;
  return (
    CANONICAL_NICKNAME_REGEX.test(trimmed) &&
    nicknameCheckState.value !== 'invalid' &&
    nicknameCheckState.value !== 'checking' &&
    nicknameCheckState.value !== 'taken'
  );
});

const canEnterDeductions = computed(
  () => (props.role === 'admin' || props.role === 'monitor') && !isArchived.value
);

const canEditIdentity = computed(() => {
  if (!drawer.value || isArchived.value) return false;
  if (isActive.value) {
    return props.role === 'parent' || props.role === 'admin';
  }
  if (isUnbound.value) {
    return props.role === 'monitor' || props.role === 'admin';
  }
  return false;
});

const currentMonitorProfileId = computed(
  () => authStore.dreamContext?.monitorProfile?.id ?? null
);

const isTrialOwnerOrAdmin = computed(() => {
  if (props.role === 'admin') return true;
  if (props.role !== 'monitor') return false;
  const profile = drawer.value?.profile;
  if (!profile || !('trialOwnerMonitorId' in profile)) return false;
  return Boolean(
    profile.trialOwnerMonitorId &&
      currentMonitorProfileId.value &&
      profile.trialOwnerMonitorId === currentMonitorProfileId.value
  );
});

const canClaimByEmail = computed(
  () => isUnbound.value && isTrialOwnerOrAdmin.value
);

const canArchive = computed(() => {
  if (isArchived.value || props.role === 'teacher') return false;
  if (isUnbound.value && props.role === 'monitor') return isTrialOwnerOrAdmin.value;
  return true;
});

const canDelete = computed(() => {
  if (props.role === 'parent') return true;
  if (props.role === 'monitor') return isUnbound.value && isTrialOwnerOrAdmin.value;
  if (props.role === 'admin') return !isArchived.value;
  return false;
});

const canReactivate = computed(() => {
  if (!drawer.value || !isArchived.value) return false;
  const reason =
    'archiveReasonType' in drawer.value.profile ? drawer.value.profile.archiveReasonType : null;
  if (reason === 'TRIAL_EXPIRED') {
    return isTrialOwnerOrAdmin.value;
  }
  return props.role === 'parent' || props.role === 'admin';
});

const hasLifecycleActions = computed(
  () => canClaimByEmail.value || canArchive.value || canReactivate.value || canDelete.value
);

const avatarInitial = computed(() => {
  const profile = drawer.value?.profile;
  if (!profile) return '?';
  return (profile.englishName || profile.nickname || '?').slice(0, 1).toUpperCase();
});

const statusBadgeClass = computed(() => {
  const status = drawer.value?.profile.status;
  if (status === 'ACTIVE') return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  if (status === 'UNBOUND') return 'border-amber-200 bg-amber-50 text-amber-700';
  return 'border-slate-300 bg-slate-100 text-slate-600';
});

const genderSelectOptions = computed<DreamSelectOption[]>(() => [
  { value: 'male', label: t('students.gender.male') },
  { value: 'female', label: t('students.gender.female') },
  { value: 'undisclosed', label: t('students.gender.undisclosed') },
]);

const resolvedContact = computed(() =>
  visibility.value.canSeeContactInfo ? resolveStudentContact(drawer.value?.profile) : ''
);
const currentClassinQrKey = computed<string | null>(() => {
  const profile = drawer.value?.profile;
  if (!visibility.value.canSeeContactInfo || !profile || !('classinQrKey' in profile)) {
    return null;
  }
  return profile.classinQrKey ?? null;
});

const savedNote = computed(() => (drawer.value?.profile.studentNote ?? '').trim());
const notePreview = computed(() => buildNotePreview(savedNote.value));
const noteExpandable = computed(() => isTextExpandable(savedNote.value));

const activeLearningProgress = computed(() =>
  learningProgress.value.filter((item) => item.status !== 'REMOVED').slice(0, 6)
);
const canEditCourseware = computed(
  () =>
    !isArchived.value &&
    (isActive.value || isUnbound.value) &&
    (props.role === 'admin' || props.role === 'monitor' || props.role === 'parent')
);
const boundCoursewareIdSet = computed(
  () => new Set(activeLearningProgress.value.map((item) => item.coursewareId))
);
const availableCoursewares = computed(() =>
  coursewareCatalog.value.filter(
    (courseware) =>
      courseware.status === 'ACTIVE' && !boundCoursewareIdSet.value.has(courseware.id)
  )
);
const configCoursewareSelectOptions = computed<DreamSelectOption[]>(() =>
  availableCoursewares.value.map((courseware) => ({
    value: courseware.id,
    label: catalogCoursewareName(courseware),
  }))
);
const configLevelSelectOptions = computed<DreamSelectOption[]>(() => [
  { value: '', label: t('students.courseware.noInitialLevel') },
  ...configLevels.value.map((level) => ({
    value: level.id,
    label: level.nameEn,
  })),
]);
const canAddCourseware = computed(() => activeLearningProgress.value.length < 6);
const configSheetSubtitle = computed(() =>
  drawer.value
    ? `${drawer.value.profile.nickname} · ${t('students.courseware.count', {
        count: activeLearningProgress.value.length,
      })}`
    : ''
);
const removeConfirmSubtitle = computed(() => {
  const item = removeTarget.value;
  if (!item || !drawer.value) return '';
  return `${drawer.value.profile.nickname} · ${coursewareName(item.coursewareId)}`;
});
const progressSheetSubtitle = computed(() => {
  const item = progressTarget.value;
  if (!item || !drawer.value) return '';
  return `${drawer.value.profile.nickname} · ${coursewareName(item.coursewareId)}`;
});
const progressLevelOptions = computed<DreamSelectOption[]>(() => {
  const item = progressTarget.value;
  if (!item) return [];
  return buildProgressLevelOptions(
    progressLevels.value,
    {
      currentLevelId: item.currentLevelId,
      currentLevelNameEn: item.currentLevelNameEn ?? null,
      currentLevelStatus: item.currentLevelStatus ?? null,
    },
    t('students.courseware.disabledTag')
  );
});
const levelConfirmCoursewareName = computed(() =>
  progressTarget.value ? coursewareName(progressTarget.value.coursewareId) : ''
);
const levelConfirmNewLevelName = computed(() => {
  const selected = progressLevelOptions.value.find(
    (option) => option.value === progressLevelId.value
  );
  if (selected?.label) return selected.label;
  return progressLevelId.value
    ? coursewareLevelName(progressLevelId.value)
    : t('students.courseware.noLevel');
});

const confirmModalTitle = computed(() => {
  if (confirmAction.value === 'archive') return t('students.confirmArchiveTitle');
  if (confirmAction.value === 'reactivate') return t('students.confirmReactivateTitle');
  return t('students.confirmDeleteTitle');
});

const confirmModalDesc = computed(() => {
  const name = drawer.value?.profile.nickname ?? '';
  if (confirmAction.value === 'archive') {
    return t('students.confirmArchiveDesc', { name });
  }
  if (confirmAction.value === 'reactivate') {
    return t('students.confirmReactivateDesc', { name });
  }
  if (props.role === 'parent') {
    return t('students.confirmDeleteDesc', { name });
  }
  return t('students.staffDeleteConfirmDesc', { name });
});

// Header override & back navigation
function handleBack(): void {
  const listPath = `/${props.role}/students`;
  const prev =
    typeof window !== 'undefined' && typeof window.history.state?.back === 'string'
      ? window.history.state.back
      : '';
  if (prev.startsWith(listPath)) {
    router.back();
    return;
  }
  void router.replace(listPath);
}

function syncPageHeader(): void {
  pageHeaderStore.setOverride({
    title: drawer.value?.profile.nickname || t('students.detailTitle'),
    subtitle: drawer.value ? formatStatusLabel(drawer.value.profile.status) : '',
    showBack: true,
    onBack: handleBack,
  });
}

// Helpers
function flattenNoteText(text: string | null | undefined): string {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildNotePreview(text: string | null | undefined, max = 64): string {
  const flat = flattenNoteText(text);
  return flat.length > max ? `${flat.slice(0, max).trim()}…` : flat;
}

function isTextExpandable(text: string | null | undefined, max = 64): boolean {
  const raw = String(text ?? '').trim();
  return raw.length > max || /[\r\n]/.test(raw);
}

function isProcessNoteExpandable(text: string | null | undefined): boolean {
  const raw = String(text ?? '').trim();
  return raw.length > 32 || /[\r\n]/.test(raw);
}

function formatDate(iso: string): string {
  return iso.slice(0, 16).replace('T', ' ');
}

function formatStatusLabel(status: StudentProfileStatus): string {
  const key = `students.status.${status}`;
  return te(key) ? t(key) : status;
}

function formatStatusTransition(
  fromStatus: StudentProfileStatus | null,
  toStatus: StudentProfileStatus
): string {
  if (!fromStatus) return formatStatusLabel(toStatus);
  return `${formatStatusLabel(fromStatus)} → ${formatStatusLabel(toStatus)}`;
}

function formatTriggerSource(source: string): string {
  const key = `students.triggerSources.${source}`;
  return te(key) ? t(key) : source;
}

function isCurrentLoad(generation: number, studentId: string): boolean {
  return generation === loadGeneration && props.studentId === studentId;
}

function releaseBasicAvatarObjectUrl(): void {
  if (basicAvatarObjectUrl) {
    URL.revokeObjectURL(basicAvatarObjectUrl);
    basicAvatarObjectUrl = null;
  }
}

async function refreshAvatarPreview(generation = loadGeneration): Promise<void> {
  if (generation !== loadGeneration) return;
  avatarPreviewUrl.value = resolvePublicStudentAvatarUrl(drawer.value?.profile);
}

function openAvatarPreview(): void {
  if (!avatarPreviewUrl.value) return;
  avatarPreviewVisible.value = true;
}

// Navigation shortcuts
function goToSchedule(): void {
  const studentProfileId = drawer.value?.profile.id ?? props.studentId;
  if (props.role === 'admin' || props.role === 'monitor') {
    void router.push({
      path: '/calendar',
      query: { studentProfileId, from: 'students' },
    });
    return;
  }
  void router.push({
    path: `/${props.role}/schedule`,
    query: { studentProfileId },
  });
}

function goToAvailabilityBoard(): void {
  const studentProfileId = drawer.value?.profile.id ?? props.studentId;
  void router.push({
    path: '/scheduling/availability',
    query: { studentProfileId },
  });
}

function goToRefundableOrders(): void {
  const studentProfileId = drawer.value?.profile.id ?? props.studentId;
  const path = props.role === 'admin' ? '/admin/orders' : '/monitor/orders';
  void router.push({
    path,
    query: { studentProfileId, refundableOnly: '1' },
  });
}

// Basic info inline edit
function startBasicEdit(): void {
  if (!drawer.value || !canEditIdentity.value) return;
  const profile = drawer.value.profile;
  basicError.value = '';
  basicFieldErrors.value = {};
  basicFeedback.value = '';
  releaseBasicAvatarObjectUrl();
  basicDraft.realName = 'realName' in profile ? (profile.realName ?? '') : '';
  basicDraft.age = profile.age === 0 ? '' : String(profile.age);
  basicDraft.gender = profile.gender ?? 'undisclosed';
  basicDraft.avatarKey = profile.avatarKey ?? null;
  basicAvatarPreviewUrl.value = avatarPreviewUrl.value;
  editingBasic.value = true;
}

function cancelBasicEdit(): void {
  editingBasic.value = false;
  basicError.value = '';
  basicFieldErrors.value = {};
  releaseBasicAvatarObjectUrl();
  basicAvatarPreviewUrl.value = avatarPreviewUrl.value;
}

function handleBasicAvatarSelect(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  pendingAvatarFile.value = file;
  cropperVisible.value = true;
}

async function handleAvatarCropped(payload: { blob: Blob; fileName: string }): Promise<void> {
  uploadingAvatar.value = true;
  basicError.value = '';
  try {
    const key = await uploadProportionalWebpAsset(
      payload.blob,
      'student_avatar',
      payload.fileName || 'avatar.webp'
    );
    basicDraft.avatarKey = key;
    releaseBasicAvatarObjectUrl();
    basicAvatarObjectUrl = URL.createObjectURL(payload.blob);
    basicAvatarPreviewUrl.value = basicAvatarObjectUrl;
    cropperVisible.value = false;
  } catch (err) {
    basicError.value = err instanceof Error ? err.message : t('common.saveFailed');
  } finally {
    uploadingAvatar.value = false;
  }
}

async function handleSaveBasic(): Promise<void> {
  if (!drawer.value || !canEditIdentity.value || savingBasic.value) return;
  const ageStr = String(basicDraft.age ?? '').trim();
  const parsedAge = ageStr === '' ? 0 : Number(ageStr);
  if (!Number.isInteger(parsedAge) || parsedAge < 0 || parsedAge > 99) {
    const msg = t('students.validation.ageRange');
    basicFieldErrors.value = { age: msg };
    basicError.value = msg;
    return;
  }

  savingBasic.value = true;
  basicError.value = '';
  basicFieldErrors.value = {};
  basicFeedback.value = '';

  const payload = {
    age: parsedAge,
    gender: basicDraft.gender,
    ...(visibility.value.canSeeRealName ? { realName: basicDraft.realName.trim() } : {}),
    avatarKey: basicDraft.avatarKey,
  };

  try {
    const updated =
      props.role === 'parent'
        ? await updateParentStudent(props.studentId, payload)
        : props.role === 'monitor'
          ? await updateMonitorStudent(props.studentId, payload)
          : await updateAdminStudent(props.studentId, payload);
    drawer.value = { ...drawer.value, profile: updated };
    editingBasic.value = false;
    basicFeedback.value = t('students.basicSaved');
    releaseBasicAvatarObjectUrl();
    await refreshAvatarPreview();
    if (props.role === 'parent') {
      await profileStore.fetchProfiles().catch(() => null);
    }
    syncPageHeader();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      realName: t('students.fields.realName'),
      age: t('students.fields.age'),
      gender: t('students.fields.gender'),
    });
    basicFieldErrors.value = parsed.fieldErrors;
    basicError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingBasic.value = false;
  }
}

// Contact & ClassIn QR
async function refreshQrPreview(generation = loadGeneration): Promise<void> {
  const profile = drawer.value?.profile;
  const key = currentClassinQrKey.value;
  if (!profile || !key) {
    if (generation === loadGeneration) qrPreviewUrl.value = '';
    return;
  }
  try {
    const url = await fetchStudentClassinQrReadUrl(key, profile.id);
    if (generation !== loadGeneration) return;
    qrPreviewUrl.value = url;
  } catch {
    if (generation !== loadGeneration) return;
    qrPreviewUrl.value = '';
  }
}

async function openQrLightbox(): Promise<void> {
  const profile = drawer.value?.profile;
  const key = currentClassinQrKey.value;
  if (!profile || !key) return;
  qrLightboxError.value = '';
  qrLightboxVisible.value = true;
  if (qrPreviewUrl.value) return;
  qrLightboxLoading.value = true;
  try {
    qrPreviewUrl.value = await fetchStudentClassinQrReadUrl(key, profile.id);
  } catch (err) {
    qrLightboxError.value = err instanceof Error ? err.message : t('common.loadFailed');
  } finally {
    qrLightboxLoading.value = false;
  }
}

async function handleCopyContact(): Promise<void> {
  const text = resolvedContact.value;
  if (!text) return;
  const ok = await copyTextToClipboard(text);
  if (ok) {
    contactCopied.value = true;
    if (copyResetTimer) clearTimeout(copyResetTimer);
    copyResetTimer = setTimeout(() => {
      contactCopied.value = false;
    }, 2000);
  }
}

function startContactEdit(): void {
  if (!drawer.value || isArchived.value) return;
  contactError.value = '';
  contactFieldErrors.value = {};
  contactFeedback.value = '';
  contactDraft.contactInfo = resolvedContact.value;
  contactDraft.classinQrKey = currentClassinQrKey.value;
  editingContact.value = true;
}

function cancelContactEdit(): void {
  editingContact.value = false;
  contactError.value = '';
  contactFieldErrors.value = {};
}

async function handleSaveContact(): Promise<void> {
  if (!drawer.value || !props.studentId || isArchived.value || props.role === 'teacher') return;
  const contactErr = validateContactInfo(contactDraft.contactInfo);
  if (contactErr) {
    const msg =
      contactErr === 'required'
        ? t('common.fieldRequired', { field: t('students.fields.contactInfo') })
        : t('students.validation.contactInfoLength');
    contactFieldErrors.value = { contactInfo: msg };
    contactError.value = msg;
    return;
  }

  savingContact.value = true;
  contactError.value = '';
  contactFieldErrors.value = {};
  contactFeedback.value = '';
  const payload = {
    contactInfo: contactDraft.contactInfo.trim(),
    classinQrKey: contactDraft.classinQrKey,
  };

  try {
    const updated =
      props.role === 'parent'
        ? await updateParentStudent(props.studentId, payload)
        : props.role === 'monitor'
          ? await updateMonitorStudent(props.studentId, payload)
          : await updateAdminStudent(props.studentId, payload);
    drawer.value = { ...drawer.value, profile: updated };
    editingContact.value = false;
    contactFeedback.value = t('students.contactSaved');
    await refreshQrPreview();
  } catch (err) {
    const parsed = parseApiFormError(err, {
      contactInfo: t('students.fields.contactInfo'),
      classinQrKey: t('students.classinQr'),
    });
    contactFieldErrors.value = parsed.fieldErrors;
    contactError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    savingContact.value = false;
  }
}

// Courseware methods
function coursewareName(coursewareId: string): string {
  const meta = enrichedCoursewareMeta.value[coursewareId];
  const courseware = coursewareCatalog.value.find((item) => item.id === coursewareId);
  return resolveLocalizedCoursewareName(
    {
      coursewareNameZh: meta?.nameZh ?? courseware?.nameZh ?? null,
      coursewareNameEn: meta?.nameEn ?? courseware?.nameEn ?? null,
    },
    locale.value,
    t('students.courseware.unknownCourseware')
  );
}

function catalogCoursewareName(courseware: CoursewareDto): string {
  return resolveLocalizedCoursewareName(
    {
      coursewareNameZh: courseware.nameZh,
      coursewareNameEn: courseware.nameEn,
    },
    locale.value,
    t('students.courseware.unknownCourseware')
  );
}

function coursewareLevelName(levelId: string | null): string {
  if (!levelId) return '';
  const enriched = enrichedLevelMeta.value[levelId]?.nameEn?.trim();
  if (enriched) return enriched;
  return coursewareLevelNames.value[levelId]?.trim() ?? '';
}

function isCoursewareDisabled(item: LearningProgressDto): boolean {
  const catalogStatus = coursewareCatalog.value.find(
    (courseware) => courseware.id === item.coursewareId
  )?.status;
  return (
    item.coursewareStatus === 'DISABLED' ||
    enrichedCoursewareMeta.value[item.coursewareId]?.status === 'DISABLED' ||
    catalogStatus === 'DISABLED'
  );
}

function isLevelDisabled(item: LearningProgressDto): boolean {
  if (item.currentLevelStatus === 'DISABLED') return true;
  if (!item.currentLevelId) return false;
  return (
    enrichedLevelMeta.value[item.currentLevelId]?.status === 'DISABLED' ||
    coursewareLevelStatuses.value[item.currentLevelId] === 'DISABLED'
  );
}

function roleLabel(role: string | null): string {
  const normalized = role ? role.trim().toLowerCase() : '';
  const key = normalized ? `students.courseware.roleLabels.${normalized}` : '';
  return key && te(key) ? t(key) : t('students.courseware.roleLabels.other');
}

function formatRelativeTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const diffMs = Math.max(0, Date.now() - time);
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return t('students.courseware.time.justNow');
  if (minutes < 60) return t('students.courseware.time.minutesAgo', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('students.courseware.time.hoursAgo', { n: hours });
  const days = Math.floor(hours / 24);
  return t('students.courseware.time.daysAgo', { n: days });
}

function progressLastUpdatedText(item: LearningProgressDto): string {
  if (!item.lastUpdatedAt) return t('students.courseware.noUpdateRecord');
  return t('students.courseware.lastUpdatedText', {
    role: roleLabel(item.lastUpdatedByRole),
    time: formatRelativeTime(item.lastUpdatedAt),
  });
}

function progressTeacherText(item: LearningProgressDto): string {
  if (item.lastTeacherUpdatedAt) {
    return t('students.courseware.primaryTeacherUpdatedAt', {
      time: formatRelativeTime(item.lastTeacherUpdatedAt),
    });
  }
  if (item.primaryTeacherProfileId) {
    return t('students.courseware.primaryTeacherRecorded');
  }
  return '';
}

function resetCoursewareSheets(): void {
  configSheetVisible.value = false;
  configError.value = '';
  configAddFormVisible.value = false;
  configCoursewareId.value = '';
  configLevelId.value = '';
  configLevels.value = [];
  configLevelsLoading.value = false;
  configSaving.value = false;
  configLevelSeq += 1;
  removeConfirmVisible.value = false;
  removeTarget.value = null;
  removeConfirmError.value = '';
  removingProgress.value = false;
  progressSheetVisible.value = false;
  progressTarget.value = null;
  progressError.value = '';
  progressFieldErrors.value = {};
  progressSaving.value = false;
  progressLevels.value = [];
  progressLevelsLoading.value = false;
  progressLevelsError.value = '';
  progressLevelId.value = '';
  progressNoteDraft.value = '';
  levelConfirmVisible.value = false;
  progressLevelSeq += 1;
}

function toggleProcessNote(progressId: string): void {
  expandedProcessNotes.value = {
    ...expandedProcessNotes.value,
    [progressId]: !expandedProcessNotes.value[progressId],
  };
}

function resetCoursewareState(): void {
  learningProgress.value = [];
  coursewareCatalog.value = [];
  coursewareLevelNames.value = {};
  coursewareLevelStatuses.value = {};
  enrichedCoursewareMeta.value = {};
  enrichedLevelMeta.value = {};
  coursewareLoadFailed.value = false;
  coursewareLoading.value = false;
  expandedProcessNotes.value = {};
  resetCoursewareSheets();
}

async function openConfigSheet(): Promise<void> {
  if (!canEditCourseware.value) return;
  configError.value = '';
  configAddFormVisible.value = false;
  configCoursewareId.value = '';
  configLevelId.value = '';
  configLevels.value = [];
  configSheetVisible.value = true;
  const generation = loadGeneration;
  try {
    const catalog = await listCoursewares('ACTIVE');
    if (generation !== loadGeneration) return;
    coursewareCatalog.value = catalog;
  } catch {
    // Keep already-loaded catalog.
  }
}

function toggleAddCoursewareForm(): void {
  if (!canAddCourseware.value) return;
  configError.value = '';
  configAddFormVisible.value = !configAddFormVisible.value;
  if (!configAddFormVisible.value) {
    configCoursewareId.value = '';
    configLevelId.value = '';
    configLevels.value = [];
  }
}

async function handleAddCourseware(): Promise<void> {
  if (!drawer.value || !props.studentId || configSaving.value || !canEditCourseware.value) return;
  configError.value = '';
  if (activeLearningProgress.value.length >= 6) {
    configError.value = t('students.courseware.limitHint');
    return;
  }
  if (!configCoursewareId.value) {
    configError.value = t('students.courseware.selectCoursewarePlaceholder');
    return;
  }
  if (!availableCoursewares.value.some((courseware) => courseware.id === configCoursewareId.value)) {
    configError.value = t('errors.COURSEWARE_ALREADY_BOUND');
    return;
  }
  const requestedStudentId = props.studentId;
  const generation = loadGeneration;
  configSaving.value = true;
  try {
    await bindLearningProgress('STUDENT', requestedStudentId, {
      coursewareId: configCoursewareId.value,
      currentLevelId: configLevelId.value || null,
      processNote: '',
      sortOrder: activeLearningProgress.value.length,
    });
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    configAddFormVisible.value = false;
    configCoursewareId.value = '';
    configLevelId.value = '';
    configLevels.value = [];
    await loadCoursewareSection(requestedStudentId, generation);
  } catch (err) {
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    const parsed = parseApiFormError(err);
    configError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    if (isCurrentLoad(generation, requestedStudentId)) {
      configSaving.value = false;
    }
  }
}

function requestRemoveProgress(item: LearningProgressDto): void {
  if (!canEditCourseware.value) return;
  configError.value = '';
  if (props.role === 'parent') {
    removeTarget.value = item;
    removeConfirmError.value = '';
    removeConfirmVisible.value = true;
    return;
  }
  void removeProgressDirect(item);
}

async function executeRemoveProgress(item: LearningProgressDto): Promise<string | null> {
  const requestedStudentId = props.studentId;
  const generation = loadGeneration;
  try {
    await removeLearningProgress(item.id);
    if (!isCurrentLoad(generation, requestedStudentId)) return null;
    await loadCoursewareSection(requestedStudentId, generation);
    return null;
  } catch (err) {
    if (!isCurrentLoad(generation, requestedStudentId)) return null;
    const parsed = parseApiFormError(err);
    return parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  }
}

async function removeProgressDirect(item: LearningProgressDto): Promise<void> {
  if (removingProgress.value) return;
  removingProgress.value = true;
  configError.value = '';
  const error = await executeRemoveProgress(item);
  removingProgress.value = false;
  if (error) configError.value = error;
}

function cancelRemoveConfirm(): void {
  removeConfirmVisible.value = false;
  removeTarget.value = null;
  removeConfirmError.value = '';
}

async function confirmRemoveProgress(): Promise<void> {
  if (!removeTarget.value || removingProgress.value) return;
  const item = removeTarget.value;
  removingProgress.value = true;
  removeConfirmError.value = '';
  const error = await executeRemoveProgress(item);
  removingProgress.value = false;
  if (error) {
    removeConfirmError.value = error;
    return;
  }
  if (removeTarget.value?.id === item.id) {
    removeConfirmVisible.value = false;
    removeTarget.value = null;
  }
}

async function openProgressSheet(item: LearningProgressDto): Promise<void> {
  if (!canEditCourseware.value) return;
  progressTarget.value = item;
  progressLevelId.value = item.currentLevelId ?? '';
  progressNoteDraft.value = item.processNote ?? '';
  progressError.value = '';
  progressFieldErrors.value = {};
  progressLevels.value = [];
  progressLevelsError.value = '';
  progressSheetVisible.value = true;
  await loadProgressLevels(item);
}

async function loadProgressLevels(item: LearningProgressDto): Promise<void> {
  const seq = ++progressLevelSeq;
  progressLevelsLoading.value = true;
  progressLevelsError.value = '';
  try {
    const levels = await listCoursewareLevels(item.coursewareId, true);
    if (seq !== progressLevelSeq || progressTarget.value?.id !== item.id) return;
    progressLevels.value = levels;
  } catch (err) {
    if (seq !== progressLevelSeq || progressTarget.value?.id !== item.id) return;
    progressLevels.value = [];
    const parsed = parseApiFormError(err);
    progressLevelsError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    if (seq === progressLevelSeq) progressLevelsLoading.value = false;
  }
}

function closeProgressSheet(): void {
  progressSheetVisible.value = false;
  progressTarget.value = null;
  levelConfirmVisible.value = false;
  progressError.value = '';
  progressFieldErrors.value = {};
  progressLevels.value = [];
  progressLevelsError.value = '';
  progressLevelsLoading.value = false;
  progressLevelSeq += 1;
}

function requestSaveProgress(): void {
  if (!progressTarget.value || !canEditCourseware.value) return;
  progressError.value = '';
  progressFieldErrors.value = {};
  if (progressNoteDraft.value.length > 3000) {
    const msg = t('students.courseware.progressNoteMaxLength');
    progressFieldErrors.value = { processNote: msg };
    progressError.value = msg;
    return;
  }
  const item = progressTarget.value;
  const nextLevelId = progressLevelId.value || null;
  const levelChanged = nextLevelId !== (item.currentLevelId ?? null);
  if (props.role === 'parent' && levelChanged) {
    levelConfirmVisible.value = true;
    return;
  }
  void submitProgressUpdate();
}

async function submitProgressUpdate(): Promise<void> {
  const item = progressTarget.value;
  if (!item || !props.studentId || progressSaving.value || !canEditCourseware.value) return;
  if (progressNoteDraft.value.length > 3000) {
    levelConfirmVisible.value = false;
    const msg = t('students.courseware.progressNoteMaxLength');
    progressFieldErrors.value = { processNote: msg };
    progressError.value = msg;
    return;
  }
  const requestedStudentId = props.studentId;
  const generation = loadGeneration;
  progressSaving.value = true;
  progressError.value = '';
  progressFieldErrors.value = {};
  try {
    await updateLearningProgress(item.id, {
      currentLevelId: progressLevelId.value || null,
      processNote: progressNoteDraft.value,
      version: item.version,
    });
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    levelConfirmVisible.value = false;
    progressSheetVisible.value = false;
    progressTarget.value = null;
    progressLevelSeq += 1;
    await loadCoursewareSection(requestedStudentId, generation);
  } catch (err) {
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    levelConfirmVisible.value = false;
    if (extractApiErrorCode(err) === 'STALE_DATA_CONFLICT') {
      progressError.value = t('errors.STALE_DATA_CONFLICT');
      await loadCoursewareSection(requestedStudentId, generation);
      const refreshed = learningProgress.value.find((row) => row.id === item.id);
      if (
        isCurrentLoad(generation, requestedStudentId) &&
        refreshed &&
        progressTarget.value?.id === item.id
      ) {
        progressTarget.value = refreshed;
      }
      return;
    }
    const parsed = parseApiFormError(err, {
      processNote: t('students.courseware.progressNoteFieldLabel'),
    });
    progressError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    if (isCurrentLoad(generation, requestedStudentId)) {
      progressSaving.value = false;
    }
  }
}

async function loadCoursewareSection(studentId: string, generation = loadGeneration): Promise<void> {
  if (!isCurrentLoad(generation, studentId)) return;
  coursewareLoading.value = true;
  coursewareLoadFailed.value = false;
  expandedProcessNotes.value = {};
  try {
    const [progress, catalog] = await Promise.all([
      listLearningProgress('STUDENT', studentId),
      listCoursewares('ACTIVE'),
    ]);
    if (!isCurrentLoad(generation, studentId)) return;
    learningProgress.value = progress.filter((item) => item.status !== 'REMOVED').slice(0, 6);
    coursewareCatalog.value = catalog;

    const cwMetaMap: Record<string, EnrichedCoursewareMeta> = {};
    const levelMetaMap: Record<string, EnrichedLevelMeta> = {};
    for (const item of learningProgress.value) {
      if (
        !cwMetaMap[item.coursewareId] ||
        (!cwMetaMap[item.coursewareId].nameEn && item.coursewareNameEn)
      ) {
        cwMetaMap[item.coursewareId] = {
          nameZh: item.coursewareNameZh ?? null,
          nameEn: item.coursewareNameEn ?? null,
          status: item.coursewareStatus ?? null,
        };
      }
      if (item.currentLevelId) {
        levelMetaMap[item.currentLevelId] = {
          nameEn: item.currentLevelNameEn ?? null,
          status: item.currentLevelStatus ?? null,
        };
      }
    }
    enrichedCoursewareMeta.value = cwMetaMap;
    enrichedLevelMeta.value = levelMetaMap;

    const boundCoursewareIds = Array.from(
      new Set(learningProgress.value.map((item) => item.coursewareId))
    ).slice(0, 6);
    if (boundCoursewareIds.length === 0) {
      coursewareLevelNames.value = {};
      coursewareLevelStatuses.value = {};
      return;
    }

    const levelLists = await Promise.all(
      boundCoursewareIds.map((coursewareId) =>
        listCoursewareLevels(coursewareId, false).catch(() => [])
      )
    );
    if (!isCurrentLoad(generation, studentId)) return;
    const levelNameMap: Record<string, string> = {};
    const levelStatusMap: Record<string, CoursewareStatus> = {};
    for (const levels of levelLists) {
      for (const level of levels) {
        levelNameMap[level.id] = level.nameEn;
        levelStatusMap[level.id] = level.status;
      }
    }
    coursewareLevelNames.value = levelNameMap;
    coursewareLevelStatuses.value = levelStatusMap;
  } catch {
    if (!isCurrentLoad(generation, studentId)) return;
    learningProgress.value = [];
    coursewareCatalog.value = [];
    coursewareLevelNames.value = {};
    coursewareLevelStatuses.value = {};
    enrichedCoursewareMeta.value = {};
    enrichedLevelMeta.value = {};
    coursewareLoadFailed.value = true;
  } finally {
    if (isCurrentLoad(generation, studentId)) coursewareLoading.value = false;
  }
}

// Student note methods
function startNoteEdit(): void {
  if (!drawer.value || isArchived.value) return;
  noteError.value = '';
  noteConflict.value = false;
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  noteDraft.value = drawer.value.profile.studentNote ?? '';
  editingNote.value = true;
}

function cancelNoteEdit(): void {
  editingNote.value = false;
  noteExpanded.value = false;
  noteError.value = '';
  noteConflict.value = false;
  noteFieldErrors.value = {};
  noteDraft.value = drawer.value?.profile.studentNote ?? '';
}

async function refreshAfterNoteConflict(): Promise<void> {
  noteError.value = '';
  noteConflict.value = false;
  editingNote.value = false;
  await loadDetail();
}

async function handleSaveNote(): Promise<void> {
  if (!drawer.value || !props.studentId || isArchived.value || savingNote.value) return;
  const requestedStudentId = props.studentId;
  const generation = loadGeneration;
  if (noteDraft.value.length > 3000) {
    const msg = t('students.validation.noteMaxLength');
    noteFieldErrors.value = { studentNote: msg };
    noteError.value = msg;
    return;
  }
  savingNote.value = true;
  noteError.value = '';
  noteConflict.value = false;
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  try {
    const updated = await updateStudentNote(
      props.role,
      requestedStudentId,
      noteDraft.value,
      drawer.value.profile.noteVersion
    );
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    drawer.value = { ...drawer.value, profile: updated };
    editingNote.value = false;
    noteExpanded.value = false;
    noteDraft.value = savedNote.value;
    noteFeedback.value = t('students.noteSaved');
  } catch (err) {
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    if (extractApiErrorCode(err) === 'STALE_DATA_CONFLICT') {
      noteConflict.value = true;
      noteError.value = t('students.noteConflictRefresh');
      return;
    }
    const parsed = parseApiFormError(err, {
      studentNote: t('students.studentNote'),
      note: t('students.studentNote'),
    });
    noteFieldErrors.value = parsed.fieldErrors;
    noteError.value = parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
  } finally {
    if (isCurrentLoad(generation, requestedStudentId)) savingNote.value = false;
  }
}

// Controlled canonical nickname edit modal
function clearNicknameDebounce(): void {
  if (nicknameDebounceTimer) {
    clearTimeout(nicknameDebounceTimer);
    nicknameDebounceTimer = null;
  }
}

function openNicknameModal(): void {
  if (!drawer.value || !canEditCanonicalNickname.value) return;
  clearNicknameDebounce();
  nicknameCheckSeq += 1;
  nicknameDraft.value = drawer.value.profile.nickname;
  nicknameModalError.value = '';
  nicknameFieldError.value = '';
  nicknameSuggestions.value = [];
  nicknameCheckState.value = 'unchanged';
  nicknameModalVisible.value = true;
}

async function runNicknameAvailabilityCheck(rawValue: string): Promise<void> {
  if (!drawer.value || !nicknameModalVisible.value) return;
  const trimmed = rawValue.trim();
  const seq = ++nicknameCheckSeq;
  nicknameModalError.value = '';
  nicknameSuggestions.value = [];

  if (!trimmed) {
    nicknameFieldError.value = '';
    nicknameCheckState.value = 'idle';
    return;
  }
  if (trimmed === drawer.value.profile.nickname) {
    nicknameFieldError.value = '';
    nicknameCheckState.value = 'unchanged';
    return;
  }
  if (!CANONICAL_NICKNAME_REGEX.test(trimmed)) {
    nicknameFieldError.value = t('students.nicknameEdit.invalidFormat');
    nicknameCheckState.value = 'invalid';
    return;
  }

  nicknameFieldError.value = '';
  nicknameCheckState.value = 'checking';
  try {
    const res = await checkNicknameAvailability(trimmed, drawer.value.profile.id);
    if (seq !== nicknameCheckSeq || !nicknameModalVisible.value) return;
    if (res.available) {
      nicknameCheckState.value = 'available';
      nicknameSuggestions.value = [];
      nicknameFieldError.value = '';
    } else {
      nicknameCheckState.value = 'taken';
      nicknameSuggestions.value = (res.suggestions ?? []).slice(0, 3);
      nicknameFieldError.value = '';
    }
  } catch (err) {
    if (seq !== nicknameCheckSeq || !nicknameModalVisible.value) return;
    nicknameCheckState.value = 'idle';
    const parsed = parseApiFormError(err);
    nicknameModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  }
}

function selectNicknameSuggestion(suggestion: string): void {
  clearNicknameDebounce();
  nicknameDraft.value = suggestion;
  void runNicknameAvailabilityCheck(suggestion);
}

async function handleSaveNickname(): Promise<void> {
  if (!drawer.value || !canEditCanonicalNickname.value || savingNickname.value) return;
  if (props.role !== 'monitor' && props.role !== 'admin') return;
  const trimmed = nicknameDraft.value.trim();
  if (trimmed === drawer.value.profile.nickname) {
    nicknameModalVisible.value = false;
    return;
  }
  if (!CANONICAL_NICKNAME_REGEX.test(trimmed)) {
    nicknameFieldError.value = t('students.nicknameEdit.invalidFormat');
    nicknameCheckState.value = 'invalid';
    return;
  }
  if (nicknameCheckState.value === 'taken' || nicknameCheckState.value === 'checking') {
    return;
  }

  savingNickname.value = true;
  nicknameModalError.value = '';
  nicknameFieldError.value = '';
  const profileId = drawer.value.profile.id;
  const profileAccountId =
    'accountId' in drawer.value.profile ? drawer.value.profile.accountId : null;
  try {
    await updateStaffStudentNickname(props.role, profileId, trimmed);
    nicknameModalVisible.value = false;
    await loadDetail();
    basicFeedback.value = t('students.nicknameEdit.saved');
    if (props.role === 'monitor' && profileAccountId && profileAccountId === authStore.userInfo?.id) {
      await authStore.fetchDreamContext().catch(() => null);
    }
  } catch (err) {
    const parsed = parseApiFormError(err, {
      nickname: 'nickname',
    });
    nicknameModalError.value =
      parsed.summary || (err instanceof Error ? err.message : t('common.saveFailed'));
    nicknameFieldError.value =
      parsed.fieldErrors.nickname ||
      (parsed.code === 'NICKNAME_ALREADY_EXISTS' || parsed.code === 'INVALID_CANONICAL_NICKNAME'
        ? parsed.summary
        : '');
  } finally {
    savingNickname.value = false;
  }
}

watch(
  () => nicknameDraft.value,
  (nextValue) => {
    if (!nicknameModalVisible.value || !drawer.value) return;
    clearNicknameDebounce();
    const trimmed = nextValue.trim();
    if (!trimmed) {
      nicknameCheckSeq += 1;
      nicknameFieldError.value = '';
      nicknameSuggestions.value = [];
      nicknameCheckState.value = 'idle';
      return;
    }
    if (trimmed === drawer.value.profile.nickname) {
      nicknameCheckSeq += 1;
      nicknameFieldError.value = '';
      nicknameSuggestions.value = [];
      nicknameCheckState.value = 'unchanged';
      return;
    }
    if (!CANONICAL_NICKNAME_REGEX.test(trimmed)) {
      nicknameCheckSeq += 1;
      nicknameFieldError.value = t('students.nicknameEdit.invalidFormat');
      nicknameSuggestions.value = [];
      nicknameCheckState.value = 'invalid';
      return;
    }
    nicknameFieldError.value = '';
    nicknameCheckState.value = 'checking';
    nicknameDebounceTimer = setTimeout(() => {
      void runNicknameAvailabilityCheck(trimmed);
    }, 300);
  }
);

// Lifecycle actions
function openClaimEmailModal(): void {
  claimEmailDraft.value = '';
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  claimEmailModalVisible.value = true;
}

async function submitClaimByEmail(): Promise<void> {
  if ((props.role !== 'monitor' && props.role !== 'admin') || savingClaimEmail.value) return;
  const email = claimEmailDraft.value.trim();
  if (!email) {
    const msg = t('common.fieldRequired', { field: t('students.fields.parentEmail') });
    claimEmailFieldErrors.value = { email: msg };
    claimEmailModalError.value = msg;
    return;
  }
  savingClaimEmail.value = true;
  claimEmailModalError.value = '';
  claimEmailFieldErrors.value = {};
  try {
    await claimByEmail(props.role, props.studentId, email);
    claimEmailModalVisible.value = false;
    await loadDetail();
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

function openConfirmAction(action: ConfirmActionType): void {
  confirmAction.value = action;
  confirmModalError.value = '';
  archiveBlockedDetails.value = null;
  confirmModalVisible.value = true;
}

function isArchiveBlockedDetails(value: unknown): value is ArchiveBlockedDetails {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return ARCHIVE_BLOCKED_ITEM_KEYS.every((key) => typeof record[key] === 'number');
}

async function executeConfirmAction(): Promise<void> {
  if (!drawer.value || executingConfirm.value) return;
  const action = confirmAction.value;
  executingConfirm.value = true;
  confirmModalError.value = '';
  archiveBlockedDetails.value = null;
  try {
    if (action === 'archive') {
      if (props.role === 'teacher') return;
      await archiveStudent(props.role, props.studentId);
    } else if (action === 'reactivate') {
      if (props.role === 'teacher') return;
      await reactivateStudent(props.role, props.studentId);
    } else if (props.role === 'parent') {
      await deleteParentStudent(props.studentId);
    } else if (props.role === 'monitor' || props.role === 'admin') {
      await deleteStaffStudent(props.role, props.studentId);
    } else {
      return;
    }
    confirmModalVisible.value = false;
    archiveBlockedDetails.value = null;
    if (props.role === 'parent') {
      await profileStore.fetchProfiles().catch(() => null);
      await authStore.fetchDreamContext().catch(() => null);
    }
    if (action === 'delete') {
      void router.replace(`/${props.role}/students`);
      return;
    }
    await loadDetail();
  } catch (err) {
    if (action === 'archive' && extractApiErrorCode(err) === 'ARCHIVE_BLOCKED_ACTIVE_ASSETS') {
      const details = (err as { response?: { data?: { details?: unknown } } }).response?.data
        ?.details;
      if (isArchiveBlockedDetails(details)) {
        archiveBlockedDetails.value = details;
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

// Bootstrap
async function loadDetail(): Promise<void> {
  if (!props.studentId) return;
  const requestedStudentId = props.studentId;
  const generation = ++loadGeneration;
  loading.value = true;
  pageError.value = '';
  basicError.value = '';
  basicFieldErrors.value = {};
  basicFeedback.value = '';
  editingBasic.value = false;
  contactError.value = '';
  contactFieldErrors.value = {};
  contactFeedback.value = '';
  editingContact.value = false;
  noteError.value = '';
  noteConflict.value = false;
  noteFieldErrors.value = {};
  noteFeedback.value = '';
  editingNote.value = false;
  noteExpanded.value = false;
  resetCoursewareState();
  avatarPreviewUrl.value = '';
  qrPreviewUrl.value = '';
  releaseBasicAvatarObjectUrl();
  try {
    const data = await getStudentDrawer(props.role, requestedStudentId);
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    drawer.value = data;
    noteDraft.value = data.profile.studentNote ?? '';
    syncPageHeader();
    void loadCoursewareSection(requestedStudentId, generation);
    await Promise.all([refreshAvatarPreview(generation), refreshQrPreview(generation)]);
  } catch (err) {
    if (!isCurrentLoad(generation, requestedStudentId)) return;
    const parsed = parseApiFormError(err);
    pageError.value = parsed.summary || (err instanceof Error ? err.message : t('common.loadFailed'));
  } finally {
    if (generation === loadGeneration) loading.value = false;
  }
}

watch(
  () => configCoursewareId.value,
  async (coursewareId) => {
    const seq = ++configLevelSeq;
    configLevelId.value = '';
    configLevels.value = [];
    configLevelsLoading.value = false;
    if (!coursewareId) return;
    configLevelsLoading.value = true;
    try {
      const levels = await listCoursewareLevels(coursewareId, true);
      if (seq !== configLevelSeq) return;
      configLevels.value = levels;
    } catch {
      if (seq !== configLevelSeq) return;
      configLevels.value = [];
    } finally {
      if (seq === configLevelSeq) configLevelsLoading.value = false;
    }
  }
);

watch(
  () => [props.studentId, props.role] as const,
  () => {
    syncPageHeader();
    void loadDetail();
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  pageHeaderStore.reset();
  releaseBasicAvatarObjectUrl();
  if (copyResetTimer) clearTimeout(copyResetTimer);
  clearNicknameDebounce();
});
</script>

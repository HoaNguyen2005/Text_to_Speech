<script setup>
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import UiIcon from '@/components/UiIcon.vue';
import StudioBanner from '@/components/StudioBanner.vue';
import { getLocaleTag } from '@/composables/useLocale';
import { confirmAction, useFeedback, notify } from '@/composables/useNotifications';
import BookAttribution from '@/components/BookAttribution.vue';
import BookDraftEditor from '@/components/BookDraftEditor.vue';
import SpeechRateControl from '@/components/SpeechRateControl.vue';
import VoicePicker from '@/components/VoicePicker.vue';
import VoiceOrbAvatar from '@/components/VoiceOrbAvatar.vue';
import AudioDownload from '@/components/AudioDownload.vue';
import SubtitleDownload from '@/components/SubtitleDownload.vue';
import SummaryDownload from '@/components/SummaryDownload.vue';
import api from '@/services/api';
import {useAccountTier} from '@/composables/useAccountTier';
import AccountUsage from '@/components/AccountUsage.vue';
const {limits,refreshTier,openUpgrade}=useAccountTier();
import * as mammoth from 'mammoth';
import pdfjsLib from '@/services/pdf';

const maxChars = computed(()=>limits.value.bookChars);
const fileInput = ref(null);
const sourceName = ref('');
const bookTitle = ref('');
const bookAuthor = ref('');
const sourceCitation = ref('');
const fullText = ref('');
const targetMinutes = ref(10);
const ratePercent = ref(0);
const durationInput = ref(null), sourceInput = ref(null), sourceDurationIssue = ref(null);
const validDuration = computed(() => Number.isInteger(targetMinutes.value) && targetMinutes.value >= 1 && targetMinutes.value <= limits.value.bookMinutes);
const providerLocked = ref(false);
const dragging = ref(false);
const selectedVoiceId = ref('');
const voiceChoices = ref({ standard: [], clone: [] });
const loadingVoices = ref(false);
const voiceError = useFeedback('error');
const availableVoices = computed(() => voiceChoices.value.voices || []);
const chosenVoice = computed(() => availableVoices.value.find((voice) => voice.choice_id === selectedVoiceId.value));
const voiceTierClass = voice => (voice?.class === 'gold' || voice?.class === 'diamond') ? voice.class : '';
const selectedVoiceTier = computed(() => voiceTierClass(selectedJob.value?.selected_voice || chosenVoice.value));
const voiceMode=computed(()=>chosenVoice.value?.voice_mode||'standard');
const readingFile = ref(false);
const submitting = ref(false);
const creating = ref(false);
const sourcePanel = ref(null);
const statusMessage = useFeedback('success');
const errorMessage = useFeedback('error');
const fileError = useFeedback('error');
const fileStatus = ref('');
watch([readingFile, fileStatus], ([isReading, message]) => {
  if (!isReading && message) notify(message, { kind: 'success', key: 'book-file-read' });
});
const connectionMessage = useFeedback('error', { key: 'book-connection', action: { label: 'Kết nối lại', run: () => poll() } });
const jobs = ref([]);
const selectedJob = ref(null);
const workerOnline = ref(null);
const draftEditor = ref(null);
const isWorkspaceOpen = computed(() => Boolean(selectedJob.value) || creating.value);
const navigationLocked = computed(() => readingFile.value || submitting.value || Boolean(draftEditor.value?.working));
watch([fullText, targetMinutes, selectedVoiceId, () => draftEditor.value?.ratePercent ?? ratePercent.value], () => { sourceDurationIssue.value = null; });
async function focusDuration() {
  await nextTick();
  durationInput.value?.scrollIntoView({ behavior:'smooth', block:'center' });
  durationInput.value?.focus();
  durationInput.value?.select();
}
async function focusSource() {
  await nextTick();
  sourceInput.value?.scrollIntoView({ behavior:'smooth', block:'center' });
  sourceInput.value?.focus();
}
function useSuggestedDuration() {
  const minutes = sourceDurationIssue.value?.max_minutes;
  if (Number.isInteger(minutes) && minutes >= 1 && minutes <= limits.value.bookMinutes) targetMinutes.value = minutes;
  focusDuration();
}
function handleDraftDurationIssue(issue) {
  sourceDurationIssue.value = issue;
}
async function startNewSummary(minutes = 10) {
  if (navigationLocked.value) return;
  if (draftEditor.value?.dirty && !await confirmAction('Bạn có chỉnh sửa chưa lưu. Chuyển yêu cầu sẽ bỏ các chỉnh sửa này.', { title:'Bỏ chỉnh sửa chưa lưu?', confirmLabel:'Bỏ chỉnh sửa', danger:true })) return;
  if (disposed || navigationLocked.value) return;
  ++selectionVersion;
  selectedJob.value = null;
  sourceName.value = ''; bookTitle.value = ''; bookAuthor.value = ''; sourceCitation.value = ''; fullText.value = '';
  targetMinutes.value = Number.isInteger(minutes) && minutes >= 1 && minutes <= limits.value.bookMinutes ? minutes : 10;
  ratePercent.value = 0; selectedVoiceId.value = '';
  requestId = null; requestSignature = null;
  sourceDurationIssue.value = null; fileStatus.value = ''; fileError.value = ''; errorMessage.value = ''; statusMessage.value = '';
  await nextTick();
  sourcePanel.value?.scrollIntoView({behavior:'smooth',block:'start'});
}
let pollTimer;
let clockTimer;
const clockNow = ref(Date.now());
let disposed = false;
let selectionVersion = 0;
let requestId;
let requestSignature;
let polling = false;
const removedIds = new Set();
const busy = computed(() => readingFile.value || submitting.value);
const active = (job) => ['queued', 'processing'].includes(job?.status);
const statuses = { queued: 'Đang chờ', processing: 'Đang xử lý', review: 'Chờ duyệt nội dung', completed: 'Hoàn thành', failed: 'Cần thử lại', cancelled: 'Đã hủy' };
const statusLabel = job => job.status === 'queued' && job.next_attempt_at ? 'Chờ Gemini thử lại' : statuses[job.status];
const retrySeconds = computed(() => Math.max(0, Math.ceil((new Date(selectedJob.value?.next_attempt_at).getTime() - clockNow.value) / 1000)) || 0);
const steps = [
  { phases: ['analysis'], label: 'Phân tích nguồn' },
  { phases: ['outline', 'calibration'], label: 'Dàn ý & giọng đọc' },
  { phases: ['script', 'verification', 'review'], label: 'Viết & duyệt nội dung' },
  { phases: ['preview'], label: 'Nghe thử' },
  { phases: ['audio'], label: 'Tạo từng đoạn âm thanh' },
  { phases: ['merge', 'publishing', 'completed'], label: 'Ghép & lưu kết quả' },
];
const phaseIndex = computed(() => steps.findIndex((step) => step.phases.includes(selectedJob.value?.progress?.phase === 'retry_wait' ? selectedJob.value?.retry_state?.resume_phase : selectedJob.value?.progress?.phase)));
const formatDuration = (seconds) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
const formatDate = (value) => new Date(value).toLocaleString(getLocaleTag(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

async function fetchVoiceChoices() {
  if (loadingVoices.value) return;
  loadingVoices.value = true;
  voiceError.value = '';
  try {
    const { data } = await api.get('/api/book-jobs/voices', { params:{provider:'vieneu'}, timeout: 20000 });
    if (disposed) return;
    providerLocked.value = Boolean(data.provider_locked);
    voiceChoices.value = data;
    if (!chosenVoice.value || chosenVoice.value.usable === false) selectedVoiceId.value = '';
    if (providerLocked.value) voiceError.value = 'Quản trị viên đang tạm khóa VieNeu-TTS. Vui lòng thử lại sau.';
  } catch (error) {
    voiceError.value = error.response?.data?.error || 'Chưa tải được danh sách giọng. Hãy thử tải lại.';
  } finally { loadingVoices.value = false; }
}

async function readSourceFile(file) {
  if (!file || busy.value || isWorkspaceOpen.value) return;
  errorMessage.value = '';
  fileError.value = '';
  fileStatus.value = '';
  if (file.size > 30 * 1024 * 1024) { fileError.value = { key: '{0} vượt 30 MB. Hãy chia thành các tập nhỏ hơn.', params: [file.name] }; return; }
  readingFile.value = true;
  fileStatus.value = { key: 'Đang đọc {0}…', params: [file.name] };
  try {
    let text;
    const extension = file.name.split('.').pop().toLowerCase();
    if (extension === 'docx') text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
    else if (extension === 'pdf') {
      const loadingTask = pdfjsLib.getDocument({ data: await file.arrayBuffer() });
      try {
        const pdf = await loadingTask.promise;
        if (pdf.numPages > 1000) throw new Error('PDF vượt 1.000 trang. Hãy chia thành các tập trước khi tải lên.');
        const pages = [];
        let total = 0;
        for (let i = 1; i <= pdf.numPages; i++) {
          if (disposed) return;
          fileStatus.value = { key: 'Đọc {0} · trang {1}/{2}', params: [file.name, i, pdf.numPages] };
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          const pageText = content.items.map((item) => item.str + (item.hasEOL ? '\n' : ' ')).join('');
          total += pageText.length + 2;
          if (total > maxChars.value) throw new Error('Tài liệu vượt giới hạn ký tự của gói. Hãy chia thành các tập hoặc nâng cấp.');
          pages.push(pageText);
          page.cleanup();
        }
        text = pages.join('\n\n');
      } finally {
        // PDF.js 6 exposes destroy() on the loading task, not PDFDocumentProxy.
        // Cleanup must not discard extracted text or hide the original read error.
        await loadingTask.destroy().catch(() => {
          console.warn('[PDF] Chưa dọn xong tài nguyên đọc tài liệu.');
        });
      }
    } else if (extension === 'txt' || extension === 'md') text = await file.text();
    else throw new Error('Chỉ hỗ trợ TXT, MD, DOCX và PDF.');
    if (text.length > maxChars.value) throw new Error('Tài liệu vượt giới hạn ký tự của gói. Hãy chia thành các tập hoặc nâng cấp.');
    if (text.trim().length < 500) throw new Error('Tài liệu có quá ít văn bản. Với PDF scan, hãy chuyển thành văn bản bằng OCR trước.');
    if (sourceName.value) {
      bookTitle.value = '';
      bookAuthor.value = '';
      sourceCitation.value = '';
    }
    if (!bookTitle.value.trim()) bookTitle.value = file.name.replace(/\.[^.]+$/, '').slice(0, 200);
    fullText.value = text;
    sourceName.value = file.name;
    fileStatus.value = { key: 'Đã đọc {0} · {1} ký tự. Nội dung nằm trong ô bên dưới.', params: [file.name, text.length] };
  } catch (error) {
    let reason = error.message || 'Không đọc được tài liệu. Hãy thử xuất lại file thành TXT hoặc DOCX.';
    if (error.name === 'PasswordException') reason = 'PDF được bảo vệ bằng mật khẩu. Hãy mở khóa hoặc xuất một bản không có mật khẩu trước.';
    if (error.name === 'InvalidPDFException') reason = 'File PDF không hợp lệ hoặc bị hỏng. Hãy mở file trên máy và xuất lại thành PDF hoặc TXT.';
    fileError.value = { key: 'Không đọc được {0}: {1}{2}', params: [file.name, { key: reason }, { key: fullText.value ? ' Nội dung trước đó vẫn được giữ nguyên.' : '' }] };
    fileStatus.value = '';
  } finally { readingFile.value = false; }
}

async function handleFileUpload(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  await readSourceFile(file);
}

async function handleFileDrop(event) {
  dragging.value = false;
  if (busy.value || isWorkspaceOpen.value) return;
  const file = event.dataTransfer?.files?.[0];
  if (file) await readSourceFile(file);
}

async function selectJob(job) {
  if (removedIds.has(job._id)) return;
  if (job._id !== selectedJob.value?._id && draftEditor.value?.dirty && !await confirmAction('Bạn có chỉnh sửa chưa lưu. Chuyển yêu cầu sẽ bỏ các chỉnh sửa này.', { title: 'Bỏ chỉnh sửa chưa lưu?', confirmLabel: 'Bỏ chỉnh sửa', danger: true })) return;
  if (disposed || removedIds.has(job._id)) return;
  const version = ++selectionVersion;
  selectedJob.value = job;
  try {
    const response = await api.get(`/api/book-jobs/${job._id}`, { timeout: 20000 });
    if (!disposed && version === selectionVersion && !removedIds.has(job._id)) selectedJob.value = response.data;
  } catch (error) {
    if (disposed || version !== selectionVersion || removedIds.has(job._id)) return;
    if (error.response?.status === 404) {
      removedIds.add(job._id); jobs.value = jobs.value.filter((item) => item._id !== job._id);
      selectedJob.value = null; ++selectionVersion;
    } else connectionMessage.value = error.response?.data?.error || 'Chưa tải được chi tiết yêu cầu.';
  }
}
async function refreshJobs() {
  const version = selectionVersion;
  const response = await api.get('/api/book-jobs', { timeout: 20000 });
  if (disposed) return;
  jobs.value = response.data.jobs.filter((job) => !removedIds.has(job._id));
  workerOnline.value = response.data.worker_online;
  connectionMessage.value = '';
  // Poll updates the list but never leaves the new-summary form on its own.
  if (!selectedJob.value || version !== selectionVersion) return;
  if (active(selectedJob.value) || !jobs.value.some((job) => job._id === selectedJob.value._id)) {
    const fresh = jobs.value.find((job) => job._id === selectedJob.value._id);
    if (fresh && !['completed', 'review'].includes(fresh.status)) selectedJob.value = fresh;
    else await selectJob(fresh || selectedJob.value);
  } else if (selectedJob.value.status==='review' && selectedJob.value.draft?.preview_request?.status==='processing') {
    const id=selectedJob.value._id,version=selectionVersion;
    const {data}=await api.get(`/api/book-jobs/${id}`,{timeout:20000});
    if(!disposed && version===selectionVersion && selectedJob.value?._id===id && !removedIds.has(id))selectedJob.value=data;
  }
}
async function poll() {
  if (disposed || polling) return;
  clearTimeout(pollTimer);
  polling = true;
  try { await refreshJobs(); }
  catch (error) {
    connectionMessage.value = error.response?.data?.error || 'Mất kết nối. Tiến độ đã lưu; yêu cầu vẫn xử lý khi worker hoạt động.';
    if ([401, 403].includes(error.response?.status)) return;
  } finally { polling = false; }
  const working = jobs.value.some(job => ['queued', 'processing'].includes(job.status))
    || selectedJob.value?.draft?.preview_request?.status === 'processing';
  if (!disposed) pollTimer = setTimeout(poll, document.hidden ? 60000 : working ? 5000 : 30000);
}
async function processBook() {
  if (disposed || busy.value || isWorkspaceOpen.value) return;
  if (!validDuration.value) {
    errorMessage.value = 'Thời lượng phải nằm trong giới hạn của gói hiện tại.'; return;
  }
  if (!chosenVoice.value || chosenVoice.value.usable === false || loadingVoices.value || voiceError.value) {
    errorMessage.value = 'Vui lòng tải danh sách và chọn giọng đọc cụ thể trước khi tạo sách nói.'; return;
  }
  if (!bookTitle.value.trim()) {
    errorMessage.value = 'Vui lòng nhập tên sách hoặc tài liệu để ghi nguồn cho bản tóm tắt.'; return;
  }
  if (fullText.value.trim().length < 500 || fullText.value.length > maxChars.value) {
    errorMessage.value = 'Nội dung phải có ít nhất 500 ký tự và nằm trong giới hạn gói.'; return;
  }
  submitting.value = true;
  creating.value = true;
  errorMessage.value = '';
  // A network retry of the same submission reuses the id; a successful new request gets a new id.
  const metadata = { title: bookTitle.value.trim(), author: bookAuthor.value.trim(), source: sourceCitation.value.trim() };
  const requestedRate = ratePercent.value;
  const signature = [fullText.value, sourceName.value, targetMinutes.value, voiceMode.value, selectedVoiceId.value, requestedRate, JSON.stringify(metadata)].join('\0');
  if (!requestId || requestSignature !== signature) { requestId = crypto.randomUUID(); requestSignature = signature; }
  try {
    const response = await api.post('/api/book-jobs', { text: fullText.value, title: metadata.title, book_metadata: metadata,
      speech:{version:'speech-v1',profile:'auto',normalize:false,dictionary:[],rate_percent:requestedRate},
      target_minutes: targetMinutes.value, voice_mode: voiceMode.value, tts_provider:'vieneu', voice_id: chosenVoice.value.voice_id, request_id: requestId }, { timeout: 20000 });
    ++selectionVersion;
    selectedJob.value = response.data;
    ratePercent.value = requestedRate;
    requestId = null;
    statusMessage.value = 'Đã gửi yêu cầu tạo bản tóm tắt. Hệ thống sẽ chờ bạn duyệt trước khi tạo âm thanh.';
    await refreshJobs();
    await refreshTier().catch(()=>{});
  } catch (error) {
    const failure = error.response?.data;
    if (failure?.code === 'SOURCE_TOO_SHORT' && failure.duration_issue) {
      sourceDurationIssue.value = failure.duration_issue;
      const issue = sourceDurationIssue.value;
      notify(issue.max_minutes
        ? { key:'Nguồn quá ngắn so với {0} phút đã chọn. Hãy chọn tối đa khoảng {1} phút hoặc thêm nội dung nguồn.', params:[issue.target_minutes,issue.max_minutes] }
        : 'Nguồn quá ngắn để tạo bản tóm tắt từ 1 phút. Hãy thêm nội dung nguồn trước khi tiếp tục.', {
        kind:'error', key:'book-source-duration', title:'Thời lượng chưa phù hợp',
        action:issue.max_minutes ? {label:'Chọn lại thời lượng',run:focusDuration} : {label:'Bổ sung nội dung',run:focusSource},
      });
    } else errorMessage.value = failure?.error || 'Chưa gửi được yêu cầu. Hãy thử lại.';
  }
  finally { submitting.value = false; creating.value = false; }
}
async function jobAction(action) {
  if (!selectedJob.value || submitting.value) return;
  const id = selectedJob.value._id;
  submitting.value = true;
  errorMessage.value = '';
  try {
    const response = await api.post(`/api/book-jobs/${id}/${action}`, { revision: selectedJob.value.draft_revision }, { timeout: 20000 });
    if (disposed) return;
    if (selectedJob.value?._id === id) {
      ++selectionVersion;
      selectedJob.value = response.data;
    }
    if (action !== 'cancel') notify(action === 'retry' ? 'Đã gửi yêu cầu tiếp tục từ phần đã lưu.' : 'Đã mở lại bản tóm tắt để chỉnh sửa.', { kind: 'success' });
    await refreshJobs();
  } catch (error) { errorMessage.value = error.response?.data?.error || 'Không thực hiện được thao tác.'; }
  finally { submitting.value = false; }
}
async function removeJob() {
  if (!selectedJob.value || submitting.value) return;
  const id = selectedJob.value._id;
  if (!await confirmAction('Hủy tạo file và xóa yêu cầu này? Bản nháp, chỉnh sửa chưa lưu và file tạm của yêu cầu sẽ bị xóa.', { title: 'Hủy và xóa yêu cầu?', confirmLabel: 'Hủy và xóa', danger: true })) return;
  if (disposed || submitting.value || selectedJob.value?._id !== id) return;
  submitting.value = true;
  errorMessage.value = '';
  try {
    const { data } = await api.delete(`/api/book-jobs/${id}`, { timeout: 20000 });
    removedIds.add(id); ++selectionVersion;
    jobs.value = jobs.value.filter((job) => job._id !== id);
    if (selectedJob.value?._id === id) selectedJob.value = null;
    statusMessage.value = data.pending_cleanup
      ? 'Đã xóa khỏi yêu cầu gần đây. Worker sẽ dừng sau bước đang chạy và dọn dữ liệu tạm khi hoạt động.'
      : 'Đã xóa yêu cầu.';
    await refreshJobs().catch(() => { connectionMessage.value = 'Chưa tải lại được danh sách. Yêu cầu đã được xóa.'; });
  } catch (error) { errorMessage.value = error.response?.data?.error || 'Chưa hủy được yêu cầu. Hãy thử lại.'; }
  finally { submitting.value = false; }
}
function updateReviewedJob(job) {
  if (selectedJob.value?._id !== job._id) return;
  ++selectionVersion;
  selectedJob.value = job;
  refreshJobs().catch(() => {});
}
function protectDraft(event) {
  if (!draftEditor.value?.dirty) return;
  event.preventDefault(); event.returnValue = '';
}
watch(() => [selectedJob.value?._id, selectedJob.value?.status, selectedJob.value?.error, selectedJob.value?.draft?.preview?.audio_url, selectedJob.value?.work_action], ([id, status, error, preview, action], previous) => {
  if (!id) return;
  if (status === 'failed' && error && (previous?.[0] !== id || previous?.[1] !== status || previous?.[2] !== error)) notify(error, { kind: 'error', key: `book-failed-${id}` });
  if (previous?.[0] !== id) return;
  if (previous[1] !== status && status === 'completed') notify('Sách nói đã được tạo thành công và lưu vào thư viện.', { kind: 'success', key: `book-completed-${id}` });
  if (previous[1] !== status && status === 'review') notify(action === 'preview' || (preview && preview !== previous[3]) ? 'Đoạn nghe thử đã sẵn sàng.' : 'Bản tóm tắt đã sẵn sàng để bạn xem và duyệt.', { kind: 'success', key: `book-review-${id}` });
});
onMounted(() => { poll(); fetchVoiceChoices(); clockTimer = setInterval(() => { clockNow.value = Date.now(); }, 1000); window.addEventListener('beforeunload', protectDraft); });
onBeforeUnmount(() => { disposed = true; ++selectionVersion; clearTimeout(pollTimer); clearInterval(clockTimer); window.removeEventListener('beforeunload', protectDraft); });
</script>

<template>
  <StudioBanner :title="$t(isWorkspaceOpen ? 'Hoàn thiện bản tóm tắt' : 'Tạo sách nói từ tài liệu')" icon="book" :eyebrow="$t('Sách nói AI')" :description="$t(isWorkspaceOpen ? 'Theo dõi tiến độ, duyệt nội dung và nghe thử trước khi tạo âm thanh.' : 'Biến ý chính từ tài liệu thành trải nghiệm nghe. Chọn giọng đọc và khoảng thời gian phù hợp với bạn.')">
    <span v-if="!isWorkspaceOpen" class="banner-chip"><UiIcon name="clock" />{{ $t("Tùy chọn 1–{0} phút",[limits.bookMinutes]) }}</span><span v-if="!isWorkspaceOpen" class="banner-chip"><UiIcon name="book" />{{ $t("Tóm tắt bằng AI") }}</span>
  </StudioBanner>
  <div class="studio-grid">
    <div class="studio-stack">
      <section v-if="!isWorkspaceOpen" ref="sourcePanel" class="panel" aria-labelledby="book-upload-title">
        <div class="panel-heading"><h2 id="book-upload-title"><UiIcon name="book" />{{ $t("Tài liệu của bạn") }}</h2><span class="pill">TXT · MD · DOCX · PDF</span></div>
        <input type="file" ref="fileInput" @change="handleFileUpload" accept=".txt,.md,.docx,.pdf" :disabled="busy" hidden />
        <div
          class="upload-area"
          :class="{ 'is-dragging': dragging }"
          @dragover.prevent="dragging = !busy && !isWorkspaceOpen"
          @dragleave.self="dragging = false"
          @drop.prevent="handleFileDrop"
        ><UiIcon name="upload" /><h3>{{ sourceName || $t("Bắt đầu từ một cuốn sách") }}</h3><p>{{ $t("Kéo thả hoặc chọn tài liệu, tối đa 30 MB và {0} ký tự. PDF scan cần chuyển thành văn bản trước.", [maxChars.toLocaleString($locale)]) }}</p><button type="button" class="btn" :disabled="busy" @click="fileInput?.click()"><UiIcon name="plus" />{{ sourceName ? $t("Chọn tài liệu khác") : $t("Chọn tài liệu") }}</button></div>
        <div v-if="readingFile && fileStatus" class="notice book-file-feedback" role="status"><LoadingRing />{{ $t(fileStatus) }}</div>
        <div class="book-metadata-form">
          <div class="field"><label for="book-title">{{ $t("Tên sách / tài liệu") }} <span aria-hidden="true">*</span></label><input id="book-title" v-model="bookTitle" class="input" maxlength="200" required :disabled="busy" :placeholder="$t('Nhập đúng tên tác phẩm')" /></div>
          <div class="field"><label for="book-author">{{ $t("Tác giả") }}</label><input id="book-author" v-model="bookAuthor" class="input" maxlength="200" :disabled="busy" :placeholder="$t('Tên tác giả hoặc tổ chức biên soạn')" /></div>
          <div class="field book-source-citation"><label for="book-citation">{{ $t("Nguồn tài liệu") }}</label><input id="book-citation" v-model="sourceCitation" class="input" maxlength="500" :disabled="busy" :placeholder="$t('Nhà xuất bản, phiên bản, năm xuất bản hoặc đường dẫn nguồn')" /></div>
        </div>
        <p class="text-muted">{{ $t("Kiểm tra lại tên sách gợi ý từ tên file. Tác giả và nguồn chưa biết có thể để trống; hệ thống sẽ ghi “Chưa cung cấp”, không tự suy đoán.") }}</p>
        <div class="field book-text-field"><label for="book-source">{{ $t("Hoặc dán nội dung sách") }}</label><textarea id="book-source" ref="sourceInput" v-model="fullText" class="editor-textarea" :disabled="busy" :placeholder="$t('Dán nội dung hoặc chỉnh sửa tài liệu đã đọc…')" /><p class="text-muted">{{ fullText.length.toLocaleString($locale) }} / {{ maxChars.toLocaleString($locale) }} {{ $t("ký tự") }}</p></div>
      </section>
      <button v-if="connectionMessage" class="btn small" type="button" @click="poll"><UiIcon name="refresh" />{{ $t("Kết nối lại") }}</button>
      <section v-if="creating && !selectedJob" class="panel book-submitting" aria-live="polite"><LoadingRing size="lg" /><h2>{{ $t('Đang gửi yêu cầu…') }}</h2><p class="text-muted">{{ $t('Đang chuẩn bị không gian duyệt bản tóm tắt.') }}</p></section>
      <section v-if="selectedJob" class="panel" aria-labelledby="book-progress-title">
        <div class="panel-heading"><h2 id="book-progress-title"><UiIcon name="book" />{{ selectedJob.title }}</h2><span class="pill" :class="{ green: selectedJob.status === 'completed', purple: active(selectedJob) }">{{ $t(statusLabel(selectedJob)) }}</span></div>
        <div class="result-meta"><span class="pill">{{ $t("Mục tiêu") }} {{ selectedJob.target_minutes }} {{ $t("phút") }}</span><span v-if="selectedJob.selected_voice?.origin" class="pill">{{ $t(selectedJob.selected_voice.origin==='user'?'Giọng của bạn':'Giọng hệ thống') }}</span><span class="text-muted">{{ formatDate(selectedJob.createdAt) }}</span></div>
        <p v-if="selectedJob.selected_voice?.name || selectedJob.result?.voice" class="text-muted book-voice-line">{{ $t("Giọng sử dụng:") }} <span class="voice-name-frame" :class="voiceTierClass(selectedJob.selected_voice) ? `is-${voiceTierClass(selectedJob.selected_voice)}` : ''"><span v-if="selectedJob.selected_voice?.voice_id || selectedJob.result?.voice" class="inline-voice-orb" :class="voiceTierClass(selectedJob.selected_voice) ? `is-${voiceTierClass(selectedJob.selected_voice)}` : ''"><VoiceOrbAvatar :seed="selectedJob.selected_voice?.voice_id || selectedJob.result?.voice" /></span><strong :class="voiceTierClass(selectedJob.selected_voice) ? `tier-text-${voiceTierClass(selectedJob.selected_voice)}` : ''">{{ selectedJob.selected_voice?.name || selectedJob.result.voice }}</strong></span></p>
        <BookAttribution :metadata="selectedJob.result?.book_metadata || selectedJob.book_metadata" :fallback-title="selectedJob.title" />
        <p v-if="selectedJob.result?.verification_method==='user'" class="text-muted">{{ $t('Người dùng tự duyệt') }}</p>
        <template v-if="active(selectedJob)">
          <div class="book-progress" role="progressbar" :aria-valuenow="selectedJob.progress.percent" aria-valuemin="0" aria-valuemax="100" :aria-label="$t(selectedJob.progress.message)"><span :style="{ width: selectedJob.progress.percent + '%' }"></span></div>
          <div class="book-progress-caption"><strong>{{ selectedJob.progress.percent }}%</strong><span>{{ $t(selectedJob.progress.message) }}</span></div>
          <div v-if="selectedJob.status === 'queued' && selectedJob.next_attempt_at" class="notice" role="status">
            <UiIcon name="clock" /><div><strong>{{ retrySeconds > 0 ? $t('Tự tiếp tục sau khoảng {0} giây', [retrySeconds]) : $t('Đã đến giờ thử lại, đang chờ worker tiếp tục.') }}</strong>
              <p>{{ $t('Thời điểm thử lại: {0}', [formatDate(selectedJob.next_attempt_at)]) }}</p><p>{{ $t('Tiến độ đã lưu. Bạn không cần bấm thử lại hoặc giữ trang này mở.') }}</p></div>
          </div>
          <ol class="book-stages"><li v-for="(step, i) in steps" :key="step.label" :class="{ done: phaseIndex > i, current: phaseIndex === i }"><span>{{ phaseIndex > i ? '✓' : i + 1 }}</span>{{ $t(step.label) }}</li></ol>
          <p class="text-muted">{{ $t("Tiến độ được lưu theo từng phần. Tải lại hoặc rời trang không hủy yêu cầu.") }}</p>
          <p v-if="selectedJob.cancel_requested" class="notice" role="status">{{ $t('Đang dừng yêu cầu. Tiến trình có thể cần chờ lượt xử lý hiện tại kết thúc.') }}</p>
          <button v-else-if="selectedJob.progress?.phase !== 'publishing'" type="button" class="btn small danger" :disabled="submitting" @click="jobAction('cancel')"><UiIcon name="close" />{{ $t('Hủy yêu cầu') }}</button>
        </template>
        <BookDraftEditor v-if="selectedJob.status === 'review' && selectedJob.draft?.sections" ref="draftEditor" :key="selectedJob._id" :job="selectedJob" :busy="submitting" simple-controls speech-target="#book-speech-settings" @updated="updateReviewedJob" @reload="selectJob(selectedJob)" @duration-issue="handleDraftDurationIssue" />
        <div v-if="selectedJob.status === 'review' && sourceDurationIssue" class="notice book-source-duration"><span>{{ $t('Nguồn quá ngắn cho thời lượng đã chọn. Hãy chọn lại thời lượng hoặc thêm nội dung nguồn rồi gửi yêu cầu mới.') }}</span><button type="button" class="btn small" :disabled="navigationLocked" @click="startNewSummary(sourceDurationIssue.max_minutes)">{{ $t('Tạo tóm tắt mới') }}</button></div>
        <p v-if="selectedJob.status === 'review'" class="text-muted">{{ $t('Bản nháp được lưu trên máy chủ. Bạn có thể rời trang và quay lại để duyệt.') }}</p>
        <template v-if="selectedJob.status === 'failed'">
          <button type="button" class="text-button" @click="notify(selectedJob.error, { kind: 'error' })">{{ $t('Xem thông báo lỗi') }}</button>
          <template v-if="selectedJob.source_duration_issue"><p class="notice error">{{ $t('Nguồn quá ngắn cho thời lượng đã chọn. Hãy chọn lại thời lượng hoặc thêm nội dung nguồn rồi gửi yêu cầu mới.') }}</p><button type="button" class="btn" :disabled="navigationLocked" @click="startNewSummary(selectedJob.source_duration_issue.max_minutes)">{{ $t('Tạo tóm tắt mới') }}</button></template>
          <template v-else><details v-if="selectedJob.retry_state?.provider === 'gemini'" class="book-settings-help"><summary>{{ $t('Chi tiết kỹ thuật') }}</summary><p>{{ $t('Mã lỗi: {0} · HTTP: {1} · Bước: {2}', [selectedJob.retry_state.code, selectedJob.retry_state.http_status || '—', selectedJob.retry_state.provider_stage]) }}</p></details><p class="text-muted">{{ $t("Các phần đã xử lý được giữ lại. Thử lại sẽ tiếp tục từ điểm đã lưu.") }}</p><div class="result-meta"><button type="button" class="btn primary" :disabled="submitting" @click="jobAction('retry')"><UiIcon name="refresh" />{{ $t("Tiếp tục từ phần lỗi") }}</button><button v-if="selectedJob.workflow_version === 'review-v1' && selectedJob.draft" type="button" class="btn" :disabled="submitting" @click="jobAction('review')">{{ $t('Quay lại chỉnh bản tóm tắt') }}</button></div></template>
        </template>
        <p v-if="selectedJob.status === 'cancelled'" class="text-muted">{{ $t("Yêu cầu đã hủy. Bạn có thể gửi yêu cầu mới với thời lượng khác.") }}</p>
        <div v-if="selectedJob.status !== 'completed' && selectedJob.progress?.phase !== 'publishing'" class="book-discard-action">
          <button type="button" class="btn small danger" :disabled="submitting" @click="removeJob"><UiIcon name="close" />{{ ['failed', 'cancelled'].includes(selectedJob.status) ? $t('Xóa yêu cầu') : $t('Hủy và xóa yêu cầu') }}</button>
          <small class="text-muted">{{ $t('Xóa khỏi danh sách gần đây và dọn bản nháp, file tạm. Không thể tiếp tục yêu cầu sau khi xóa.') }}</small>
        </div>
        <template v-if="selectedJob.result">
          <div class="book-result-time"><UiIcon name="headphones" /><div><strong>{{ formatDuration(selectedJob.result.duration_seconds) }}</strong><span>{{ $t("Thời lượng thực tế · mục tiêu") }} {{ selectedJob.target_minutes }} {{ $t("phút") }}</span></div></div>
          <div v-if="selectedJob.result.genre" class="result-meta"><span class="pill">{{ selectedJob.result.genre }}</span></div>
          <p class="text-muted">{{ selectedJob.result.reason }}</p><p v-if="selectedJob.result.warning" class="notice">{{ $t(selectedJob.result.warning) }}</p>
          <audio controls preload="none" :src="selectedJob.result.audio_url" class="audio-player" :aria-label="$t('Sách nói đã tạo')"></audio>
          <div class="audio-actions">
            <AudioDownload
              :endpoint="`/api/book-jobs/${selectedJob._id}/audio`"
              :fallback-url="selectedJob.result.audio_url"
              :filename="selectedJob.result.book_metadata?.title || selectedJob.book_metadata?.title || selectedJob.title"
            />
            <SubtitleDownload
              v-if="selectedJob.result.subtitle_url"
              :endpoint="`/api/book-jobs/${selectedJob._id}/subtitles`"
              :filename="selectedJob.result.book_metadata?.title || selectedJob.book_metadata?.title || selectedJob.title"
            />
            <router-link to="/history" class="btn small">{{ $t("Mở trong thư viện") }}<UiIcon name="arrow" /></router-link>
          </div>
          <p v-if="selectedJob.result.subtitle_url" class="text-muted">{{ $t('Mốc câu trong phụ đề là ước lượng theo đoạn âm thanh đo được.') }}</p>
          <details class="book-script"><summary>{{ $t("Xem kịch bản sách nói") }}</summary><p class="summary-content">{{ selectedJob.result.summary }}</p></details>
          <SummaryDownload v-if="selectedJob.result.summary" :title="selectedJob.title" :metadata="selectedJob.result.book_metadata || selectedJob.book_metadata" :text="selectedJob.result.summary" />
        </template>
      </section>
    </div>
    <aside class="studio-stack">
      <section class="panel"><AccountUsage scope="books" /></section>
      <section v-if="!isWorkspaceOpen" class="panel">
        <div class="panel-heading"><h2><UiIcon name="clock" />{{ $t("Thời lượng") }}</h2></div>
        <fieldset class="book-duration"><legend class="sr-only">{{ $t("Thời lượng mục tiêu") }}</legend><label v-for="minutes in [5,10,15,20,30].filter(value=>value<=limits.bookMinutes).slice(-3)" :key="minutes" :class="{ chosen: targetMinutes === minutes }"><input v-model="targetMinutes" type="radio" name="duration" :value="minutes" :disabled="busy" /><strong>{{ minutes }}</strong><span>{{ $t("phút") }}</span></label></fieldset>
        <div class="field book-custom-duration">
          <label for="book-custom-minutes">{{ $t("Tùy chọn (phút)") }}</label>
        <input id="book-custom-minutes" ref="durationInput" v-model.number="targetMinutes" type="number" min="1" :max="limits.bookMinutes" step="1" inputmode="numeric" class="input" :disabled="busy" :aria-invalid="!validDuration || Boolean(sourceDurationIssue)" aria-describedby="book-duration-help" />
          <small id="book-duration-help" :class="{ 'duration-error': !validDuration }" :role="!validDuration ? 'alert' : undefined">{{ $t('Gói hiện tại: 1–{0} phút',[limits.bookMinutes]) }}</small><button type="button" class="text-button" @click="openUpgrade()">{{ $t('Nâng cấp gói') }}</button>
        </div>
        <div v-if="sourceDurationIssue" class="book-source-duration" role="alert"><small>{{ sourceDurationIssue.max_minutes ? $t('Nguồn hiện tại gợi ý tối đa khoảng {0} phút.',[sourceDurationIssue.max_minutes]) : $t('Hãy bổ sung nội dung nguồn để tạo bản tóm tắt từ 1 phút.') }}</small><small>{{ $t('Sau khi điều chỉnh, bấm Tạo bản tóm tắt để gửi yêu cầu mới.') }}</small><button v-if="sourceDurationIssue.max_minutes" type="button" class="btn small" :disabled="busy" @click="useSuggestedDuration">{{ $t('Chọn {0} phút',[sourceDurationIssue.max_minutes]) }}</button><button v-else type="button" class="btn small" :disabled="busy" @click="focusSource">{{ $t('Bổ sung nội dung') }}</button></div>
        <div class="book-voice-settings">
          <div class="field book-voice-choice">
            <label>{{ $t('Chọn giọng đọc') }} <span aria-hidden="true">*</span></label>
            <VoicePicker v-model="selectedVoiceId" :voices="availableVoices" :loading="loadingVoices" :disabled="busy||!!voiceError||providerLocked" @refresh="fetchVoiceChoices" />
            <p v-if="voiceError" class="text-muted">{{ $t(voiceError) }}</p>
            <small v-else-if="!loadingVoices && !availableVoices.length">{{ $t("Chưa có giọng đọc khả dụng. Hãy tải lại danh sách.") }}</small>
            <button type="button" class="text-button book-refresh-voices" :disabled="busy || loadingVoices" :aria-label="$t('Tải lại danh sách giọng')" @click="fetchVoiceChoices"><UiIcon name="refresh" />{{ $t("Tải lại") }}</button>
          </div>
        </div>
        <SpeechRateControl v-model="ratePercent" :disabled="busy" :hint="$t('Có thể đổi tốc độ sau khi có bản tóm tắt, trước khi tạo âm thanh.')" class="book-new-rate" />
        <details class="book-settings-help"><summary>{{ $t('Lưu ý khi tạo') }}</summary><p>{{ $t('Xem lại bản tóm tắt trước khi tạo âm thanh. Nguồn ngắn có thể cho thời lượng ngắn hơn.') }}</p><p>{{ $t('Để đổi giọng đã gửi, hãy tạo yêu cầu mới.') }}</p></details>
        <div class="settings-actions"><button type="button" class="btn primary full" :disabled="busy || !validDuration || !chosenVoice || chosenVoice.usable === false || loadingVoices || !!voiceError || providerLocked || !fullText.trim()" @click="processBook"><LoadingRing v-if="submitting" /><UiIcon v-else name="wave" />{{ submitting ? $t("Đang gửi…") : $t('Tạo bản tóm tắt') }}</button></div>
        <p v-if="workerOnline === false" class="notice">{{ $t("Worker đang tắt. Yêu cầu sẽ chờ xử lý.") }}</p>

      </section>
      <section v-else class="panel book-review-settings" aria-labelledby="book-review-settings-title">
        <div class="panel-heading"><h2 id="book-review-settings-title"><UiIcon name="headphones" />{{ $t('Duyệt & âm thanh') }}</h2></div>
        <div class="book-locked-config">
          <strong>{{ selectedJob?.title || bookTitle }}</strong>
          <span>{{ selectedJob?.target_minutes || targetMinutes }} {{ $t('phút') }} · VieNeu-TTS</span>
          <span class="voice-name-frame" :class="selectedVoiceTier ? `is-${selectedVoiceTier}` : ''"><span v-if="selectedJob?.selected_voice?.voice_id || chosenVoice?.voice_id" class="inline-voice-orb" :class="selectedVoiceTier ? `is-${selectedVoiceTier}` : ''"><VoiceOrbAvatar :seed="selectedJob?.selected_voice?.voice_id || chosenVoice?.voice_id" /></span><span :class="selectedVoiceTier ? `tier-text-${selectedVoiceTier}` : ''">{{ selectedJob?.selected_voice?.name || chosenVoice?.name }}</span></span>
        </div>
        <div id="book-speech-settings" />
        <p v-if="selectedJob?.status === 'review'" class="book-review-hint">{{ $t('Chỉnh nội dung, nghe thử rồi duyệt tạo âm thanh.') }}</p>
        <p v-else-if="creating || active(selectedJob)" class="book-review-hint" role="status">{{ $t('Đang xử lý. Bạn có thể chỉnh tốc độ khi bản tóm tắt sẵn sàng.') }}</p>
        <div class="settings-actions"><button type="button" class="btn full" :disabled="navigationLocked" @click="startNewSummary()"><UiIcon name="plus" />{{ $t('Tạo tóm tắt mới') }}</button><small>{{ $t('Yêu cầu hiện tại vẫn được lưu trong danh sách gần đây.') }}</small></div>
      </section>
      <section class="panel">
        <div class="panel-heading"><h2><UiIcon name="history" />{{ $t("Yêu cầu gần đây") }}</h2><span class="pill">{{ jobs.length }}</span></div>
        <p v-if="!jobs.length" class="text-muted">{{ $t("Các yêu cầu sẽ xuất hiện ở đây để bạn theo dõi và mở lại.") }}</p>
        <div v-else class="book-job-list"><button v-for="job in jobs" :key="job._id" type="button" class="book-job" :disabled="navigationLocked" :class="{ selected: selectedJob?._id === job._id }" @click="selectJob(job)"><span><strong>{{ job.title }}</strong><small>{{ job.target_minutes }} {{ $t("phút ·") }} {{ formatDate(job.createdAt) }}</small></span><span class="pill" :class="{ green: job.status === 'completed' }">{{ $t(statusLabel(job)) }}</span></button></div>
      </section>
      <details class="panel book-settings-help"><summary>{{ $t('Về bản tóm tắt AI') }}</summary><p>{{ $t('AI diễn đạt lại ý chính. Hãy đối chiếu nguồn; ghi nguồn không thay thế quyền sử dụng.') }}</p></details>
    </aside>
  </div>
</template>

<style scoped>
.book-voice-line { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.book-file-feedback { margin-top: 16px; overflow-wrap: anywhere; }
.book-submitting { text-align:center;padding:48px 24px; }
.book-submitting .loading-ring { margin: 0 auto 14px; }
.book-submitting h2 { font-size:19px; }
.book-locked-config { display:grid;gap:7px;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--surface-raised);font-size:12px;line-height:1.6;overflow-wrap:anywhere; }
.book-locked-config strong { font-size:14px; }
.book-locked-config span { color:var(--muted); }
.book-review-hint,.book-review-settings .settings-actions>small { display:block;color:var(--muted);font-size:12px;line-height:1.7; }
.book-review-hint { margin:16px 0 0; }
.book-review-settings .settings-actions>small { margin-top:10px; }
.book-custom-duration { display:grid;grid-template-columns:minmax(0,1fr) 92px;align-items:center;gap:6px 12px;margin-bottom:20px; }
.book-custom-duration label { margin:0;font-size:12px; }
.book-custom-duration .input { min-height:42px;padding:7px 10px; }
.book-custom-duration small, .book-custom-duration > .text-button { grid-column:1 / -1;font-size:11px;justify-self:start; }
.book-new-rate { margin:20px 0; }
.book-source-duration { display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:12px;margin:-8px 0 18px;border:1px solid var(--danger-line);border-radius:10px;background:var(--danger-bg);color:var(--danger);line-height:1.6; }
.book-custom-duration .duration-error { color: var(--danger); }
.book-voice-settings { display:grid;gap:20px; }
.book-voice-choice { margin-top:0; }
.book-discard-action { display: flex; align-items: flex-start; flex-direction: column; gap: 10px; margin-top: 20px; }
.book-refresh-voices { font-size:12px; }
.book-settings-help { color:var(--muted);font-size:12px;line-height:1.7; }
.book-settings-help summary { cursor:pointer;font-weight:600; }
.book-settings-help p { margin:10px 0 0; }
</style>

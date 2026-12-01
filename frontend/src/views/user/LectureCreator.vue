<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import UiIcon from '@/components/UiIcon.vue';
import StudioBanner from '@/components/StudioBanner.vue';
import SpeechTools from '@/components/SpeechTools.vue';
import SubtitleDownload from '@/components/SubtitleDownload.vue';
import AudioDownload from '@/components/AudioDownload.vue';
import VoicePicker from '@/components/VoicePicker.vue';
import api from '@/services/api';
import { session } from '@/services/auth';
import { translate } from '@/composables/useLocale';
import { isLocalSynthesisReady, synthesizeLectureLocal } from '@/services/localTtsClient';
import {useAccountTier} from '@/composables/useAccountTier';
import AccountUsage from '@/components/AccountUsage.vue';
const {limits,refreshTier,openUpgrade}=useAccountTier();
import * as mammoth from 'mammoth';
import pdfjsLib from '@/services/pdf';
import { confirmAction, useFeedback, notify } from '@/composables/useNotifications';

// Lecture state
const text = ref('');
const sourceName = ref('');
const wordCount = computed(() => text.value.trim() ? text.value.trim().split(/\s+/).length : 0);
const teacherId = ref('');
const ttsProvider=ref('edge');
const availableProviders=ref([
  {provider_id:'edge',name:'Edge-TTS + OpenVoice',is_active:true},
  {provider_id:'vieneu',name:'VieNeu-TTS',is_active:true},
]);
const providersLockedOut=computed(()=>availableProviders.value.length===0);
const providerDisplayName = (item) => ({
  edge: translate('Tiêu chuẩn · Nhanh & ổn định'),
  vieneu: translate('Tự nhiên · Giàu ngữ điệu (VieNeu)'),
}[item?.provider_id] || item?.name || '');
const providerHint = computed(() => ({
  edge: 'Xử lý nhanh, phù hợp bài giảng dài và giọng riêng cơ bản.',
  vieneu: 'Ngữ điệu tiếng Việt tự nhiên, phù hợp kể chuyện và thuyết minh.',
}[ttsProvider.value] || ''));
const styleId = ref('normal');
const speechOptions=ref({version:'speech-v1',profile:'auto',normalize:false,dictionary:[],rate_percent:0});
const deliveries=ref([{profile:'auto',paragraph_profiles:[]}]),speechTools=ref(null);
const previewLoading=ref(false),previewUrl=ref(''),subtitleUrl=ref('');
const resultHistoryId=ref('');
const draftSaved = ref(false);
const dragging = ref(false);
const readingFile = ref(false);
const fileStatus = ref('');
const fieldError = ref('');
const DRAFT_KEY = computed(() => `text2speech.lecture-draft.v1:${session.value?.user?._id || 'anon'}`);
const HANDOFF_KEY = 'text2speech.editor-handoff';
let draftTimer;
let disposed=false;
let generationConnection;
const speechBusy=computed(()=>loading.value||previewLoading.value);
const estimatedDurationSeconds = computed(() => {
  if (!text.value.trim()) return 0;
  const serverEst = speechTools.value?.estimatedSeconds;
  if (Number.isFinite(serverEst) && serverEst > 0) return Math.round(serverEst);
  const multiplier = 1 + (speechOptions.value.rate_percent || 0) / 100;
  return Math.max(1, Math.round((wordCount.value / (155 * multiplier)) * 60));
});
const estimatedDurationLabel = computed(() => {
  const s = estimatedDurationSeconds.value;
  if (!s) return '0:00';
  return `~${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
});
const resultDownloadName = computed(() =>
  sourceName.value.replace(/\.[^.]+$/, '').trim()
  || text.value.trim().split(/\r?\n/)[0]?.slice(0, 50).trim()
  || 'bai-giang'
);
function clearPreview(){if(previewUrl.value)URL.revokeObjectURL(previewUrl.value);previewUrl.value='';}
watch(text, () => { if (fieldError.value) fieldError.value = ''; });
watch(()=>JSON.stringify([text.value,teacherId.value,ttsProvider.value,speechOptions.value,deliveries.value]),clearPreview);
watch(
  () => JSON.stringify([text.value, sourceName.value, speechOptions.value, deliveries.value]),
  () => {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        const hasDict = (speechOptions.value.dictionary || []).some(item => item.word?.trim() || item.spoken?.trim());
        if (!text.value && !sourceName.value && !hasDict) {
          localStorage.removeItem(DRAFT_KEY.value);
          draftSaved.value = false;
          return;
        }
        localStorage.setItem(DRAFT_KEY.value, JSON.stringify({
          text: text.value,
          sourceName: sourceName.value,
          speechOptions: speechOptions.value,
          deliveries: deliveries.value,
          savedAt: Date.now(),
        }));
        draftSaved.value = true;
      } catch { /* Private browsing may block localStorage. */ }
    }, 400);
  }
);
onBeforeUnmount(()=>{disposed=true;clearTimeout(draftTimer);generationConnection?.abort();clearPreview();});
const loading = ref(false);
const resultAudioUrl = ref(null);
const errorMessage = useFeedback('error');
const generationProgress = ref(null);
const generationError = ref('');
const generationJobId = ref('');
const cancelling = ref(false);
const canCancelGeneration = computed(() => loading.value && generationJobId.value && ['synthesizing', 'merging'].includes(generationProgress.value?.stage));
const stageLabels = {
  preparing: 'Đang chuẩn bị cách đọc…',
  synthesizing: 'Đã xử lý {0}/{1} đoạn âm thanh.',
  merging: 'Đang ghép các đoạn âm thanh…',
  saving: 'Đang lưu âm thanh và lịch sử.',
  complete: 'Đã hoàn thành',
  cancelled: 'Đã hủy tạo âm thanh.',
};
const generationPercent = computed(() => {
  const progress = generationProgress.value;
  if (progress?.stage === 'synthesizing') return Math.round(5 + 80 * progress.completed / progress.total);
  return { merging: 90, saving: 96, complete: 100 }[progress?.stage] ?? 0;
});

const teachers = ref([]);
const loadingVoices=ref(false),voicePicker=ref(null);
const chosenTeacher=computed(()=>teachers.value.find(voice=>voice.choice_id===teacherId.value));
let voiceRequest=0;
watch(ttsProvider,()=>{teacherId.value='';fetchVoices();});


function restoreInitialContent() {
  try {
    const handoffRaw = sessionStorage.getItem(HANDOFF_KEY);
    if (handoffRaw) {
      sessionStorage.removeItem(HANDOFF_KEY);
      const item = JSON.parse(handoffRaw);
      if (item && typeof item.text === 'string' && item.text.trim()) {
        text.value = item.text;
        sourceName.value = typeof item.sourceName === 'string' ? item.sourceName : '';
        if (item.speechOptions) {
          speechOptions.value = {
            version: 'speech-v1',
            profile: item.speechOptions.profile || 'auto',
            normalize: Boolean(item.speechOptions.normalize),
            dictionary: Array.isArray(item.speechOptions.dictionary) ? item.speechOptions.dictionary : [],
            rate_percent: Number(item.speechOptions.rate_percent) || 0,
          };
        }
        notify('Đã mở nội dung từ lịch sử vào trình soạn.', { kind: 'info' });
        return;
      }
    }
    const savedRaw = localStorage.getItem(DRAFT_KEY.value);
    if (savedRaw) {
      const saved = JSON.parse(savedRaw);
      if (saved && typeof saved.text === 'string' && saved.text.length) {
        text.value = saved.text;
        sourceName.value = typeof saved.sourceName === 'string' ? saved.sourceName : '';
        if (saved.speechOptions) {
          speechOptions.value = {
            version: 'speech-v1',
            profile: saved.speechOptions.profile || 'auto',
            normalize: Boolean(saved.speechOptions.normalize),
            dictionary: Array.isArray(saved.speechOptions.dictionary) ? saved.speechOptions.dictionary : [],
            rate_percent: Number(saved.speechOptions.rate_percent) || 0,
          };
        }
        if (Array.isArray(saved.deliveries) && saved.deliveries.length) {
          deliveries.value = saved.deliveries;
        }
        draftSaved.value = true;
      }
    }
  } catch { /* Ignore corrupted storage entries. */ }
}

async function clearEditor() {
  if (speechBusy.value || readingFile.value) return;
  const hasDict = (speechOptions.value.dictionary || []).some(item => item.word?.trim() || item.spoken?.trim());
  if (text.value.trim().length > 120 || hasDict) {
    const ok = await confirmAction('Xóa toàn bộ văn bản đang soạn và bản nháp đã lưu?', {
      title: 'Xóa nội dung đang soạn?',
      confirmLabel: 'Xóa nội dung',
      danger: true,
    });
    if (!ok || disposed) return;
  }
  text.value = '';
  sourceName.value = '';
  fieldError.value = '';
  deliveries.value = [{ profile: 'auto', paragraph_profiles: [] }];
  draftSaved.value = false;
  try { localStorage.removeItem(DRAFT_KEY.value); } catch {}
}

onMounted(async () => {
  restoreInitialContent();
  fetchVoices();
});

const fetchVoices = async () => {
  const version=++voiceRequest,provider=ttsProvider.value;loadingVoices.value=true;
  try {
    const res = await api.get('/api/book-jobs/voices',{params:{provider}});
    if(disposed||version!==voiceRequest)return;
    if(Array.isArray(res.data.providers)){
      availableProviders.value=res.data.providers;
      if(availableProviders.value.length && !availableProviders.value.some(p=>p.provider_id===provider)){
        ttsProvider.value=availableProviders.value[0].provider_id;
        return;
      }
    }
    teachers.value = res.data.voices || [];
    if (!chosenTeacher.value)teacherId.value=teachers.value.find(voice=>voice.usable!==false)?.choice_id||'';
    if(!availableProviders.value.length)errorMessage.value='Tất cả bộ tạo giọng đang tạm khóa bởi quản trị viên.';
  } catch (error) {
    if(disposed||version!==voiceRequest)return;
    teachers.value=[];teacherId.value='';
    errorMessage.value = error.response?.data?.error || 'Không thể tải danh sách giọng đọc. Vui lòng thử lại.';
  }finally{if(version===voiceRequest)loadingVoices.value=false;}
};

async function cancelGeneration() {
  if (!canCancelGeneration.value || cancelling.value) return;
  const id = generationJobId.value;
  cancelling.value = true;
  try {
    await api.post(`/api/speech/lectures/${id}/cancel`, {}, { timeout: 15000 });
  } catch (error) {
    if (!disposed && generationJobId.value === id && loading.value) {
      cancelling.value = false;
      errorMessage.value = error.response?.data?.error || 'Chưa hủy được yêu cầu. Hãy thử lại.';
    }
  }
}

const generateLecture = async () => {
  if(speechBusy.value || readingFile.value)return;
  if(!chosenTeacher.value||loadingVoices.value)return;
  if (!text.value.trim()) {
    fieldError.value = 'Vui lòng nhập nội dung cần đọc.';
    return;
  }
  if (text.value.length > limits.value.lectureChars) {
    fieldError.value = 'Nội dung vượt giới hạn ký tự của gói hiện tại.';
    return;
  }
  fieldError.value = '';

  loading.value = true;
  errorMessage.value = '';
  resultAudioUrl.value = null;
  generationProgress.value = { stage: 'preparing' };
  generationError.value = '';
  generationJobId.value = '';
  cancelling.value = false;
  generationConnection = new AbortController();

  let unread = 0;
  let finalEvent;
  function readEvents(data) {
    let end;
    while ((end = data.indexOf('\n', unread)) !== -1) {
      const line = data.slice(unread, end);
      if (line.trim()) {
        const event = JSON.parse(line);
        if (event.type === 'progress') {
          generationProgress.value = event.progress;
          if (event.progress.job_id) generationJobId.value = event.progress.job_id;
        } else if (['result', 'error', 'cancelled'].includes(event.type)) finalEvent = event;
      }
      unread = end + 1;
    }
  }

  async function postServerLecture(requestPayload) {
    const response = await api.post('/api/generate-lecture', requestPayload, {
      adapter: 'xhr',
      signal: generationConnection.signal,
      headers: { Accept: 'application/x-ndjson' },
      onDownloadProgress({ event }) {
        const request = event?.target;
        if (disposed || !request?.getResponseHeader('Content-Type')?.startsWith('application/x-ndjson')) return;
        try { readEvents(request.responseText); } catch { /* The final response handles a malformed event. */ }
      },
    });
    if (disposed) return null;
    if (response.headers['content-type']?.startsWith('application/x-ndjson')) {
      readEvents(response.data);
      if (finalEvent?.type === 'cancelled') {
        generationProgress.value = { stage: 'cancelled' };
        return { handled: true };
      }
      if (finalEvent?.type === 'error') {
        generationError.value = finalEvent.error;
        return { handled: true };
      }
      return { result: finalEvent?.result };
    }
    return { result: response.data };
  }

  try {
    const planned=await speechTools.value.ensurePlan();
    if (disposed) return;
    const requestPayload = {
      text: text.value,
      teacher_id: chosenTeacher.value.voice_id,voice_mode:chosenTeacher.value.voice_mode,
      tts_provider:ttsProvider.value,
      style_id: styleId.value,speech:speechOptions.value,delivery:deliveries.value[0],speech_plan_hash:planned.hash
    };
    let outcome;
    if (await isLocalSynthesisReady()) {
      try {
        outcome = {
          result: await synthesizeLectureLocal(requestPayload, {
            preview: false,
            onProgress: (progress) => { if (!disposed) generationProgress.value = progress; },
          }),
        };
      } catch (err) {
        if (!err?.localFallback) throw err;
        if (!disposed) generationProgress.value = { stage: 'preparing' };
        outcome = await postServerLecture(requestPayload);
      }
    } else {
      outcome = await postServerLecture(requestPayload);
    }

    if (disposed || !outcome || outcome.handled) return;
    const result = outcome.result;
    if (result?.status === 'success') {
      resultAudioUrl.value = result.audio_url;
      subtitleUrl.value=result.subtitle_url||'';
      resultHistoryId.value=result.history_id||'';
      generationProgress.value = { stage: 'complete' };
      notify('Bản âm thanh đã được tạo và lưu vào thư viện.', { kind: 'success' });
    } else {
      generationError.value = 'Không nhận được kết quả tạo âm thanh.';
    }
  } catch (error) {
    if (!disposed) generationError.value = error.response?.data?.error || (!error.isAxiosError ? error.message : '') || 'Không thể kết nối đến máy chủ.';
  } finally {
    loading.value = false;
    cancelling.value = false;
    generationConnection = undefined;
    if (!disposed) refreshTier().catch(()=>{});
  }
};
async function previewLecture(){
 if(speechBusy.value||readingFile.value||!text.value.trim()||!chosenTeacher.value||loadingVoices.value)return;
 previewLoading.value=true;errorMessage.value='';clearPreview();
 try{
  const planned=await speechTools.value.ensurePlan();
  const requestPayload={text:text.value,teacher_id:chosenTeacher.value.voice_id,voice_mode:chosenTeacher.value.voice_mode,tts_provider:ttsProvider.value,style_id:styleId.value,speech:speechOptions.value,delivery:deliveries.value[0],speech_plan_hash:planned.hash};
  let blobData;
  if(await isLocalSynthesisReady()){
    try{blobData=await synthesizeLectureLocal(requestPayload,{preview:true});}
    catch(err){if(!err?.localFallback)throw err;blobData=(await api.post('/api/speech/lecture-preview',requestPayload,{responseType:'blob',timeout:20*60*1000})).data;}
  }else{
    blobData=(await api.post('/api/speech/lecture-preview',requestPayload,{responseType:'blob',timeout:20*60*1000})).data;
  }
  if(!disposed)previewUrl.value=URL.createObjectURL(blobData);
 }
 catch(failure){let message=failure.response?.data?.error;if(failure.response?.data instanceof Blob){try{message=JSON.parse(await failure.response.data.text()).error;}catch{}}
 errorMessage.value=message||'Không tạo được đoạn nghe thử. Hãy kiểm tra Engine rồi thử lại.';}
 finally{previewLoading.value=false;refreshTier().catch(()=>{});}
}
const fileInput = ref(null);

const triggerFileUpload = () => {
  if (fileInput.value) {
    fileInput.value.click();
  }
};

async function readDocumentFile(file) {
  if (!file || speechBusy.value || readingFile.value) return;
  errorMessage.value = '';
  fieldError.value = '';
  fileStatus.value = '';
  if (file.size > 30 * 1024 * 1024) {
    errorMessage.value = 'Tệp vượt quá 30 MB. Hãy chia nhỏ tài liệu trước khi tải lên.';
    return;
  }
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!['txt', 'docx', 'pdf'].includes(extension)) {
    errorMessage.value = 'Chỉ hỗ trợ tài liệu TXT, DOCX và PDF.';
    return;
  }
  readingFile.value = true;
  fileStatus.value = { key: 'Đang đọc {0}…', params: [file.name] };
  try {
    let extracted = '';
    if (extension === 'docx') {
      const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      extracted = result.value;
    } else if (extension === 'pdf') {
      const loadingTask = pdfjsLib.getDocument({ data: await file.arrayBuffer() });
      try {
        const pdf = await loadingTask.promise;
        const pages = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          if (disposed) return;
          fileStatus.value = { key: 'Đọc {0} · trang {1}/{2}', params: [file.name, i, pdf.numPages] };
          const page = await pdf.getPage(i);
          const textContent = await page.getTextContent();
          const pageText = textContent.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join(' ');
          pages.push(pageText);
          page.cleanup();
        }
        extracted = pages.join('\n');
      } finally {
        await loadingTask.destroy().catch(() => {});
      }
    } else {
      extracted = await file.text();
    }
    if (disposed) return;
    if (!extracted.trim()) {
      errorMessage.value = 'Tài liệu không có văn bản đọc được. Nếu là PDF scan, hãy chuyển sang văn bản trước.';
      return;
    }
    sourceName.value = file.name;
    text.value = extracted;
    notify({ key: 'Đã đọc tài liệu {0}.', params: [file.name] }, { kind: 'success' });
  } catch (error) {
    if (error?.name === 'PasswordException') {
      errorMessage.value = 'Tài liệu PDF được bảo vệ bằng mật khẩu.';
    } else if (error?.name === 'InvalidPDFException') {
      errorMessage.value = 'Tệp PDF không hợp lệ hoặc bị hỏng.';
    } else {
      errorMessage.value = extension === 'docx'
        ? 'Không thể đọc nội dung tệp Word này.'
        : extension === 'pdf'
          ? 'Không thể đọc nội dung tệp PDF này.'
          : 'Không thể đọc nội dung tài liệu này.';
    }
  } finally {
    readingFile.value = false;
    fileStatus.value = '';
  }
}

const handleFileUpload = (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (file) readDocumentFile(file);
};

function handleFileDrop(event) {
  dragging.value = false;
  if (speechBusy.value || readingFile.value) return;
  const file = event.dataTransfer?.files?.[0];
  if (file) readDocumentFile(file);
}

</script>


<template>
  <StudioBanner :title="$t('Tạo giọng nói')" :eyebrow="$t('Phòng thu bài giảng')" :description="$t('Chuyển văn bản thành giọng nói. Nhập nội dung, chọn giọng đọc và nghe kết quả.')">
    <span class="banner-chip"><UiIcon name="document" />{{ $t("Văn bản · Word · PDF") }}</span><span class="banner-chip"><UiIcon name="mic" />{{ $t("Giọng đọc tiếng Việt") }}</span>
  </StudioBanner>
  <div class="studio-grid">
    <div class="studio-stack">
      <section
        class="panel editor-body"
        :class="{ 'is-dragging': dragging }"
        aria-labelledby="editor-title"
        @dragover.prevent="dragging = !speechBusy && !readingFile"
        @dragleave.self="dragging = false"
        @drop.prevent="handleFileDrop"
      >
        <div class="panel-heading">
          <h2 id="editor-title"><UiIcon name="document" />{{ $t("Nội dung cần đọc") }}</h2>
          <div class="editor-header-actions">
            <button v-if="text.trim() || sourceName" type="button" class="btn small" :disabled="speechBusy || readingFile" @click="clearEditor">
              <UiIcon name="trash" />{{ $t("Xóa nội dung") }}
            </button>
            <button type="button" class="btn small" :disabled="speechBusy || readingFile" @click="triggerFileUpload">
              <UiIcon name="upload" />{{ $t("Tải tài liệu") }}
            </button>
          </div>
        </div>
        <input type="file" ref="fileInput" @change="handleFileUpload" accept=".txt,.docx,.pdf" hidden />
        <div v-if="readingFile && fileStatus" class="notice" role="status"><LoadingRing />{{ $t(fileStatus) }}</div>
        <textarea
          id="script"
          v-model="text"
          class="editor-textarea"
          :disabled="speechBusy || readingFile"
          :maxlength="limits.lectureChars"
          :aria-label="$t('Nội dung cần đọc')"
          :aria-invalid="Boolean(fieldError)"
          :placeholder="$t('Nhập nội dung bạn muốn chuyển thành giọng nói…\n\nHoặc kéo thả / tải lên tài liệu TXT, Word, PDF để bắt đầu.')"
          @keydown.ctrl.enter.prevent="generateLecture"
          @keydown.meta.enter.prevent="generateLecture"
        />
        <p v-if="fieldError" class="field-error" role="alert">{{ $t(fieldError) }}</p>
        <p class="text-muted">{{ $t('{0} / {1} ký tự',[text.length,limits.lectureChars]) }} <button v-if="text.length>=limits.lectureChars" type="button" class="text-button" @click="openUpgrade()">{{ $t('Nâng cấp gói') }}</button></p>
        <div class="editor-meta">
          <span><UiIcon name="document" />{{ sourceName || $t("Kéo thả hoặc chọn TXT, DOCX, PDF") }}</span>
          <div class="editor-meta-right">
            <span v-if="draftSaved" class="pill">{{ $t("Đã lưu nháp") }}</span>
            <span class="studio-tally" :class="{ 'is-live': speechBusy, 'is-ready': wordCount > 0 }" :title="$t('Thời lượng nghe ước tính')">
              <span class="tally-dot" aria-hidden="true" />{{ estimatedDurationLabel }}
            </span>
            <span>{{ wordCount.toLocaleString($locale) }} {{ $t("từ ·") }} {{ text.length.toLocaleString($locale) }} {{ $t("ký tự") }}</span>
          </div>
        </div>
      </section>
      <SpeechTools ref="speechTools" v-model="speechOptions" v-model:deliveries="deliveries" :sections="[{text,title:sourceName}]" :style="styleId" :provider="ttsProvider" :busy="speechBusy" auto-review />
      <div v-if="previewLoading" class="notice" role="status"><LoadingRing />{{ $t('Đang tạo đoạn nghe thử bằng giọng đã chọn…') }}</div>
      <section v-if="previewUrl" class="panel"><h2>{{ $t('Nghe thử tối đa 30 giây') }}</h2><audio controls :src="previewUrl" class="audio-player" /></section>
      <section v-if="resultAudioUrl" class="panel" aria-labelledby="result-title">
        <div class="panel-heading"><h2 id="result-title"><UiIcon name="headphones" />{{ $t("Bản âm thanh của bạn") }}</h2><span class="pill green">{{ $t("Đã hoàn thành") }}</span></div>
        <audio controls :src="resultAudioUrl" class="audio-player" :aria-label="$t('Bản âm thanh vừa tạo')"></audio>
        <div class="audio-actions">
          <AudioDownload
            :endpoint="resultHistoryId ? `/api/history/${resultHistoryId}/audio` : ''"
            :fallback-url="resultAudioUrl"
            :filename="resultDownloadName"
          />
          <SubtitleDownload
            v-if="subtitleUrl && resultHistoryId"
            :endpoint="`/api/history/${resultHistoryId}/subtitles`"
            :filename="resultDownloadName"
          />
        </div>
        <p v-if="subtitleUrl" class="text-muted">{{ $t('Mốc câu trong phụ đề là ước lượng theo đoạn âm thanh đo được.') }}</p>
        <p class="text-muted">{{ $t("Bạn có thể nghe lại bản âm thanh trong") }} <router-link to="/history" class="text-button">{{ $t("Lịch sử của tôi") }}</router-link>.</p>
      </section>
    </div>
    <aside class="studio-stack">
      <section class="panel"><AccountUsage scope="lectures" /></section>
      <section class="panel">
        <div class="panel-heading"><h2><UiIcon name="mic" />{{ $t("Thiết lập giọng đọc") }}</h2></div>
        <div class="settings-fields">
          <div class="field">
            <label for="lecture-tts-provider">{{ $t('Bộ tạo giọng') }}</label>
            <select id="lecture-tts-provider" v-model="ttsProvider" class="input" :disabled="speechBusy || providersLockedOut">
              <option v-if="providersLockedOut" value="" disabled>{{ $t('Tất cả bộ tạo giọng đang tạm khóa') }}</option>
              <option v-for="item in availableProviders" :key="item.provider_id" :value="item.provider_id">{{ providerDisplayName(item) }}</option>
            </select>
            <small v-if="providerHint">{{ $t(providerHint) }}</small>
          </div>
          <div class="field"><label>{{ $t("Giọng đọc") }}</label><VoicePicker ref="voicePicker" v-model="teacherId" :voices="teachers" :provider="ttsProvider" :loading="loadingVoices" :disabled="speechBusy || providersLockedOut" @refresh="fetchVoices" /></div>
        </div>
        <div class="settings-actions"><button type="button" class="btn full" :disabled="speechBusy || readingFile || loadingVoices || providersLockedOut || !text.trim() || text.length>limits.lectureChars || !chosenTeacher || chosenTeacher.usable===false" @click="previewLecture"><UiIcon name="headphones" />{{ $t('Nghe thử tối đa 30 giây') }}</button><button type="button" class="btn primary full" @click="generateLecture" :disabled="speechBusy || readingFile || loadingVoices || providersLockedOut || !text.trim() || text.length>limits.lectureChars || !chosenTeacher || chosenTeacher.usable===false"><LoadingRing v-if="loading" /><UiIcon v-else name="wave" />{{ loading ? $t("Đang tạo âm thanh…") : $t("Tạo âm thanh") }}</button><p class="settings-hint">{{ $t("Kết quả được lưu trong lịch sử của bạn · Nhấn Ctrl+Enter để tạo nhanh.") }}</p></div>
        <section v-if="generationProgress" class="lecture-progress" aria-labelledby="lecture-progress-title">
          <div class="lecture-progress-heading">
            <h3 id="lecture-progress-title">{{ $t('Tiến trình tạo âm thanh') }}</h3>
            <strong aria-hidden="true">{{ generationPercent }}%</strong>
          </div>
          <div class="lecture-progress-track" role="progressbar" aria-labelledby="lecture-progress-title" :aria-valuenow="generationPercent" aria-valuemin="0" aria-valuemax="100">
            <span :style="{ transform: `scaleX(${generationPercent / 100})` }" />
          </div>
          <p class="lecture-progress-status" :class="{ failed: generationError }" role="status">
            {{ generationError ? $t(generationError) : cancelling ? $t('Đang dừng tạo âm thanh…') : $t(stageLabels[generationProgress.stage], [generationProgress.completed, generationProgress.total]) }}
          </p>
          <button v-if="canCancelGeneration" type="button" class="btn small danger" :disabled="cancelling" @click="cancelGeneration"><UiIcon name="close" />{{ $t('Hủy yêu cầu') }}</button>
        </section>
      </section>
      <section class="panel helper-panel"><UiIcon name="mic" /><h3>{{ $t("Mang âm sắc của riêng bạn") }}</h3><p>{{ $t("Thêm bản ghi âm mẫu để tạo giọng đọc phù hợp với nội dung của bạn.") }}</p><button type="button" class="text-button" :disabled="speechBusy" @click="voicePicker.add()"><UiIcon name="plus" />{{ $t('Thêm giọng mới') }}</button></section>
    </aside>
  </div>
</template>

<style scoped>
.editor-header-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.editor-meta-right { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.lecture-progress { display: grid; gap: 8px; margin-top: 16px; padding: 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-raised); }
.lecture-progress-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.lecture-progress-heading h3 { margin: 0; font-size: 14px; }
.lecture-progress-heading strong { color: var(--accent); font-size: 14px; font-variant-numeric: tabular-nums; }
.lecture-progress-track { height: 8px; overflow: hidden; border-radius: 8px; background: var(--accent-soft); }
.lecture-progress-track span { display: block; height: 100%; transform-origin: left; background: var(--accent); border-radius: inherit; transition: transform 220ms ease-out; }
.lecture-progress-status { margin: 0; color: var(--muted); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.lecture-progress-status.failed { color: var(--danger); }
@media (prefers-reduced-motion: reduce) { .lecture-progress-track span { transition: none; } }
</style>

<script setup>
import { computed } from 'vue';
import { useAccountTier } from '@/composables/useAccountTier';
const props=defineProps({scope:{type:String,default:'all'},showUpgrade:{type:Boolean,default:true}});
const {tier,limits,usage,openUpgrade}=useAccountTier();
const rows=computed(()=>[
  {key:'lectures',label:'Lượt tạo giọng hôm nay',value:usage.value.lectures_today||0,max:limits.value.lecturesPerDay},
  {key:'books',label:'Sách nói hôm nay',value:usage.value.books_today||0,max:limits.value.booksPerDay},
  {key:'books',label:'Hàng đợi đang xử lý',value:usage.value.active_book_jobs||0,max:limits.value.maxActiveBookJobs},
  {key:'voices',label:'Giọng riêng',value:usage.value.custom_voices||0,max:limits.value.maxVoices},
].filter(row=>props.scope==='all'||row.key===props.scope));
const ratioOf = (row) => {
  if (row.max == null) return 0;
  if (row.max <= 0) return row.value > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, row.value / row.max));
};
</script>
<template><section v-if="tier" class="account-usage"><div class="usage-heading"><span class="pill" :class="tier.effective_class !== 'free' ? tier.effective_class : ''"><span :class="tier.effective_class !== 'free' ? `tier-text-${tier.effective_class}` : ''">{{ ({free:'Free',gold:'Gold',diamond:'Diamond'})[tier.effective_class] }}</span></span><button v-if="showUpgrade" type="button" class="text-button" @click="openUpgrade()">{{ $t('Nâng cấp / Gia hạn gói') }}</button></div><div v-for="row in rows" :key="row.label" class="usage-row"><div><span>{{ $t(row.label) }}</span><b>{{ row.value }} / {{ row.max??$t('Không giới hạn') }}</b></div><div v-if="row.max != null" class="usage-track" role="progressbar" :aria-valuenow="Math.min(row.value, row.max)" aria-valuemin="0" :aria-valuemax="row.max" :aria-label="$t(row.label)"><span class="usage-fill" :class="{ 'is-full': ratioOf(row) >= 1, 'is-warn': ratioOf(row) >= 0.85 && ratioOf(row) < 1 }" :style="{ transform: `scaleX(${ratioOf(row)})` }" /></div></div><small class="text-muted">{{ $t('Hạn mức ngày làm mới lúc 00:00 giờ Việt Nam. Lượt đã nhận xử lý vẫn được tính nếu xóa lịch sử hoặc xử lý lỗi.') }}</small></section></template>
<style scoped>.account-usage{display:grid;gap:15px}.usage-heading,.usage-row>div{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 12px}.usage-row>div>span{min-width:0}.usage-row{font-size:12px}.usage-row b{white-space:nowrap;font-variant-numeric:tabular-nums}.usage-track{display:block;width:100%;height:6px;margin-top:8px;border-radius:999px;background:var(--line);overflow:hidden}.usage-fill{display:block;width:100%;height:100%;border-radius:inherit;background:var(--accent);transform-origin:left;transition:transform 220ms ease-out,background-color .2s}.usage-fill.is-warn{background:var(--warning)}.usage-fill.is-full{background:var(--danger)}.usage-heading .text-button{font-size:11px}.account-usage>small{font-size:11px;line-height:1.65}@media(prefers-reduced-motion:reduce){.usage-fill{transition:none}}</style>

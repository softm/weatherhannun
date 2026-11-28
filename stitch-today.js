/* Stitch TODAY screen 0f4b26a4c2f74835b4e76fbb6d3c57c7.
 * Preserve source visual structure; hydrate all dynamic values from app.js.
 * No mock weather, users, real-time observations, or nonfunctional controls.
 */
(function(){
 'use strict';
 var latest=null, view=null, nodes=null, stitchSpeech=null, stitchSentence='';
 var fmt=(v,d=0)=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?'--':Number(v).toFixed(d).replace(/\.0+$/,'');
 var cell=(a,i)=>Array.isArray(a)?a[i]:undefined;
 var short=t=>t&&t.includes('T')?t.slice(11,16):'--:--';
 var clock=t=>t?new Date(t).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'}):'--:--';
 var leaf=(parent,text)=>Array.from(parent.querySelectorAll('span,div,p,b,strong')).find(e=>!e.children.length&&e.textContent.replace(/\s+/g,' ').trim()===text)||null;
 var put=(node,value)=>{if(node)node.textContent=value};
 function stitchSpeaking(index){nodes?.briefMessage?.querySelectorAll('.stitch-brief-sentence').forEach((node,i)=>node.classList.toggle('is-speaking',i===index));}
 function stopStitchSpeech(message){if('speechSynthesis' in window)window.speechSynthesis.cancel();stitchSpeech=null;stitchSpeaking(-1);if(nodes?.briefPlay){nodes.briefPlay.classList.remove('is-playing');nodes.briefPlay.setAttribute('aria-pressed','false');nodes.briefPlay.querySelector('.material-symbols-outlined').textContent='volume_up';nodes.briefPlay.querySelector('span:last-child').textContent='브리핑 듣기';}put(nodes?.briefStatus,message||'10초 요약 음성');}
 function playDeviceSpeech(){if(!stitchSentence||!('speechSynthesis' in window)){put(nodes?.briefStatus,'음성 재생을 지원하지 않습니다.');return;}var utterance=new SpeechSynthesisUtterance(stitchSentence);utterance.lang='ko-KR';utterance.rate=1;utterance.onboundary=function(event){var list=[...nodes.briefMessage.querySelectorAll('.stitch-brief-sentence')],index=0;list.forEach((node,i)=>{if(Number(node.dataset.start)<=event.charIndex)index=i;});stitchSpeaking(index);put(nodes.briefStatus,(index+1)+' / '+list.length+' 문장 재생 중');};utterance.onend=function(){stopStitchSpeech('기기 음성 재생 완료');};utterance.onerror=function(){stopStitchSpeech('재생하지 못했습니다. 다시 눌러 주세요.');};stitchSpeech=utterance;stitchSpeaking(0);nodes.briefPlay.classList.add('is-playing');nodes.briefPlay.setAttribute('aria-pressed','true');nodes.briefPlay.querySelector('.material-symbols-outlined').textContent='stop';nodes.briefPlay.querySelector('span:last-child').textContent='재생 멈춤';put(nodes.briefStatus,'기기 음성으로 재생 중');window.speechSynthesis.cancel();try{const korean=window.speechSynthesis.getVoices?.().find(v=>/^ko([-_]|$)/i.test(v.lang));if(korean)utterance.voice=korean;window.speechSynthesis.speak(utterance);}catch(error){stopStitchSpeech('기기 음성 재생에 실패했습니다. 음성 언어 설정을 확인해 주세요.');}}
 function playStitchSpeech(){if(stitchSpeech){stopStitchSpeech('재생을 멈췄습니다.');return;}playDeviceSpeech();}
 function renderStitchBrief(text,context){if(!nodes?.briefMessage)return;stitchSentence=String(text||'');var parts=stitchSentence.match(/[^.!?。！？]+[.!?。！？]?\s*/g)||[stitchSentence],highlighter=window.WeatherBriefingHighlights;nodes.briefMessage.replaceChildren();parts.forEach((part,index)=>{var span=document.createElement('span');span.className='stitch-brief-sentence';span.dataset.start=String(parts.slice(0,index).join('').length);if(highlighter)highlighter.render(span,part,context);else span.textContent=part;nodes.briefMessage.append(span);});}
 function condition(code,day){
  if(window.WeatherIcons)return window.WeatherIcons.describe(code,day);
  return {name:'날씨 정보 없음',key:'unknown'};
 }
 function hourPreviewLabel(time){
  return typeof time==='string'&&time.includes('T')?time.slice(11,13)+'시':'선택 시간';
 }
 function renderPrimaryWeather(current,previewTime){
  if(!nodes||!current)return;
  var shown=condition(current.weather_code,current.is_day);
  put(nodes.temperature,fmt(current.temperature_2m));
  put(nodes.sky,(previewTime?hourPreviewLabel(previewTime)+' · ':'')+shown.name);
  put(nodes.feels,previewTime?'시간별 예보':'체감 '+fmt(current.apparent_temperature,1)+'°');
  nodes.hero?.classList.toggle('is-hour-preview',!!previewTime);
  if(nodes.weatherVisual&&window.WeatherIcons)window.WeatherIcons.render(nodes.weatherVisual,current.weather_code,current.is_day,'weather-glyph--hero');
 }
 function hours(w){
  var h=w.hourly||{}, ts=h.time||[],n=w.current?.time||'';
  var start=ts.findIndex(t=>t.slice(0,13)>=n.slice(0,13));if(start<0)start=0;
  return ts.slice(start,start+24).map((time,k)=>{
   var i=k+start;
   return {time,temp:cell(h.temperature_2m,i),rain:cell(h.precipitation_probability,i),
    mm:cell(h.precipitation,i),wind:cell(h.wind_speed_10m,i),gust:cell(h.wind_gusts_10m,i),
    humid:cell(h.relative_humidity_2m,i),uv:cell(h.uv_index,i),day:cell(h.is_day,i),code:cell(h.weather_code,i)};
  });
 }
 function activityRow(h){
  return {time:h?.time,temp:h?.temp,rain:h?.rain,mm:h?.mm,wind:h?.wind,gust:h?.gust,
   humidity:h?.humid,uv:h?.uv,isDay:h?.day,code:h?.code};
 }
 function score(kind,h,following){
  var core=window.WeatherActivityCore;
  if(!core)return null;
  var result=core.evaluate(kind,activityRow(h),(following||[]).map(activityRow));
  return result.available&&Number.isFinite(result.score)?result.score:null;
 }
 function best(kind,hours){
  var win=null;
  for(var i=0;i<Math.min(22,hours.length-2);i++){
   var nums=[0,1,2].map(offset=>score(kind,hours[i+offset],hours.slice(i+offset+1,i+offset+7)));
   if(nums.some(x=>x===null))continue;
   var s=Math.round(nums.reduce((a,b)=>a+b,0)/3);
   if(!win||s>win.score)win={score:s,from:hours[i].time,to:hours[i+2].time};
  }
  return win;
 }
 function go(tab){
  (document.querySelector('.desktop-nav [data-view="'+tab+'"]')||document.querySelector('.mobile-nav [data-view="'+tab+'"]')||document.querySelector('[data-view="'+tab+'"]'))?.click();
 }
 function activity(kind){
  document.querySelector('[data-activity="'+kind+'"]')?.click();
  go('activity');
 }
 function decorateNav(){
  var map={today:'wb_sunny',hourly:'schedule',weekly:'calendar_month',activity:'directions_run',map:'map'};
  document.querySelectorAll('.mobile-nav button[data-view]').forEach(b=>{
   var icon=b.querySelector('.stitch-tab-icon');
   if(icon&&map[b.dataset.view])icon.innerHTML='<span class="material-symbols-outlined" aria-hidden="true">'+map[b.dataset.view]+'</span>';
  });
 }
 function createWeeklyRail(){
  var section=document.createElement('section');
  section.className='stitch-week-rail';
  section.innerHTML='<div class="stitch-rail-heading"><div><span>7-DAY FORECAST</span><h2>주간예보</h2></div><button type="button">전체 보기 <span aria-hidden="true">›</span></button></div><div class="stitch-week-list" aria-live="polite"><p>주간 예보를 불러오는 중…</p></div>';
  section.querySelector('button').addEventListener('click',()=>go('weekly'));
  return section;
 }
 function arrangeDashboard(section,noteSource,weekly){
  var [hero,air,brief,actions,hour,metrics,notice]=section,root=hero.parentElement;
  var items=[[hero,'hero'],[noteSource,'source'],[air,'air'],[brief,'brief'],[actions,'actions'],[hour,'hourly'],[metrics,'metrics'],[weekly,'weekly'],[notice,'notice']];
  items.forEach(([node,name])=>node.classList.add('stitch-dashboard-'+name));
  var main=document.createElement('div'),rail=document.createElement('aside');
  main.className='stitch-dashboard-main';rail.className='stitch-dashboard-rail';rail.setAttribute('aria-label','오늘의 상세 날씨 정보');
  var auxiliary=document.createElement('details');auxiliary.className='home-auxiliary';
  var auxiliaryTitle=document.createElement('summary');auxiliaryTitle.textContent='생활·농업 지표와 데이터 안내';
  var transparency=document.createElement('a');transparency.href='./data-status.html';transparency.textContent='데이터 출처·발표 시각·갱신 상태 확인';
  auxiliary.append(auxiliaryTitle,metrics,notice,noteSource,transparency);
  var media=window.matchMedia('(min-width: 1024px)');
  function apply(){
   var extras=[...root.querySelectorAll('.outfit-decision-card')];
   if(media.matches){
    main.replaceChildren(hero,hour,actions,...extras);
    rail.replaceChildren(air,weekly,auxiliary);
    root.replaceChildren(main,rail);
   }else root.replaceChildren(hero,hour,actions,...extras,air,weekly,auxiliary);
  }
  root.classList.add('stitch-dashboard-grid');
  apply();media.addEventListener?.('change',apply);
 }
 function setup(section){
  var [hero,air,brief,actions,hour,metrics,notice]=section;
  var cards=[...actions.querySelectorAll('article')];
  nodes={
   hero,air,brief,actions,hour,metrics,notice,cards,
   weatherVisual:hero.querySelector('[data-weather-visual]'),
   temperature:hero.querySelector('[data-official-temp]')||leaf(hero,'22'),sky:leaf(hero,'대체로 맑음'),feels:leaf(hero,'체감 23.5°'),
   high:leaf(hero,'최고 25°'),low:leaf(hero,'최저 14°'),updated:leaf(hero,'조회 중'),
   source:hero.querySelector('[data-official-source]')||leaf(hero,'기상 모델 예보 연결'),airText:air.querySelector('[data-official-air-grade]'),airAdvice:air.querySelector('[data-official-air-advice]'),
   briefName:leaf(brief,'삼청동 기상브리핑'),briefMessage:brief.querySelector('p'),briefPlay:brief.querySelector('[data-stitch-brief-play]'),briefRoom:brief.querySelector('[data-stitch-brief-room]'),briefStatus:brief.querySelector('[data-stitch-brief-status]'),
   actionPlace:leaf(actions,'삼청동 기준'),
   hourlyBanner:leaf(hour,'강수 예보 확인 중'),
   sunset:leaf(metrics,'오후 7시 28분 (19:28)'),daylight:leaf(metrics,'9시간 47분'),
   community:leaf(notice,'내 관심 기상 조건을 설정하여 알림을 확인하세요.'),
   track:document.getElementById('stitchHourlyTrack'),
   matrix:metrics.querySelector('.grid.grid-cols-2')
  };
  if(nodes.weatherVisual&&window.WeatherIcons)window.WeatherIcons.render(nodes.weatherVisual,null,1,'weather-glyph--hero');
  // Turn non-live original demo numbers into placeholders before displaying.
  [nodes.temperature,nodes.high,nodes.low,nodes.feels,nodes.updated].forEach(n=>put(n,'--'));
  // The imported prototype also contains sample hourly values. Never expose
  // those as real weather while the first forecast is still loading.
  nodes.track?.replaceChildren();
  put(nodes.hourlyBanner,'실제 시간별 예보를 불러오는 중');
  put(nodes.airText,'대기질 예측을 불러오는 중…');
  put(nodes.airAdvice,'PM10·PM2.5 정보를 확인하고 있습니다.');
  var openAir=function(){go('air');};
  air.addEventListener('click',openAir);air.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();openAir();}});
  put(nodes.briefMessage,'현재 지역의 기상 예보를 분석 중입니다.');
  // Current conditions and the day summary share one compact home surface.
  var flowSlot=document.createElement('div');flowSlot.dataset.briefDayFlow='';
  var player=brief.querySelector('.stitch-briefing-player');
  var combined=document.createElement('div');combined.className='stitch-unified-briefing stitch-current-briefing';
  var narrator=brief.children[1];narrator.classList.add('stitch-restored-narrator');
  nodes.briefMessage.hidden=false;
  var modes=document.querySelector('.briefing-mode');
  if(modes){player.prepend(modes);modes.addEventListener('click',function(e){if(e.target.closest('[data-brief-mode]')){stopStitchSpeech('길이를 바꿨습니다. 재생 버튼을 눌러 주세요.');if(latest)render(latest);}});}
  combined.append(flowSlot,narrator,player);
  hero.append(combined);hero.classList.add('stitch-current-combined');
  var context=document.createElement('details');context.className='stitch-current-context';
  var contextTitle=document.createElement('summary');contextTitle.textContent='어제 비교·공식 특보 확인';context.append(contextTitle);
  hero.querySelectorAll('.daily-delta-block,.official-glance-line').forEach(function(item){context.append(item);});
  hero.append(context);
  nodes.briefPlay?.addEventListener('click',playStitchSpeech);
  nodes.briefRoom?.addEventListener('click',function(){go('briefing');});
  if(nodes.matrix)[...nodes.matrix.children].forEach(card=>{
   put(card.querySelector('.font-tabular-metric'),'--');
   put(card.querySelector('p'),'예보 연결 중…');
  });
  // Reuse the live recommendation nodes so home and activity settings share one ranking.
  var quick=document.getElementById('quickActivity'),lead=document.getElementById('decisionLead');
  if(cards[0]&&quick&&lead)cards[0].parentElement.replaceChildren(lead,quick);
  var noteSource=document.createElement('p');
  noteSource.className='stitch-source-note';noteSource.textContent='기상청 공식 예보 · AirKorea 관측';
  hero.insertAdjacentElement('afterend',noteSource);
  var weekly=createWeeklyRail();
  nodes.weekly=weekly;nodes.weekList=weekly.querySelector('.stitch-week-list');
  arrangeDashboard(section,noteSource,weekly);
  hour.querySelector('h2')?.addEventListener('click',()=>go('hourly'));
  if(notice){
   notice.tabIndex=0;notice.setAttribute('role','button');notice.style.cursor='pointer';
   var alerts=()=>{go('notifications');setTimeout(()=>document.querySelector('.watch-settings')?.scrollIntoView({behavior:'smooth',block:'center'}),80);};
   notice.addEventListener('click',alerts);
   notice.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();alerts();}});
  }
 }
 function airGrade(v,arr){if(v===null||v===undefined||!Number.isFinite(+v))return '정보 없음';
  return v<=arr[0]?'좋음':v<=arr[1]?'보통':v<=arr[2]?'나쁨':'매우 나쁨';
 }
 function render(data){
  if(!nodes||!data?.weather?.current)return;
  var w=data.weather,c=w.current,d=w.daily||{},h=hours(w),now=h[0]||{},
      current=condition(c.weather_code,c.is_day),loc=data.loc?.name||'현재 지역';
  renderPrimaryWeather(c);
  put(nodes.high,'최고 '+fmt(cell(d.temperature_2m_max,0))+'°');
  put(nodes.low,'최저 '+fmt(cell(d.temperature_2m_min,0))+'°');
  put(nodes.updated,(data.status==='live'?'조회 ':'저장 ')+clock(data.at));
  put(nodes.source,data.status==='cached-error'?'연결 실패 · 저장된 예보':'기상 모델 예보 연결');
  nodes.source?.classList.toggle('stitch-state-error',data.status==='cached-error');
  var air=data.air?.current||{},pm=airGrade(air.pm10,[30,80,150]),fine=airGrade(air.pm2_5,[15,35,75]);
  put(nodes.airText,pm==='정보 없음'?'대기질 예측 정보 없음':pm.includes('나쁨')||fine.includes('나쁨')?'대기질 주의 · 활동 전 확인':'대기질 모델 예측 · 실외 활동 참고');
  put(nodes.airAdvice,pm==='정보 없음'?'대기질 정보를 다시 확인해 주세요.':pm.includes('나쁨')||fine.includes('나쁨')?'외출 전 마스크를 준비하고 환기는 짧게 하세요.':'환기와 야외활동에 무난해요.');
  // Retain original colored 2-chip presentation while replacing fictional values.
  ['[data-official-pm10]','[data-official-pm25]'].forEach((selector,i)=>{var el=nodes.air.querySelector(selector);if(el){el.textContent=(i?'초미세 ':'미세 ')+(i?fine:pm)+' '+fmt(i?air.pm2_5:air.pm10)+'㎍/㎥';el.title='AirKorea 관측값';}});
  put(nodes.briefName,loc+' 기상브리핑');
  // The Stitch prototype has amber/emerald emphasis, but a textContent
  // update used to erase all inline colors. Render weather-backed semantic
  // highlights as safe text nodes and marks instead of unescaped HTML.
  var summary=document.getElementById('briefingText')?.textContent;
  var fallback=current.name+' · 시간별 예보를 확인해 주세요.';
  var sentence=summary||fallback;
  var briefing=window.WeatherHannunBriefingCore?.analyse(data);
  nodes.briefMessage?.classList.add('stitch-caster-briefing');
  renderStitchBrief(sentence,{where:loc,events:briefing?.events||[]});
  put(nodes.actionPlace,loc+' 기준');
  var rainWindow=h.slice(0,12),rainComplete=rainWindow.length===12&&rainWindow.every(x=>Number.isFinite(x.rain)&&Number.isFinite(x.mm));
  var next=rainWindow.find(x=>Number.isFinite(x.rain)&&x.rain>=50||Number.isFinite(x.mm)&&x.mm>=.3);
  put(nodes.hourlyBanner,next?short(next.time)+' 비 신호 '+(Number.isFinite(next.rain)&&next.rain>=50?fmt(next.rain)+'%':fmt(next.mm,1)+'mm/h'):rainComplete?'12시간 뚜렷한 강수 신호 낮음':'강수 자료 일부 누락');
  if(nodes.track){
   nodes.track.replaceChildren();
   h.slice(0,12).forEach((item,i)=>{
    var cond=condition(item.code,item.day);
    var b=document.createElement('button');b.type='button';
    b.className='stitch-hour-cell flex flex-col items-center justify-between min-w-[72px] h-32 py-space-sm rounded-xl shrink-0 shadow-sm '+(i?'bg-white border border-slate-200/80 text-slate-800':'stitch-hour-current bg-gradient-to-b from-blue-500 to-blue-600 text-white shadow-blue-500/20');
    b.setAttribute('aria-label',(i?short(item.time):'현재 '+short(item.time))+' '+cond.name+', 기온 '+fmt(item.temp)+'도, 비 '+fmt(item.rain)+'퍼센트 상세');
    if(!i)b.setAttribute('aria-current','time');
    var hour=document.createElement('span');hour.className='font-label-sm text-label-sm font-semibold';hour.textContent=i?' '+item.time.slice(11,13)+'시':'현재';
    var ic=document.createElement('span');ic.className='stitch-hour-weather';ic.setAttribute('aria-hidden','true');
    ic.innerHTML=window.WeatherIcons?window.WeatherIcons.markup(item.code,item.day,'weather-glyph--tile'):'<span class="weather-glyph-fallback" aria-hidden="true">?</span>';
    var num=document.createElement('div');num.className='flex flex-col items-center';
    var temp=document.createElement('span');temp.className='font-tabular-metric text-tabular-metric font-bold';temp.textContent=fmt(item.temp)+'°';
    var rain=document.createElement('span');rain.className='font-label-sm text-label-sm mt-0.5';rain.textContent='비 '+fmt(item.rain)+'%';
    num.append(temp,rain);b.append(hour,ic,num);
    b.addEventListener('click',()=>{
     go('hourly');window.dispatchEvent(new CustomEvent('weatherhannun:select-hour',{detail:{time:item.time}}));
    });
    nodes.track.appendChild(b);
   });
  }
  var values=[
   [fmt(now.rain)+'%',next?'다음 비 신호 '+short(next.time)+' ('+(Number.isFinite(next.rain)&&next.rain>=50?fmt(next.rain)+'%':fmt(next.mm,1)+'mm/h')+')':rainComplete?'12시간 내 뚜렷한 강수 신호 낮음':'강수 자료 일부 누락'],
   [fmt(c.relative_humidity_2m)+'%','상대습도 (기상 모델)'],
   [Number.isFinite(c.wind_speed_10m)?fmt(c.wind_speed_10m/3.6,1)+' m/s':'-- m/s','풍속 '+fmt(c.wind_speed_10m)+'km/h · 돌풍 '+fmt(now.gust)+'km/h'],
   [fmt(now.uv)+' UV',+now.uv>=6?'자외선 차단 권장':'자외선 예보 지수']
  ];
  [...nodes.matrix?.children||[]].forEach((card,i)=>{
   put(card.querySelector('.font-tabular-metric'),values[i][0]);
   put(card.querySelector('p'),values[i][1]);
  });
  var sunset=cell(d.sunset,0)||'';
  put(nodes.sunset,sunset?short(sunset)+' (KST)':'정보 없음');
  var nowMinutes=(c.time||'').slice(11,16).split(':').map(Number),
      endMinutes=sunset.slice(11,16).split(':').map(Number);
  if(sunset&&nowMinutes.length===2&&endMinutes.length===2){
   var diff=Math.max(0,endMinutes[0]*60+endMinutes[1]-nowMinutes[0]*60-nowMinutes[1]);
   put(nodes.daylight,Math.floor(diff/60)+'시간 '+(diff%60)+'분');
  }else put(nodes.daylight,'정보 없음');
  if(nodes.weekList){
   var dates=d.time||[],days=Math.min(3,dates.length);
   nodes.weekList.replaceChildren();
   if(!days){var empty=document.createElement('p');empty.textContent='주간 예보 정보 없음';nodes.weekList.append(empty);}
   for(var i=0;i<days;i++){
    var dayCondition=condition(cell(d.weather_code,i),1),button=document.createElement('button');
    button.type='button';button.className='stitch-week-row';button.setAttribute('aria-label',dates[i]+' '+dayCondition.name+', 최저 '+fmt(cell(d.temperature_2m_min,i))+'도, 최고 '+fmt(cell(d.temperature_2m_max,i))+'도, 비 '+fmt(cell(d.precipitation_probability_max,i))+'퍼센트');
    var date=document.createElement('span');date.className='stitch-week-date';date.innerHTML='<b></b><small></small>';
    date.querySelector('b').textContent=i===0?'오늘':new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',weekday:'short'}).format(new Date(dates[i]+'T12:00:00+09:00'));date.querySelector('small').textContent=dates[i].slice(5).replace('-','.');
    var icon=document.createElement('span');icon.className='stitch-week-icon';icon.setAttribute('aria-hidden','true');icon.innerHTML=window.WeatherIcons?window.WeatherIcons.markup(cell(d.weather_code,i),1,'weather-glyph--tile'):'?';
    var rain=document.createElement('span');rain.className='stitch-week-rain';rain.textContent='비 '+fmt(cell(d.precipitation_probability_max,i))+'%';
    var range=document.createElement('span');range.className='stitch-week-range';range.innerHTML='<small></small><b></b>';range.querySelector('small').textContent=fmt(cell(d.temperature_2m_min,i))+'°';range.querySelector('b').textContent=fmt(cell(d.temperature_2m_max,i))+'°';
    button.append(date,icon,rain,range);button.dataset.weekPreview=String(i);button.addEventListener('click',event=>{go('weekly');var target=document.querySelector('[data-week-index="'+event.currentTarget.dataset.weekPreview+'"]');if(target&&target.getAttribute('aria-expanded')!=='true')target.click();});nodes.weekList.append(button);
   }
  }
  put(nodes.community,'강수·저온·돌풍 알림 조건 설정 · 앱이 열려 있는 동안 알림');
 }
 function init(){
  var oldView=document.getElementById('view-today');if(!oldView)return;
  decorateNav();
  fetch('./stitch-today.template.html?v=43').then(r=>{if(!r.ok)throw Error('Stitch template '+r.status);return r.text();}).then(html=>{
   var host=document.createElement('div');host.id='stitch-live-dashboard';host.innerHTML=html;
   var group=[...host.firstElementChild.children].filter(x=>x.tagName==='SECTION');
   if(group.length!==7)throw Error('Stitch 원본 섹션 변경: '+group.length);
   var old=document.createElement('div');old.id='stitchLegacyToday';
   while(oldView.firstChild)old.appendChild(oldView.firstChild);
   oldView.append(host,old);view=host;setup(group);
   document.documentElement.dataset.stitchLive='true';
   if(window.__weatherhannunLatestData){latest=window.__weatherhannunLatestData;render(latest);}
   window.dispatchEvent(new CustomEvent('weatherhannun:stitch-ready'));
   if(latest)render(latest);
  }).catch(err=>{console.error('Stitch today fallback to existing dashboard',err);});
 }
 window.addEventListener('weatherhannun:data',e=>{latest=e.detail;if(view)render(latest);});
 window.addEventListener('weatherhannun:hour-preview',e=>{
  var detail=e.detail||{};
  if(detail.active)renderPrimaryWeather({temperature_2m:detail.temperature,weather_code:detail.code,is_day:detail.isDay},detail.time);
  else if(latest?.weather?.current)renderPrimaryWeather(latest.weather.current);
 });
 window.addEventListener('weatherhannun:forecast-result',e=>{
  if(e.detail?.ok!==false||latest||window.__weatherhannunLatestData||!nodes)return;
  put(nodes.temperature,'--');put(nodes.sky,'예보 연결 실패');put(nodes.feels,'잠시 후 다시 시도해 주세요.');
  put(nodes.updated,'연결 실패');put(nodes.hourlyBanner,'시간별 예보를 불러오지 못했습니다');
  put(nodes.briefMessage,'예보 연결이 지연되고 있습니다. 새로고침하면 다시 조회합니다.');
  put(nodes.airText,'대기질 연결 실패');put(nodes.airAdvice,'네트워크 상태를 확인해 주세요.');
 });
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();

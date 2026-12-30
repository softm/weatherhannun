const vm=require('node:vm'),assert=require('node:assert/strict')
const source=require('node:fs').readFileSync('app.js','utf8')
const code=source.slice(source.indexOf('async function loadNationalWeather('),source.indexOf('function searchDialogOpen('))
const text={textContent:''}
const ctx={window:{WeatherNationalCore:{cities:[{},{}]}},nationalBusy:false,nationalPayloads:null,nationalRetryTimer:0,
 nationalFetched:0,nationalFailed:false,nationalRefreshPending:0, $:id=>id==='nationalTime'?text:{},
 renderNationalWeather(){text.textContent='오전 9시'},
 async fetchFreshNationalWeather(){assert.match(text.textContent,/오전 9시/);throw Error('offline')}
}
vm.runInNewContext(code+';loadNationalWeather(true)',ctx).then(()=>{
 assert.match(text.textContent,/오전 9시.*연결 실패/)
})

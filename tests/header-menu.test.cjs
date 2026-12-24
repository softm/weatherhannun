const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');

test('상단 조작은 좌측 햄버거 메뉴에 한 번씩 배치된다',()=>{
  const html=read('index.html');
  assert.match(html,/id="headerMenuButton"[^>]+aria-controls="headerMenuDrawer"/);
  assert.match(html,/id="headerMenuDrawer"[^>]+aria-hidden="true"/);
  for(const id of ['locationButton','refreshButton','settingsButton']){
    assert.equal((html.match(new RegExp(`id="${id}"`,'g'))||[]).length,1,id);
  }
  assert.match(html,/class="desktop-nav header-menu-nav"/);
});

test('햄버거 메뉴는 바깥 클릭과 ESC 및 기능 선택으로 닫힌다',()=>{
  const js=read('header-menu.js');
  assert.match(js,/backdrop\.addEventListener\('click'/);
  assert.match(js,/event\.key==='Escape'/);
  assert.match(js,/\[data-view\],#locationButton,#refreshButton/);
  assert.match(js,/aria-expanded/);
});

test('햄버거 메뉴 자산은 오프라인 셸에 포함된다',()=>{
  const sw=read('sw.js');
  assert.match(sw,/weatherhannun-shell-v117-desktop-nav/);
  assert.match(sw,/header-menu\.css\?v=2/);
  assert.match(sw,/header-menu\.js\?v=2/);
});

test('PC 빠른 메뉴는 7개 기존 화면을 공유하며 모바일/드로어 ID를 중복하지 않는다',()=>{
  const html=read('index.html'),css=read('header-menu.css'),app=read('app.js');
  const nav=html.match(/<nav class="desktop-quick-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(nav);
  assert.deepEqual([...nav.matchAll(/data-view="([^"]+)"/g)].map(x=>x[1]),['today','briefing','hourly','weekly','activity','map','compare']);
  assert.equal([...nav.matchAll(/aria-current="page"/g)].length,1);
  assert.match(html,/<nav class="mobile-nav"/);
  assert.match(css,/\.desktop-quick-nav\{display:none\}/);
  assert.match(css,/@media\(min-width:711px\)/);
  assert.match(css,/html:not\(\[data-native-insets="true"\]\) \.topbar\{position:sticky;top:0;height:auto/);
  assert.match(app,/querySelectorAll\("\[data-view\]"\)/);
  assert.match(app,/classList\.contains\("nav-button"\)/);
  assert.match(read('sw.js'),/header-menu\.css\?v=2/);
  assert.match(html,/header-menu\.css\?v=2/);
});

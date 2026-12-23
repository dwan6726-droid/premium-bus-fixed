'use strict';
const $=id=>document.getElementById(id);
const labels={available:'잔여',reserved:'탑승예정',boarded:'탑승완료'};
let state=null,selected=1,ticket=null,pin='',busy=false,polling=false,toastTimer,cameraStream=null,scanner=null,cameraGeneration=0;
function show(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3600);}
function online(ok){$('connection').textContent=ok?'서버 연결됨':'서버 연결 끊김';$('connection').classList.toggle('off',!ok);}
async function request(route,data,driver=false){
  const opts=data===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)};
  if(driver&&state?.pinRequired){if(!pin){pin=prompt('운전사 PIN을 입력해.')||'';if(!pin)throw new Error('PIN 입력을 취소했어.');}opts.headers['X-Driver-Pin']=pin;}
  let r;try{r=await fetch('/api/'+route,opts);online(true);}catch{online(false);throw new Error('서버와 연결되지 않았어.');}
  const result=await r.json();
  if(!r.ok){if(r.status===401)pin='';throw new Error(result.error||'오류가 발생했어.');}
  return result;
}
function apply(s){if(!state||s.revision>=state.revision){state=s;render();}}
async function refresh(){if(polling||busy)return;polling=true;try{apply(await request('state'));}catch{}finally{polling=false;}}
function stats(el){el.replaceChildren();for(const status of ['boarded','reserved','available']){const box=document.createElement('div');box.className='stat '+status;const label=document.createElement('span');label.textContent=labels[status];const count=document.createElement('strong');count.textContent=state.seats.filter(s=>s.status===status).length;box.append(label,count);el.append(box);}}
function render(){
  const route=state.origin+' → '+state.destination;for(const id of ['driverRoute','guestRoute','tvRoute'])$(id).textContent=route;
  for(const id of ['driverSummary','guestSummary','tvSummary'])stats($(id));
  const driver=$('driverSeats'),tv=$('tvSeats');driver.replaceChildren();tv.replaceChildren();
  for(const s of state.seats){
    const btn=document.createElement('button');btn.className='seat '+s.status+(s.number===selected?' selected':'');btn.textContent=s.number+'번';btn.setAttribute('aria-label',s.number+'번 · '+labels[s.status]);btn.setAttribute('aria-pressed',String(selected===s.number));btn.onclick=()=>{selected=s.number;render();};driver.append(btn);
    const tile=document.createElement('div');tile.className='seat '+s.status;tile.textContent=s.number;const status=document.createElement('small');status.textContent=labels[s.status];tile.append(status);tv.append(tile);
  }
  const s=state.seats[selected-1];$('selectedSeat').textContent=selected+'번';$('selectedStatus').textContent=labels[s.status];$('manual').disabled=busy||s.status!=='reserved';$('cancelBoard').disabled=busy||s.status!=='boarded';$('cancelReservation').disabled=busy||s.status!=='reserved';
  const select=$('guestSeat'),prev=select.value;select.replaceChildren();
  for(const s of state.seats){const option=document.createElement('option');option.value=String(s.number);option.textContent=s.number+'번 좌석'+(s.status==='available'?'':' · '+labels[s.status]);option.disabled=s.status!=='available';select.append(option);}
  if([...select.options].some(o=>o.value===prev&&!o.disabled))select.value=prev;
  else{const first=state.seats.find(s=>s.status==='available');select.value=first?String(first.number):'';}
  $('reserveForm').querySelector('button').disabled=busy||!state.seats.some(s=>s.status==='available');
}
async function act(route,data,driver=true){if(busy)return null;busy=true;if(state)render();try{const result=await request(route,data,driver);apply(result.state);return result;}catch(e){show(e.message);return null;}finally{busy=false;if(state)render();refresh();}}
for(const button of document.querySelectorAll('.tab'))button.onclick=()=>{for(const tab of document.querySelectorAll('.tab'))tab.classList.toggle('active',tab===button);for(const page of ['driver','guest','tv'])$(page).hidden=page!==button.dataset.page;refresh();};
function clock(){const value=new Intl.DateTimeFormat('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'}).format(new Date());$('clock').textContent=value;$('tvClock').textContent=value;}
clock();setInterval(clock,1000);
$('reserveForm').onsubmit=async e=>{
  e.preventDefault();const seat=Number($('guestSeat').value),name=$('guestName').value.trim();
  if(!seat)return show('예약 가능한 좌석이 없어.');
  const result=await act('reserve',{seat},false);if(!result)return;
  ticket={...result.ticket,name};drawTicket();show(seat+'번 좌석 예약 완료!');
};
function drawTicket(){
  if(!ticket)return;const container=$('ticket');container.hidden=false;container.replaceChildren();
  const heading=document.createElement('h2');heading.textContent=ticket.seat+'번 좌석 · 예약 완료';
  const route=document.createElement('p');route.textContent=ticket.origin+' → '+ticket.destination;
  const name=document.createElement('p');name.textContent=ticket.name?ticket.name+' 님':'QR 승차권';
  const img=document.createElement('img');img.alt='예약번호 '+ticket.code+' QR 코드';img.src='/api/qr?code='+encodeURIComponent(ticket.code);img.onerror=()=>show('QR 이미지 오류: 아래 예약번호로 검표할 수 있어.');
  const hint=document.createElement('p');hint.textContent='예약번호 (수동검표용)';
  const code=document.createElement('code');code.textContent=ticket.code;
  const copy=document.createElement('button');copy.textContent='예약번호 복사';copy.onclick=async()=>{try{await navigator.clipboard.writeText(ticket.code);show('예약번호를 복사했어.');}catch{show('예약번호를 직접 복사해 줘.');}};
  container.append(heading,route,name,img,hint,code,copy);
}
$('manual').onclick=async()=>{const result=await act('manual',{seat:selected});if(result)show(selected+'번 탑승완료');};
$('cancelBoard').onclick=async()=>{if(!confirm(selected+'번 좌석의 검표를 취소할까? 예약은 유지돼.'))return;if(await act('cancel-board',{seat:selected}))show('탑승예정으로 변경했어.');};
$('cancelReservation').onclick=async()=>{if(!confirm(selected+'번 좌석의 예약을 취소할까?'))return;if(await act('cancel-reservation',{seat:selected}))show('예약을 취소했어.');};
$('reset').onclick=async()=>{if(!confirm('모든 좌석의 예약과 탑승 기록을 초기화할까?'))return;if(await act('reset',{}))show('좌석을 초기화했어.');};
$('route').onclick=()=>{if(!state)return;$('origin').value=state.origin;$('destination').value=state.destination;$('routeDialog').showModal();};
$('routeForm').onsubmit=async e=>{e.preventDefault();if(await act('route',{origin:$('origin').value,destination:$('destination').value})){$('routeDialog').close();show('운행정보 저장 완료');}};
$('announce').onclick=()=>{if(!state)return;$('announcement').value='안녕하십니까. '+state.destination+'행 프리미엄 고속버스입니다. 손님 여러분은 안전벨트를 착용해 주시기 바랍니다.';$('announceDialog').showModal();};
$('announceForm').onsubmit=e=>{e.preventDefault();if(!('speechSynthesis' in window))return show('이 브라우저는 음성 안내를 지원하지 않아.');const utterance=new SpeechSynthesisUtterance($('announcement').value);utterance.lang='ko-KR';speechSynthesis.cancel();speechSynthesis.speak(utterance);};
$('stopSpeech').onclick=()=>window.speechSynthesis?.cancel();
$('scan').onclick=()=>{$('scanCode').value='';$('scanDialog').showModal();};
async function scanCode(code){if(!code.trim())return show('QR을 스캔하거나 예약번호를 입력해.');const result=await act('scan',{code});if(result){$('scanDialog').close();selected=result.seat;render();show(result.seat+'번 좌석 탑승완료');}}
$('scanForm').onsubmit=e=>{e.preventDefault();scanCode($('scanCode').value);};
async function stopCamera(){cameraGeneration++;if(cameraStream){for(const track of cameraStream.getTracks())track.stop();cameraStream=null;}$('video').hidden=true;if(scanner){const old=scanner;scanner=null;try{await old.stop();old.clear();}catch{}}}
$('scanDialog').addEventListener('close',stopCamera);
function loadScanner(){return new Promise((resolve,reject)=>{if(window.Html5Qrcode)return resolve();const script=document.createElement('script');script.src='https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';script.onload=resolve;script.onerror=reject;document.head.append(script);});}
$('startCamera').onclick=async()=>{
  if(!navigator.mediaDevices?.getUserMedia)return show('HTTPS에서 카메라를 허용하거나 예약번호를 입력해.');
  await stopCamera();const gen=cameraGeneration;$('startCamera').disabled=true;
  try{
    if('BarcodeDetector' in window&&(await BarcodeDetector.getSupportedFormats()).includes('qr_code')){
      const detector=new BarcodeDetector({formats:['qr_code']});
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});
      if(gen!==cameraGeneration){stream.getTracks().forEach(t=>t.stop());return;}
      cameraStream=stream;const video=$('video');video.srcObject=stream;video.hidden=false;await video.play();
      const tick=async()=>{if(gen!==cameraGeneration||!cameraStream)return;try{const codes=await detector.detect(video);if(codes.length){await stopCamera();await scanCode(codes[0].rawValue);return;}}catch{}setTimeout(tick,250);};tick();
    }else{
      await loadScanner();if(gen!==cameraGeneration)return;scanner=new Html5Qrcode('qrReader');
      await scanner.start({facingMode:'environment'},{fps:8,qrbox:{width:200,height:200}},async result=>{await stopCamera();await scanCode(result);},()=>{});
    }
  }catch{await stopCamera();show('카메라를 열 수 없어. 예약번호를 직접 입력해.');}finally{$('startCamera').disabled=false;}
};
for(const btn of document.querySelectorAll('[data-close]'))btn.onclick=()=>btn.closest('dialog').close();
refresh();setInterval(refresh,1300);window.addEventListener('focus',refresh);

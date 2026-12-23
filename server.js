const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const QRCode = require('./vendor/QRCode');
const Level = require('./vendor/QRCode/QRErrorCorrectLevel');
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const dataFile = path.join(dataDir, 'state.json');
const driverPin = process.env.DRIVER_PIN || '';
const fresh = () => ({ origin:'서울경부', destination:'부산', seats:Array.from({length:21},(_,i)=>({number:i+1,status:'available'})), revision:0 });
fs.mkdirSync(dataDir,{recursive:true});
let state;
try { state=JSON.parse(fs.readFileSync(dataFile,'utf8')); } catch(e) { if(e.code!=='ENOENT') throw e; state=fresh(); }
function commit(next) {
  next.revision = state.revision + 1;
  fs.writeFileSync(dataFile+'.tmp',JSON.stringify(next));
  fs.renameSync(dataFile+'.tmp',dataFile);
  state=next;
}
const publicState=()=>({origin:state.origin,destination:state.destination,revision:state.revision,pinRequired:!!driverPin,seats:state.seats.map(({number,status})=>({number,status}))});
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
async function body(req){
  let raw='';
  for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw fail('요청이 너무 커.',413);}
  try { return JSON.parse(raw||'{}'); } catch { throw fail('잘못된 요청이야.'); }
}
function seatOf(next,n){const seat=next.seats.find(s=>s.number===Number(n));if(!seat)throw fail('1~21번 좌석을 선택해.');return seat;}
function qrSVG(code){
  const qr=new QRCode(-1,Level.M);qr.addData(code);qr.make();
  const n=qr.getModuleCount(), parts=[];
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(qr.isDark(y,x))parts.push('M'+(x+4)+' '+(y+4)+'h1v1h-1z');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+(n+8)+' '+(n+8)+'" width="290" height="290" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="'+parts.join('')+'" fill="black"/></svg>';
}
const routes={'/':'index.html','/index.html':'index.html','/app.js':'app.js','/styles.css':'styles.css'};
const mimes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(req.method==='GET'&&url.pathname in routes){
      const file=path.join(__dirname,'public',routes[url.pathname]);
      res.writeHead(200,{'Content-Type':mimes[path.extname(file)],'Cache-Control':'no-store'});return res.end(fs.readFileSync(file));
    }
    if(req.method==='GET'&&url.pathname==='/api/state')return json(res,200,publicState());
    if(req.method==='GET'&&url.pathname==='/api/qr'){
      const code=url.searchParams.get('code')||'';
      if(!/^[A-F0-9]{12}$/.test(code))throw fail('예약번호가 올바르지 않아.');
      res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'});return res.end(qrSVG(code));
    }
    if(req.method!=='POST'||!url.pathname.startsWith('/api/'))throw fail('찾을 수 없어.',404);
    const b=await body(req);
    if(url.pathname!=='/api/reserve'&&driverPin&&req.headers['x-driver-pin']!==driverPin)throw fail('운전사 PIN이 필요하거나 틀렸어.',401);
    const next=structuredClone(state);
    let extra={};
    switch(url.pathname){
      case '/api/reserve': {
        const s=seatOf(next,b.seat);
        if(s.status!=='available')throw fail('이미 예약되었거나 탑승한 좌석이야.',409);
        let code;do{code=crypto.randomBytes(6).toString('hex').toUpperCase();}while(next.seats.some(x=>x.code===code));
        s.status='reserved';s.code=code;extra={ticket:{seat:s.number,code,origin:next.origin,destination:next.destination}};
        // Validate QR generation before committing the reservation.
        qrSVG(code);break;
      }
      case '/api/scan': {
        const code=String(b.code||'').trim().toUpperCase();
        const s=next.seats.find(x=>x.code===code&&code);
        if(!s)throw fail('유효한 예약번호가 아니야.',404);
        if(s.status==='boarded')throw fail('이미 탑승 완료된 승차권이야.',409);
        if(s.status!=='reserved')throw fail('예약된 승차권이 아니야.');
        s.status='boarded';extra={seat:s.number};break;
      }
      case '/api/manual':{
        const s=seatOf(next,b.seat);
        if(s.status!=='reserved')throw fail('탑승예정 좌석을 선택해.');
        s.status='boarded';extra={seat:s.number};break;
      }
      case '/api/cancel-board':{
        const s=seatOf(next,b.seat);if(s.status!=='boarded')throw fail('탑승완료 좌석을 선택해.');
        s.status='reserved';break;
      }
      case '/api/cancel-reservation':{
        const s=seatOf(next,b.seat);if(s.status!=='reserved')throw fail('탑승예정 좌석을 선택해.');
        s.status='available';delete s.code;break;
      }
      case '/api/route':{
        const origin=String(b.origin||'').trim(),destination=String(b.destination||'').trim();
        if(!origin||!destination||origin.length>40||destination.length>40)throw fail('출발지와 도착지를 1~40자로 입력해.');
        next.origin=origin;next.destination=destination;break;
      }
      case '/api/reset':{
        next.seats=fresh().seats;break;
      }
      default:throw fail('찾을 수 없어.',404);
    }
    commit(next);
    return json(res,200,{...extra,state:publicState()});
  }catch(e){if(!e.status)console.error(e);if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'서버 저장에 실패했어. 다시 시도해.'});else res.end();}
});
server.listen(Number(process.env.PORT)||3000,'0.0.0.0',()=>console.log('Premium Bus running'));

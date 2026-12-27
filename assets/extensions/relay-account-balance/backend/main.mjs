import {request as httpsRequest} from 'node:https';
function failure(e){
  const code=e.cause?.code||e.code;
  if(e.name==='TimeoutError'||['ABORT_ERR','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT'].includes(code))return 'timeout';
  if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'dns';
  if(['ECONNRESET','EPIPE','UND_ERR_SOCKET'].includes(code))return 'reset';
  if(/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code||''))return 'certificate';
  if(code==='ECONNREFUSED')return 'refused';
  return 'network';
}
// Do not queue any login data until the TLS handshake has succeeded.
async function loginRequest(url,headers,body){
  const payload=JSON.stringify({username:body.username,password:body.password});
  for(let attempt=0;attempt<2;attempt++){
    let sent=false;
    try{
      return await new Promise((resolve,reject)=>{
        const req=httpsRequest(url,{agent:false,method:'POST',rejectUnauthorized:true,
          headers:{...headers,'Content-Length':Buffer.byteLength(payload)},signal:AbortSignal.timeout(9000)},res=>{
          const chunks=[];let size=0;
          res.on('error',reject);
          res.on('aborted',()=>reject(Object.assign(new Error(),{code:'ECONNRESET'})));
          res.on('data',chunk=>{size+=chunk.length;if(size>1048576)res.destroy(new Error('response too large'));else chunks.push(chunk)});
          res.on('end',()=>resolve({status:res.statusCode,ok:res.statusCode>=200&&res.statusCode<300,
            headers:{getSetCookie:()=>res.headers['set-cookie']||[]},json:async()=>JSON.parse(Buffer.concat(chunks).toString('utf8'))}));
        });
        req.once('error',reject);
        req.once('socket',socket=>socket.once('secureConnect',()=>{
          if(req.destroyed)return;
          if(!socket.authorized){req.destroy(Object.assign(new Error(),{code:'CERT_UNTRUSTED'}));return}
          sent=true;req.end(payload);
        }));
      });
    }catch(e){
      if(sent||attempt||!['ECONNRESET','EPIPE','EAI_AGAIN','ETIMEDOUT','ABORT_ERR'].includes(e.code))throw e;
      await new Promise(done=>setTimeout(done,400));
    }
  }
}
import {randomUUID} from 'node:crypto';
export default function(){
  const sessions=new Map();
  const routes=['/api/status','/api/user/login','/api/user/self','/api/user/logout','/api/log/self/stat','/api/log/self'];
  function pick(data,keys){return Object.fromEntries(keys.filter(k=>data?.[k]!=null).map(k=>[k,data[k]]))}
  function cookies(res,state){
    for(const raw of res.headers.getSetCookie?.()??[res.headers.get('set-cookie')||'']){
      const pair=raw.split(';')[0],i=pair.indexOf('=');if(i<1)continue;
      const key=pair.slice(0,i),v=pair.slice(i+1);if(v)state.jar.set(key,v);else state.jar.delete(key);
    }
  }
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function renew(state){
    if(!state.sid)return 'renew_unavailable';
    const headers={Accept:'application/json','X-Auth-Session':state.sid};
    if(state.jar.size)headers.Cookie=[...state.jar].map(([k,v])=>k+'='+v).join('; ');
    for(let attempt=0;attempt<4;attempt++){
      const res=await fetch(state.origin+'/api/user/auth/refresh',{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(7000)});
      if(res.status===409){
        const obj=await res.json().catch(()=>null);
        if(obj?.code==='AUTH_REFRESH_RACE'&&attempt<3){
          const seconds=Number(res.headers.get('retry-after'));
          await pause(Number.isFinite(seconds)&&seconds>0?Math.min(seconds*1000,5000):350*(attempt+1));
          continue;
        }
      }
      if(!res.ok){
        if([401,403].includes(res.status))return 'renew_denied';
        return String(res.status);
      }
      const obj=await res.json().catch(()=>null),d=obj?.data;
      if(!obj?.success||!d?.access_token||d.session?.sid!==state.sid||(d.user?.id!=null&&String(d.user.id)!==String(state.id)))return 'renew_unavailable';
      cookies(res,state);state.access=d.access_token;state.expires=Number(d.access_expires_at);return true;
    }
    return false;
  }
  function refresh(state){
    if(!state.refreshing)state.refreshing=renew(state).finally(()=>{state.refreshing=null});
    return state.refreshing;
  }
  async function query({origin,path,session,body,expectedId}){
    const base=new URL(origin),url=new URL(path,base);
    if(base.protocol!=='https:'||base.origin!==origin||url.origin!==origin||url.username||url.password||!routes.includes(url.pathname))return {error:'address'};
    const route=url.pathname,login=route===routes[1],status=route===routes[0],logout=route===routes[3];
    const state=login?{origin,jar:new Map()}:sessions.get(session);
    if(!state||state.origin!==origin)return {error:'missing_session'};
    const read=!login&&!logout&&!status;
    const expiry=state.expires<1e12?state.expires*1000:state.expires;
    let renewal;
    if(read&&state.access&&state.sid&&(state.refreshing||expiry>0&&expiry<Date.now()+60000)){
      renewal=await refresh(state).catch(failure);
      if(sessions.get(session)!==state)return {error:'missing_session'};
    }
    const sent=state.access;
    const headers={Accept:'application/json'};
    if(login)headers['Content-Type']='application/json';
    if(state.access){
      if(!status)headers.Authorization='Bearer '+state.access;
      if(logout){url.pathname='/api/user/auth/logout';if(state.sid)headers['X-Auth-Session']=state.sid}
    }else if(state.id&&!status)headers['New-Api-User']=String(state.id);
    if(logout)sessions.delete(session);
    async function send(){
      if(read&&state.access)headers.Authorization='Bearer '+state.access;
      if(!status&&state.jar.size)headers.Cookie=[...state.jar].map(([k,v])=>k+'='+v).join('; ');
      else delete headers.Cookie;
      if(login)return loginRequest(url,headers,body);
      return fetch(url,{headers:{...headers},method:logout&&state.access?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(10000)});
    }
    let res;
    try{res=await send()}catch(e){
      if(!read||e.name==='TimeoutError'||!['ECONNRESET','EPIPE','UND_ERR_SOCKET','EAI_AGAIN','ETIMEDOUT'].includes(e.cause?.code))throw e;
      await pause(350);
      if(sessions.get(session)!==state)return {error:'missing_session'};
      res=await send();
    }
    if(res.status===401&&read&&state.access){
      if(sessions.get(session)!==state)return {error:'missing_session'};
      if(renewal!==undefined&&state.access===sent)return {error:renewal===true?'401':renewal||'renew_unavailable'};
      const refreshed=state.access!==sent||await refresh(state);
      if(refreshed!==true)return {error:refreshed||'renew_unavailable'};
      if(sessions.get(session)!==state)return {error:'missing_session'};
      res=await send();
    }
    if(!res.ok)return {error:String(res.status)};
    const obj=await res.json().catch(()=>null);
    if(!obj)return {error:'html'};
    if(obj.success!==true){
      const message=String(obj.message||'');
      return {error:/turnstile|captcha|人机|验证码/i.test(message)?'captcha':/两步|二次|2fa/i.test(message)?'2fa':/密码|password|用户名/i.test(message)?'credentials':'api'};
    }
    const d=obj.data;
    if(!status&&(login||headers.Authorization===(state.access?'Bearer '+state.access:undefined)))cookies(res,state);
    if(login){
      if(d?.require_2fa||d?.two_factor_required||d?.flow_token||d?.verification_required)return {error:'2fa'};
      const id=d?.user?.id??d?.id;
      if(!/^[1-9]\d*$/.test(id))return {error:'identity'};
      if(expectedId!=null&&String(id)!==String(expectedId))return {error:'account_mismatch'};
      if(typeof d.access_token==='string'&&d.access_token){
        state.access=d.access_token;state.sid=d.session?.sid;state.expires=Number(d.access_expires_at);
      }else if(!state.jar.size)return {error:'cookie'};
      const token=randomUUID();state.id=id;sessions.set(token,state);
      if(expectedId!=null&&sessions.get(session)?.origin===origin&&String(sessions.get(session).id)===String(id))sessions.delete(session);
      return {data:{id:state.id},session:token};
    }
    if(status)return {data:pick(d,['quota_per_unit'])};
    if(route===routes[2])return {data:pick(d,['id','username','quota','used_quota','request_count'])};
    if(route===routes[5]){
      const list=d?.items??d?.logs??d;if(!Array.isArray(list))return {error:'format'};
      return {data:{...pick(d,['total','page_size']),items:list.map(r=>pick(r,['id','created_at','type','model_name','prompt_tokens','completion_tokens','input_tokens','output_tokens']))}};
    }
    return {data:pick(d,['quota'])};
  }
  return {async relay(args){try{return await query(args)}catch(e){return {error:failure(e)}}},forget({session}){sessions.delete(session);return true}};
}

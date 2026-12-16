import {gateway,install,record,paymentService} from './src/payments.js'
import {createServer} from 'node:http'
import {readFileSync,statSync,createReadStream,existsSync} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {openStore, integer, check, checkout, saveProduct, updateOrder, transitions} from './src/store.js'
import {session,authenticate,cookie} from './src/auth.js'
import {turnstileConfig,verifyTurnstile} from './src/turnstile.js'
import {enrollmentUri,enroll,newSecret} from './src/mfa.js'
import {createInterface} from 'node:readline/promises'

if(existsSync('.env')) process.loadEnvFile('.env')
const env=process.env
const config={
  brand:env.JON_STORE_NAME||'Órbita Store',author:env.JON_AUTHOR||'Jonathan Cabrera',
  shipping:Number(env.JON_SHIPPING_CENTS??450),free:Number(env.JON_FREE_SHIPPING_CENTS??10000)
}
check(integer(config.shipping,0,1e7)&&integer(config.free,0,1e9),'Revisa las tarifas de envío')
const database=env.JON_DATABASE||'jon.sqlite'
const assets=new Map()
for(const path of ['index.html','shop.js','shop.css',...Array.from({length:6},(_,i)=>'img/'+i+'.jpg')]){
  const mime={html:'text/html',js:'text/javascript',css:'text/css',jpg:'image/jpeg'}[path.split('.').pop()]
  assets.set(path==='index.html'?'/':'/'+path,{mime,file:new URL('./public/'+path,import.meta.url)})
}
// Mantener solo recursos públicos pequeños hasta el próximo reinicio.
const cached = new Map();
let remaining = 512 * 1024;
for (const { file: filename, mime } of assets.values()) {
  if (mime === "image/jpeg") continue;
  const stat = statSync(filename, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > Math.min(remaining, 256 * 1024)) continue;
  const content = readFileSync(filename);
  cached.set(filename, content);
  remaining -= content.length;
}
export function createShop(db,origin='',call=gateway,security={}){
  const {turnstile=null,requireMfa=Boolean(origin),verifyRequest=fetch}=security
  const challenge=turnstile?' https://challenges.cloudflare.com':''
  install(db)
  const payments=paymentService(db,call)
  if(origin)check(new URL(origin).origin===origin && origin.startsWith('https://'),'JON_ORIGIN debe ser un origen HTTPS')
  const clients=new Map(), accounts=new Map()
  let resetAt=0
  function takeAttempt(buckets,key,max){
    const count=buckets.get(key)||0
    check(count<max && (count>0 || buckets.size<2048),'Espera un minuto antes de reintentar',429)
    buckets.set(key,count+1)
  }
  let pending=0
  const server=createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://bt-cdn-uat.yappycloud.com"+challenge+"; connect-src 'self' https://*.yappycloud.com wss://*.yappycloud.com; img-src 'self' data: https://*.yappycloud.com; style-src 'self' 'unsafe-inline' https://*.yappycloud.com; frame-src https://*.yappycloud.com"+challenge+"; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cache-Control','no-store')
    function send(data,code=200){
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'})
      res.end(JSON.stringify(data))
    }
    try{
      const expected=origin||'http://127.0.0.1:'+server.address().port
      check(req.headers.host===new URL(expected).host,'Host inválido',403)
      const path=req.url.split('?')[0]
      const {method}=req
      if(method==='GET'&&assets.has(path)){
        const {mime,file}=assets.get(path)
        res.setHeader('Content-Type',mime)
        res.setHeader('Cache-Control',mime==='image/jpeg'?'public, max-age=86400':'no-cache')
        const content = cached.get(file);
        if (content) return res.end(content);
        await pipeline(createReadStream(file),res)
        return
      }
      if(method==='GET'&&path==='/api/v1/yappy'){
        return send(await payments.notify(Object.fromEntries(new URL(req.url,expected).searchParams)))
      }
      if(method==='GET'&&path==='/api/v1/methods')return send(await call('methods'))
      const {key,user}=session(db,req,requireMfa)
      const admin=user?.role==='admin'
      if(method==='GET'&&path==='/api/v1/shop'){
        const products=db.prepare('SELECT * FROM products'+(admin?'':' WHERE active=1')+' ORDER BY id').all()
        return send({config,user:user||null,products,transitions:admin?transitions:null,turnstileSiteKey:turnstile?.siteKey||null})
      }
      if(method==='GET'&&path==='/api/v1/orders'){
        check(user,'Inicia sesión',401)
        const sql='SELECT o.id,o.created,o.address,o.phone,o.items,o.shipping,o.total,o.status,u.name,s.ref,s.method,s.state,s.remote FROM orders o JOIN users u ON u.id=o.uid LEFT JOIN sandbox s ON s.oid=o.id '
        return send(db.prepare(sql+(admin?'':'WHERE o.uid=? ')+'ORDER BY o.id DESC').all(...(admin?[]:[user.id])).map(o=>({...o,items:JSON.parse(o.items)})))
      }
      check(method==='POST'&&req.headers.origin===expected,'Origen o método inválido',403)
      check(req.headers['content-type']==='application/json','Se requiere JSON',415)
      let raw=''
      req.setEncoding('utf8')
      for await(const chunk of req){
        raw+=chunk
        check(raw.length<=16384,'Solicitud demasiado grande',413)
      }
      let body
      try{body=JSON.parse(raw)}catch{check(false,'JSON inválido')}
      check(body&&typeof body==='object'&&!Array.isArray(body))
      if(path==='/api/v1/login'||path==='/api/v1/register'){
        const now=Date.now()
        if(now>=resetAt){
          clients.clear()
          accounts.clear()
          resetAt=now+60000
        }
        const ip=req.socket.remoteAddress
        takeAttempt(clients,ip,15)
        check(pending<2,'Espera un momento antes de reintentar',429)
        const email=typeof body.email==='string'&&body.email.length<=200
          ?body.email.trim().toLowerCase():''
        pending++
        try{
          const action=path.endsWith('register')?'register':'login'
          await verifyTurnstile(turnstile,body['cf-turnstile-response'],action,verifyRequest)
          if(email)takeAttempt(accounts,email,6)
          const token=await authenticate(db,body,action==='register',key,requireMfa)
          res.setHeader('Set-Cookie',cookie(token,!!origin))
          return send({ok:true})
        }finally{pending--}
      }
      if(path==='/api/v1/logout'){
        db.prepare('DELETE FROM sessions WHERE token=?').run(key)
        res.setHeader('Set-Cookie',cookie('',!!origin))
        return send({ok:true})
      }
      check(user,'Inicia sesión',401)
      if(path==='/api/v1/payment')return send(await payments.processPayment(user,body))
      if(path==='/api/v1/orders'){
        check(!admin,'Usa una cuenta de cliente',403)
        const trial=body.method!==undefined&&body.method!=='cash'
        if(trial){
          const {methods}=await call('methods')
          check(['card','paypal','yappy'].includes(body.method)&&methods.includes(body.method),'Método de prueba no configurado',422)
        }
        return send(checkout(db,user.id,body,config,trial?record:null),201)
      }
      check(admin,'Acceso exclusivo de administración',403)
      if(path==='/api/v1/admin/products')return send({id:saveProduct(db,body)})
      if(path==='/api/v1/admin/orders')return send(updateOrder(db,body))
      send({error:'Ruta desconocida'},404)
    }catch(e){
      if(res.destroyed||res.headersSent)return
      if(e.status===429)res.setHeader('Retry-After','60')
      if(!e.status)console.error('Error interno',e.code)
      send({error:e.status?e.message:'Error interno'},e.status||500)
    }
  })
  server.on('close',()=>db.close())
  return server
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const db=openStore(database)
  if(process.argv[2]==='admin-mfa'){
    check(process.stdin.isTTY&&process.stdout.isTTY,'Configura MFA desde una terminal privada.')
    const email=process.argv[3]?.trim().toLowerCase()||''
    const row=db.prepare("SELECT id FROM users WHERE email=? AND role='admin'").get(email)
    check(row,'Configura primero la cuenta de administración.')
    const secret=newSecret()
    console.log('Importa este enlace en tu autenticador. No lo compartas:')
    console.log(enrollmentUri(email,secret))
    const prompt=createInterface({input:process.stdin,output:process.stdout})
    try{
      const code=(await prompt.question('Código actual de seis dígitos: ')).trim()
      enroll(db,row.id,secret,code)
      console.log('Autenticador activado. Espera el siguiente código antes de iniciar sesión.')
    }finally{prompt.close();db.close()}
  }else if(process.argv[2]==='admin'){
    const email=process.argv[3]?.toLowerCase()
    const row=db.prepare('SELECT id FROM users WHERE email=?').get(email||'')
    check(row,'Registra la cuenta primero')
    db.prepare('DELETE FROM sessions WHERE uid=?').run(row.id)
    db.prepare("UPDATE users SET role='admin' WHERE id=?").run(row.id)
    db.close()
    console.log('Administrador habilitado. Inicia sesión de nuevo.')
  }else{
    const port=Number(env.JON_PORT||3035)
    createShop(db,env.JON_ORIGIN,gateway,{
      turnstile:turnstileConfig(env),
      requireMfa:Boolean(env.JON_ORIGIN)||env.JON_REQUIRE_ADMIN_MFA==='1'
    }).listen(port,'127.0.0.1',()=>console.log(config.brand,env.JON_ORIGIN||'http://127.0.0.1:'+port))
  }
}

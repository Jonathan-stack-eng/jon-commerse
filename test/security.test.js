import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHmac,randomBytes,randomUUID} from 'node:crypto'
import {openStore} from '../src/store.js'
import {matchStep} from '../src/mfa.js'
import {createShop} from '../server.js'

test('TOTP concuerda con el vector RFC 6238 truncado a seis dígitos',()=>{
  assert.equal(matchStep(Buffer.from('12345678901234567890'),'287082',59000),1)
})

test('Inicio de sesión exige Turnstile y protege el segundo factor de administradores',async t=>{
  const db=openStore(':memory:')
  const config={siteKey:'test-ui',secret:'fake-secret',hostname:'shop.example.test'}
  const verifyRequest=async(url,{body})=>{
    assert.equal(new URL(url).hostname,'challenges.cloudflare.com')
    const [action,hostname]=body.get('response').split(',')
    return Response.json({success:action!=='invalid',action,hostname})
  }
  const server=createShop(db,'',undefined,{turnstile:config,verifyRequest,requireMfa:true})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>server.close(resolve)))
  const origin='http://127.0.0.1:'+server.address().port
  const user={name:'Cuenta local de prueba',email:'admin@example.test',password:randomUUID()}
  function post(action,payload,response){
    return fetch(origin+'/api/v1/'+action,{
      method:'POST',headers:{origin,'Content-Type':'application/json'},
      body:JSON.stringify({...user,...payload,'cf-turnstile-response':response})
    })
  }
  const shop=await (await fetch(origin+'/api/v1/shop')).json()
  assert.equal(shop.turnstileSiteKey,config.siteKey)
  assert.equal(JSON.stringify(shop).includes(config.secret),false)
  assert.equal((await post('register',{},undefined)).status,403)
  assert.equal((await post('register',{},'register,other.example.test')).status,403)
  assert.equal((await post('register',{},'login,'+config.hostname)).status,403)
  const registered=await post('register',{},'register,'+config.hostname)
  assert.equal(registered.status,200)
  db.prepare("UPDATE users SET role='admin' WHERE email=?").run(user.email)
  const uid=db.prepare('SELECT id FROM users WHERE email=?').get(user.email).id
  assert.equal((await post('login',{},'login,'+config.hostname)).status,403)
  const oldCookie=registered.headers.get('set-cookie').split(';')[0]
  assert.equal((await fetch(origin+'/api/v1/orders',{headers:{cookie:oldCookie}})).status,401)
  // Inscripción y revocación son operaciones del administrador local.
  const secret=randomBytes(20),step=Math.floor(Date.now()/30000)
  db.prepare('INSERT INTO admin_mfa VALUES(?,?,?)').run(uid,secret,step-1)
  db.prepare('DELETE FROM sessions WHERE uid=?').run(uid)
  const counter=Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const value=createHmac('sha1',secret).update(counter).digest()
  const otp=String((value.readUInt32BE(value.at(-1)&15)&0x7fffffff)%1e6).padStart(6,'0')
  assert.equal((await post('login',{},'login,'+config.hostname)).status,401)
  const signedIn=await post('login',{otp},'login,'+config.hostname)
  assert.equal(signedIn.status,200)
  assert.equal((await post('login',{otp},'login,'+config.hostname)).status,401)
  const cookie=signedIn.headers.get('set-cookie').split(';')[0]
  assert.equal((await fetch(origin+'/api/v1/orders',{headers:{cookie}})).status,200)
})

import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto'
import {check} from './store.js'

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function base32(bytes){
  let value=0,bits=0,result=''
  for(const byte of bytes){
    value=(value<<8)|byte
    bits+=8
    while(bits>=5){
      bits-=5
      result+=alphabet[(value>>>bits)&31]
    }
  }
  if(bits)result+=alphabet[(value<<(5-bits))&31]
  return result
}

export const newSecret=()=>randomBytes(20)
export function enrollmentUri(email,secret){
  const label='Órbita Store:'+email
  const params=new URLSearchParams({secret:base32(secret),issuer:'Órbita Store',algorithm:'SHA1',digits:'6',period:'30'})
  return 'otpauth://totp/'+encodeURIComponent(label)+'?'+params
}
function atStep(secret,step){
  const data=Buffer.alloc(8)
  data.writeBigUInt64BE(BigInt(step))
  const hmac=createHmac('sha1',secret).update(data).digest()
  const offset=hmac.at(-1)&15
  return String((hmac.readUInt32BE(offset)&0x7fffffff)%1e6).padStart(6,'0')
}
export function matchStep(secret,code,now=Date.now()){
  if(typeof code!=='string'||!/^[0-9]{6}$/.test(code))return null
  const step=Math.floor(now/30000),received=Buffer.from(code)
  return [step,step-1,step+1].find(candidate=>
    candidate>=0&&timingSafeEqual(received,Buffer.from(atStep(secret,candidate))))??null
}
export function enroll(db,uid,secret,code){
  const step=matchStep(secret,code)
  check(step!==null,'El código no coincide. Repite la configuración con tu autenticador.',403)
  db.exec('BEGIN IMMEDIATE')
  try{
    db.prepare('INSERT INTO admin_mfa(uid,secret,last_step) VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET secret=excluded.secret,last_step=excluded.last_step')
      .run(uid,secret,step)
    db.prepare('DELETE FROM sessions WHERE uid=?').run(uid)
    db.exec('COMMIT')
  }catch(error){
    db.exec('ROLLBACK')
    throw error
  }
}
export function verifyAdminMfa(db,uid,code,required){
  const row=db.prepare('SELECT secret,last_step FROM admin_mfa WHERE uid=?').get(uid)
  if(!row){
    check(!required,'La cuenta de administración requiere configurar un autenticador.',403)
    return
  }
  const step=matchStep(row.secret,code)
  check(step!==null&&step>row.last_step&&
    db.prepare('UPDATE admin_mfa SET last_step=? WHERE uid=? AND last_step<?').run(step,uid,step).changes===1,
    'Código de autenticación incorrecto, vencido o ya usado.',401)
}

import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { check,field } from './store.js'
import {verifyAdminMfa} from './mfa.js'
const derive=promisify(scrypt)
const token=()=>randomBytes(32).toString('hex')
const digest=s=>createHash('sha256').update(s).digest('hex')
async function hash(password,salt){
  return derive(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})
}
export function session(db,req,requireMfa=false){
  const key=digest(req.headers.cookie?.match(/(?:^|; *)jon=([a-f0-9]{64})/)?.[1]||'')
  const user=db.prepare('SELECT id,name,email,role FROM users JOIN sessions ON uid=id WHERE token=? AND expires>?').get(key,Date.now())
  if(requireMfa&&user?.role==='admin'&&!db.prepare('SELECT 1 FROM admin_mfa WHERE uid=?').get(user.id))
    return {key,user:null}
  return {key,user}
}
export function cookie(value,secure){
  return 'jon='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+(value?28800:0)+(secure?'; Secure':'')
}
export async function authenticate(db,b,register,key,requireMfa=false){
  const email=field(b.email,5,200).toLowerCase()
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Correo inválido')
  check(typeof b.password==='string' && b.password.length>=12 && b.password.length<=128,'Usa una contraseña de 12 a 128 caracteres')
  const row=db.prepare('SELECT * FROM users WHERE email=?').get(email)
  let uid
  if(register){
    const name=field(b.name,2,60)
    const salt=token(), value=await hash(b.password,salt)
    uid=db.prepare('INSERT OR IGNORE INTO users(name,email,hash) VALUES(?,?,?) RETURNING id').get(name,email,salt+':'+value.toString('hex'))?.id
    check(uid,'No se pudo registrar esta cuenta',409)
  }else{
    const [salt,stored]=row?row.hash.split(':'):[token(),'00'.repeat(64)]
    check(timingSafeEqual(await hash(b.password,salt),Buffer.from(stored,'hex'))&&row,'Correo o contraseña incorrectos',401)
    if(row.role==='admin')verifyAdminMfa(db,row.id,b.otp,requireMfa)
    uid=row.id
  }
  db.prepare('DELETE FROM sessions WHERE token=? OR expires<=?').run(key,Date.now())
  const value=token()
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(value),uid,Date.now()+28800000)
  return value
}

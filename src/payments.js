import {randomBytes} from 'node:crypto'
import {check} from './store.js'

export async function gateway(action,params={}){
  const key=process.env.JON_PAYMENTS_KEY
  if(!key||key.length<32){
    if(action==='methods')return {methods:[]}
    check(false,'Servicio de pruebas no configurado',503)
  }
  try{
    const response=await fetch('http://127.0.0.1:3040/',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(action==='methods'?800:14000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({...params,action})})
    if(!response.ok)throw Error()
    return await response.json()
  }catch{
    if(action==='methods')return {methods:[]}
    check(false,'No se pudo completar la prueba. Consulta Mis pedidos antes de volver a intentarlo.',503)
  }
}
export function install(db){
  db.exec(`CREATE TABLE IF NOT EXISTS sandbox(
    oid INTEGER PRIMARY KEY REFERENCES orders, ref TEXT UNIQUE, method TEXT, state TEXT DEFAULT 'pending',
    remote TEXT, url TEXT, updated INTEGER DEFAULT 0)`)
}
export function record(db,id,method){
  db.prepare('INSERT INTO sandbox(oid,ref,method) VALUES(?,?,?)').run(id,randomBytes(8).toString('hex').slice(0,15),method)
}
export function paymentService(db,call=gateway){
  const locks=new Set()
  function find(ref){
    check(typeof ref==='string'&&/^[a-f0-9]{15}$/.test(ref))
    const p=db.prepare('SELECT s.*,o.uid,o.total,o.status FROM sandbox s JOIN orders o ON o.id=s.oid WHERE s.ref=?').get(ref)
    check(p,'Prueba inexistente',404)
    return p
  }
  function finish(p,state){
    check(['verified','failed'].includes(state))
    db.prepare("UPDATE sandbox SET state=? WHERE ref=? AND state='pending'").run(state,p.ref)
    return {state:find(p.ref).state}
  }
  async function notify(notice){
    const p=find(notice.orderId)
    check(p.method==='yappy')
    const result=await call('notice',{...p,notice})
    finish(p,result.state)
    return {success:true}
  }
  async function processPayment(user,{ref,action,alias,token}){
    const p=find(ref)
    if(action==='reconcile'){
      check(p.remote!=='local-'+ref,'Solo disponible en sandbox',403)
      check(user.role==='admin'&&p.method==='card'&&p.remote&&p.state==='pending','No disponible',403)
      return finish(p,'verified')
    }
    check(user.id===p.uid&&user.role==='cliente','Acceso denegado',403)
    if(p.state!=='pending')return {state:p.state}
    check(!locks.has(ref),'Operación en curso',409)
    if(action==='approve'||action==='decline'){
      check(p.remote==='local-'+ref,'Simulación no disponible',403)
      const result=await call(action,p)
      return finish(p,result.state)
    }
    locks.add(ref)
    try{
      if(action==='capture'){
        check(p.method==='paypal'&&p.remote&&token===p.remote)
        const result=await call('capture',p)
        return finish(p,result.state)
      }
      check(action==='start')
      if(p.url)return {url:p.url}
      if(p.remote==='local-'+ref)return {simulation:true,method:p.method,total:p.total}
      if(p.method==='yappy'&&!(await call('methods')).simulation)check(typeof alias==='string'&&/^6\d{7}$/.test(alias),'Escribe el celular Yappy de prueba sin prefijo')
      check(Date.now()-p.updated>15000,'Espera unos segundos antes de volver a intentar',429)
      db.prepare('UPDATE sandbox SET updated=? WHERE ref=?').run(Date.now(),ref)
      const result=await call('start',{...p,alias})
      if(result.simulation){
        db.prepare('UPDATE sandbox SET remote=? WHERE ref=?').run('local-'+ref,ref)
        return {simulation:true,method:p.method,total:p.total}
      }
      check(result.remote&&(result.url||result.widget),'Respuesta inválida',502)
      db.prepare('UPDATE sandbox SET remote=?,url=? WHERE ref=?').run(result.remote,result.url||null,ref)
      return {url:result.url,widget:result.widget}
    }finally{locks.delete(ref)}
  }
  return {notify,processPayment}
}

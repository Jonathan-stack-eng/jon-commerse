import { DurableObject } from 'cloudflare:workers'
import { createHmac, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { check, field, initialize, checkout } from './src/rules.js'
import { install, paymentService, record } from './src/payments.js'

const config={brand:'Órbita Store',author:'Jonathan Cabrera',cloud:true,free:10000,shipping:450}
const digest=value=>createHash('sha256').update(value).digest('hex')
function json(value,status=200,cookie){
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
  if(cookie!==undefined) headers['Set-Cookie']='__Host-orbita='+cookie+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+(cookie?28800:0)
  return Response.json(value,{status,headers})
}

export default {
  async fetch(req,env){
    const url=new URL(req.url)
    if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(req)
    if(req.method==='POST'){
      if(req.headers.get('origin')!==url.origin || req.headers.get('content-type')!=='application/json')
        return json({error:'Origen o formato incorrecto'},403)
      if(Number(req.headers.get('content-length')||Infinity)>16384)return json({error:'Solicitud demasiado grande'},413)
      if(!(await env.LIMIT.limit({key:req.headers.get('CF-Connecting-IP')||'unknown'})).success)
        return json({error:'Espera un minuto para reintentar'},429)
    }
    return env.DATA.getByName('tienda').fetch(req)
  }
}

// Adaptador síncrono para compartir la validación de precios y pedidos con Node.
function database(storage){
  const exec=(sql,...args)=>storage.sql.exec(sql,...args)
  return {
    exec,transactionSync:work=>storage.transactionSync(work),
    prepare(sql){
      return {
        get:(...args)=>exec(sql,...args).toArray()[0],
        all:(...args)=>exec(sql,...args).toArray(),
        run(...args){
          const cursor=exec(sql,...args)
          const changes=cursor.rowsWritten
          const lastInsertRowid=sql.startsWith('INSERT INTO orders')?
            exec('SELECT last_insert_rowid() AS id').one().id:undefined
          return {changes,lastInsertRowid}
        }
      }
    }
  }
}

export class Shop extends DurableObject {
  constructor(ctx,env){
    super(ctx,env)
    this.db=database(ctx.storage)
    ctx.storage.transactionSync(()=>{
      initialize(this.db)
      install(this.db)
      this.db.exec('CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires)')
    })
    this.payments=paymentService(this.db,action=>env.PULSO.simulate(action))
  }
  login(b,register,key){
    const db=this.db
    const email=field(b.email,5,200).toLowerCase()
    check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),'Correo inválido')
    check(typeof b.password==='string' && /^[a-f0-9]{64}$/.test(b.password))
    const value=createHmac('sha256',this.env.PEPPER).update(email+'|'+b.password).digest('hex')
    const token=randomBytes(32).toString('hex')
    db.transactionSync(()=>{
      let uid
      if(register){
        uid=db.prepare('INSERT OR IGNORE INTO users(name,email,hash) VALUES(?,?,?) RETURNING id')
          .get(field(b.name,2,60),email,value)?.id
        check(uid,'No se pudo crear la cuenta',409)
      }else{
        const row=db.prepare("SELECT id,hash FROM users WHERE email=? AND role='cliente'").get(email)
        check(timingSafeEqual(Buffer.from(value),Buffer.from(row?.hash||'0'.repeat(64))) && row,'Correo o contraseña incorrectos',401)
        uid=row.id
      }
      db.prepare('DELETE FROM sessions WHERE token=? OR expires<=?').run(key,Date.now())
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token),uid,Date.now()+28800000)
    })
    return json({ok:true},200,token)
  }
  async fetch(req){
    try{
      const path=new URL(req.url).pathname
      check(path.startsWith('/api/v1/'),'Ruta desconocida',404)
      const route=path.slice(8),db=this.db
      const key=digest(req.headers.get('cookie')?.match(/(?:^|; *)__Host-orbita=([a-f0-9]{64})/)?.[1]||'')
      const user=db.prepare('SELECT id,name,email,role FROM users JOIN sessions ON uid=id WHERE token=? AND expires>?').get(key,Date.now())
      if(req.method==='GET'){
        if(route==='methods')return json(await this.env.PULSO.simulate('methods'))
        if(route==='shop')return json({config,user:user||null,products:db.prepare('SELECT * FROM products WHERE active=1 ORDER BY id').all()})
        check(route==='orders','Ruta desconocida',404)
        check(user,'Inicia sesión',401)
        const orders=db.prepare(`SELECT o.id,o.created,o.address,o.phone,o.items,o.shipping,o.total,o.status,u.name,s.ref,s.method,s.state,s.remote
          FROM orders o JOIN users u ON u.id=o.uid JOIN sandbox s ON s.oid=o.id
          WHERE o.uid=? ORDER BY o.id DESC LIMIT 100`).all(user.id)
        return json(orders.map(o=>({...o,items:JSON.parse(o.items)})))
      }
      check(req.method==='POST','Método no admitido',405)
      const body=await req.json().catch(()=>null)
      check(body&&typeof body==='object'&&!Array.isArray(body))
      if(route==='login'||route==='register'){
        const email=field(body.email,5,200).toLowerCase()
        check((await this.env.ACCOUNTS.limit({key:digest(email)})).success,'Espera un minuto',429)
        return this.login(body,route==='register',key)
      }
      if(route==='logout'){
        db.prepare('DELETE FROM sessions WHERE token=?').run(key)
        return json({ok:true},200,'')
      }
      check(user,'Inicia sesión',401)
      if(route==='orders'){
        check(['card','paypal','yappy'].includes(body.method),'Solo se admiten pagos simulados')
        return json(checkout(db,user.id,{...body,address:'Sin envío',phone:'00000000'},config,record),201)
      }
      if(route==='payment')return json(await this.payments.processPayment(user,body))
      return json({error:'Acción no disponible en la demo'},403)
    }catch(e){
      if(!e.status) console.error(e.name,e.code)
      return json({error:e.status?e.message:'No se pudo completar la operación'},e.status||500)
    }
  }
}

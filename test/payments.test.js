import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createShop} from '../server.js'
import {openStore} from '../src/store.js'

test('Las pruebas de pago quedan aisladas de los pedidos y del inventario',async t=>{
  const db=openStore(':memory:')
  const calls=[]
  const call=async(action,p)=>{
    calls.push(action)
    if(action==='methods')return {methods:['card','paypal','yappy'],simulation:true}
    if(action==='start')return {simulation:true}
    if(action==='approve')return {state:'verified'}
    throw Error('Acción inesperada')
  }
  const server=createShop(db,'',call)
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const post=async(path,data,cookie='',status=200)=>{
    const r=await fetch(origin+'/api/v1/'+path,{method:'POST',headers:{origin,cookie,'Content-Type':'application/json'},body:JSON.stringify(data)})
    assert.equal(r.status,status)
    return r.headers.get('set-cookie')?.split(';')[0]||r.json()
  }
  const register=name=>post('register',{name,email:name+'@example.org',password:randomUUID()})
  const buyer=await register('buyer'),other=await register('other'),admin=await register('admin')
  db.exec("UPDATE users SET role='admin' WHERE name='admin'")
  const data={items:[{id:1,qty:1,unit:10000}],total:10000,address:'Dirección de prueba',phone:'60000000'}
  await post('orders',{...data,method:'invalid'},buyer,422)
  for(const method of ['card','paypal','yappy']){
    const body={...data,method,request:randomUUID()}
    const {id,ref}=await post('orders',body,buyer,201)
    assert.equal((await post('orders',body,buyer,201)).ref,ref)
    await post('payment',{ref,action:'start'},other,403)
    await post('payment',{ref,action:'approve'},buyer,403)
    const start=await post('payment',{ref,action:'start',total:1},buyer)
    assert.equal(start.total,10000)
    assert.equal((await post('payment',{ref,action:'approve'},buyer)).state,'verified')
    await post('admin/orders',{id,status:'Preparando'},admin,409)
  }
  assert.equal(db.prepare('SELECT stock FROM products WHERE id=1').get().stock,12)
  assert.equal(calls.filter(a=>a==='start').length,3)
})

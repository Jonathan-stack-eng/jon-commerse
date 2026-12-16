import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openStore} from '../src/store.js'
import {createShop} from '../server.js'

test('Jon Commerse',async t=>{
  const db=openStore(':memory:')
  const server=createShop(db)
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(()=>server.close())
  const origin='http://127.0.0.1:'+server.address().port
  const call=async(route,body,cookie='',status=200,from=origin)=>{
    const r=await fetch(origin+'/api/v1/'+route,{headers:{cookie,origin:from,'Content-Type':'application/json'},method:body?'POST':'GET',body:body&&JSON.stringify(body)})
    const data=await r.json()
    assert.equal(r.status,status,JSON.stringify(data))
    return r.headers.get('set-cookie')?.split(';')[0]||data
  }
  const account={name:'Cliente',email:'demo@example.org',password:randomUUID(),role:'admin'}
  const client=await call('register',account)
  const other=await call('register',{...account,email:'second@example.org'})
  const manager=await call('register',{...account,email:'manager@example.org'})
  db.exec("UPDATE users SET role='admin' WHERE email='manager@example.org'")
  const stock=()=>db.prepare('SELECT stock FROM products WHERE id=1').get().stock
  const order={request:randomUUID(),address:'Calle de prueba 123',phone:'61234567',items:[{id:1,qty:1,unit:10000}],total:10000}
  await t.test('Interfaz y recursos disponibles',async()=>{
    for(const path of ['/','/shop.css','/shop.js','/img/0.jpg']){
      const response=await fetch(origin+path)
      assert.equal(response.status,200)
      assert.equal(response.headers.get('x-content-type-options'),'nosniff')
      const bytes=Buffer.from(await response.arrayBuffer())
      assert.ok(bytes.length>0)
      if(path.endsWith('.jpg')){
        assert.equal(response.headers.get('content-type'),'image/jpeg')
        assert.equal(bytes.readUInt16BE(0),0xffd8)
      }
    }
  })
  await t.test('Registro sin privilegios y origen obligatorio',async()=>{
    assert.equal((await call('shop',null,client)).user.role,'cliente')
    await call('admin/products',{},client,403)
    await call('admin/orders',{},client,403)
    await call('orders',order,'',401)
    await call('orders',order,client,403,'https://example.org')
    await call('orders',order,manager,403)
  })
  await t.test('Transacción revierte stock si falla el precio, total o cantidad',async()=>{
    await call('orders',{...order,total:1},client,409)
    await call('orders',{...order,items:[{id:1,qty:1,unit:1}]},client,409)
    await call('orders',{...order,items:[...order.items,{id:2,qty:50,unit:8990}]},client,409)
    assert.equal(stock(),12)
  })
  await t.test('Descuento, envío gratis, reintentos y privacidad',async()=>{
    const a=await call('orders',order,client,201)
    assert.deepEqual(await call('orders',order,client,201),a)
    assert.equal(stock(),11)
    assert.deepEqual(await call('orders',null,other),[])
    assert.equal((await call('orders',null,client))[0].shipping,0)
    assert.equal((await call('orders',null,manager)).length,1)
  })
  await t.test('Cancelar solo restituye unidades una vez',async()=>{
    const change={id:1,status:'Cancelado'}
    await call('admin/orders',change,manager)
    await call('admin/orders',change,manager,409)
    assert.equal(stock(),12)
  })
  await t.test('Ediciones concurrentes y visibilidad',async()=>{
    const p=(await call('shop',null,manager)).products[0]
    await call('admin/products',{...p,discount:101},manager,400)
    await call('admin/products',{...p,active:0},manager)
    await call('admin/products',p,manager,409)
    assert.equal((await call('shop')).products.length,5)
    await call('orders',{...order,request:randomUUID()},client,409)
  })
  await t.test('Cierre de sesión y contraseña',async()=>{
    await call('logout',{},client)
    await call('orders',null,client,401)
    await call('login',{...account,password:randomUUID()},'',401)
    assert.match(await call('login',account),/^jon=./)
  })
  await t.test('La cuota de acceso por cuenta conserva el acceso de otras cuentas',async()=>{
    const candidate={email:'limited@example.org',password:randomUUID()}
    for(let i=0;i<6;i++)await call('login',candidate,'',401)
    await call('login',{...candidate,email:' LIMITED@example.org '},'',429)
    assert.match(await call('login',account),/^jon=./)
  })
})

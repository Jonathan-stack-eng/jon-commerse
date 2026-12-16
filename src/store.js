import { DatabaseSync } from 'node:sqlite'

export function check(ok, message='Datos inválidos', status=400) {
  if (!ok) throw Object.assign(new Error(message), {status})
}
export const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
export function field(value,min,max){
  check(typeof value==='string' && value.trim().length>=min && value.trim().length<=max)
  return value.trim()
}
const seed=[
  ['Auriculares Orbit','Audio','Acabado terracota, almohadillas envolventes y conexión inalámbrica.',12500,20,12,0],
  ['Teclado Forma','Escritorio','Teclado mecánico compacto con teclas en tono marfil.',8990,0,8,1],
  ['Altavoz Nube','Audio','Altavoz portátil de tela grafito con asa y conexión Bluetooth.',6400,15,15,2],
  ['Mouse Brisa','Escritorio','Diseño ergonómico inalámbrico en verde salvia.',3500,0,23,3],
  ['Lámpara Alba','Escritorio','Luz cálida con brazo articulado y base de metal.',5800,10,6,4],
  ['Reloj Pulso','Accesorios','Pantalla táctil y correa flexible de silicona naranja.',11000,0,9,5]
]
export function openStore(path){
  const db=new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE,hash TEXT,role TEXT DEFAULT 'cliente');
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER REFERENCES users,expires INTEGER);
    CREATE TABLE IF NOT EXISTS admin_mfa(uid INTEGER PRIMARY KEY REFERENCES users,secret BLOB NOT NULL,last_step INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY,name TEXT,category TEXT,description TEXT,
      price INTEGER,discount INTEGER,stock INTEGER CHECK(stock>=0),image INTEGER,active INTEGER DEFAULT 1,version INTEGER DEFAULT 1);
    CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users,request TEXT,
      address TEXT,phone TEXT,items TEXT,shipping INTEGER,total INTEGER,status TEXT DEFAULT 'Pendiente',
      created TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(uid,request));`)
  if(!db.prepare('SELECT id FROM products LIMIT 1').get()){
    const insert=db.prepare('INSERT INTO products(name,category,description,price,discount,stock,image) VALUES(?,?,?,?,?,?,?)')
    for(const row of seed) insert.run(...row)
  }
  return db
}
export function saveProduct(db,p){
  const args=[field(p.name,2,70),field(p.category,2,35),field(p.description,5,500),p.price,p.discount,p.stock,p.image,p.active]
  check(integer(p.price,100,100000000)&&integer(p.stock,0,100000)&&integer(p.discount,0,95)&&integer(p.image,0,5)&&integer(p.active,0,1))
  if(!p.id) return db.prepare('INSERT INTO products(name,category,description,price,discount,stock,image,active) VALUES(?,?,?,?,?,?,?,?)').run(...args).lastInsertRowid
  check(integer(p.id,1,1e9)&&integer(p.version,1,1e9))
  check(db.prepare('UPDATE products SET name=?,category=?,description=?,price=?,discount=?,stock=?,image=?,active=?,version=version+1 WHERE id=? AND version=?').run(...args,p.id,p.version).changes,'Artículo modificado. Actualiza el catálogo.',409)
  return p.id
}
export function transaction(db,work){
  db.exec('BEGIN IMMEDIATE')
  try{
    const result=work()
    db.exec('COMMIT')
    return result
  }catch(error){db.exec('ROLLBACK');throw error}
}
export function checkout(db,uid,body,config,saveTrial){
  const {items,request,total}=body
  check(typeof request==='string' && /^[a-f0-9-]{36}$/.test(request))
  return transaction(db,()=>{
    const prior=db.prepare('SELECT o.id,o.total,s.ref,s.method FROM orders o LEFT JOIN sandbox s ON s.oid=o.id WHERE o.uid=? AND o.request=?').get(uid,request)
    if(prior)return prior.ref?prior:{id:prior.id,total:prior.total}
    const address=field(body.address,8,300), phone=field(body.phone,7,22)
    check(/^[+0-9 ()-]+$/.test(phone)&&phone.replace(/\D/g,'').length>=7,'Teléfono inválido')
    check(Array.isArray(items)&&items.length>0&&items.length<=50)
    const seen=new Set()
    let subtotal=0
    const lines=items.map(item=>{
      check(item&&integer(item.id,1,1e9)&&integer(item.qty,1,50)&&!seen.has(item.id))
      seen.add(item.id)
      const p=db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(item.id)
      check(p&&p.stock>=item.qty,'Existencias insuficientes. Revisa tu carrito.',409)
      const unit=Math.round(p.price*(100-p.discount)/100)
      check(item.unit===unit,'El precio cambió. Revisa el carrito.',409)
      if(!saveTrial)db.prepare('UPDATE products SET stock=stock-?,version=version+1 WHERE id=?').run(item.qty,p.id)
      subtotal+=unit*item.qty
      return {id:p.id,name:p.name,unit,qty:item.qty}
    })
    const shipping=subtotal>=config.free?0:config.shipping
    check(subtotal+shipping===total,'El total cambió. Revisa tu carrito.',409)
    const id=db.prepare('INSERT INTO orders(uid,request,address,phone,items,shipping,total) VALUES(?,?,?,?,?,?,?)').run(uid,request,address,phone,JSON.stringify(lines),shipping,total).lastInsertRowid
    if(saveTrial){
      saveTrial(db,id,body.method)
      return {id,total,...db.prepare('SELECT ref,method FROM sandbox WHERE oid=?').get(id)}
    }
    return {id,total}
  })
}
export const transitions={Pendiente:['Preparando','Cancelado'],Preparando:['Enviado','Cancelado'],Enviado:['Entregado'],Entregado:[],Cancelado:[]}
export function updateOrder(db,{id,status}){
  check(integer(id,1,1e9))
  return transaction(db,()=>{
    check(!db.prepare('SELECT 1 FROM sandbox WHERE oid=?').get(id),'Los pedidos de prueba no generan envíos',409)
    const order=db.prepare('SELECT * FROM orders WHERE id=?').get(id)
    check(order&&transitions[order.status].includes(status),'Cambio de estado inválido',409)
    if(status==='Cancelado') for(const line of JSON.parse(order.items)){
      db.prepare('UPDATE products SET stock=stock+?,version=version+1 WHERE id=?').run(line.qty,line.id)
    }
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(status,id)
    return {id,status}
  })
}

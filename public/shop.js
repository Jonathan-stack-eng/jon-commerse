const $=s=>document.querySelector(s)
const dialog=$('dialog')
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const money=c=>'$'+(c/100).toFixed(2)
const unit=p=>Math.round(p.price*(100-p.discount)/100)
function button(action,label,id='',cls=''){
  const element=document.createElement('button')
  element.dataset.action=action
  element.dataset.id=id
  element.className=cls
  element.textContent=label
  return element.outerHTML
}
const photo=p=>`<img width="508" height="508" src="/img/${p.image}.jpg" alt="${esc(p.name)}" loading="lazy" decoding="async">`
const price=p=>`<strong>${money(unit(p))}</strong> ${p.discount?`<del>${money(p.price)}</del>`:''}`
let state,cart={},category='',busy=false,timer,cartKey
const admin=()=>state.user?.role==='admin'
let productsById = new Map()
let activeProducts = []
const product=id=>productsById.get(id)
function notify(message){
  clearTimeout(timer)
  $('#toast').textContent=message
  timer=setTimeout(()=>$('#toast').textContent='',4000)
}
function modal(title,html){
  $('#heading').textContent=title
  $('#panel').innerHTML=html
  $('#error').textContent=''
  if(!dialog.open)dialog.showModal()
  dialog.scrollTop=0
}
async function api(route,body){
  const res=await fetch('/api/v1/'+route,{signal:AbortSignal.timeout(18000),...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})})
  const data=await res.json()
  if(!res.ok)throw Object.assign(Error(data.error),{status:res.status})
  return data
}
function menu(){
  const count=Object.values(cart).reduce((a,b)=>a+b,0)
  $('#menu').innerHTML=(state.user?button('orders',admin()?'Pedidos':'Mis pedidos')+button('account',state.user.name):button('login','Entrar'))+
    (admin()?button('manage','Administrar','','dark'):button('cart','Bolsa · '+count,'','dark'))
}
function save(){
  localStorage.setItem(cartKey,JSON.stringify(cart))
  localStorage.removeItem(cartKey+'-request')
  menu()
}
function readCart(key){
  try{
    const value=JSON.parse(localStorage.getItem(key)||'{}')
    return Object.fromEntries(Object.entries(value).filter(([id,n])=>/^[1-9][0-9]{0,8}$/.test(id)&&Number.isInteger(n)&&n>0&&n<=50))
  }catch{return {}}
}
async function refresh(){
  const next=await api('shop')
  const key='jc-bag-'+(next.user?.id||'guest')
  if(next.user?.role==='cliente'&&cartKey==='jc-bag-guest'&&Object.keys(cart).length){
    const personal=readCart(key)
    for(const [id,n] of Object.entries(cart))personal[id]=Math.min(50,(personal[id]||0)+n)
    localStorage.setItem(key,JSON.stringify(personal))
    localStorage.removeItem(cartKey)
  }
  state=next
  productsById=new Map(state.products.map(p=>[p.id,p]))
  activeProducts=state.products.filter(p=>p.active).map(p=>({
    ...p, searchText:[p.name,p.category,p.description].join(' ').toLowerCase()
  }))
  cartKey=key
  cart=readCart(key)
  const {config,products}=state
  document.title=$('#brand').textContent=config.brand
  $('#promo').textContent=config.cloud?'Demostración · Solo datos ficticios, sin envíos ni cobros':'Envío gratis desde '+money(config.free)+'   ·   Pago contra entrega'
  $('#author').textContent=config.brand+'   /   Diseño y desarrollo por '+config.author
  menu()
  const p=products.find(p=>p.active&&p.stock&&p.discount)||products.find(p=>p.active&&p.stock)
  $('#hero').hidden=!p
  $('#hero').innerHTML=p?`<div><small>SELECCIÓN JC ${p.discount?' / −'+p.discount+'%':''}</small><h1>${esc(p.name)}</h1><p>${esc(p.description)}</p><h3>${price(p)}</h3>${button('detail','Ver artículo ↗',p.id,'dark')}</div>${photo(p).replace('loading="lazy"','fetchpriority="high"')}`:''
  $('#loading').hidden=true
  $('#store').hidden=false
  grid()
}
document.addEventListener('error',event=>{
  const image=event.target
  if(image instanceof HTMLImageElement){
    const placeholder=document.createElement('span')
    placeholder.className='missing-photo'
    placeholder.textContent='Imagen no disponible · '+image.alt
    image.replaceWith(placeholder)
  }
},true)
function grid(){
  const all=activeProducts
  const choices=['Todos','Ofertas',...new Set(all.map(p=>p.category))]
  if(!choices.includes(category))category='Todos'
  $('#filters').innerHTML=choices.map((c,i)=>button('filter',c,i,c===category?'dark':'')).join('')
  const q=$('#query').value.toLowerCase().trim()
  const list=all.filter(p=>(category==='Todos'||(category==='Ofertas'?p.discount:p.category===category))&&p.searchText.includes(q))
  const sort=$('#sort').selectedIndex
  if(sort)list.sort((a,b)=>(unit(a)-unit(b))*(sort===1?1:-1))
  $('#grid').innerHTML=list.map(p=>`<article><button class="image" data-action="detail" data-id="${p.id}">${photo(p)}${p.discount?`<b>−${p.discount}%</b>`:''}</button><small>${esc(p.category)} · ${p.stock?p.stock+' disponibles':'Agotado'}</small><h3>${esc(p.name)}</h3><div class="row"><div>${price(p)}</div>${p.stock&&!admin()?button('add','Añadir +',p.id):button('detail','Ver',p.id)}</div></article>`).join('')||'<p>No hay artículos para esta búsqueda.</p>'
}
$('#query').oninput=$('#sort').onchange=()=>state&&grid()
let turnstileScript
let challengeId
dialog.addEventListener('close',()=>{
  if(challengeId!==undefined)window.turnstile?.remove(challengeId)
  challengeId=undefined
})
function loadTurnstile(){
  if(window.turnstile)return Promise.resolve(window.turnstile)
  if(!turnstileScript){
    turnstileScript=new Promise((resolve,reject)=>{
      const script=document.createElement('script')
      script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.onload=()=>resolve(window.turnstile)
      script.onerror=()=>{script.remove();turnstileScript=null;reject(Error('No se pudo cargar la verificación de seguridad.'))}
      document.head.append(script)
    })
  }
  return turnstileScript
}
async function auth(register){
  const action=register?'register':'login'
  const sitekey=state?.turnstileSiteKey
  if(challengeId!==undefined)window.turnstile?.remove(challengeId)
  challengeId=undefined
  modal(register?'Crear cuenta':'Iniciar sesión',`<form id="${register?'register':'login'}">${register?'<label>Nombre<input name="name" required minlength="2" maxlength="60"></label>':''}
  <label>Correo<input type="email" name="email" autocomplete="email" required></label>
  <label>Contraseña<input name="password" type="password" minlength="12" maxlength="128" autocomplete="${register?'new':'current'}-password" required placeholder="Mínimo 12 caracteres"></label>
  ${register?'':'<details><summary>Código de administración</summary><label>Código del autenticador<input name="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label></details>'}
  ${sitekey?'<div id="turnstile-widget"></div>':''}
  <button class="dark">${register?'Registrarme':'Entrar'}</button></form>${button(register?'login':'register',register?'Ya tengo cuenta':'Crear cuenta')}`)
  if(sitekey){
    const container=$('#turnstile-widget')
    const widget=await loadTurnstile()
    if(container.isConnected&&dialog.open)challengeId=widget.render(container,{sitekey,action})
  }
}
function quote(){
  const items=Object.entries(cart).map(([id,qty])=>({id:+id,qty,unit:product(+id)?unit(product(+id)):0}))
  const subtotal=items.reduce((s,i)=>s+i.unit*i.qty,0)
  const shipping=subtotal>=state.config.free?0:state.config.shipping
  return {items,subtotal,shipping,total:subtotal+shipping}
}

const labels={card:'Visa / Mastercard · PagueloFácil',paypal:'PayPal',yappy:'Yappy'}
let methods=[],simulation=false
async function loadMethods(){
  try{
    const info=await api('methods')
    methods=info.methods
    simulation=!!info.simulation
  }catch{methods=[]}
}
function options(){
  return `<label>Método de pago<select name="method">${state.config.cloud?"":'<option value="cash">Pago contra entrega</option>'}${Object.entries(labels).map(([key,label])=>`<option value="${key}" ${methods.includes(key)?'':'disabled'}>${label} · ${methods.includes(key)?simulation?'Simulación':'Sandbox':'Sin configurar'}</option>`).join('')}</select></label>
    <small>Los pagos electrónicos son pruebas sin cobro ni envío. No introduzcas datos de tarjetas reales.</small>`
}
async function pay(ref,action='start',extra={}){
  const r=await api('payment',{ref,action,...extra})
  if(r.url){location.assign(r.url);return}
  if(r.simulation){
    modal('Simulación',`<p>${esc(labels[r.method])} · ${money(r.total)}</p><p>No se enviarán datos a terceros ni se hará un cobro.</p>${button('approve','Simular aprobación',ref,'dark')} ${button('decline','Simular rechazo',ref)}`)
    return
  }
  if(r.widget)return r.widget
  return orders()
}
function yappy(ref){
  modal('Yappy · Pruebas',`<label>Celular de prueba<input id="alias" inputmode="numeric" maxlength="8" placeholder="6XXXXXXX"></label><p>Confirma el pago con el botón de Yappy y consulta Mis pedidos.</p><btn-yappy theme="blue"></btn-yappy>`+button('orders','Mis pedidos'))
  const widget=$('btn-yappy')
  widget.addEventListener('eventClick',()=>run(async()=>{
    const params=await pay(ref,'start',{alias:$('#alias').value.trim()})
    if(params)widget.eventPayment(params)
  }))
  widget.addEventListener('eventSuccess',()=>run(orders))
  widget.addEventListener('eventError',()=>$('#error').textContent='Consulta el estado en Mis pedidos.')
  if(!customElements.get('btn-yappy')){
    const script=document.createElement('script')
    script.type='module'
    script.src='https://bt-cdn-uat.yappycloud.com/v1/cdn/web-component-btn-yappy.js'
    script.onerror=()=>$('#error').textContent='No se pudo cargar Yappy.'
    document.head.append(script)
  }
}
function trial(o){
  const stateLabel={pending:'Pendiente',failed:'Rechazado',verified:'Aprobado'}[o.state]
  const text=`<p>${esc(labels[o.method])} · ${stateLabel} · ${o.remote?.startsWith('local-')?'Simulación':'Prueba'} · Sin entrega</p><p>Referencia ${esc(o.ref)}</p>`
  if(o.state!=='pending')return text
  if(admin())return text+(o.method==='card'&&o.remote&&!o.remote.startsWith('local-')?`<p>Enlace ${esc(o.remote)}</p>`+button('reconcile','Verificar en el panel y confirmar',o.ref):'')
  if(!methods.includes(o.method))return text+'Servicio no disponible'
  return text+button(o.method==='yappy'&&!simulation?'yappy':'pay','Continuar prueba',o.ref,'dark')
}
async function bag(){
  await loadMethods()
  const {items,subtotal,shipping,total}=quote()
  let valid=true
  const lines=items.map(i=>{
    const p=product(i.id)
    const available=p&&p.stock>=i.qty
    if(!available)valid=false
    return `<div class="line">${p?photo(p):''}<div>${esc(p?.name||'Artículo retirado')}<br>${available?money(i.unit*i.qty):'Sin existencias suficientes'}<div>${button('minus','−',i.id)} ${i.qty} ${button('plus','+',i.id)} ${button('remove','Quitar',i.id)}</div></div></div>`
  }).join('')
  modal('Tu bolsa',!items.length?'<p>Tu bolsa está vacía.</p>':lines+`<p>Subtotal ${money(subtotal)} · Envío ${money(shipping)}</p><h3>Total ${money(total)}</h3>`+(valid?(state.user?`<form id="checkout">${state.config.cloud?"<p>Pedido de demostración sin envío.</p>":`<label>Dirección de entrega<textarea name="address" required minlength="8" maxlength="300"></textarea></label><label>Teléfono<input name="phone" type="tel" minlength="7" maxlength="22" required></label>`}${options()}<button class="dark">Continuar con el pedido</button></form>`:button('login','Entra para continuar','','dark')):''))
}
async function orders(){
  await loadMethods()
  const data=await api('orders')
  modal('Pedidos',data.map(o=>`<section class="order"><strong>#${o.id} · ${o.ref?'Prueba':esc(o.status)} · ${money(o.total)}</strong><p>${esc(o.created)} UTC · ${esc(o.name)}</p>
  ${o.items.map(i=>`<div>${i.qty} × ${esc(i.name)} · ${money(i.unit*i.qty)}</div>`).join('')}
  <p>Envío ${money(o.shipping)} · ${o.ref?'Sin cobro real':'Pago contra entrega'}</p><p>${esc(o.address)} · ${esc(o.phone)}</p>
  ${o.ref?trial(o):admin()?state.transitions[o.status].map(s=>button('status',s,o.id)).join(''):''}</section>`).join('')||'<p>Aún no hay pedidos.</p>')
}
function manage(){
  modal('Inventario',button('edit','Nuevo artículo',0,'dark')+state.products.map(p=>`<div class="row order"><span>${esc(p.name)} · ${p.active?p.stock:'Oculto'}</span>${button('edit','Editar',p.id)}</div>`).join(''))
}
function editor(p){
  const number=(title,name,value,min,max,step=1)=>`<label>${title}<input required type="number" name="${name}" value="${value}" min="${min}" max="${max}" step="${step}"></label>`
  modal(p?'Editar artículo':'Nuevo artículo',`<form id="editor" data-id="${p?.id||0}">
    <label>Nombre<input required name="name" maxlength="70" value="${esc(p?.name||'')}"></label>
    <label>Categoría<input required name="category" maxlength="35" value="${esc(p?.category||'')}"></label>
    <label>Descripción<textarea name="description" required minlength="5" maxlength="500">${esc(p?.description||'')}</textarea></label>
    ${number('Precio USD','price',(p?.price||100)/100,1,1000000,0.01)}
    ${number('Descuento %','discount',p?.discount||0,0,95)}
    ${number('Unidades','stock',p?.stock||0,0,100000)}
    <label>Foto<select name="image">${['Auriculares','Teclado','Altavoz','Mouse','Lámpara','Reloj'].map((n,i)=>`<option value="${i}" ${p?.image===i?'selected':''}>${n}</option>`).join('')}</select></label>
    <label><input type="checkbox" name="active" ${p?.active===0?'':'checked'}> Visible</label><button class="dark">Guardar</button></form>`)
}
async function act(b){
  const id=Number(b.dataset.id),p=state&&product(id)
  switch(b.dataset.action){
    case 'close':return dialog.close()
    case 'retry':return refresh()
    case 'filter':category=b.textContent;return grid()
    case 'detail':return modal(p.name,photo(p)+`<p>${esc(p.description)}</p><p>${price(p)} · ${p.stock} disponibles</p>`+(p.stock&&!admin()?button('add','Añadir a la bolsa',id,'dark'):''))
    case 'login':return auth(false)
    case 'register':return auth(true)
    case 'account':return modal(state.user.name,`<p>${esc(state.user.email)} · ${esc(state.user.role)}</p>`+button('logout','Cerrar sesión'))
    case 'logout':await api('logout',{});dialog.close();return refresh()
    case 'orders':return orders()
    case 'pay':return pay(b.dataset.id)
    case 'yappy':return yappy(b.dataset.id)
    case 'approve':case 'decline':return pay(b.dataset.id,b.dataset.action)
    case 'reconcile':
      if(confirm('¿Verificaste en PagueloFácil sandbox la referencia, el importe y la aprobación de esta prueba?'))return pay(b.dataset.id,'reconcile')
      return
    case 'manage':return manage()
    case 'edit':return editor(p)
    case 'status':
      if(!confirm('¿Cambiar el pedido #'+id+' a '+b.textContent+'?'))return
      await api('admin/orders',{id,status:b.textContent});await refresh();return orders()
    case 'cart':return bag()
    case 'minus':if(--cart[id]<1)delete cart[id];save();return bag()
    case 'remove':delete cart[id];save();return bag()
    case 'add':case 'plus':
      if(!p||(cart[id]||0)>=Math.min(50,p.stock))throw Error('No hay más unidades disponibles.')
      cart[id]=(cart[id]||0)+1
      save()
      if(b.dataset.action==='plus')return bag()
      dialog.close();notify('Añadido a la bolsa');return
  }
}
async function submit(form){
  const data=Object.fromEntries(new FormData(form))
  if(form.id==='checkout'){
    const key=cartKey+'-request'
    const request=localStorage.getItem(key+'-method')===data.method&&localStorage.getItem(key)||crypto.randomUUID()
    localStorage.setItem(key+'-method',data.method)
    localStorage.setItem(key,request)
    const result=await api('orders',{...quote(),...data,request})
    if(result.ref){
      localStorage.removeItem(key)
      if(result.method==='yappy'&&!simulation)return yappy(result.ref)
      modal('Pedido de prueba',button('orders','Mis pedidos'))
      return pay(result.ref)
    }
    cart={};save()
    modal('Pedido confirmado',`<p>Pedido #${result.id} · Paga ${money(result.total)} al recibir.</p>`+button('orders','Mis pedidos'))
    return refresh()
  }
  if(form.id==='editor'){
    const id=+form.dataset.id
    await api('admin/products',{...data,id,version:product(id)?.version,price:Math.round(Number(data.price)*100),stock:+data.stock,image:+data.image,discount:+data.discount,active:Number(!!data.active)})
    await refresh();return manage()
  }
  try{
    if(state.config.cloud && (form.id==='register'||form.id==='login')){
      const bytes=new TextEncoder()
      const key=await crypto.subtle.importKey('raw',bytes.encode(data.password),'PBKDF2',false,['deriveBits'])
      const salt=bytes.encode(location.origin+'|'+data.email.trim().toLowerCase())
      const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},key,256)
      data.password=Array.from(new Uint8Array(bits),b=>b.toString(16).padStart(2,'0')).join('')
    }
    await api(form.id,data)
  }catch(error){
    if(challengeId!==undefined)window.turnstile?.reset(challengeId)
    throw error
  }
  dialog.close()
  await refresh()
  if(new URLSearchParams(location.search).has('paypal'))return handleReturn()
  if(!admin()&&Object.keys(cart).length)return bag()
}
async function run(task){
  if(busy)return
  busy=true
  document.body.classList.add('busy')
  try{await task()}
  catch(e){
    const message=e.name==='TimeoutError'||e instanceof TypeError?'No hay conexión. Vuelve a intentarlo.':e.message
    if(e.status===401&&state?.user){dialog.close();await refresh().catch(()=>{})}
    if(e.status===409&&state){await refresh().catch(()=>{});if($('#checkout'))bag();else if($('#editor'))manage()}
    if(dialog.open)$('#error').textContent=message
    else if(!state)$('#loading').innerHTML=esc(message)+' '+button('retry','Reintentar')
    else notify(message)
  }finally{busy=false;document.body.classList.remove('busy')}
}
document.onclick=e=>{
  const b=e.target.closest('[data-action]')
  if(b)run(()=>act(b))
}
document.onsubmit=e=>{e.preventDefault();run(()=>submit(e.target))}
async function handleReturn(){
  const params=new URLSearchParams(location.search)
  if(params.has('cancel')){
    history.replaceState(null,'','/')
    return notify('Prueba interrumpida. Puedes retomarla en Mis pedidos.')
  }
  if(!params.has('paypal'))return
  if(!state.user)return auth(false)
  await pay(params.get('paypal'),'capture',{token:params.get('token')})
  history.replaceState(null,'','/')
}
run(async()=>{await refresh();await handleReturn()})

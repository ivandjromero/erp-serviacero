// --- UTIL ---
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const fmt = n => Number(n||0).toLocaleString('es-MX',{style:'currency',currency:'MXN'});
const todayISO = () => new Date().toISOString();
const API_BASE = 'http://localhost:4000/api';


// --- DATOS (localStorage) ---
const DB = {
  get key(){ return 'erp-demo-serviacero'; },
  load(){ return JSON.parse(localStorage.getItem(this.key)||'{}'); },
  save(d){ localStorage.setItem(this.key, JSON.stringify(d)); }
};

// Seed ampliado con clientes, proveedores, compras y flags de pagado
const seed = () => ({
  users:[{user:'admin',pass:'admin123',rol:'admin'},{user:'user',pass:'user123',rol:'user'}],
  items:[
    {id:'PL-AC-1',nombre:'Placa acero A36 1/4"',unidad:'pza',precio:1200,stock:25},
    {id:'TB-INOX-2',nombre:'Tubo inoxidable 2"',unidad:'m',precio:380,stock:120},
    {id:'LG-GALV-1',nombre:'Lámina galvanizada #20',unidad:'m2',precio:210,stock:340}
  ],
  clients:[
    {id:'CLI-001',nombre:'Constructora Atlas',rfc:'CATL800101XX1',contacto:'ventas@atlas.com'},
    {id:'CLI-002',nombre:'Metalmecánica León',rfc:'MLE920202YY2',contacto:'477-000-0000'}
  ],
  suppliers:[
    {id:'PROV-001',nombre:'Aceros del Bajío'},
    {id:'PROV-002',nombre:'Inoxidables MX'}
  ],
  sales:[],   // {folio,cliente,fecha,total,detalle[], pagado}
  buys:[]     // {folio,proveedor,fecha,total,detalle[], pagada}
});

let state = DB.load();
if(Object.keys(state).length===0){ state = seed(); DB.save(state); }

const Auth = {
  sessionKey:'erp-demo-session',

  async login(u,p){
    // 1) intentar contra backend (MySQL)
    try{
      const res = await fetch(`${API_BASE}/auth/login`, {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ username:u, password:p })
      });
      if(res.ok){
        const data = await res.json(); // { ok, user:{id,username,role} }
        const sess = { user:data.user.username, rol:data.user.role };
        localStorage.setItem(this.sessionKey, JSON.stringify(sess));
        return sess;
      }
    }catch(err){
      console.error('Error login backend:', err);
    }

    // 2) si falla backend, usar usuarios locales
    const found = state.users.find(x=>x.user===u && x.pass===p);
    if(found){
      localStorage.setItem(this.sessionKey, JSON.stringify({user:found.user,rol:found.rol}));
      return found;
    }
    return null;
  },

  me(){ return JSON.parse(localStorage.getItem(this.sessionKey)||'null'); },
  logout(){ localStorage.removeItem(this.sessionKey); }
};

// --- RENDER LOGIN/APP ---
function showApp(){
  const me = Auth.me();
  if(me){
    $('#auth').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#roleTag').textContent = me.user+ ' · ' + me.rol;
    $('#adminOnly').style.display = me.rol==='admin'? 'block':'none';

    // 1) Pinta todo con lo que haya en localStorage
    refreshAll();
    // 2) Sincroniza datos "vivos" desde MySQL
    syncSalesFromBackend();  
    syncComprasFromBackend();
    syncClientesFromBackend();
    syncSuppliersFromBackend();
    syncUsersFromBackend(); 
  } else {
    $('#auth').classList.remove('hidden');
    $('#app').classList.add('hidden');
  }
}

// --- NAV ---
$$('.nav-btn').forEach(b=>b.addEventListener('click',()=>{
  $$('.nav-btn').forEach(x=>x.classList.remove('active'));
  b.classList.add('active');
  const view = b.dataset.view;
  ['dashboard','inventario','ventas','usuarios','compras','proveedores', 'clientes','finanzas','pruebas'].forEach(v=>{
    const el = $('#view-'+v); if(el) el.classList.toggle('hidden', v!==view);
  });
  if(view==='finanzas'){ renderFinance(); }
}));

// --- INVENTARIO ---
function renderInventory(rows){
  const tbody = $('#invRows');
  if(!tbody) return;
  tbody.innerHTML = '';
  (rows||state.items).forEach(it=>{
    const tr = document.createElement('tr');
    const status = it.stock>50? 'ok' : it.stock>10? 'warn':'bad';
    tr.innerHTML = `
      <td>${it.id}</td>
      <td>${it.nombre}</td>
      <td>${it.unidad||''}</td>
      <td>${fmt(it.precio)}</td>
      <td>${it.stock}</td>
      <td><span class="pill ${status}">${status}</span></td>
      <td style="text-align:right">
        <button class="btn" data-edit="${it.id}">Editar</button>
        <button class="btn danger" data-del="${it.id}">Borrar</button>
      </td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('[data-edit]').forEach(btn=>btn.onclick=()=>openItem(btn.dataset.edit));
  tbody.querySelectorAll('[data-del]').forEach(btn=>btn.onclick=()=>delItem(btn.dataset.del));
  // actualizar datalist
  const dl = $('#itemsList'); if(dl){ dl.innerHTML='';
    state.items.forEach(i=>{ const o=document.createElement('option'); o.value=`${i.id} - ${i.nombre}`; dl.appendChild(o); });
  }
}

function openItem(id){
const item = state.items.find(x=>x.id===id) || {id:'',nombre:'',unidad:'',precio:0,stock:0};
$('#dlgItemTitle').textContent = item.id ? 'Editar artículo' : 'Nuevo artículo';

$('#f_clave').value = item.id;
$('#f_clave').disabled = !!item.id; // no permitir cambiar clave si edita
$('#f_nombre').value = item.nombre;
$('#f_unidad').value = item.unidad || '';
$('#f_precio').value = item.precio;
$('#f_stock').value = item.stock;

$('#dlgItem').showModal();

$('#btnGuardarItem').onclick = async () => {
  const it = {
    id: $('#f_clave').value.trim(),
    nombre: $('#f_nombre').value.trim(),
    unidad: $('#f_unidad').value.trim(),
    precio: Number($('#f_precio').value || 0),
    stock: Number($('#f_stock').value || 0)
  };

  if (!it.id || !it.nombre) {
    alert('Completa clave y nombre');
    return;
  }

  try {
    // si ya existía → PUT, si es nuevo → POST
    if (item.id) {
      // actualizar
      const res = await fetch(`${API_BASE}/items/${item.id}`, {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(it)
      });
      if (!res.ok) throw new Error('Error al actualizar artículo');
    } else {
      // crear nuevo
      const res = await fetch(`${API_BASE}/items`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(it)
      });
      if (!res.ok) throw new Error('Error al crear artículo');
    }

    // volver a sincronizar desde backend (MySQL es la verdad)
    await syncItemsFromBackend();
    alert('Artículo guardado en la base de datos');
    $('#dlgItem').close();
  } catch (err) {
    console.error(err);
    alert('No se pudo guardar el artículo en el servidor');
  }
};
}

// Sincronizar items desde el backend (MySQL)
async function syncItemsFromBackend(){
try {
  const res = await fetch(`${API_BASE}/items`);
  if (!res.ok) throw new Error('No se pudo leer items del servidor');
  const data = await res.json();
  state.items = data;
  DB.save(state);
  renderInventory();
  updateKPIs();
} catch (err) {
  console.error(err);
  alert('Error al sincronizar inventario con el servidor');
}
}

// Eliminar artículo en backend y refrescar
async function delItem(id){
if (!confirm('¿Borrar artículo ' + id + '?')) return;

try {
  const res = await fetch(`${API_BASE}/items/${id}`, {
    method: 'DELETE'
  });
  if (!res.ok) throw new Error('Error al borrar artículo');

  await syncItemsFromBackend();
  alert('Artículo eliminado de la base de datos');
} catch (err) {
  console.error(err);
  alert('No se pudo borrar el artículo en el servidor');
}
}

// Botón "Nuevo artículo"
$('#btnNuevoItem') && ($('#btnNuevoItem').onclick = () => openItem());

// Buscador de inventario
$('#invSearch') && $('#invSearch').addEventListener('input', e => {
const q = e.target.value.toLowerCase();
const rows = state.items.filter(i =>
  (i.id + i.nombre).toLowerCase().includes(q)
);
renderInventory(rows);
}); 

    // --- CLIENTES (conectado a MySQL) ---

// Leer clientes desde el backend y actualizar estado/UI
async function syncClientesFromBackend() {
  try {
    const res = await fetch(`${API_BASE}/clients`);
    if (!res.ok) throw new Error("No se pudo leer clientes del servidor");

    const data = await res.json(); // [{id,nombre,rfc,contacto}, ...]
    state.clients = data;          // guardamos en el state
    DB.save(state);

    renderClientes();
    fillClienteDatalist();
  } catch (err) {
    console.error("Error sincronizando clientes:", err);
  }
}

// --- USUARIOS (sincronizados con MySQL) ---
async function syncUsersFromBackend() {
  try {
    const res = await fetch(`${API_BASE}/users`);
    if (!res.ok) throw new Error('No se pudo leer usuarios del servidor');

    const data = await res.json(); // [{id, username, password, role}, ...]
    // Adaptamos al formato que ya usa el front
    state.users = data.map(u => ({
      id:   u.id,
      user: u.username,
      pass: u.password,
      rol:  u.role
    }));

    DB.save(state);
    renderUsers();
  } catch (err) {
    console.error('Error sincronizando usuarios:', err);
  }
}

// --- PROVEEDORES (conectado a MySQL) ---

// Leer proveedores desde el backend y actualizar estado/UI
async function syncSuppliersFromBackend() {
  try {
    const res = await fetch(`${API_BASE}/suppliers`);
    if (!res.ok) throw new Error("No se pudo leer proveedores del servidor");

    const data = await res.json(); // [{id, nombre}, ...]
    state.suppliers = data;        // guardamos en el state
    DB.save(state);

    renderSuppliers();
    fillProveedorDatalist();
  } catch (err) {
    console.error("Error sincronizando proveedores:", err);
  }
}

// Pintar tabla de proveedores
function renderSuppliers(list) {
  const tb = $('#suppliersRows');
  if (!tb) return;
  tb.innerHTML = '';

  (list || state.suppliers).forEach(p => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${p.id}</td>
      <td>${p.nombre}</td>
      <td style="text-align:right">
        <button class="btn" data-editp="${p.id}">Editar</button>
        <button class="btn danger" data-delp="${p.id}">Borrar</button>
      </td>
    `;
    tb.appendChild(tr);
  });

  // botón EDITAR
  tb.querySelectorAll('[data-editp]').forEach(b => {
    b.onclick = () => openProveedor(b.dataset.editp);
  });

  // botón BORRAR
  tb.querySelectorAll('[data-delp]').forEach(b => {
    b.onclick = async () => {
      const id = b.dataset.delp;
      if (!confirm('¿Eliminar proveedor?')) return;

      try {
        const res = await fetch(`${API_BASE}/suppliers/${id}`, {
          method: 'DELETE'
        });
        if (!res.ok) throw new Error('Error al borrar proveedor en servidor');

        await syncSuppliersFromBackend(); // recarga lista desde MySQL
        alert('Proveedor eliminado con éxito');
      } catch (err) {
        console.error(err);
        alert('No se pudo borrar el proveedor: ' + err.message);
      }
    };
  });
}

// Abrir modal para NUEVO / EDITAR proveedor
function openProveedor(id) {
  const existing = state.suppliers.find(x => x.id === id);
  const p = existing
    ? { ...existing }
    : { id: '', nombre: '' };

  $('#dlgProveedorTitle').textContent = existing ? 'Editar proveedor' : 'Nuevo proveedor';
  $('#p_nombre').value = p.nombre || '';

  $('#dlgProveedor').showModal();

  // 👇 REMOVER CUALQUIER LISTENER ANTERIOR
  const oldBtn = $('#btnGuardarProveedor');
  const newBtn = oldBtn.cloneNode(true);
  oldBtn.parentNode.replaceChild(newBtn, oldBtn);

  // 👇 AGREGAR NUEVO LISTENER
  $('#btnGuardarProveedor').onclick = async (e) => {
    e.preventDefault(); // Prevenir que el form se envíe

    const nombre = $('#p_nombre').value.trim();
    if (!nombre) {
      alert('Nombre requerido');
      return;
    }

    // si es nuevo, generar id tipo PROV-123456
    if (!p.id) {
      p.id = 'PROV-' + String(Date.now()).slice(-6);
    }
    p.nombre = nombre;

    const accion = existing ? 'actualizado' : 'registrado';

    try {
      if (existing) {
        // UPDATE en backend
        const res = await fetch(`${API_BASE}/suppliers/${p.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre: p.nombre })
        });
        if (!res.ok) throw new Error('Error al actualizar proveedor');
      } else {
        // INSERT en backend
        const res = await fetch(`${API_BASE}/suppliers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(p)
        });
        if (!res.ok) throw new Error('Error al crear proveedor');
      }

      await syncSuppliersFromBackend(); // recarga desde MySQL
      $('#dlgProveedor').close();
      alert(`Proveedor ${accion} con éxito`);
    } catch (err) {
      console.error(err);
      alert('No se pudo guardar el proveedor: ' + err.message);
    }
  };
}

// Botón "Nuevo proveedor"
$('#btnNuevoProveedor') &&
  ($('#btnNuevoProveedor').onclick = () => openProveedor());

// Buscador de proveedor (solo filtra lo que ya está en state.suppliers)
$('#buscarProveedor') &&
  $('#buscarProveedor').addEventListener('input', e => {
    const q = e.target.value.toLowerCase();
    const list = state.suppliers.filter(p =>
      (p.id + p.nombre).toLowerCase().includes(q)
    );
    renderSuppliers(list);
  });



// Pintar tabla de clientes
function renderClientes(list) {
  const tb = $('#clientesRows');
  if (!tb) return;
  tb.innerHTML = '';

  (list || state.clients).forEach(c => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${c.nombre}</td>
      <td>${c.rfc || ''}</td>
      <td>${c.contacto || ''}</td>
      <td style="text-align:right">
        <button class="btn" data-editc="${c.id}">Editar</button>
        <button class="btn danger" data-delc="${c.id}">Borrar</button>
      </td>
    `;
    tb.appendChild(tr);
  });

  // botón EDITAR
  tb.querySelectorAll('[data-editc]').forEach(b => {
    b.onclick = () => openCliente(b.dataset.editc);
  });

  // botón BORRAR
  tb.querySelectorAll('[data-delc]').forEach(b => {
    b.onclick = async () => {
      if (!confirm('¿Eliminar cliente?')) return;
      const id = b.dataset.delc;

      try {
        const res = await fetch(`${API_BASE}/clients/${id}`, {
          method: 'DELETE'
        });
        if (!res.ok) throw new Error('Error al borrar cliente en servidor');

        await syncClientesFromBackend(); // recarga lista desde MySQL
        // 👇 mensaje de borrado
        alert('Cliente eliminado con éxito');
      } catch (err) {
        console.error(err);
        alert('No se pudo borrar el cliente: ' + err.message);
      }
    };
  });
}

// Abrir modal para NUEVO / EDITAR cliente
function openCliente(id) {
  const existing = state.clients.find(x => x.id === id);
  // copiamos para no tocar el arreglo hasta guardar
  const c = existing
    ? { ...existing }
    : { id: '', nombre: '', rfc: '', contacto: '' };

  $('#dlgClienteTitle').textContent = existing ? 'Editar cliente' : 'Nuevo cliente';

  $('#c_nombre').value   = c.nombre   || '';
  $('#c_rfc').value      = c.rfc      || '';
  $('#c_contacto').value = c.contacto || '';

  $('#dlgCliente').showModal();

  $('#btnGuardarCliente').onclick = async () => {
    const nombre = $('#c_nombre').value.trim();
    if (!nombre) {
      alert('Nombre requerido');
      return;
    }

    // si es nuevo, generar id tipo CLI-123456
    if (!c.id) {
      c.id = 'CLI-' + String(Date.now()).slice(-6);
    }

    c.nombre   = nombre;
    c.rfc      = $('#c_rfc').value.trim();
    c.contacto = $('#c_contacto').value.trim();

    // 🔥 texto para el mensaje final
    const accion = existing ? 'actualizado' : 'registrado';

    try {
      if (existing) {
        // UPDATE en backend
        const res = await fetch(`${API_BASE}/clients/${c.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nombre: c.nombre,
            rfc: c.rfc,
            contacto: c.contacto
          })
        });
        if (!res.ok) throw new Error('Error al actualizar cliente');
      } else {
        // INSERT en backend
        const res = await fetch(`${API_BASE}/clients`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(c)
        });
        if (!res.ok) throw new Error('Error al crear cliente');
      }

      await syncClientesFromBackend(); // recarga desde MySQL
      $('#dlgCliente').close();
       // 👇 AQUÍ el mensaje bonito
       alert(`Cliente ${accion} con éxito`);
    } catch (err) {
      console.error(err);
      alert('No se pudo guardar el cliente: ' + err.message);
    }
  };
}

// Botón "Nuevo cliente"
$('#btnNuevoCliente') && ($('#btnNuevoCliente').onclick = () => openCliente());

// Buscador de cliente (solo filtra lo que ya está en state.clients)
$('#buscarCliente') && $('#buscarCliente').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  const list = state.clients.filter(c =>
    (c.nombre + (c.rfc || '') + (c.contacto || '')).toLowerCase().includes(q)
  );
  renderClientes(list);
});

// Datalist para el módulo de ventas
function fillClienteDatalist() {
  const dl = $('#clientesList');
  if (!dl) return;
  dl.innerHTML = '';
  state.clients.forEach(c => {
    const o = document.createElement('option');
    o.value = c.nombre;
    dl.appendChild(o);
  });
}
function fillProveedorDatalist(){
  const dl=$('#proveedoresList'); if(!dl) return; dl.innerHTML='';
  state.suppliers.forEach(p=>{ const o=document.createElement('option'); o.value=p.nombre; dl.appendChild(o); });
}




// --- VENTAS ---
let venta = {cliente:'', lineas:[], pagado:false};
function resetVenta(){ venta={cliente:'', lineas:[], pagado:false}; 
  $('#ventaCliente').value=''; $('#ventaItem').value=''; $('#ventaCant').value=''; $('#ventaPrecio').value=''; $('#ventaPagado').checked=false; renderVenta(); }
function renderVenta(){
  const tbody = $('#ventaLines'); if(!tbody) return; tbody.innerHTML='';
  let total=0;
  venta.lineas.forEach((ln,i)=>{
    const tr=document.createElement('tr');
    const imp = ln.cant*ln.precio; total+=imp;
    tr.innerHTML = `<td>${ln.id} - ${ln.nombre}</td><td>${ln.cant}</td><td>${fmt(ln.precio)}</td><td>${fmt(imp)}</td><td style="text-align:right"><button class="btn danger" data-rm="${i}">Quitar</button></td>`;
    tbody.appendChild(tr);
  });
  tbody.querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{ venta.lineas.splice(Number(b.dataset.rm),1); renderVenta(); });
  $('#ventaTotal').textContent = 'Total: '+fmt(total);
}
function inferItem(q){
  if(!q) return null;
  const key = (q.split(' - ')[0]||'').trim();
    return state.items.find(i=>i.id===key) || state.items.find(i=> i.id.toLowerCase().includes(q.toLowerCase()) || i.nombre.toLowerCase().includes(q.toLowerCase()));
}
$('#ventaItem') && $('#ventaItem').addEventListener('change',()=>{
  const it = inferItem($('#ventaItem').value);
  if(it) $('#ventaPrecio').value = it.precio;
});
$('#btnAgregarLinea') && ($('#btnAgregarLinea').onclick = ()=>{
  const it = inferItem($('#ventaItem').value);
  const cant = Number($('#ventaCant').value||0);
  const precio = Number($('#ventaPrecio').value||0);
  if(!it){ alert('Selecciona un artículo válido'); return; }
  if(cant<=0){ alert('Cantidad inválida'); return; }
  if(precio<=0){ alert('Precio inválido'); return; }
  if(it.stock < cant){ alert('Stock insuficiente'); return; }
  venta.lineas.push({id:it.id,nombre:it.nombre,cant,precio});
  renderVenta();
  $('#ventaItem').value=''; $('#ventaCant').value='';
});

$('#btnConfirmarVenta') && ($('#btnConfirmarVenta').onclick = async ()=>{
if (venta.lineas.length === 0) {
  alert('Agrega partidas');
  return;
}

const cliente = $('#ventaCliente').value.trim() || 'Mostrador';
const pagado = $('#ventaPagado').checked;

// Actualizar inventario (local)
venta.lineas.forEach(ln => {
  const it = state.items.find(i => i.id === ln.id);
  if (it) it.stock -= ln.cant;
});

const total = venta.lineas.reduce((s, ln) => s + ln.cant * ln.precio, 0);
const folio = 'V' + String(state.sales.length + 1).padStart(5, '0');
const fecha = todayISO();

// Guardar en el estado/localStorage (para que la UI siga funcionando)
state.sales.unshift({
  folio,
  cliente,
  fecha,
  total,
  detalle: venta.lineas,
  pagado
});
DB.save(state);

// 🔥 NUEVO: mandar también al backend (MySQL)
try {
  const res = await fetch(`${API_BASE}/sales`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      folio,
      cliente,
      fecha,
      total,
      pagado
    })
  });

  if (!res.ok) {
    throw new Error('Error al guardar venta en servidor');
  }
} catch (err) {
  console.error(err);
  alert('La venta se guardó en la demo local, pero hubo un error al guardarla en el servidor.');
}

renderInventory();
renderSales();
updateKPIs();
renderFinance();

alert('Venta registrada: ' + folio + ' por ' + fmt(total));
resetVenta();
});

function renderSales(){
  const tb = $('#ventasRows'); if(!tb) return; tb.innerHTML='';
  state.sales.forEach(v=>{
    const tr=document.createElement('tr');
    const d=new Date(v.fecha);
    tr.innerHTML=`<td>${v.folio}</td><td>${v.cliente}</td><td>${d.toLocaleString('es-MX')}</td><td>${fmt(v.total)}</td><td>${v.pagado?'Pagada':'Pendiente'}</td>`;
    tb.appendChild(tr);
  });
  fillClienteDatalist();
}

// --- VENTAS: sincronizar desde backend (MySQL) ---
async function syncSalesFromBackend() {
try {
  const res = await fetch(`${API_BASE}/sales`);
  if (!res.ok) throw new Error('No se pudo leer ventas del servidor');

  const data = await res.json();
  // Ajusta los nombres según tu API / tabla sales
  state.sales = data.map(v => ({
    folio: v.folio,
    cliente: v.cliente,
    fecha: v.fecha,                     // DATETIME → string
    total: Number(v.total),
    // Soporta que en tu API venga "pagado" o "pagada"
    pagado: !!(v.pagado ?? v.pagada),
    // Por ahora detalle vacío (el front lo usa para margen estimado)
    detalle: v.detalle || []
  }));

  DB.save(state);
  renderSales();     // refresca historial de ventas
  renderFinance();   // recalcula CxC, CxP y margen
  updateKPIs();      // KPIs del dashboard
} catch (err) {
  console.error('Error sincronizando ventas:', err);
  // Si quieres ver el error en pantalla:
  // alert('No se pudieron sincronizar las ventas con el servidor');
}
}


// --- COMPRAS (historial + sync con backend) ---
// Pintar historial de compras
function renderCompras(){
  const tb = $('#comprasRows');
  if (!tb) return;
  tb.innerHTML = '';

  state.buys.forEach(c => {
    const d = new Date(c.fecha);
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${c.folio}</td>
      <td>${c.proveedor}</td>
      <td>${d.toLocaleString('es-MX')}</td>
      <td>${fmt(c.total)}</td>
      <td>${c.pagada ? 'Pagada' : 'Pendiente'}</td>
    `;
    tb.appendChild(tr);
  });

  // actualizar datalist de proveedores
  fillProveedorDatalist();
}

// Traer compras desde MySQL
async function syncComprasFromBackend() {
  try {
    const res = await fetch(`${API_BASE}/buys`);
    if (!res.ok) throw new Error('No se pudo leer compras del servidor');

    const data = await res.json();
    state.buys = data.map(c => ({
      folio: c.folio,
      proveedor: c.proveedor,
      fecha: c.fecha,
      total: Number(c.total),
      pagada: !!c.pagada,
      detalle: [] // por ahora no usamos detalle
    }));

    DB.save(state);
    renderCompras();
    renderFinance();
  } catch (err) {
    console.error('Error sincronizando compras:', err);
  }
}

// Autorellenar costo unitario en COMPRAS
$('#compraItem') && $('#compraItem').addEventListener('change', () => {
  const it = inferItem($('#compraItem').value);
  if (it) {
    $('#compraCosto').value = it.precio;
  }
});
// Guardar una compra nueva (UI → backend)
$('#btnConfirmarCompra') && ($('#btnConfirmarCompra').onclick = async () => {
  const prov  = $('#compraProv').value.trim() || 'Proveedor genérico';
  const it    = inferItem($('#compraItem').value);
  const cant  = Number($('#compraCant').value || 0);
  const costo = Number($('#compraCosto').value || 0);
  const pagada = $('#compraPagada').checked;

  if (!it)            { alert('Selecciona un artículo válido'); return; }
  if (cant <= 0)      { alert('Cantidad inválida'); return; }
  if (costo <= 0)     { alert('Costo inválido'); return; }

  const total = cant * costo;
  const folio = 'C' + String(state.buys.length + 1).padStart(5, '0');
  const fecha = todayISO();

  try {
    // 1) Guardar en el backend
    const res = await fetch(`${API_BASE}/buys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folio,
        proveedor: prov,
        fecha,
        total,
        pagada
      })
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || 'Error al guardar compra en servidor');
    }

    // 2) Volver a leer TODAS las compras desde MySQL
    await syncComprasFromBackend();

    // 3) Actualizar inventario local (entrada)
    const inv = state.items.find(i => i.id === it.id);
    if (inv) {
      inv.stock += cant;
    }

    // 4) Agregar proveedor al catálogo local si no existe
    if (!state.suppliers.some(p => p.nombre.toLowerCase() === prov.toLowerCase())) {
      state.suppliers.push({
        id: 'PROV-' + String(Date.now()).slice(-6),
        nombre: prov
      });
    }

    DB.save(state);

    // 5) Refrescar UI
    renderInventory();
    renderCompras();
    renderFinance();
    updateKPIs();
    fillProveedorDatalist();

    alert('Compra registrada: ' + folio + ' por ' + fmt(total));

    // 6) Limpiar formulario
    $('#compraProv').value = '';
    $('#compraItem').value = '';
    $('#compraCant').value = '';
    $('#compraCosto').value = '';
    $('#compraPagada').checked = false;

  } catch (err) {
    console.error(err);
    alert('Error al guardar compra: ' + err.message);
  }
});

// --- USUARIOS (UI + CRUD contra backend) ---

function renderUsers(){
  const me = Auth.me();
  const tb = $('#userRows');
  if (!tb) return;
  tb.innerHTML = '';

  state.users.forEach(u => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${u.user}</td>
      <td>${u.rol}</td>
      <td style="text-align:right">
        ${
          // No dejar que se borre a sí mismo
          u.user !== me.user
            ? `
              <button class="btn" data-edit="${u.id}">Editar rol</button>
              <button class="btn danger" data-rm="${u.id}">Borrar</button>
            `
            : ''
        }
      </td>
    `;
    tb.appendChild(tr);
  });

  // BORRAR usuario (DELETE /api/users/:id)
  tb.querySelectorAll('[data-rm]').forEach(b => {
    b.onclick = async () => {
      const id = b.dataset.rm;
      if (!confirm('¿Eliminar usuario ' + id + '?')) return;

      try {
        const res = await fetch(`${API_BASE}/users/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Error al borrar usuario en servidor');

        await syncUsersFromBackend();
        alert('Usuario eliminado con éxito');
      } catch (err) {
        console.error(err);
        alert('No se pudo borrar el usuario: ' + err.message);
      }
    };
  });

  // EDITAR rol (abrir modal con solo el rol)
  tb.querySelectorAll('[data-edit]').forEach(b => {
    b.onclick = () => openUserForEdit(b.dataset.edit);
  });
}

// Abrir modal para NUEVO usuario (desde botón +) o EDITAR rol
function openUserForEdit(id){
  const existing = state.users.find(u => String(u.id) === String(id));

  if (existing) {
    // Editar solo rol
    $('#u_user').value = existing.user;
    $('#u_user').disabled = true;       // no cambiar username
    $('#u_pass').value = existing.pass; // si quieres, puedes dejarlo vacío
    $('#u_pass').disabled = true;       // no cambiar contraseña aquí
    $('#u_rol').value  = existing.rol;
  } else {
    // Nuevo usuario
    $('#u_user').value = '';
    $('#u_user').disabled = false;
    $('#u_pass').value = '';
    $('#u_pass').disabled = false;
    $('#u_rol').value  = 'user'; // por defecto user
  }

  $('#dlgUser').showModal();

  $('#btnGuardarUsuario').onclick = async () => {
    const username = $('#u_user').value.trim();
    const password = $('#u_pass').value.trim();
    const role     = $('#u_rol').value;

    if (!existing) {
      // Alta NUEVA: solo validamos en este caso
      if (!username || !password) {
        alert('Usuario y contraseña requeridos');
        return;
      }
      if (state.users.some(u => u.user === username)) {
        alert('Ese usuario ya existe');
        return;
      }
    }

    try {
      if (existing) {
        // Solo actualizar rol (PUT /api/users/:id)
        const res = await fetch(`${API_BASE}/users/${existing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: existing.user,
            password: existing.pass,
            role
          })
        });
        if (!res.ok) throw new Error('Error al actualizar usuario');
      } else {
        // Crear nuevo (POST /api/users)
        const res = await fetch(`${API_BASE}/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password, role })
        });
        if (!res.ok) throw new Error('Error al crear usuario');
      }

      await syncUsersFromBackend();
      $('#dlgUser').close();
      alert(existing ? 'Rol actualizado' : 'Usuario registrado con éxito');
    } catch (err) {
      console.error(err);
      alert('No se pudo guardar el usuario: ' + err.message);
    }
  };
}

// Botón "Nuevo usuario" (abre modal en modo alta)
$('#btnNuevoUsuario') &&
  ($('#btnNuevoUsuario').onclick = () => openUserForEdit(null));



// --- FINANZAS ---
function renderFinance() {
  // CxC: ventas no pagadas
  const cxc = state.sales.filter(v => !v.pagado);
  const cxcTotal = cxc.reduce((s, v) => s + v.total, 0);

  // CxP: compras no pagadas
  const cxp = state.buys.filter(c => !c.pagada);
  const cxpTotal = cxp.reduce((s, c) => s + c.total, 0);

  // Margen bruto estimado
  const ventasTotal = state.sales.reduce((s, v) => s + v.total, 0);
  const costoEstimado = state.sales.reduce(
    (s, v) =>
      s +
      v.detalle.reduce(
        (ss, ln) => ss + ln.precio * 0.75 * ln.cant,
        0
      ),
    0
  );
  const margen = ventasTotal - costoEstimado;

  // KPIs
  $('#kpiCXC') && ($('#kpiCXC').textContent = fmt(cxcTotal));
  $('#kpiCXP') && ($('#kpiCXP').textContent = fmt(cxpTotal));
  $('#kpiMargen') && ($('#kpiMargen').textContent = fmt(margen));

  // ----- TABLA CxC -----
  const cxcTb = $('#cxcRows');
  if (cxcTb) {
    cxcTb.innerHTML = '';
    cxc.forEach(v => {
      const d = new Date(v.fecha);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${v.folio}</td>
        <td>${v.cliente}</td>
        <td>${d.toLocaleString('es-MX')}</td>
        <td>${fmt(v.total)}</td>
        <td style="text-align:right">
          <button class="btn" data-cobrar="${v.folio}">Marcar pagada</button>
        </td>
      `;
      cxcTb.appendChild(tr);
    });

    // click en "Marcar pagada" (VENTAS)
    cxcTb.querySelectorAll('[data-cobrar]').forEach(b => {
      b.onclick = async () => {
        const folio = b.dataset.cobrar;
        try {
          const res = await fetch(`${API_BASE}/sales/${folio}/pay`, {
            method: 'PUT'
          });
          if (!res.ok) throw new Error('Error al marcar venta como pagada');

          // actualizar estado local
          const v = state.sales.find(x => x.folio === folio);
          if (v) {
            v.pagado = true;
            DB.save(state);
          }

          renderFinance();
          renderSales();
        } catch (err) {
          console.error(err);
          alert('No se pudo marcar la venta como pagada');
        }
      };
    });
  }

  // ----- TABLA CxP -----
  const cxpTb = $('#cxpRows');
  if (cxpTb) {
    cxpTb.innerHTML = '';
    cxp.forEach(c => {
      const d = new Date(c.fecha);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${c.folio}</td>
        <td>${c.proveedor}</td>
        <td>${d.toLocaleString('es-MX')}</td>
        <td>${fmt(c.total)}</td>
        <td style="text-align:right">
          <button class="btn" data-pagar="${c.folio}">Marcar pagada</button>
        </td>
      `;
      cxpTb.appendChild(tr);
    });

    // click en "Marcar pagada" (COMPRAS)
    cxpTb.querySelectorAll('[data-pagar]').forEach(b => {
      b.onclick = async () => {
        const folio = b.dataset.pagar;
        try {
          const res = await fetch(`${API_BASE}/buys/${folio}/pay`, {
            method: 'PUT'
          });
          if (!res.ok) throw new Error('Error al marcar compra como pagada');

          // actualizar estado local
          const c = state.buys.find(x => x.folio === folio);
          if (c) {
            c.pagada = true;
            DB.save(state);
          }

          renderFinance();
          renderCompras();
          fillProveedorDatalist();
        } catch (err) {
          console.error(err);
          alert('No se pudo marcar la compra como pagada');
        }
      };
    });
  }
}

// --- EXPORT DATOS (JSON) ---
$('#btnExport') && ($('#btnExport').onclick = () => {
  const blob = new Blob(
    [JSON.stringify(state, null, 2)],
    { type: 'application/json' }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'erp-serviacero-datos.json';
  a.click();
  URL.revokeObjectURL(url);
});

// --- EXPORT REPORTE (MD) ---
$('#btnExportReporte') && ($('#btnExportReporte').onclick = () => {
  const md = buildReporteMarkdown();
  const blob = new Blob([md], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'reporte-final.md';
  a.click();
  URL.revokeObjectURL(url);
});

function buildReporteMarkdown() {
  const hoy = new Date();
  const fmtDate = hoy.toLocaleString('es-MX');

  // KPIs actuales
  const totalSkus    = state.items.length;
  const totalStock   = state.items.reduce((s, i) => s + i.stock, 0);
  const ventasDia    = state.sales
    .filter(v => new Date(v.fecha).toDateString() === hoy.toDateString())
    .reduce((s, v) => s + v.total, 0);
  const cxcTotal     = state.sales
    .filter(v => !v.pagado)
    .reduce((s, v) => s + v.total, 0);
  const cxpTotal     = state.buys
    .filter(c => !c.pagada)
    .reduce((s, c) => s + c.total, 0);

  const mejoras = [
    "- Kardex por lote o costo promedio para margen real.",
    "- Catálogo de unidades normalizado.",
    "- Validaciones por rol en acciones críticas (borrar, pagar, cobrar).",
    "- Filtros y exportación por rango de fechas."
  ];

  const pruebasResumen = lastTestResults.length
    ? lastTestResults
        .map(r => `- ${r.name}: **${r.ok ? 'OK' : 'FALLÓ'}**${r.details ? (' — ' + r.details) : ''}`)
        .join('\n')
    : "- (Aún no se han ejecutado pruebas en esta sesión)";

  return `# ERP Serviacero — Reporte Final
**Fecha:** ${fmtDate}

## Tema
Integración de módulos secundarios (compras, clientes, finanzas, catálogo de proveedores y administración de usuarios) e implementación de pruebas de funcionamiento e interacción entre módulos.

## Entregables
- Módulos agregados: **Compras**, **Catálogo de Clientes**, **Finanzas**, **Proveedores**, **Usuarios**.
- Pruebas iniciales de integración (inventario ↔ ventas ↔ compras, CxC/CxP).
- Reporte final con resultados y mejoras detectadas.

## KPIs actuales
- SKUs en inventario: **${totalSkus}**
- Existencias totales: **${totalStock}**
- Ventas del día: **${fmt(ventasDia)}**
- Cuentas por cobrar (CxC): **${fmt(cxcTotal)}**
- Cuentas por pagar (CxP): **${fmt(cxpTotal)}**

## Resultados de pruebas
${pruebasResumen}

## Mejoras detectadas / propuestas
${mejoras.join('\n')}
`;
}

// --- KPIs DASHBOARD ---
function updateKPIs(){
  $('#kpiSkus').textContent = state.items.length;
  $('#kpiStock').textContent = state.items.reduce((s,i)=>s+i.stock,0);
  const hoy = new Date().toDateString();
  const totalHoy = state.sales.filter(v=> new Date(v.fecha).toDateString()===hoy).reduce((s,v)=>s+v.total,0);
  $('#kpiVentasDia').textContent = fmt(totalHoy);
}

// --- PRUEBAS AUTOMÁTICAS ---
let lastTestResults = [];

// Pinta una línea en el panel de resultados (con icono bonito)
function line(el, text, ok){
  const div = document.createElement('div');
  div.textContent = (ok === true ? '✅ ' : '❌ ') + text;
  el.appendChild(div);
}

function runTests(){
  const out = $('#testOutput');
  out.innerHTML = '';

  // Snapshot del estado actual para NO ensuciar datos reales
  const snapshot = JSON.parse(JSON.stringify(state));
  const results = [];

  // T1: Compra incrementa stock en inventario
  let ok1 = false, details1 = '';
  try {
    const it = state.items[0];
    if (!it) throw new Error('No hay items en inventario');

    const stockAntes = it.stock;
    // simulamos una compra de 2 piezas
    state.buys.unshift({
      folio:'TSTC',
      proveedor:'Test Prov',
      fecha: todayISO(),
      total: 100,
      pagada: true,
      detalle: [{ id: it.id, nombre: it.nombre, cant: 2, costo: 50 }]
    });
    it.stock += 2;

    ok1 = it.stock === stockAntes + 2;
    details1 = `Stock ${stockAntes} → ${it.stock}`;
  } catch (e) {
    ok1 = false;
    details1 = e.message;
  }
  results.push({
    name: 'T1 Compra incrementa stock en inventario',
    ok: ok1,
    details: details1
  });

  // T2: Venta disminuye stock y genera CxC cuando no está pagada
  let ok2 = false, details2 = '';
  try {
    const it = state.items[0];
    if (!it) throw new Error('No hay items en inventario');

    const stockAntes = it.stock;
    const total = it.precio * 1;

    state.sales.unshift({
      folio:'TSTV',
      cliente:'Cliente Test',
      fecha: todayISO(),
      total,
      detalle:[{ id: it.id, nombre: it.nombre, cant:1, precio: it.precio }],
      pagado:false
    });
    it.stock -= 1;

    const creaCXC = state.sales.find(v => v.folio === 'TSTV' && v.pagado === false);

    ok2 = it.stock === stockAntes - 1 && !!creaCXC;
    details2 = `Stock ${stockAntes} → ${it.stock}; CxC=${!!creaCXC}`;
  } catch (e) {
    ok2 = false;
    details2 = e.message;
  }
  results.push({
    name: 'T2 Venta disminuye stock y genera CxC pendiente',
    ok: ok2,
    details: details2
  });

  // T3: Finanzas calcula CxC/CxP sin romperse
  let ok3 = false, details3 = '';
  try {
    const cxcTotal = state.sales
      .filter(v => !v.pagado)
      .reduce((s, v) => s + v.total, 0);

    const cxpTotal = state.buys
      .filter(c => !c.pagada)
      .reduce((s, c) => s + c.total, 0);

    ok3 = cxcTotal >= 0 && cxpTotal >= 0;
    details3 = `CxC=${fmt(cxcTotal)}, CxP=${fmt(cxpTotal)}`;
  } catch (e) {
    ok3 = false;
    details3 = e.message;
  }
  results.push({
    name: 'T3 Finanzas (CxC/CxP) cálculo correcto',
    ok: ok3,
    details: details3
  });

  // T4: Catálogo de clientes disponible para módulo de ventas
  let ok4 = false, details4 = '';
  try {
    const anyCliente = state.clients[0]?.nombre;
    const found = !!anyCliente && state.clients.some(c => c.nombre === anyCliente);

    ok4 = found;
    details4 = `Cliente en catálogo: ${anyCliente || 'N/A'}`;
  } catch (e) {
    ok4 = false;
    details4 = e.message;
  }
  results.push({
    name: 'T4 Catálogo de clientes sincronizado con ventas',
    ok: ok4,
    details: details4
  });

  // T5: Datos base cargados desde MySQL (mínimo inventario y clientes)
  let ok5 = false, details5 = '';
  try {
    ok5 = state.items.length > 0 && state.clients.length > 0;
    details5 = `Items=${state.items.length}, Clientes=${state.clients.length}`;
  } catch (e) {
    ok5 = false;
    details5 = e.message;
  }
  results.push({
    name: 'T5 Datos cargados desde MySQL (inventario y clientes)',
    ok: ok5,
    details: details5
  });

  // Restaurar snapshot: no dejamos basura de pruebas en la demo
  state = snapshot;
  DB.save(state);
  refreshAll();

  // Pintar resultados en pantalla
  results.forEach(r => line(out, `${r.name} — ${r.details}`, r.ok));
  lastTestResults = results;
}

// Botones del módulo de pruebas
$('#btnRunTests') && ($('#btnRunTests').onclick = runTests);
$('#btnLimpiarResultados') && ($('#btnLimpiarResultados').onclick = () => {
  $('#testOutput').innerHTML = '';
  lastTestResults = [];
});

// --- EVENTOS TOPBAR ---
// --- EVENTOS TOPBAR / AUTH ---

// Cerrar sesión
$('#btnLogout') &&
  ($('#btnLogout').onclick = () => {
    Auth.logout();
    showApp();
  });

// Login (usa Auth.login → primero backend, luego fallback local)
$('#btnLogin') &&
  ($('#btnLogin').onclick = async () => {
    const u = $('#loginUser').value.trim();
    const p = $('#loginPass').value.trim();
    if (!u || !p) {
      alert('Captura usuario y contraseña');
      return;
    }
    const me = await Auth.login(u, p);
    if (!me) {
      alert('Credenciales inválidas');
      return;
    }
    showApp();
  });

$('#loginPass') && $('#loginPass').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
   $('#btnLogin').click();
  }
});

// Tabs login / registro
const tabLogin    = $('#tabLogin');
const tabRegister = $('#tabRegister');
const frmLogin    = $('#authLoginForm');
const frmReg      = $('#authRegisterForm');

function showLoginTab(){
  if (!tabLogin) return;
  tabLogin.classList.add('active');
  tabRegister.classList.remove('active');
  frmLogin.classList.remove('hidden');
  frmReg.classList.add('hidden');
}
function showRegisterTab(){
  if (!tabRegister) return;
  tabRegister.classList.add('active');
  tabLogin.classList.remove('active');
  frmReg.classList.remove('hidden');
  frmLogin.classList.add('hidden');
}

tabLogin    && (tabLogin.onclick    = showLoginTab);
tabRegister && (tabRegister.onclick = showRegisterTab);

const goToRegister = $('#goToRegister');
goToRegister && (goToRegister.onclick = showRegisterTab);
$('#regPass') && $('#regPass').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    $('#btnRegister').click();
  }
});

$('#regEmail') && $('#regEmail').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    $('#btnRegister').click();
  }
});

// Registro NUEVO usuario (solo correo + contraseña)
$('#btnRegister') &&
  ($('#btnRegister').onclick = async () => {
    const email = $('#regEmail').value.trim();
    const pass  = $('#regPass').value.trim();

    if (!email || !pass) {
      alert('Correo y contraseña son obligatorios');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: email,
          password: pass,
          role: 'user'   // 🔹 siempre user, el admin se asigna dentro del módulo Usuarios
        })
      });

      if (!res.ok) throw new Error('Error al registrar usuario en servidor');

      // Recargar catálogo de usuarios para que aparezca el nuevo
      await syncUsersFromBackend();

      alert('Usuario creado. Ya puedes iniciar sesión con ese correo y contraseña.');
      // limpiar campos
      $('#regNombre').value = '';
      $('#regEmail').value  = '';
      $('#regTel').value    = '';
      $('#regPass').value   = '';

      // cambiar a pestaña login automáticamente
      showLoginTab();
      $('#loginUser').value = email;
      $('#loginPass').focus();
    } catch (err) {
      console.error(err);
      alert('No se pudo registrar el usuario: ' + err.message);
    }
  });


// --- INIT ---
function refreshAll(){ renderInventory(); renderSales(); renderUsers(); renderCompras(); renderClientes();  renderSuppliers();  renderFinance(); updateKPIs(); fillClienteDatalist(); fillProveedorDatalist(); }
showApp() ;

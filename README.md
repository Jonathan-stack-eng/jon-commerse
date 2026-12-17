# Órbita Store

[Probar Órbita Store](https://orbita-store.jon-contabilidad.workers.dev/) · Entorno de demostración para clientes. Registra una cuenta de prueba con datos ficticios. Los pedidos no generan cargos, entregas ni descuentos de inventario. La administración sigue en el servidor local.

La versión HTTPS usa un Durable Object SQLite independiente. Publica primero Pulso Pagos y configura un secreto aleatorio PEPPER en Cloudflare antes de habilitar registros. Conserva ese secreto al desplegar con wrangler deploy --keep-vars. La conexión con Pulso usa un service binding.

Tienda de tecnología con catálogo, descuentos, inventario transaccional, administración de pedidos y pagos de prueba.

![Pruebas](https://github.com/Jonathan-stack-eng/jon-commerse/actions/workflows/test.yml/badge.svg)

Desarrollé la tienda con JavaScript, Node.js y SQLite. El cliente compara productos y hace pedidos. El administrador gestiona precios, existencias y estados de entrega.

![Portada de la tienda con los auriculares Orbit, descuento aplicado y filtros del catálogo](.github/vista.png)

## Qué ocurre al confirmar una compra

1. El [servidor](server.js) identifica al cliente y recibe la bolsa junto con una clave de reintento.
2. El [módulo de inventario](src/store.js) comprueba los precios y descuenta el stock en una transacción. Si falta un artículo, revierte el pedido completo.
3. El [módulo de pagos](src/payments.js) conecta la tienda con [Jon Payments](https://github.com/Jonathan-stack-eng/jon-payments). Las [pruebas de integración](test/payments.test.js) comprueban que las simulaciones quedan aisladas del inventario.

La tienda admite pedidos contra entrega. Las integraciones electrónicas están preparadas para pruebas.

## Ejecutar en local

Desde la raíz del proyecto, con Node.js 24 instalado, ejecuta `node server.js` y abre [la tienda](http://127.0.0.1:3035). No requiere instalar paquetes. La primera ejecución crea la base de datos y seis artículos de ejemplo con imágenes generadas por IA.

1. Busca los auriculares y agrégalos a la bolsa. El descuento del 20 % reduce el precio de 125 a 100 USD y activa el envío gratis.
2. Entra en la bolsa y crea una cuenta con una contraseña de al menos 12 caracteres. Usa datos ficticios para probar el pedido.
3. Confirma la dirección y el teléfono. Consulta el estado en **Mis pedidos**.
4. Para probar administración, registra una segunda cuenta que controles. En otra terminal, desde la misma carpeta, ejecuta `node server.js admin correo@example.com` sustituyendo el correo por el de esa cuenta. Vuelve a iniciar sesión.
5. Abre **Administrar** para añadir artículos, seleccionar una de las seis fotos, cambiar descuentos, ajustar el inventario u ocultar artículos. En **Pedidos** prepara, envía, entrega o cancela una compra. La cancelación repone las unidades antes del envío.

## Pagos electrónicos de prueba

En la bolsa, inicia sesión para elegir entre pago contra entrega, Visa o Mastercard a través de PagueloFácil, PayPal y Yappy. Las opciones electrónicas requieren el servicio independiente [Jon Payments](https://github.com/Jonathan-stack-eng/jon-payments). Sin él aparecen deshabilitadas. La tienda se puede ejecutar y probar por separado.

- Configura JON_PAYMENTS_KEY con la misma clave aleatoria en ambos archivos .env. El servicio escucha solo en 127.0.0.1:3040. Inicia ambos procesos con Node.js 24, cada uno desde su carpeta.
- En simulación local el comprador puede ensayar una aprobación o un rechazo sin conectarse a terceros. En modo sandbox, usa únicamente cuentas de prueba. La redirección de PayPal requiere captura verificada. Yappy requiere un dominio HTTPS registrado y una notificación firmada. Las tarjetas requieren conciliación manual en el panel sandbox de PagueloFácil.
- Los pedidos electrónicos se etiquetan como pruebas, conservan el carrito y no modifican el inventario ni habilitan el envío. No recolectes números de tarjetas ni códigos de seguridad en la tienda.
- GET /api/v1/methods informa los métodos disponibles. POST /api/v1/payment recibe una referencia y una acción. GET /api/v1/yappy recibe notificaciones del proveedor.

## Arquitectura

| Módulo | Responsabilidad |
| --- | --- |
| [Interfaz](public/shop.js) | Filtros, bolsa local por usuario, formularios y vistas según el rol |
| [Servidor](server.js) | HTTP, rutas, autorización, configuración y archivos estáticos |
| [Autenticación](src/auth.js) | Contraseñas con scrypt y sal aleatoria, sesiones con vencimiento de ocho horas y cookie HttpOnly |
| [Tienda](src/store.js) | Esquema SQLite, reglas de precios, transacciones y estados de pedido |
| [Pruebas](test/shop.test.js) | Integración HTTP sobre SQLite en memoria |

El servidor calcula importes en centavos, comprueba el precio mostrado y descuenta las existencias dentro de una transacción. Si un producto se agota, se revierte el pedido entero. Cada intento de compra conserva una clave para evitar duplicados al reintentar. Una versión por artículo impide que una edición antigua sobrescriba compras posteriores.

## API v1

Los POST reciben JSON y requieren el origen de la tienda. Las sesiones se envían por cookie.

| Método | Ruta | Acceso |
| --- | --- | --- |
| GET | `/api/v1/shop` | Catálogo público, configuración y sesión actual. Los administradores también reciben artículos ocultos |
| POST | `/api/v1/register`, `/api/v1/login`, `/api/v1/logout` | Registro de clientes e inicio o cierre de sesión |
| GET | `/api/v1/orders` | Pedidos propios para clientes y todos para administración |
| POST | `/api/v1/orders` | Clientes. Recibe request (UUID), items (id, qty, unit), total, address y phone |
| POST | `/api/v1/admin/products` | Administración. Alta o edición con id y version |
| POST | `/api/v1/admin/orders` | Administración. Cambio de estado mediante id y status |

## Configuración y pruebas

Copia [.env.example](.env.example) a `.env` para ajustar las variables `JON_STORE_NAME`, `JON_AUTHOR`, `JON_PORT`, `JON_DATABASE`, `JON_SHIPPING_CENTS` y `JON_FREE_SHIPPING_CENTS`. Reinicia el servidor tras cambiarlas. Los colores se definen en [shop.css](public/shop.css).

Ejecuta `node --test` para verificar las reglas de acceso, los descuentos, las cancelaciones y la consistencia del inventario. GitHub Actions ejecuta las pruebas en cada push y pull request.

## Alcance

Demostración de portafolio en USD con pago contra entrega. No realiza cobros electrónicos reales, cálculos de impuestos ni envíos externos. Las tarifas son de ejemplo. El catálogo y los pedidos se cargan completos, pensados para una tienda pequeña.

Antes de recibir datos reales, configura HTTPS con un proxy que preserve Host y define `JON_ORIGIN` con el origen público sin barra final. Revisa los límites de acceso en el proxy, las copias de seguridad de SQLite y la política de conservación de direcciones y teléfonos. La aplicación escucha en la interfaz local. No incluye recuperación de contraseña ni verificación de correo.

---

[Jonathan Cabrera](https://github.com/Jonathan-stack-eng) · [LinkedIn](https://www.linkedin.com/in/jonathan-cabrera-16b753243/)

### Seguridad del acceso

Configura un widget de Cloudflare Turnstile en el hostname de la tienda. Define
JON_TURNSTILE_SITE_KEY, JON_TURNSTILE_SECRET y JON_TURNSTILE_HOST en el archivo
local .env. El servidor verifica el token, su acción y su hostname. Guarda
la clave secreta fuera de GitHub.

Cada administrador vincula su autenticador desde una terminal privada con
`node server.js admin-mfa correo@example.com`. Importa el enlace en el
autenticador, confirma el código y espera el siguiente para iniciar sesión.
La activación revoca las sesiones previas. El operador con acceso local
puede repetir el comando si el administrador pierde el autenticador.
JON_ORIGIN exige MFA para administradores. Para exigirlo también en local,
activa JON_REQUIRE_ADMIN_MFA=1 después de registrar el autenticador.

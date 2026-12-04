# Despliegue Seguro en Capas con Docker Compose, Proxy Inverso HTTPS y Servidor de Aplicaciones

* **Módulo Profesional:** 0614 - Despliegue de Aplicaciones Web (2º DAW)
* **Servicio Desplegado:** `app.daw.local`
* **Tecnologías:** Docker Compose v2, Nginx 1.27 (Alpine), Node.js 20 (Alpine) + Express, OpenSSL

---

## 1. Arquitectura y Flujo de Red

La solución implementa una arquitectura desacoplada en **dos capas independientes** orquestadas mediante Docker Compose, garantizando el principio de mínimo privilegio y el aislamiento estricto de la capa de negocio frente a accesos externos directos:

```text
[ Cliente / Navegador ]
         │
         ▼  HTTPS (Puerto 443 - TLS 1.2/1.3) / HTTP (Puerto 80 -> Redirect 301)
┌───────────────────────────────────────────────────────────┐
│  Capa de Entrada: Proxy Inverso (daw0614_proxy - Nginx)   │
│  - Redes: frontend_net + backend_net                      │
│  - Terminación TLS, cabeceras HSTS / nosniff / DENY       │
│  - Registros de acceso estructurados en formato JSON      │
└────────────────────────────┬──────────────────────────────┘
                             │  HTTP interno (Puerto 3000)
                             │  Red aislada: backend_net (internal: true)
                             ▼
┌───────────────────────────────────────────────────────────┐
│  Capa de Aplicación: Backend (daw0614_app - Node/Express) │
│  - Red: backend_net (cero puertos publicados al host)     │
│  - Ejecución bajo usuario sin privilegios (node)          │
│  - Monitorización intrínseca (HEALTHCHECK /api/health)    │
└───────────────────────────────────────────────────────────┘
```

### Decisiones de Diseño y Seguridad
* **Segmentación de red (`backend_net` con `internal: true`):** El contenedor `daw0614_app` reside exclusivamente en una red interna sin salida al exterior ni puertos publicados en el host anfitrión. Únicamente `daw0614_proxy` actúa como puente entre `frontend_net` y `backend_net`.
* **Endurecimiento del Proxy (Nginx):** Se fuerza la redirección permanente (`301`) de HTTP a HTTPS, se restringe el cifrado a `TLSv1.2` y `TLSv1.3`, se oculta la versión del servidor (`server_tokens off`), se montan configuración y certificados en modo solo lectura (`:ro`) y se inyectan cabeceras de seguridad (`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`).
* **Endurecimiento del Backend (Node.js):** Imagen minimalista `node:20-alpine` compilada solo con dependencias de producción (`--omit=dev`), ejecutada bajo el usuario sin privilegios `node`, con `trust proxy` habilitado para interpretar las cabeceras `X-Forwarded-*` y `HEALTHCHECK` activo para coordinar el arranque (`service_healthy`).

---

## 2. Guía de Despliegue Paso a Paso

### Requisitos Previos
* Docker Engine / Docker Desktop con soporte para **Docker Compose v2**.
* **OpenSSL** para la generación de claves criptográficas X.509.
* Utilidad **curl** para las pruebas de verificación HTTP/TLS.

### Paso 1: Generación del Certificado Digital TLS Autofirmado (SAN)
Desde la raíz del proyecto (`lab-0614-despliegue/`), generar el par de claves RSA de 2048 bits con una validez de 365 días e incluyendo la extensión *Subject Alternative Name* (SAN) requerida por los clientes modernos:

```bash
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout nginx/certs/app.daw.local.key \
  -out nginx/certs/app.daw.local.crt \
  -subj "/CN=app.daw.local/O=DAW/OU=DAW0614" \
  -addext "subjectAltName=DNS:app.daw.local, DNS:localhost, IP:127.0.0.1"
```

> **Nota de seguridad:** El archivo de clave privada (`nginx/certs/app.daw.local.key`) está explícitamente excluido del repositorio mediante `.gitignore` para evitar la exposición de secretos.

### Paso 2: Construcción y Arranque de la Infraestructura
Levantar ambos servicios en segundo plano. Docker construirá la imagen del backend, esperará a que supere su `HEALTHCHECK` y posteriormente iniciará el proxy inverso:

```bash
docker compose up -d --build
docker compose ps
```

---

## 3. Protocolo de Verificación y Evidencias

A continuación se documentan las **6 pruebas obligatorias** ejecutadas sobre la máquina anfitriona para validar la salud, seguridad, aislamiento y observabilidad del despliegue:

| ID | Prueba de Verificación | Comando Ejecutado | Resultado Obtenido e Interpretación Técnica |
| :--- | :--- | :--- | :--- |
| **1** | **Estado y salud de contenedores** | `docker compose up -d --build`<br>`docker compose ps` | **Interpretación:** `daw0614_app` muestra estado `Up (healthy)` sin puertos mapeados hacia el host anfitrión; `daw0614_proxy` figura `Up` exponiendo únicamente `0.0.0.0:80` y `0.0.0.0:443`.<br><br>**Evidencia:**<br>![Prueba 1](capturas/Captura%20de%20pantalla%202026-12-04%20092425.png) |
| **2** | **Redirección forzada HTTP → HTTPS** | `curl -I --resolve app.daw.local:80:127.0.0.1 http://app.daw.local/api/health` | **Interpretación:** Nginx intercepta la petición en claro por el puerto 80 y responde con código `HTTP/1.1 301 Moved Permanently` junto a la cabecera `Location: https://app.daw.local/api/health`.<br><br>**Evidencia:**<br>![Prueba 2](capturas/Captura%20de%20pantalla%202026-12-04%20092531.png) |
| **3** | **Handshake TLS, certificado y cabeceras** | `curl -kIv --resolve app.daw.local:443:127.0.0.1 https://app.daw.local/api/health` | **Interpretación:** Negociación exitosa mediante `TLSv1.3` con sujeto `CN=app.daw.local`, respuesta `HTTP/2 200`, ocultación de versión (`server: nginx`) y presencia de las cabeceras `strict-transport-security`, `x-content-type-options: nosniff` y `x-frame-options: DENY`.<br><br>**Evidencia:**<br>![Prueba 3](capturas/Captura%20de%20pantalla%202026-12-04%20092602.png) |
| **4** | **Cooperación Proxy → App** | `curl -ks --resolve app.daw.local:443:127.0.0.1 https://app.daw.local/api/info` | **Interpretación:** El endpoint devuelve un objeto JSON donde `"protocolo_recibido": "https"` y `"x-forwarded-proto": "https"`, confirmando que Express (`trust proxy`) confía e interpreta correctamente las cabeceras propagadas por Nginx.<br><br>**Evidencia:**<br>![Prueba 4](capturas/Captura%20de%20pantalla%202026-12-04%20092641.png) |
| **5** | **Aislamiento de red y usuario no-root** | `curl -I http://127.0.0.1:3000/api/health`<br>`docker exec daw0614_app whoami` | **Interpretación:** La conexión directa al puerto 3000 del host es rechazada (`Connection refused`), demostrando el aislamiento de `backend_net`; `whoami` devuelve `node`, verificando que el proceso no corre como `root`.<br><br>**Evidencia:**<br>![Prueba 5](capturas/Captura%20de%20pantalla%202026-12-04%20092728.png) |
| **6** | **Registros estructurados en JSON** | `tail -n 5 logs/nginx/app_access.json.log` | **Interpretación:** Los accesos quedan persistidos en el volumen compartido en formato JSON estricto, registrando métricas clave de latencia y enrutamiento (`request_time`, `upstream_addr`, `upstream_response_time`, `status`).<br><br>**Evidencia:**<br>![Prueba 6](capturas/Captura%20de%20pantalla%202026-12-04%20092759.png) |

---

## 4. Recomendaciones para Producción Real

Para migrar esta arquitectura de laboratorio a un entorno de producción real se deben aplicar las siguientes mejoras de seguridad y operabilidad:

1. **Certificados TLS emitidos por una Autoridad Certificadora (CA) pública:** Sustituir el certificado autofirmado por certificados válidos y gratuitos emitidos mediante **Let's Encrypt** utilizando **Certbot** (o un proxy inverso con gestión ACME automática como Traefik o Caddy), configurando tareas programadas (`cron` o contenedores *sidecar*) para su renovación automática antes de la expiración.
2. **Gestión centralizada y segura de secretos:** Evitar el almacenamiento de claves privadas (`.key`), tokens o credenciales en ficheros planos montados desde el sistema de archivos del anfitrión. En su lugar, emplear **Docker Secrets** (en entornos Swarm) o gestores dedicados como **HashiCorp Vault** o **AWS Secrets Manager** para inyectar credenciales en memoria únicamente durante la ejecución.
3. **Observabilidad e ingesta centralizada de logs:** Aprovechar el formato JSON estructurado de `app_access.json.log` conectándolo mediante un agente recolector como **Promtail / Grafana Alloy** hacia **Grafana Loki**, o mediante **Filebeat / Logstash** hacia un stack **ELK (Elasticsearch, Logstash, Kibana)**, permitiendo indexar campos como `upstream_response_time` o `status` y configurar alertas en tiempo real ante degradaciones de rendimiento o errores `5xx`.